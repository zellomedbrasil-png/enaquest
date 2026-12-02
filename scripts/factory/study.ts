// Aprofundamento de uma questão de referência: classificar, comentar (e conferir), unidade de
// conhecimento e questões derivadas. O modelo local escreve; o pago, quando liberado, confere.
import { z } from "zod";
import { BlindAnswerSchema } from "../pipeline/schema";
import { guessArea, rankNodes, splitTheme, type CurriculumNode } from "../../src/lib/factory/curriculum";
import { enqueue, type Job } from "../../src/lib/factory/jobs";
import { createBatch, fetchAll, getSettings, listBoards, must, saveUnits, sourcesById, type Db, type Settings } from "../../src/lib/factory/store";
import { similarity, SIMILARITY_BLOCK, slugify } from "../../src/lib/factory/text";
import { AREA_IDS, AREA_NAMES, COMPETENCY_IDS, DIFFICULTIES, UnitSchema, type AreaId, type CompetencyId, type Difficulty, type Provider } from "../../src/lib/factory/types";
import { SummarySchema, TheorySchema, type Summary, type Theory } from "../../src/lib/study/content";
import { BudgetError, runCall } from "./pipeline";
import { PROVIDER_FUNCTIONS, ProviderDownError, type Llm, type LlmRequest } from "./providers";

export type BankRow = {
  id: string;
  board_id: string | null;
  year: number | null;
  number: number | null;
  area_id: AreaId | null;
  theme: string | null;
  stem: string;
  options: string[];
  correct_index: number | null;
  annulled: boolean;
  curriculum_id: string | null;
  specialty: string | null;
  subtopic: string | null;
  competency_id: CompetencyId | null;
  difficulty: Difficulty | null;
  class_status: "pendente" | "auto" | "duvida" | "conferida";
  comment: StoredComment | null;
  comment_status: "sem" | "rascunho" | "conferido" | "divergente" | "revisado" | "reprovado";
  unit_id: string | null;
};

export const BANK_COLUMNS =
  "id, board_id, year, number, area_id, theme, stem, options, correct_index, annulled, curriculum_id, specialty, subtopic, competency_id, difficulty, class_status, comment, comment_status, unit_id";

export type StoredComment = {
  quick: string;
  key_why: string;
  reasoning: string;
  distractors: { index: number; why: string }[];
  tip: string;
  pearl: string;
  competency_note: string;
  theory: Theory;
  summary: Summary;
  claims: { claim: string; source_id: string; locator: string }[];
  key_concern: string | null;
  model: string;
};

export type CommentCheck = {
  model: string;
  answered: string;
  key: string;
  agrees: boolean;
  errors: { field: string; problem: string; severity: "critico" | "menor" }[];
  dangerous_content: string | null;
  copied: boolean;
};

const LETTERS = "ABCDE";

/** Modelos usados na fila. `test` troca tudo pelo simulado (testes). */
export type Models = { draft: { provider: Provider; model: string; llm: Llm }; check: { provider: Provider; model: string; llm: Llm } | null };

export async function modelsFor(db: Db, job: Job, override?: { draft: Llm; check: Llm | null }): Promise<Models> {
  const settings = await getSettings(db);
  if (override || job.payload.provider === "simulado") {
    const draft = override?.draft ?? PROVIDER_FUNCTIONS.simulado;
    const check = override ? override.check : PROVIDER_FUNCTIONS.simulado;
    return { draft: { provider: "simulado", model: "simulado-autor", llm: draft }, check: check && { provider: "simulado", model: "simulado-auditor", llm: check } };
  }
  return {
    draft: { provider: "ollama", model: settings.draft_model, llm: PROVIDER_FUNCTIONS.ollama },
    check: canPay(settings) ? { provider: "openrouter", model: settings.check_model, llm: PROVIDER_FUNCTIONS.openrouter } : null,
  };
}

/** Só há conferência paga com modelo escolhido, tetos acima de zero e chave no terminal do worker. */
export function canPay(settings: Settings) {
  return Boolean(settings.check_model && settings.daily_limit_usd > 0 && settings.monthly_limit_usd > 0 && settings.job_limit_usd > 0 && process.env.OPENROUTER_API_KEY);
}

export const NO_CHECK_REASON = "Sem conferência paga: defina os tetos em Custos e a OPENROUTER_API_KEY no worker.";

async function call<T>(db: Db, job: Job, who: Models["draft"], request: Omit<LlmRequest, "model" | "schema">, schema: z.ZodType<T>) {
  return runCall({ db, llm: who.llm, provider: who.provider, jobId: job.id }, null, { ...request, model: who.model, schema }, schema);
}

