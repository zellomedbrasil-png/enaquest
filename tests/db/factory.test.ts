// Fábrica contra o Supabase local: orçamento, cache, auditoria, revisão, publicação e fechamento por RLS.
// Usa o modelo simulado (ou um falso), sem chamar nada de fora, e apaga o que cria.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runJobs } from "../../scripts/factory/deepen";
import { runBatch } from "../../scripts/factory/pipeline";
import { simulated, type Llm } from "../../scripts/factory/providers";
import { seed } from "../../scripts/factory/seed";
import { bankRow } from "../../scripts/factory/study";
import * as jobs from "@/lib/factory/jobs";
import { submitAnswer } from "@/lib/server/answers";
import { randomUUID } from "node:crypto";
import * as store from "@/lib/factory/store";
import { createQuestions, createUser, db, makePremium } from "./helpers";

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: vi.fn() }));

const batches: string[] = [];
let original: store.Settings;
let calls = 0;
const counting: Llm = (request) => {
  calls += 1;
  return simulated(request);
};

async function newBatch(extra: Partial<store.NewBatch> = {}) {
  const batch = await store.createBatch(db(), {
    name: `teste-fabrica-${Date.now()}`,
    boardId: "enamed",
    areas: ["clinica"],
    quantity: 2,
    provider: "simulado",
    authorModel: "simulado-autor",
    auditorModel: "simulado-auditor",
    budgetUsd: 0,
    paidAuthorized: false,
    ...extra,
  });
  batches.push(batch.id);
  return batch;
}

const itemsOf = async (batchId: string) => (await store.findItems(db(), { batchId, limit: 100 })).items;
const quiet = { log: () => {} };

beforeAll(async () => {
  await seed(db(), () => {});
  original = await store.getSettings(db());
});

afterAll(async () => {
  const items = (await Promise.all(batches.map(itemsOf))).flat();
  const published = items.map((i) => i.published_question_id).filter((id): id is string => Boolean(id));
  if (published.length) await db().from("questions").delete().in("id", published);
  await db().from("factory_calls").delete().in("batch_id", batches);
  await db().from("factory_batches").delete().in("id", batches);
  await store.saveSettings(db(), original);
});

