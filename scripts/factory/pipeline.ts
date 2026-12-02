// Fluxo de um item: unidade de conhecimento -> rascunho -> auditoria estrutural -> similaridade
// -> resolução às cegas -> rascunho para revisão humana. Cada chamada reserva o custo antes,
// fica registrada (prompt e resposta) e serve de cache.
import type { z } from "zod";
import { BlindAnswerSchema, type Source } from "../pipeline/schema";
import { extractJson } from "../pipeline/llm";
import { assembleQuestion, buildPrompt, draftSchema } from "../../src/lib/factory/assemble";
import { similarityAudit, structureAudit, type Audit } from "../../src/lib/factory/audit";
import {
  FactoryError,
  getBatch,
  getSettings,
  ITEM_COLUMNS,
  listAudits,
  listBoards,
  loadCorpus,
  must,
  saveAudits,
  saveContent,
  setBatchStatus,
  sourcesById,
  type Batch,
  type Db,
  type Item,
} from "../../src/lib/factory/store";
import { sha256 } from "../../src/lib/factory/text";
import type { Board, FactoryQuestion, KnowledgeUnit, Provider } from "../../src/lib/factory/types";
import { PROVIDER_FUNCTIONS, ProviderDownError, type Llm, type LlmRequest } from "./providers";

export class BudgetError extends Error {}

const ATTEMPTS = 3;

type Context = { db: Db; batch: Batch; llm: Llm; auditorLlm?: Llm; board: Board; sources: Source[] };

/** Quem paga e com qual provedor: um lote (geração) ou um trabalho da fila (aprofundamento). */
export type CallContext = { db: Db; llm: Llm; provider: Provider; batchId?: string; jobId?: string };

/** Chamada registrada: cache primeiro; depois reserva do custo; depois o modelo. */
export async function runCall<T>(
  ctx: CallContext,
  itemId: string | null,
  request: LlmRequest,
  schema: z.ZodType<T>,
): Promise<{ value: T } | { value: null; reason: string }> {
  const { db, provider } = ctx;
  const cacheKey = sha256([provider, request.model, request.stage, request.system, request.prompt].join("\n"));
  const parse = (text: string) => schema.parse(extractJson(text));

  const cached = await must<{ response: string }[]>(db.from("factory_calls").select("response").eq("cache_key", cacheKey).eq("status", "ok").limit(1));
  if (cached.length) return { value: parse(cached[0].response) };

  const paid = provider === "openrouter";
  let estimate = 0;
  if (paid) {
    const settings = await getSettings(db);
    // Folga de propósito: entrada estimada por caracteres e saída pelo máximo pedido.
    estimate =
      (((request.system.length + request.prompt.length) / 3) * settings.price_input_usd + request.maxTokens * settings.price_output_usd) / 1_000_000;
  }
  const common = {
    p_stage: request.stage,
    p_provider: provider,
    p_model: request.model,
    p_cache_key: cacheKey,
    p_prompt: `${request.system}\n---\n${request.prompt}`,
    p_estimate: estimate,
  };
  const reservation = await must<{ ok: boolean; call_id?: number; reason?: string }>(
    ctx.jobId
      ? db.rpc("factory_reserve_job", { p_job: ctx.jobId, ...common })
      : db.rpc("factory_reserve", { p_batch: ctx.batchId, p_item: itemId, ...common }),
  );
  if (!reservation.ok) throw new BudgetError(reservation.reason ?? "Orçamento recusado.");
  const callId = reservation.call_id!;

  const started = Date.now();
  let response;
  try {
    response = await ctx.llm(request);
  } catch (error) {
    // Sem saber se houve cobrança, a reserva continua valendo no orçamento.
    await must(
      db
        .from("factory_calls")
        .update({ status: "erro", error: String((error as Error).message ?? error).slice(0, 500), ms: Date.now() - started })
        .eq("id", callId),
    );
    throw error;
  }

  const record = {
    response: response.text,
    input_tokens: response.inputTokens,
    output_tokens: response.outputTokens,
    ms: Date.now() - started,
    real_cost: paid ? response.costUsd : 0,
  };
  try {
    const value = parse(response.text);
    await must(db.from("factory_calls").update({ ...record, status: "ok" }).eq("id", callId));
    return { value };
  } catch (error) {
    // Resposta fora do formato: cobra, registra e não entra no cache.
    const reason = `Resposta fora do formato: ${String((error as Error).message ?? error).slice(0, 200)}`;
    await must(db.from("factory_calls").update({ ...record, status: "erro", error: reason }).eq("id", callId));
    return { value: null, reason };
  }
}