export async function bankRow(db: Db, id: string): Promise<BankRow> {
  const row = await must<BankRow | null>(db.from("factory_bank").select(BANK_COLUMNS).eq("id", id).maybeSingle());
  if (!row) throw new Error("Questão de referência não encontrada.");
  return row;
}

const update = (db: Db, id: string, values: Record<string, unknown>) =>
  must(db.from("factory_bank").update({ ...values, updated_at: new Date().toISOString() }).eq("id", id));

const lettered = (options: string[]) => options.map((o, i) => `${LETTERS[i]}. ${o}`).join("\n");
const curriculum = (db: Db) =>
  fetchAll<CurriculumNode>((a, b) => db.from("factory_curriculum").select("*").order("id").range(a, b));

// ---------- 1. Classificar ----------

const ClassificationSchema = z.object({
  area_id: z.enum(AREA_IDS),
  curriculum_id: z.string(),
  subtopic: z.string().nullable(),
  competency_id: z.enum(COMPETENCY_IDS),
  difficulty: z.enum(DIFFICULTIES),
  confidence: z.number(),
});

export async function classify(db: Db, job: Job, models: Models) {
  const row = await bankRow(db, job.target_id);
  if (row.class_status === "conferida") return { status: "concluido" as const, note: "Classificação já conferida por você." };
  const nodes = await curriculum(db);
  const candidates = rankNodes(`${row.stem} ${row.options.join(" ")}`, nodes);
  // O esquema trava a escolha nos candidatos: o modelo local não inventa assunto.
  const schema = ClassificationSchema.extend({ curriculum_id: z.enum(["nenhum", ...candidates.map((n) => n.id)]) });
  const request = {
    stage: "classificacao" as const,
    system:
      "Você classifica questões de prova médica brasileira. Escolha a área, o assunto da lista (curriculum_id) ou 'nenhum' se nenhum servir, o subassunto em poucas palavras, a competência cobrada, a dificuldade e sua confiança de 0 a 1.\n" +
      "Competências: hipotese (diagnóstico), propedeutica (próximo exame), terapeutica, urgencia, decisao (conduta no contexto), sus (epidemiologia e sistema), etica.",
    prompt: `Assuntos possíveis (id | área | assunto):\n${candidates.map((n) => `- ${n.id} | ${n.area_id} | ${n.topic}${n.subtopic ? `: ${n.subtopic}` : ""}`).join("\n")}\n\n<questao>\n${row.stem}\n\n${lettered(row.options)}\n</questao>`,
    temperature: 0,
    maxTokens: 600,
  };
  const draft = await call(db, job, models.draft, request, schema);
  if (!draft.value) return { status: "erro" as const, note: draft.reason };

  let chosen = draft.value;
  let model = models.draft.model;
  const node = (id: string) => nodes.find((n) => n.id === id) ?? null;
  let doubt = chosen.confidence < 0.7 || chosen.curriculum_id === "nenhum" || (node(chosen.curriculum_id)?.area_id ?? chosen.area_id) !== chosen.area_id;
  let checkedBy: string | null = null;
  if (doubt || chosen.area_id !== guessArea(row.stem)) {
    // Classificação não é perigosa: sem conferência paga, fica marcada para você olhar.
    if (models.check) {
      try {
        const second = await call(db, job, models.check, request, schema);
        if (second.value) {
          checkedBy = models.check.model;
          doubt = second.value.area_id !== chosen.area_id || second.value.curriculum_id === "nenhum";
          chosen = second.value;
          model = models.check.model;
        }
      } catch (error) {
        if (!(error instanceof BudgetError || error instanceof ProviderDownError)) throw error;
        doubt = true;
      }
    } else doubt = true;
  }

  const found = node(chosen.curriculum_id);
  const area = (found?.area_id ?? chosen.area_id) as AreaId;
  await update(db, row.id, {
    area_id: area,
    curriculum_id: found?.id ?? null,
    theme: found ? (found.subtopic ? `${found.topic}: ${found.subtopic}` : found.topic) : (chosen.subtopic ?? null),
    specialty: found?.specialty ?? AREA_NAMES[area],
    subtopic: chosen.subtopic ?? found?.subtopic ?? null,
    competency_id: chosen.competency_id,
    difficulty: chosen.difficulty,
    classification: { confidence: chosen.confidence, model, checked_by: checkedBy, draft: draft.value },
    class_status: doubt ? "duvida" : "auto",
  });
  return { status: "concluido" as const, result: { area, curriculum_id: found?.id ?? null, doubt } };
}