describe("produção, auditoria e publicação", () => {
  it("produz o lote, guarda os quatro blocos, versões e logs", async () => {
    const batch = await newBatch();
    expect(await runBatch(db(), batch.id, { llm: counting, ...quiet })).toBe("concluido");
    const items = await itemsOf(batch.id);
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.status).toBe("rascunho");
      expect(["passou", "alerta"]).toContain(item.audit_status);
      expect(item.content!.theory).toBeTruthy();
      expect(item.content!.summary).toBeTruthy();
      expect(item.content!.tip && item.content!.pearl && item.content!.reasoning).toBeTruthy();
      expect(item.version).toBe(1);
      const audits = await store.listAudits(db(), item.id);
      expect(audits.map((a) => a.kind).sort()).toEqual(["estrutura", "resolucao_cega", "similaridade"]);
    }
    const { data } = await db().from("factory_calls").select("prompt, response, status").eq("batch_id", batch.id);
    expect(data!.length).toBeGreaterThanOrEqual(4);
    expect((data as { prompt: string; response: string; status: string }[]).every((c) => c.prompt && c.response && c.status === "ok")).toBe(true);
  });

  it("reaproveita a resposta guardada em vez de chamar o modelo de novo", async () => {
    const batch = await newBatch({ quantity: 1 });
    await runBatch(db(), batch.id, { llm: counting, ...quiet });
    const [item] = await itemsOf(batch.id);
    const before = calls;
    await db().from("factory_items").update({ status: "pendente", content: null }).eq("id", item.id);
    await db().from("factory_items").update({ version: 0 }).eq("id", item.id);
    await db().from("factory_item_versions").delete().eq("item_id", item.id);
    await db().from("factory_audits").delete().eq("item_id", item.id);
    await store.setBatchStatus(db(), batch.id, "fila");
    await runBatch(db(), batch.id, { llm: counting, ...quiet });
    expect(calls).toBe(before);
  });

  it("item de simulação nunca vai ao ar", async () => {
    const batch = await newBatch({ quantity: 1 });
    await runBatch(db(), batch.id, { llm: simulated, ...quiet });
    const [item] = await itemsOf(batch.id);
    await store.reviewItem(db(), item.id, { approve: true, reviewerId: null, note: "ok", acknowledgeAlerts: true, medicalReview: false });
    await expect(store.publishItem(db(), item.id)).rejects.toThrow(/simulação/);
  });

  it("substitui um caso recusado sem gastar uma conferência com o rascunho inválido", async () => {
    const batch = await newBatch({ quantity: 1, authorModel: randomUUID(), auditorModel: randomUUID() });
    let drafts = 0;
    let checks = 0;
    const llm: Llm = async request => {
      const answer = await simulated(request);
      if (request.stage === "resolucao_cega") {
        checks++;
        if (checks === 1) return { ...answer, text: JSON.stringify({ ...JSON.parse(answer.text), confident: false }) };
      } else if (++drafts === 1) {
        return { ...answer, text: JSON.stringify({ ...JSON.parse(answer.text), quick: "Raso." }) };
      }
      return answer;
    };
    await runBatch(db(), batch.id, { llm, ...quiet });
    const [item] = await itemsOf(batch.id);
    expect([drafts, checks]).toEqual([3, 2]);
    expect(item.status).toBe("rascunho");
    expect(item.audit_status).toBe("passou");
  });

  it("bloqueia gabarito em conflito: não aprova nem publica", async () => {
    const batch = await newBatch({ quantity: 1, provider: "ollama", authorModel: "falso-autor", auditorModel: "falso-auditor" });
    const disagreeing: Llm = async (request) => {
      if (request.stage !== "resolucao_cega") return simulated(request);
      const right = JSON.parse((await simulated(request)).text);
      return { text: JSON.stringify({ ...right, answer_index: (right.answer_index + 1) % 4 }), inputTokens: 1, outputTokens: 1, costUsd: 0 };
    };
    await runBatch(db(), batch.id, { llm: disagreeing, ...quiet });
    const [item] = await itemsOf(batch.id);
    expect(item.audit_status).toBe("bloqueado");
    expect(item.status).toBe("erro");
    await expect(
      store.reviewItem(db(), item.id, { approve: true, reviewerId: null, note: "", acknowledgeAlerts: true, medicalReview: false }),
    ).rejects.toThrow(/bloqueou/);
    await expect(store.publishItem(db(), item.id)).rejects.toThrow(/aprovado/);
  });

  it("edição refaz a auditoria e a publicação chega às tabelas do app", async () => {
    const batch = await newBatch({ quantity: 1, provider: "ollama", authorModel: "falso-autor", auditorModel: "falso-auditor" });
    await runBatch(db(), batch.id, { llm: simulated, ...quiet });
    let [item] = await itemsOf(batch.id);

    // Mudar o enunciado exige nova resolução às cegas.
    const edited = { ...item.content!, stem: item.content!.stem.replace("sem valor médico", "sem nenhum valor médico") };
    expect((await store.editItem(db(), item.id, edited, null)).status).toBe("pendente");
    await expect(
      store.reviewItem(db(), item.id, { approve: true, reviewerId: null, note: "", acknowledgeAlerts: true, medicalReview: false }),
    ).rejects.toThrow(/worker/);
    await runBatch(db(), batch.id, { llm: simulated, ...quiet });
    [item] = await itemsOf(batch.id);
    expect(item.version).toBe(2);
    expect(["passou", "alerta"]).toContain(item.audit_status);

    await expect(store.publishItem(db(), item.id)).rejects.toThrow(/aprovado/);
    await store.reviewItem(db(), item.id, { approve: true, reviewerId: null, note: "conferido", acknowledgeAlerts: true, medicalReview: false });
    const questionId = await store.publishItem(db(), item.id);

    const { data: question } = await db().from("questions").select("status, stem, lot_id").eq("id", questionId).single();
    expect(question!.status).toBe("published");
    expect(question!.lot_id).toContain("fabrica-");
    const { data: explanation } = await db().from("explanations").select("theory, summary, tip, pearl, reasoning").eq("question_id", questionId).single();
    for (const value of Object.values(explanation!)) expect(value).toBeTruthy();
    const { count } = await db().from("question_sources").select("*", { count: "exact", head: true }).eq("question_id", questionId);
    expect(count).toBeGreaterThan(0);

    const exported = await store.exportItems(db(), { batchId: batch.id });
    expect(exported).toHaveLength(1);
    const found = await store.findItems(db(), { batchId: batch.id, search: "questão simulada" });
    expect(found.total).toBe(1);
  });
});