/** Chamada de um lote. A conferência pode usar outro provedor (auditor_provider). */
export function callModel<T>(ctx: Pick<Context, "db" | "batch" | "llm" | "auditorLlm">, itemId: string, request: LlmRequest, schema: z.ZodType<T>) {
  const audit = request.stage === "resolucao_cega";
  const provider = (audit && ctx.batch.auditor_provider) || ctx.batch.provider;
  const llm = audit && ctx.batch.auditor_provider && ctx.auditorLlm ? ctx.auditorLlm : ctx.llm;
  return runCall({ db: ctx.db, llm, provider, batchId: ctx.batch.id }, itemId, request, schema);
}

/** Segunda análise independente: resolve sem ver gabarito nem comentário. */
export async function blindAudit(ctx: Pick<Context, "db" | "batch" | "llm" | "auditorLlm">, itemId: string, question: FactoryQuestion): Promise<Audit> {
  const letters = "ABCDE";
  const options = question.options.map((o, i) => `${letters[i]}. ${o}`).join("\n");
  const model = ctx.batch.auditor_model;
  const answer = await callModel(
    ctx,
    itemId,
    {
      stage: "resolucao_cega",
      model,
      system:
        "Você é um médico experiente respondendo a uma prova brasileira. Responda pelas diretrizes vigentes. answer_index começa em 0 (A=0). Prova bem feita tem uma única resposta: other_defensible é uma lista vazia [], a menos que outra alternativa seja tão correta que a banca teria de anular a questão. stem_problem é null quando o enunciado permite responder.",
      prompt: `${question.stem}\n\n${options}`,
      schema: BlindAnswerSchema,
      temperature: 0,
      maxTokens: 800,
    },
    BlindAnswerSchema,
  );
  const independent = model !== ctx.batch.author_model || (ctx.batch.auditor_provider ?? ctx.batch.provider) !== ctx.batch.provider;
  if (!answer.value) return { kind: "resolucao_cega", result: "alerta", details: { reason: answer.reason, independent }, model };

  const blind = answer.value;
  const others = blind.other_defensible.filter((i) => i !== blind.answer_index && i !== question.correct_index);
  const details = { answered: letters[blind.answer_index] ?? "?", key: letters[question.correct_index], others, problem: blind.stem_problem, independent };
  const result =
    blind.answer_index !== question.correct_index ? "bloqueio" : others.length || blind.stem_problem || !blind.confident ? "alerta" : "ok";
  return { kind: "resolucao_cega", result, details, model };
}

async function recordItemCost(db: Db, itemId: string) {
  const calls = await must<{ estimated_cost: number; real_cost: number | null }[]>(
    db.from("factory_calls").select("estimated_cost, real_cost").eq("item_id", itemId),
  );
  await must(
    db
      .from("factory_items")
      .update({
        estimated_cost: calls.reduce((s, c) => s + Number(c.estimated_cost), 0),
        real_cost: calls.reduce((s, c) => s + Number(c.real_cost ?? c.estimated_cost), 0),
        updated_at: new Date().toISOString(),
      })
      .eq("id", itemId),
  );
}