// ---------- 2. Comentar e conferir ----------

const CommentCoreSchema = z.object({
  quick: z.string(),
  key_why: z.string(),
  steps: z.array(z.string()),
  distractors: z.array(z.object({ index: z.number().int(), why: z.string() })),
  tip: z.string(),
  pearl: z.string(),
  competency_note: z.string(),
  claims: z.array(z.object({ claim: z.string(), source_id: z.string(), locator: z.string() })),
  key_concern: z.string().nullable(),
});

const StudySchema = z.object({
  theory: z.object({
    title: z.string(),
    intro: z.string(),
    sections: z.array(z.object({ heading: z.string(), body: z.string().optional(), items: z.array(z.string()).optional() })),
    alert: z.string().optional(),
  }),
  summary: z.object({ title: z.string(), points: z.array(z.object({ label: z.string(), text: z.string(), sub: z.array(z.string()).optional() })) }),
});

const ReviewSchema = z.object({
  errors: z.array(z.object({ field: z.string(), problem: z.string(), severity: z.enum(["critico", "menor"]) })),
  dangerous_content: z.string().nullable(),
});

const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

/** O modelo pequeno passa dos limites: apara em vez de perder a chamada. */
function fitStudy(raw: z.infer<typeof StudySchema>): { theory: Theory; summary: Summary } {
  return {
    theory: TheorySchema.parse({
      title: clip(raw.theory.title, 90),
      intro: clip(raw.theory.intro, 600),
      sections: raw.theory.sections.slice(0, 5).map((s) => ({
        heading: clip(s.heading, 80),
        body: s.body ? clip(s.body, 700) : undefined,
        items: s.items?.filter((i) => i.length >= 3).slice(0, 8).map((i) => clip(i, 300)),
      })),
      alert: raw.theory.alert ? clip(raw.theory.alert, 400) : undefined,
    }),
    summary: SummarySchema.parse({
      title: clip(raw.summary.title, 90),
      points: raw.summary.points.slice(0, 8).map((p) => ({
        label: clip(p.label, 50),
        text: clip(p.text, 300),
        sub: p.sub?.filter((i) => i.length >= 3).slice(0, 5).map((i) => clip(i, 200)),
      })),
    }),
  };
}

/** Trechos do material privado sobre o assunto: só apoiam o modelo, nunca são mostrados nem copiados. */
async function supportMaterial(db: Db, row: BankRow): Promise<string[]> {
  const node = row.curriculum_id
    ? await must<{ topic: string; subtopic: string | null } | null>(db.from("factory_curriculum").select("topic, subtopic").eq("id", row.curriculum_id).maybeSingle())
    : null;
  if (!node) return [];
  const theme = node.subtopic ? `${node.topic}: ${node.subtopic}` : node.topic;
  const chunks = await must<{ texto: string }[]>(db.from("material_chunks").select("texto").eq("tema", theme).eq("tipo", "teoria").limit(2));
  return chunks.map((c) => c.texto.slice(0, 1500));
}

async function sourcesFor(db: Db, row: BankRow) {
  if (!row.curriculum_id) return [];
  const node = await must<{ source_ids: string[] } | null>(db.from("factory_curriculum").select("source_ids").eq("id", row.curriculum_id).maybeSingle());
  const ids = new Set(node?.source_ids ?? []);
  return (await sourcesById(db)).filter((s) => ids.has(s.id));
}