describe("controle de orçamento", () => {
  const paid = () => newBatch({ quantity: 2, provider: "openrouter", authorModel: "a/b", auditorModel: "c/d", budgetUsd: 1, paidAuthorized: true });
  const priced: Llm = async (request) => ({ ...(await simulated(request)), costUsd: 0.4 });

  it("recusa lote pago sem autorização", async () => {
    await expect(newBatch({ provider: "openrouter", authorModel: "a/b", budgetUsd: 5, paidAuthorized: false })).rejects.toThrow(/autorização/);
  });

  it("com os tetos globais zerados, nenhuma chamada paga acontece", async () => {
    await store.saveSettings(db(), { ...original, daily_limit_usd: 0, monthly_limit_usd: 0 });
    const batch = await paid();
    let touched = false;
    const status = await runBatch(db(), batch.id, {
      llm: async (r) => {
        touched = true;
        return priced(r);
      },
      ...quiet,
    });
    expect(status).toBe("pausado");
    expect(touched).toBe(false);
    expect((await store.getBatch(db(), batch.id))!.pause_reason).toMatch(/Teto diário/);
    expect((await itemsOf(batch.id)).every((i) => i.status === "pendente")).toBe(true);
  });

  it("pausa sozinho ao atingir o teto do lote e registra o custo real", async () => {
    await store.saveSettings(db(), { daily_limit_usd: 1000, monthly_limit_usd: 1000, price_input_usd: 1, price_output_usd: 100 });
    const batch = await paid();
    const status = await runBatch(db(), batch.id, { llm: priced, ...quiet });
    expect(status).toBe("pausado");
    expect((await store.getBatch(db(), batch.id))!.pause_reason).toMatch(/Teto do lote/);
    const spend = await store.getSpend(db(), batch.id);
    expect(spend.batch).toBeGreaterThan(0);
    expect(spend.batch).toBeLessThanOrEqual(1);
  });
});

describe("a fábrica é invisível para o navegador", () => {
  it("usuário logado não lê nem chama nada da fábrica", async () => {
    const user = await createUser();
    for (const table of ["factory_items", "factory_calls", "factory_units", "factory_bank", "factory_settings", "factory_batches"]) {
      const { data, error } = await user.client.from(table).select("*").limit(1);
      expect(data ?? [], table).toHaveLength(0);
      expect(error, table).not.toBeNull();
    }
    expect((await user.client.rpc("factory_spend", { p_batch: null })).error).not.toBeNull();
  });
});

describe("provas, fila de trabalhos e fechamento", () => {
  const targets = [`teste-job-${Date.now()}-a`, `teste-job-${Date.now()}-b`];

  afterAll(async () => {
    await db().from("factory_calls").delete().not("job_id", "is", null).eq("stage", "teste");
    await db().from("factory_jobs").delete().in("target_id", targets);
    await db().from("factory_exams").delete().eq("institution", "teste-fabrica");
  });

  it("reimportar o mesmo caderno cai no mesmo registro", async () => {
    const input = { boardId: "enare", year: 2022, institution: "teste-fabrica", booklet: "A" };
    const first = await store.findOrCreateExam(db(), input);
    expect(await store.findOrCreateExam(db(), input)).toBe(first);
  });

  it("não duplica trabalho em aberto e respeita a ordem das etapas", async () => {
    expect(await jobs.enqueue(db(), "comentar", targets)).toBe(2);
    expect(await jobs.enqueue(db(), "comentar", targets)).toBe(0);
    expect(await jobs.enqueue(db(), "classificar", [targets[0]])).toBe(1);
    const claimed = await jobs.claimJob(db(), targets);
    expect(claimed!.kind).toBe("classificar");
    expect(claimed!.status).toBe("rodando");
    await jobs.finishJob(db(), claimed!.id, "concluido");
  });

  it("recusa chamada paga com teto zerado", async () => {
    await store.saveSettings(db(), { ...original, daily_limit_usd: 0, monthly_limit_usd: 0 });
    const { data: job } = await db().from("factory_jobs").select("id").eq("target_id", targets[1]).single();
    const { data } = await db().rpc("factory_reserve_job", {
      p_job: job!.id, p_stage: "teste", p_provider: "openrouter", p_model: "x/y", p_cache_key: "k", p_prompt: "p", p_estimate: 0.01,
    });
    expect((data as { ok: boolean }).ok).toBe(false);
  });

  it("sem login de servidor, as tabelas novas ficam fechadas", async () => {
    const { client } = await createUser();
    for (const table of ["factory_exams", "factory_jobs", "factory_worker"]) {
      const { data, error } = await client.from(table).select("*").limit(1);
      expect(error !== null || data!.length === 0).toBe(true);
    }
  });
});