export async function processItem(ctx: Context, item: Item): Promise<{ status: "rascunho" | "erro"; audit?: string; reason?: string }> {
  const { db, batch, board, sources } = ctx;
  const unit = await must<KnowledgeUnit | null>(db.from("factory_units").select("*").eq("id", item.unit_id ?? "").maybeSingle());
  if (!unit) {
    await must(db.from("factory_items").update({ status: "erro", error: "Unidade de conhecimento não encontrada." }).eq("id", item.id));
    return { status: "erro", reason: "sem unidade" };
  }

  const corpus = await loadCorpus(db, item.id);
  const siblings = await must<{ stem: string }[]>(
    db.from("factory_items").select("stem").eq("unit_id", unit.id).neq("id", item.id).not("stem", "is", null).limit(3),
  );

  const avoid = siblings.map(s => s.stem);
  if (item.content) avoid.unshift(item.content.stem);
  let feedback = item.content ? "Crie outro caso para este objetivo, com um enunciado e alternativas diferentes." : null;
  let lastReason = "";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const { system, prompt } = buildPrompt(board, unit, item.plan, avoid, feedback && `Tentativa ${attempt}. ${feedback}`);
    const answer = await callModel(
      ctx,
      item.id,
      { stage: "rascunho", model: batch.author_model, system, prompt, schema: draftSchema(board.options_count), temperature: 0.5 + attempt * 0.1, maxTokens: 3000 },
      draftSchema(board.options_count),
    );
    if (!answer.value) {
      lastReason = answer.reason;
      feedback = "Devolva exatamente o JSON pedido, com todos os campos.";
      continue;
    }
    let assembled;
    try {
      assembled = assembleQuestion({ output: answer.value, plan: item.plan, unit, board, sources, slug: item.slug });
    } catch (error) {
      lastReason = String((error as Error).message).slice(0, 300);
      feedback = lastReason;
      continue;
    }
    const structure = structureAudit(assembled.question, board.options_count);
    const similar = similarityAudit(assembled.question.stem, corpus);
    const audits: Audit[] = [{ ...structure, details: { ...structure.details, notes: assembled.notes } }, similar];
    const reasons: string[] = [];
    if (structure.result !== "ok") {
      reasons.push(...(structure.details.problems as string[]), ...(structure.details.warnings as string[] ?? []));
    }
    if (similar.result !== "ok") reasons.push("Caso semelhante ao acervo. Mude o cenário, o paciente e os achados.");
    if (structure.result === "ok" && similar.result === "ok") {
      const blind = await blindAudit(ctx, item.id, assembled.question);
      audits.push(blind);
      if (blind.result !== "ok") reasons.push("A resolução independente não confirmou uma única resposta segura. " + JSON.stringify(blind.details));
    }
    const passed = audits.length === 3 && audits.every(a => a.result === "ok");
    if (passed || attempt === ATTEMPTS) {
      const version = await saveContent(db, item.id, assembled.question, item.version || attempt > 1 ? "substituição automática" : "geração");
      const audit = await saveAudits(db, item.id, version, audits);
      const status = passed ? "rascunho" : "erro";
      lastReason = reasons.join(" ").slice(0, 400);
      await must(db.from("factory_items").update({
        status, error: passed ? null : `Limite de ${ATTEMPTS} tentativas. ${lastReason}`,
      }).eq("id", item.id));
      await recordItemCost(db, item.id);
      return { status, audit, reason: lastReason };
    }
    avoid.unshift(assembled.question.stem);
    feedback = `Gere outra questão sobre o objetivo. ${reasons.join(" ").slice(0, 650)}`;
  }
  await must(db.from("factory_items").update({ status: "erro", error: lastReason.slice(0, 500) }).eq("id", item.id));
  await recordItemCost(db, item.id);
  return { status: "erro", reason: lastReason };
}

/** Itens editados à mão ficam com a auditoria pendente até uma nova resolução às cegas. */
async function reaudit(ctx: Context, log: (line: string) => void) {
  const items = await must<Item[]>(
    ctx.db.from("factory_items").select(ITEM_COLUMNS).eq("batch_id", ctx.batch.id).eq("status", "rascunho").eq("audit_status", "pendente"),
  );
  for (const item of items) {
    if (!item.content) continue;
    const blind = await blindAudit(ctx, item.id, item.content);
    const done = (await listAudits(ctx.db, item.id)).filter((a) => a.version === item.version && a.kind === "resolucao_cega");
    if (done.length) continue;
    const audit = await saveAudits(ctx.db, item.id, item.version, [blind]);
    await recordItemCost(ctx.db, item.id);
    log(`${item.position}: auditoria refeita (${audit})`);
  }
}