export async function comment(db: Db, job: Job, models: Models) {
  const row = await bankRow(db, job.target_id);
  if (row.annulled) return { status: "concluido" as const, note: "Questão anulada: sem comentário." };
  if (row.correct_index === null) return { status: "erro" as const, note: "Sem gabarito: informe o gabarito na questão e tente de novo." };
  if (row.comment_status === "revisado") return { status: "concluido" as const, note: "Comentário já revisado por você." };

  const key = LETTERS[row.correct_index];
  const material = await supportMaterial(db, row);
  let stored = row.comment_status === "rascunho" ? row.comment : null;

  if (!stored) {
    const sources = await sourcesFor(db, row);
    const unit = row.unit_id
      ? await must<{ theory: unknown; summary: unknown } | null>(db.from("factory_units").select("theory, summary").eq("id", row.unit_id).maybeSingle())
      : null;
    const question = `${row.stem}\n\n${lettered(row.options)}\nGabarito oficial: ${key}`;
    const support = [
      material.length ? `<apoio>\n${material.join("\n---\n")}\n</apoio>` : "",
      unit ? `<unidade>\n${JSON.stringify(unit)}\n</unidade>` : "",
      sources.length ? `Fontes que você pode citar em claims:\n${sources.map((s) => `* ${s.id}: ${s.title} (${s.publisher}, ${s.year})`).join("\n")}` : "Não há fontes cadastradas: devolva claims vazio.",
    ]
      .filter(Boolean)
      .join("\n\n");
    const rules =
      "Você é médico e comenta questões de residência para estudantes brasileiros. Português do Brasil, sem markdown. Diretrizes brasileiras vigentes. " +
      "Escreva com suas palavras, sem copiar o apoio. Nunca cite alternativas pela letra ou posição. Não invente dose, número ou fonte.";

    const core = await call(
      db,
      job,
      models.draft,
      {
        stage: "comentario",
        system: `${rules}\nquick: resposta e motivo em até 40 palavras. key_why: por que a correta é correta (30 a 70 palavras). steps: 3 a 5 passos de raciocínio. distractors: uma entrada para cada alternativa errada, índice começando em 0. tip: macete em uma frase. pearl: armadilha em uma frase. competency_note: o que a questão avalia. claims: só com source_id da lista. key_concern: preencha se o gabarito parece errado ou desatualizado, senão null.`,
        prompt: `${question}\n\n${support}`,
        temperature: 0.3,
        maxTokens: 2500,
      },
      CommentCoreSchema,
    );
    if (!core.value) return { status: "erro" as const, note: core.reason };

    const study = await call(
      db,
      job,
      models.draft,
      {
        stage: "estudo",
        system: `${rules}\nEscreva a revisão do tema (theory: título curto, abertura de 2 a 3 frases, 2 a 4 seções) e o resumo (summary: 4 a 7 pontos).`,
        prompt: `${question}\n\nResposta comentada: ${core.value.key_why}\n\n${support}`,
        temperature: 0.3,
        maxTokens: 2500,
      },
      StudySchema,
    );
    if (!study.value) return { status: "erro" as const, note: study.reason };

    const known = new Set(sources.map((s) => s.id));
    stored = {
      quick: core.value.quick.trim(),
      key_why: core.value.key_why.trim(),
      reasoning: core.value.steps.map((s) => s.trim()).filter(Boolean).join("\n"),
      distractors: core.value.distractors.filter((d) => d.index !== row.correct_index && d.index >= 0 && d.index < row.options.length),
      tip: core.value.tip.trim(),
      pearl: core.value.pearl.trim(),
      competency_note: core.value.competency_note.trim(),
      claims: core.value.claims.filter((c) => known.has(c.source_id)),
      key_concern: core.value.key_concern,
      model: models.draft.model,
      ...fitStudy(study.value),
    };
    await update(db, row.id, { comment: stored, comment_status: "rascunho", comment_check: null });
  }

  if (!models.check) return { status: "aguardando_conferencia" as const, note: NO_CHECK_REASON };
  let check: CommentCheck;
  try {
    const blind = await call(
      db,
      job,
      models.check,
      {
        stage: "resolucao_cega",
        system: "Você é um médico experiente respondendo a uma prova brasileira. answer_index começa em 0 (A=0). other_defensible fica vazio, salvo se outra alternativa for tão correta que a questão seria anulada.",
        prompt: `${row.stem}\n\n${lettered(row.options)}`,
        temperature: 0,
        maxTokens: 800,
      },
      BlindAnswerSchema,
    );
    const review = await call(
      db,
      job,
      models.check,
      {
        stage: "revisao",
        system: "Você revisa comentários médicos para estudantes, pelas diretrizes brasileiras vigentes. Aponte dose, número, critério ou conduta errada ou desatualizada, indicando o campo. 'critico' é o que ensinaria errado. dangerous_content: o que causaria dano se seguido, ou null.",
        prompt: `${row.stem}\n\n${lettered(row.options)}\nGabarito oficial: ${key}\n\n<comentario>\n${JSON.stringify({ ...stored, model: undefined })}\n</comentario>`,
        temperature: 0,
        maxTokens: 1500,
      },
      ReviewSchema,
    );
    if (!blind.value || !review.value) return { status: "erro" as const, note: "O conferente respondeu fora do formato." };
    const written = [stored.theory.intro, ...stored.theory.sections.map((s) => s.body ?? ""), stored.key_why].join(" ");
    check = {
      model: models.check.model,
      answered: LETTERS[blind.value.answer_index] ?? "?",
      key,
      agrees: blind.value.answer_index === row.correct_index,
      errors: review.value.errors,
      dangerous_content: review.value.dangerous_content,
      copied: material.some((m) => similarity(written, m) >= SIMILARITY_BLOCK),
    };
  } catch (error) {
    if (error instanceof BudgetError || error instanceof ProviderDownError) return { status: "aguardando_conferencia" as const, note: error.message };
    throw error;
  }

  const diverges = !check.agrees || check.copied || Boolean(check.dangerous_content) || check.errors.some((e) => e.severity === "critico") || Boolean(stored.key_concern);
  await update(db, row.id, { comment_check: check, comment_status: diverges ? "divergente" : "conferido" });
  if (!diverges) await followUp(db, row.id, job.payload);
  return { status: "concluido" as const, result: { diverges } };
}