describe("aprofundamento de uma questão de referência", () => {
  const stem = `Paciente de 58 anos com hipertensão arterial procura a unidade para consulta de retorno (${Date.now()}). Qual é a conduta?`;
  let bankId = "";

  beforeAll(async () => {
    const { data } = await db()
      .from("factory_bank")
      .insert({ stem, options: ["Manter", "Trocar", "Suspender", "Encaminhar", "Internar"], correct_index: 1, board_id: "enare", stem_hash: `teste-${Date.now()}` })
      .select("id")
      .single();
    bankId = data!.id;
  });

  afterAll(async () => {
    const { data: jobRows } = await db().from("factory_jobs").select("id, result").eq("target_id", bankId);
    const derived = (jobRows ?? []).map((j: { result: { batch?: string } | null }) => j.result?.batch).filter(Boolean) as string[];
    for (const id of derived) {
      await db().from("factory_calls").delete().eq("batch_id", id);
      await db().from("factory_batches").delete().eq("id", id);
    }
    await db().from("factory_calls").delete().in("job_id", (jobRows ?? []).map((j: { id: string }) => j.id));
    await db().from("factory_jobs").delete().eq("target_id", bankId);
    await db().from("factory_bank").delete().eq("id", bankId);
  });

  it("sem conferente, classifica e comenta, mas o comentário fica esperando", async () => {
    await jobs.enqueue(db(), "classificar", [bankId]);
    await jobs.enqueue(db(), "comentar", [bankId], { derive: 1 });
    await runJobs(db(), { models: { draft: simulated, check: null }, targets: [bankId], log: () => {} });
    const row = await bankRow(db(), bankId);
    expect(row.area_id).toBeTruthy();
    expect(["auto", "duvida"]).toContain(row.class_status);
    expect(row.comment_status).toBe("rascunho");
    expect(row.comment!.distractors).toHaveLength(4);
    const { data } = await db().from("factory_jobs").select("status").eq("target_id", bankId).eq("kind", "comentar").single();
    expect(data!.status).toBe("aguardando_conferencia");
  });

  it("com conferente, confere, cria a unidade e o lote de derivadas", async () => {
    await jobs.retryJobs(db(), "aguardando_conferencia", [bankId]);
    const check: Llm = (request) =>
      request.stage === "resolucao_cega"
        ? Promise.resolve({ text: JSON.stringify({ answer_index: 1, confident: true, other_defensible: [], stem_problem: null }), inputTokens: 1, outputTokens: 1, costUsd: 0 })
        : simulated(request);
    await runJobs(db(), { models: { draft: simulated, check }, targets: [bankId], log: () => {} });
    const row = await bankRow(db(), bankId);
    expect(row.comment_status).toBe("conferido");
    expect(row.unit_id).toBeTruthy();
    const { data } = await db().from("factory_jobs").select("status, result").eq("target_id", bankId).eq("kind", "derivar").single();
    expect(data!.status).toBe("concluido");
  });

  it("conferente que discorda do gabarito marca divergência", async () => {
    await db().from("factory_bank").update({ comment_status: "rascunho", correct_index: 3 }).eq("id", bankId);
    await jobs.enqueue(db(), "comentar", [bankId]);
    const check: Llm = (request) =>
      request.stage === "resolucao_cega"
        ? Promise.resolve({ text: JSON.stringify({ answer_index: 0, confident: true, other_defensible: [], stem_problem: null }), inputTokens: 1, outputTokens: 1, costUsd: 0 })
        : simulated(request);
    await runJobs(db(), { models: { draft: simulated, check }, targets: [bankId], log: () => {} });
    expect((await bankRow(db(), bankId)).comment_status).toBe("divergente");
  });
});

describe("questão de 5 alternativas no app", () => {
  const ids: string[] = [];
  afterAll(async () => {
    await db().from("questions").delete().in("id", ids);
  });

  it("aceita responder a 5ª alternativa e conta na estatística", async () => {
    const [q] = await createQuestions(1, "clinica", { options: ["um", "dois", "três", "quatro", "cinco"], track_id: "residencia" });
    ids.push(q.id);
    const user = await createUser();
    await makePremium(user.id);
    await submitAnswer(user.id, { questionId: q.id, mode: "training", context: randomUUID(), selected: 4, confidence: "certeza" });
    const { data } = await db().from("item_stats").select("option_counts").eq("question_id", q.id).single();
    expect(data!.option_counts).toHaveLength(5);
    expect(data!.option_counts[4]).toBe(1);
  });

  it("recusa questão com 6 alternativas", async () => {
    await expect(createQuestions(1, "clinica", { options: ["1", "2", "3", "4", "5", "6"] })).rejects.toBeTruthy();
  });
});