/** Processa um lote até acabar, ser pausado ou bater no orçamento. */
export async function runBatch(
  db: Db,
  batchId: string,
  options: { llm?: Llm; max?: number; log?: (line: string) => void } = {},
): Promise<Batch["status"]> {
  const log = options.log ?? console.log;
  let batch = await getBatch(db, batchId);
  if (!batch) throw new FactoryError("Lote não encontrado.");
  if (batch.status === "cancelado" || batch.status === "pausado") return batch.status;

  const board = (await listBoards(db)).find((b) => b.id === batch!.board_id);
  if (!board) throw new FactoryError("Banca do lote não encontrada.");
  const ctx: Context = {
    db,
    batch,
    board,
    sources: await sourcesById(db),
    llm: options.llm ?? PROVIDER_FUNCTIONS[batch.provider],
    auditorLlm: options.llm ?? (batch.auditor_provider ? PROVIDER_FUNCTIONS[batch.auditor_provider] : undefined),
  };
  const wasDone = batch.status === "concluido";
  if (!wasDone) await setBatchStatus(db, batchId, "rodando");

  let done = 0;
  let current: Item | null = null;
  try {
    while (!wasDone && done < (options.max ?? Infinity)) {
      batch = (await getBatch(db, batchId))!;
      // Pausa ou cancelamento pedido no painel vale entre um item e outro.
      if (batch.status === "pausado" || batch.status === "cancelado") return batch.status;
      ctx.batch = batch;
      const claimed = await must<Item[]>(db.rpc("factory_claim", { p_batch: batchId }));
      current = claimed[0] ?? null;
      if (!current) break;
      const started = Date.now();
      try {
        const result = await processItem(ctx, current);
        done += 1;
        log(`${current.position}/${batch.quantity} ${current.plan.theme}: ${result.status}${result.audit ? `, auditoria ${result.audit}` : ""}${result.reason ? ` (${result.reason.slice(0, 120)})` : ""} [${Math.round((Date.now() - started) / 1000)}s]`);
      } catch (error) {
        if (error instanceof BudgetError || error instanceof ProviderDownError) throw error;
        done += 1;
        const message = String((error as Error).message ?? error).slice(0, 500);
        await must(db.from("factory_items").update({ status: "erro", error: message }).eq("id", current.id));
        log(`${current.position}: erro (${message})`);
      }
      current = null;
    }
    await reaudit(ctx, log);
  } catch (error) {
    if (!(error instanceof BudgetError || error instanceof ProviderDownError)) throw error;
    if (current) await must(db.from("factory_items").update({ status: "pendente", claimed_at: null }).eq("id", current.id).eq("status", "gerando"));
    await setBatchStatus(db, batchId, "pausado", error.message);
    log(`Lote pausado: ${error.message}`);
    return "pausado";
  }

  if (wasDone) return "concluido";
  const left = await must<{ id: string }[]>(db.from("factory_items").select("id").eq("batch_id", batchId).in("status", ["pendente", "gerando"]).limit(1));
  const fresh = (await getBatch(db, batchId))!;
  if (fresh.status !== "rodando") return fresh.status;
  const status = left.length ? "fila" : "concluido";
  await setBatchStatus(db, batchId, status);
  return status;
}

/** Lotes que têm trabalho: na fila, interrompidos no meio ou com itens esperando nova auditoria. */
export async function pendingBatches(db: Db): Promise<string[]> {
  const open = await must<{ id: string }[]>(db.from("factory_batches").select("id").in("status", ["fila", "rodando"]).order("created_at"));
  const stale = await must<{ batch_id: string }[]>(db.from("factory_items").select("batch_id").eq("status", "rascunho").eq("audit_status", "pendente"));
  return [...new Set([...open.map((b) => b.id), ...stale.map((i) => i.batch_id)])];
}