/** Depois do comentário aceito: unidade de conhecimento e, se pedido, derivadas. */
export async function followUp(db: Db, bankId: string, payload: Record<string, unknown>) {
  await enqueue(db, "unidade", [bankId], payload);
  if (Number(payload.derive) > 0) await enqueue(db, "derivar", [bankId], payload);
}

// ---------- 3. Unidade de conhecimento ----------

export async function unit(db: Db, job: Job) {
  const row = await bankRow(db, job.target_id);
  if (!row.comment || !row.area_id) return { status: "erro" as const, note: "Falta classificação ou comentário." };
  const title = row.theme ?? row.comment.theory.title;
  const id = row.curriculum_id ?? `${row.area_id}-${slugify(title, 60)}`;
  const existing = await must<Record<string, unknown> | null>(db.from("factory_units").select("*").eq("id", id).maybeSingle());
  if (existing) {
    await update(db, row.id, { unit_id: id });
    // Unidade feita por gente ou já conferida não muda sozinha: o comentário fica como proposta.
    if (existing.reviewed || existing.origin !== "ia") return { status: "concluido" as const, note: "Unidade existente mantida.", result: { unit: id, kept: true } };
  }

  const merge = (old: unknown, extra: string[], max: number) => [...new Set([...((old as string[]) ?? []), ...extra.filter((t) => t.split(" ").length >= 4)])].slice(-max);
  const claims = row.comment.claims;
  const refs = [...new Map([...((existing?.refs as typeof claims) ?? []), ...claims].map((c) => [`${c.source_id}|${c.claim}`, c])).values()].slice(-20);
  const next = UnitSchema.parse({
    id,
    curriculum_id: row.curriculum_id,
    area_id: row.area_id,
    specialty: row.specialty ?? AREA_NAMES[row.area_id],
    title: existing?.title ?? splitTheme(title).topic + (row.subtopic ? `: ${row.subtopic}` : ""),
    theory: existing?.theory ?? row.comment.theory,
    summary: existing?.summary ?? row.comment.summary,
    frequent_errors: merge(existing?.frequent_errors, [row.comment.pearl, ...row.comment.distractors.map((d) => d.why)], 12),
    exam_tips: merge(existing?.exam_tips, [row.comment.tip], 8),
    refs,
    competencies: [...new Set([...((existing?.competencies as string[]) ?? []), row.competency_id].filter(Boolean))],
    origin: "ia",
  });
  await saveUnits(db, [next]);
  await update(db, row.id, { unit_id: id });
  return { status: "concluido" as const, result: { unit: id, kept: false } };
}

// ---------- 4. Questões derivadas ----------

export async function derive(db: Db, job: Job, models: Models) {
  const row = await bankRow(db, job.target_id);
  if (!row.unit_id) return { status: "erro" as const, note: "Falta a unidade de conhecimento deste assunto." };
  if (!models.check) return { status: "aguardando_conferencia" as const, note: NO_CHECK_REASON };
  const quantity = Math.min(Math.max(Number(job.payload.derive) || 3, 1), 20);
  const settings = await getSettings(db);
  const boards = await listBoards(db);
  const board = boards.find((b) => b.id === row.board_id) ?? boards.find((b) => b.id === "enamed")!;
  const found = await must<{ area_id: AreaId; title: string } | null>(db.from("factory_units").select("area_id, title").eq("id", row.unit_id).maybeSingle());
  if (!found) return { status: "erro" as const, note: "Unidade não encontrada." };
  const paid = models.check.provider === "openrouter";
  const batch = await createBatch(db, {
    name: `Derivadas: ${found.title}`.slice(0, 120),
    boardId: board.id,
    areas: [found.area_id],
    quantity,
    provider: models.draft.provider,
    authorModel: models.draft.model,
    auditorModel: models.check.model,
    auditorProvider: models.check.provider,
    budgetUsd: paid ? settings.job_limit_usd * quantity : 0,
    paidAuthorized: paid,
    unitIds: [row.unit_id],
  });
  return { status: "concluido" as const, result: { batch: batch.id, quantity } };
}
