// Acesso ao banco da fábrica. Recebe o cliente (service role), para servir o painel e os comandos.
import type { SupabaseClient } from "@supabase/supabase-js";
import { importLot } from "../../../scripts/content/import";
import type { Source } from "../../../scripts/pipeline/schema";
import { analyzeStyle, recalibrate, type CalibrationRow } from "./boards";
import { guessArea, type CurriculumNode } from "./curriculum";
import { overallStatus, similarityAudit, structureAudit, type Audit } from "./audit";
import { toLot, type ExportableItem } from "./export";
import type { IngestFormat, IngestResult } from "./ingest";
import { planBatch, type PlannerUnit } from "./planner";
import {
  FactoryQuestionSchema,
  UnitSchema,
  type AreaId,
  type Board,
  type FactoryQuestion,
  type KnowledgeUnit,
  type Plan,
  type Provider,
} from "./types";
import { sha256, slugify, stemHash, type CorpusEntry } from "./text";

export type Db = SupabaseClient;

export class FactoryError extends Error {}

type Result = { data: unknown; error: { message: string } | null };

export async function must<T = unknown>(query: PromiseLike<Result>): Promise<T> {
  const { data, error } = await query;
  if (error) throw new FactoryError(error.message);
  return data as T;
}

/** O PostgREST corta em 1000 linhas: busca em páginas. */
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<Result>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const rows = (await must<T[]>(page(from, from + 999))) ?? [];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

export type Batch = {
  id: string;
  name: string;
  board_id: string;
  area_ids: AreaId[];
  quantity: number;
  provider: Provider;
  author_model: string;
  auditor_model: string;
  auditor_provider: Provider | null;
  budget_usd: number;
  paid_authorized: boolean;
  status: "fila" | "rodando" | "pausado" | "concluido" | "cancelado";
  pause_reason: string | null;
  created_at: string;
  finished_at: string | null;
};

export type ItemStatus = "pendente" | "gerando" | "rascunho" | "reprovado" | "aprovado" | "publicado" | "erro";

export type Item = {
  id: string;
  batch_id: string;
  position: number;
  slug: string;
  plan: Plan;
  unit_id: string | null;
  status: ItemStatus;
  audit_status: "pendente" | "passou" | "alerta" | "bloqueado";
  content: FactoryQuestion | null;
  version: number;
  estimated_cost: number;
  real_cost: number;
  attempts: number;
  error: string | null;
  review_note: string | null;
  medical_review: boolean;
  reviewer_id: string | null;
  published_question_id: string | null;
  updated_at: string;
};

export const ITEM_COLUMNS =
  "id, batch_id, position, slug, plan, unit_id, status, audit_status, content, version, estimated_cost, real_cost, attempts, error, review_note, medical_review, reviewer_id, published_question_id, updated_at";

export type Settings = {
  daily_limit_usd: number;
  monthly_limit_usd: number;
  price_input_usd: number;
  price_output_usd: number;
  draft_model: string;
  check_model: string;
  job_limit_usd: number;
};

// ---------- Cadastros ----------

export async function seedReference(
  db: Db,
  data: { boards: Board[]; curriculum: CurriculumNode[]; units: KnowledgeUnit[]; sources: Source[] },
) {
  if (data.sources.length) await must(db.from("sources").upsert(data.sources, { onConflict: "id", ignoreDuplicates: true }));
  const existing = await fetchAll<{ id: string }>((a, b) => db.from("factory_boards").select("id").range(a, b));
  const known = new Set(existing.map((b) => b.id));
  // Perfil editado pelo usuário não é sobrescrito por uma nova semeadura.
  const boards = data.boards.filter((b) => !known.has(b.id));
  if (boards.length) await must(db.from("factory_boards").insert(boards));
  if (data.curriculum.length) await must(db.from("factory_curriculum").upsert(data.curriculum));
  const units = await saveUnits(db, data.units);
  return { boards: boards.length, curriculum: data.curriculum.length, units };
}

/** Grava unidades novas ou alteradas. Unidade revisada por gente não é sobrescrita pela semeadura. */
export async function saveUnits(db: Db, units: KnowledgeUnit[], { overwriteReviewed = false } = {}) {
  const current = await fetchAll<{ id: string; content_hash: string; version: number; reviewed: boolean }>((a, b) =>
    db.from("factory_units").select("id, content_hash, version, reviewed").range(a, b),
  );
  const byId = new Map(current.map((u) => [u.id, u]));
  const rows = [];
  for (const unit of units) {
    const parsed = UnitSchema.parse(unit);
    const hash = sha256(JSON.stringify(parsed));
    const old = byId.get(parsed.id);
    if (old && (old.content_hash === hash || (old.reviewed && !overwriteReviewed))) continue;
    rows.push({
      ...parsed,
      content_hash: hash,
      version: old ? old.version + 1 : 1,
      reviewed: false,
      updated_at: new Date().toISOString(),
    });
  }
  if (rows.length) await must(db.from("factory_units").upsert(rows));
  return rows.length;
}

export const listUnits = (db: Db) =>
  fetchAll<PlannerUnit & { reviewed: boolean; version: number }>((a, b) => db.from("factory_units").select("*").order("id").range(a, b));

export async function listBoards(db: Db) {
  return must<Board[]>(db.from("factory_boards").select("id, name, options_count, basis, profile, stats, custom").order("name"));
}

export async function saveBoard(db: Db, board: Board) {
  await must(db.from("factory_boards").upsert({ ...board, updated_at: new Date().toISOString() }));
}

export async function sourcesById(db: Db): Promise<Source[]> {
  return fetchAll<Source>((a, b) => db.from("sources").select("id, title, publisher, year, url, checked_on").range(a, b));
}

// ---------- Ingestão ----------

/** De onde veio a questão de referência. "acervo" é o conteúdo do próprio projeto. */
export type SourceKind = "prova" | "colada" | "apostila" | "acervo";

export type ExamInput = { boardId: string; year: number | null; institution?: string; edition?: string; booklet?: string; notes?: string };

/** Um caderno por banca, ano, instituição, edição e caderno: reimportar cai no mesmo registro. */
export async function findOrCreateExam(db: Db, input: ExamInput): Promise<string> {
  const row = {
    board_id: input.boardId,
    year: input.year,
    institution: input.institution?.trim() ?? "",
    edition: input.edition?.trim() ?? "",
    booklet: input.booklet?.trim() ?? "",
  };
  let query = db.from("factory_exams").select("id").eq("board_id", row.board_id).eq("institution", row.institution).eq("edition", row.edition).eq("booklet", row.booklet);
  query = row.year === null ? query.is("year", null) : query.eq("year", row.year);
  const found = await must<{ id: string }[]>(query.limit(1));
  if (found.length) return found[0].id;
  const created = await must<{ id: string }>(db.from("factory_exams").insert({ ...row, notes: input.notes ?? "" }).select("id").single());
  return created.id;
}

export async function saveImport(
  db: Db,
  input: { filename: string; format: IngestFormat; hash: string; original: string | null; originalPath: string | null; boardId: string | null; result: IngestResult; sourceKind?: SourceKind; examId?: string | null },
) {
  const { result } = input;
  const row = await must<{ id: string }>(
    db
      .from("factory_imports")
      .insert({
        filename: input.filename,
        format: input.format,
        sha256: input.hash,
        original: input.original,
        original_path: input.originalPath,
        board_id: input.boardId,
        exam_id: input.examId ?? null,
        errors: result.errors.slice(0, 500),
      })
      .select("id")
      .single(),
  );

  // Deduplicação pelo enunciado normalizado: o que já está no banco não entra de novo.
  const records = result.questions.map((q) => ({
    import_id: row.id,
    exam_id: input.examId ?? null,
    source_kind: input.sourceKind ?? "prova",
    board_id: input.boardId,
    year: q.year,
    number: q.number,
    area_id: q.area_id,
    theme: q.theme,
    stem: q.stem,
    options: q.options,
    correct_index: q.correct_index,
    stem_hash: q.stem_hash,
  }));
  let imported = 0;
  for (let i = 0; i < records.length; i += 500) {
    const inserted = await must<{ id: string }[]>(
      db.from("factory_bank").upsert(records.slice(i, i + 500), { onConflict: "stem_hash", ignoreDuplicates: true }).select("id"),
    );
    imported += inserted.length;
  }
  const duplicates = result.duplicates + (records.length - imported);
  await must(db.from("factory_imports").update({ imported, duplicates }).eq("id", row.id));
  if (input.boardId) await refreshBoardStats(db, input.boardId);
  return { id: row.id, imported, duplicates, errors: result.errors.length };
}

/** Questão lida, aguardando conferência. */
export type DraftQuestion = {
  number: number | null;
  stem: string;
  options: string[];
  correct_index: number | null;
  annulled: boolean;
  warnings: string[];
};

export type ImportRecord = {
  id: string;
  filename: string;
  format: IngestFormat;
  status: "extraindo" | "revisar" | "confirmado" | "descartado" | "erro";
  source_kind: SourceKind;
  board_id: string | null;
  exam_id: string | null;
  parsed: DraftQuestion[] | null;
  errors: { at: string; message: string }[];
  storage_path: string | null;
  key_text: string | null;
  imported: number;
  duplicates: number;
  created_at: string;
};

export const IMPORT_COLUMNS =
  "id, filename, format, status, source_kind, board_id, exam_id, parsed, errors, storage_path, key_text, imported, duplicates, created_at";

export const getImport = (db: Db, id: string) => must<ImportRecord | null>(db.from("factory_imports").select(IMPORT_COLUMNS).eq("id", id).maybeSingle());

export async function createDraftImport(
  db: Db,
  input: {
    filename: string;
    format: IngestFormat;
    hash: string;
    boardId: string | null;
    examId: string | null;
    sourceKind: SourceKind;
    status: "extraindo" | "revisar";
    parsed?: DraftQuestion[];
    errors?: { at: string; message: string }[];
    original?: string | null;
    storagePath?: string | null;
    keyText?: string | null;
  },
): Promise<string> {
  const row = await must<{ id: string }>(
    db
      .from("factory_imports")
      .insert({
        filename: input.filename,
        format: input.format,
        sha256: input.hash,
        board_id: input.boardId,
        exam_id: input.examId,
        source_kind: input.sourceKind,
        status: input.status,
        parsed: input.parsed ?? null,
        errors: (input.errors ?? []).slice(0, 500),
        original: input.original ?? null,
        storage_path: input.storagePath ?? null,
        key_text: input.keyText ?? null,
      })
      .select("id")
      .single(),
  );
  return row.id;
}

/** Quais enunciados já existem no banco de referência. */
export async function knownStems(db: Db, hashes: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < hashes.length; i += 200) {
    const rows = await must<{ stem_hash: string }[]>(db.from("factory_bank").select("stem_hash").in("stem_hash", hashes.slice(i, i + 200)));
    for (const row of rows) found.add(row.stem_hash);
  }
  return found;
}

/** Grava no banco as questões conferidas. Devolve os ids novos, para entrarem na fila de aprofundamento. */
export async function confirmImport(db: Db, importId: string, questions: DraftQuestion[]) {
  const source = await getImport(db, importId);
  if (!source) throw new FactoryError("Importação não encontrada.");
  if (source.status !== "revisar") throw new FactoryError("Esta importação não está aguardando conferência.");
  if (!questions.length) throw new FactoryError("Marque pelo menos uma questão.");
  for (const q of questions) {
    const label = q.number ? `Questão ${q.number}` : "Questão colada";
    if (q.stem.trim().split(/\s+/).length < 5) throw new FactoryError(`${label}: enunciado curto demais.`);
    if (q.options.length < 4 || q.options.length > 5) throw new FactoryError(`${label}: são 4 ou 5 alternativas.`);
    if (q.correct_index !== null && (q.correct_index < 0 || q.correct_index >= q.options.length)) throw new FactoryError(`${label}: gabarito fora das alternativas.`);
  }

  const exam = source.exam_id ? await must<{ year: number | null; options_count: number | null }>(db.from("factory_exams").select("year, options_count").eq("id", source.exam_id).single()) : null;
  const records = questions.map((q) => ({
    import_id: source.id,
    exam_id: source.exam_id,
    board_id: source.board_id,
    source_kind: source.source_kind,
    year: exam?.year ?? null,
    number: q.number,
    area_id: guessArea(q.stem),
    stem: q.stem.trim(),
    options: q.options.map((o) => o.trim()),
    correct_index: q.annulled ? null : q.correct_index,
    annulled: q.annulled,
    stem_hash: stemHash(q.stem),
  }));
  const unique = [...new Map(records.map((r) => [r.stem_hash, r])).values()];
  const inserted: { id: string }[] = [];
  for (let i = 0; i < unique.length; i += 500) {
    inserted.push(
      ...(await must<{ id: string }[]>(db.from("factory_bank").upsert(unique.slice(i, i + 500), { onConflict: "stem_hash", ignoreDuplicates: true }).select("id"))),
    );
  }
  const duplicates = records.length - inserted.length;
  await must(db.from("factory_imports").update({ status: "confirmado", imported: inserted.length, duplicates, parsed: null }).eq("id", importId));
  // O formato da prova é o que a maioria das questões mostra.
  if (exam && !exam.options_count) {
    const five = unique.filter((r) => r.options.length === 5).length;
    await must(db.from("factory_exams").update({ options_count: five > unique.length / 2 ? 5 : 4 }).eq("id", source.exam_id!));
  }
  if (source.board_id) await refreshBoardStats(db, source.board_id);
  return { ids: inserted.map((r) => r.id), imported: inserted.length, duplicates };
}

/** Recalcula o perfil da banca com o que há no banco. Anuladas contam: também mostram o que a banca cobra. */
export async function recalibrateBoard(db: Db, boardId: string) {
  const board = (await listBoards(db)).find((b) => b.id === boardId);
  if (!board) throw new FactoryError("Banca não encontrada.");
  const rows = await fetchAll<CalibrationRow>((a, b) =>
    db.from("factory_bank").select("stem, options, area_id, difficulty, curriculum_id, class_status").eq("board_id", boardId).order("id").range(a, b),
  );
  if (!rows.length) throw new FactoryError("Ainda não há questões importadas desta banca.");
  const nodes = await fetchAll<{ id: string; topic: string; subtopic: string | null }>((a, b) =>
    db.from("factory_curriculum").select("id, topic, subtopic").order("id").range(a, b),
  );
  const names = new Map(nodes.map((n) => [n.id, n.subtopic ? `${n.topic}: ${n.subtopic}` : n.topic]));
  const next = recalibrate(board, rows, names);
  await saveBoard(db, next);
  return { before: board, after: next, questions: rows.length };
}

export async function refreshBoardStats(db: Db, boardId: string) {
  const rows = await fetchAll<{ stem: string; area_id: AreaId | null }>((a, b) =>
    db.from("factory_bank").select("stem, area_id").eq("board_id", boardId).range(a, b),
  );
  const stats = rows.length ? analyzeStyle(rows) : null;
  await must(db.from("factory_boards").update({ stats }).eq("id", boardId));
  return stats;
}

// ---------- Lotes ----------

export type NewBatch = {
  name: string;
  boardId: string;
  areas: AreaId[];
  quantity: number;
  provider: Provider;
  authorModel: string;
  auditorModel: string;
  budgetUsd: number;
  paidAuthorized: boolean;
  createdBy?: string | null;
  /** Provedor do auditor quando é diferente do autor (ex.: autor local, conferência paga). */
  auditorProvider?: Provider | null;
  /** Só estas unidades (questões derivadas de um assunto). */
  unitIds?: string[];
};

export async function createBatch(db: Db, input: NewBatch): Promise<Batch> {
  if (!input.areas.length) throw new FactoryError("Escolha pelo menos uma área.");
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 500) throw new FactoryError("Quantidade entre 1 e 500.");
  const paid = input.provider === "openrouter" || input.auditorProvider === "openrouter";
  if (paid && (!input.paidAuthorized || input.budgetUsd <= 0)) {
    throw new FactoryError("Lote pago precisa de autorização explícita e de um teto maior que zero.");
  }
  const boards = await listBoards(db);
  const board = boards.find((b) => b.id === input.boardId);
  if (!board) throw new FactoryError("Banca não encontrada.");

  const all = await listUnits(db);
  const units = input.unitIds ? all.filter((u) => input.unitIds!.includes(u.id)) : all;
  const risks = await fetchAll<{ id: string; risk: "normal" | "alto" }>((a, b) => db.from("factory_curriculum").select("id, risk").range(a, b));
  const riskOf = new Map(risks.map((r) => [r.id, r.risk]));
  const used = await fetchAll<{ unit_id: string | null }>((a, b) =>
    db.from("factory_items").select("unit_id").not("status", "in", "(reprovado,erro)").range(a, b),
  );
  const usage: Record<string, number> = {};
  for (const row of used) if (row.unit_id) usage[row.unit_id] = (usage[row.unit_id] ?? 0) + 1;

  const seed = `${input.name}:${Date.now()}`;
  let plans: Plan[];
  try {
    plans = planBatch({
      board,
      areas: input.areas,
      quantity: input.quantity,
      units: units.map((u) => ({ ...u, risk: (u.curriculum_id && riskOf.get(u.curriculum_id)) || "normal" })),
      usage,
      seed,
    });
  } catch (error) {
    throw new FactoryError((error as Error).message);
  }

  const batch = await must<Batch>(
    db
      .from("factory_batches")
      .insert({
        name: input.name,
        board_id: board.id,
        area_ids: input.areas,
        quantity: input.quantity,
        provider: input.provider,
        author_model: input.authorModel,
        auditor_model: input.auditorModel,
        auditor_provider: input.auditorProvider ?? null,
        budget_usd: paid ? input.budgetUsd : 0,
        paid_authorized: paid && input.paidAuthorized,
        created_by: input.createdBy ?? null,
      })
      .select("*")
      .single(),
  );
  const short = batch.id.slice(0, 8);
  await must(
    db.from("factory_items").insert(
      plans.map((plan, i) => ({
        batch_id: batch.id,
        position: i + 1,
        slug: `fab-${plan.area_id}-${slugify(plan.theme, 30)}-${short}-${String(i + 1).padStart(3, "0")}`,
        plan,
        unit_id: plan.unit_id,
      })),
    ),
  );
  return batch;
}

export const getBatch = (db: Db, id: string) => must<Batch | null>(db.from("factory_batches").select("*").eq("id", id).maybeSingle());

export async function setBatchStatus(db: Db, id: string, status: Batch["status"], reason: string | null = null) {
  await must(
    db
      .from("factory_batches")
      .update({ status, pause_reason: reason, finished_at: status === "concluido" || status === "cancelado" ? new Date().toISOString() : null })
      .eq("id", id),
  );
}

/** Recoloca na fila os itens que falharam. */
export async function retryFailed(db: Db, batchId: string) {
  const rows = await must<{ id: string }[]>(
    db.from("factory_items").update({ status: "pendente", error: null, attempts: 0 }).eq("batch_id", batchId).eq("status", "erro").select("id"),
  );
  if (rows.length) await setBatchStatus(db, batchId, "fila");
  return rows.length;
}

// ---------- Itens, versões e auditoria ----------

export const getItem = (db: Db, id: string) => must<Item | null>(db.from("factory_items").select(ITEM_COLUMNS).eq("id", id).maybeSingle());

/** Enunciados com que um item novo é comparado: banco importado, app e itens da própria fábrica. */
export async function loadCorpus(db: Db, excludeItemId?: string): Promise<CorpusEntry[]> {
  const [bank, app, items] = await Promise.all([
    fetchAll<{ id: string; stem: string }>((a, b) => db.from("factory_bank").select("id, stem").order("id").range(a, b)),
    fetchAll<{ slug: string; stem: string }>((a, b) => db.from("questions").select("slug, stem").order("id").range(a, b)),
    fetchAll<{ id: string; slug: string; stem: string | null; published_question_id: string | null }>((a, b) =>
      db.from("factory_items").select("id, slug, stem, published_question_id").not("stem", "is", null).neq("status", "reprovado").order("id").range(a, b),
    ),
  ]);
  const own = items.find((i) => i.id === excludeItemId)?.slug;
  const factorySlugs = new Set(items.map((i) => i.slug));
  return [
    ...bank.map((r) => ({ id: `banco:${r.id}`, stem: r.stem })),
    // Questão publicada pela fábrica já está nos itens: não conta duas vezes (nem contra si mesma).
    ...app.filter((q) => !factorySlugs.has(q.slug)).map((q) => ({ id: `app:${q.slug}`, stem: q.stem })),
    ...items.filter((i) => i.slug !== own).map((i) => ({ id: `fabrica:${i.slug}`, stem: i.stem! })),
  ];
}

export async function saveContent(db: Db, itemId: string, content: FactoryQuestion, reason: string, userId: string | null = null) {
  const item = await getItem(db, itemId);
  if (!item) throw new FactoryError("Item não encontrado.");
  const version = item.version + 1;
  await must(db.from("factory_item_versions").insert({ item_id: itemId, version, content, reason, created_by: userId }));
  await must(
    db
      .from("factory_items")
      .update({ content, version, tags: content.tags, updated_at: new Date().toISOString() })
      .eq("id", itemId),
  );
  return version;
}

export type StoredAudit = Audit & { version: number; created_at: string };

export const listAudits = (db: Db, itemId: string) =>
  must<StoredAudit[]>(db.from("factory_audits").select("kind, result, details, model, version, created_at").eq("item_id", itemId).order("id"));

export async function saveAudits(db: Db, itemId: string, version: number, audits: Audit[]) {
  await must(db.from("factory_audits").insert(audits.map((a) => ({ ...a, item_id: itemId, version }))));
  const all = await must<Audit[]>(db.from("factory_audits").select("kind, result, details").eq("item_id", itemId).eq("version", version));
  const status = overallStatus(all);
  await must(db.from("factory_items").update({ audit_status: status, updated_at: new Date().toISOString() }).eq("id", itemId));
  return status;
}

/** Edição manual: nova versão e auditoria refeita. Se o caso ou o gabarito mudou, falta nova resolução às cegas. */
export async function editItem(db: Db, itemId: string, content: unknown, userId: string | null) {
  const item = await getItem(db, itemId);
  if (!item?.content) throw new FactoryError("Item sem conteúdo.");
  if (item.status === "publicado") throw new FactoryError("Item já publicado. Retire pelo painel editorial antes de editar.");
  const parsed = FactoryQuestionSchema.safeParse(content);
  if (!parsed.success) throw new FactoryError(`Formato inválido: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`);
  const next = { ...parsed.data, slug: item.slug, board_id: item.content.board_id };

  const batch = await getBatch(db, item.batch_id);
  const board = (await listBoards(db)).find((b) => b.id === batch?.board_id);
  const previous = (await listAudits(db, itemId)).filter((a) => a.version === item.version);
  const sameCase =
    next.stem === item.content.stem &&
    next.correct_index === item.content.correct_index &&
    JSON.stringify(next.options) === JSON.stringify(item.content.options);

  const version = await saveContent(db, itemId, next, "edição manual", userId);
  const audits: Audit[] = [
    structureAudit(next, board?.options_count ?? 4),
    similarityAudit(next.stem, await loadCorpus(db, itemId)),
    ...(sameCase ? previous.filter((a) => a.kind === "resolucao_cega").map(({ kind, result, details, model }) => ({ kind, result, details, model })) : []),
  ];
  const status = await saveAudits(db, itemId, version, audits);
  await must(db.from("factory_items").update({ status: "rascunho", review_note: null, medical_review: false }).eq("id", itemId));
  return { version, status };
}

export async function reviewItem(
  db: Db,
  itemId: string,
  input: { approve: boolean; reviewerId: string | null; note: string; acknowledgeAlerts: boolean; medicalReview: boolean },
) {
  const item = await getItem(db, itemId);
  if (!item?.content) throw new FactoryError("Item sem conteúdo.");
  if (item.status === "publicado") throw new FactoryError("Item já publicado.");
  if (input.approve) {
    if (item.audit_status === "bloqueado") throw new FactoryError("Auditoria bloqueou este item. Corrija e audite de novo.");
    if (item.audit_status === "pendente") throw new FactoryError("Falta a resolução às cegas. Rode o worker antes de aprovar.");
    if (item.audit_status === "alerta" && !input.acknowledgeAlerts) throw new FactoryError("Há alertas: confirme que você os leu.");
  }
  await must(
    db
      .from("factory_items")
      .update({
        status: input.approve ? "aprovado" : "reprovado",
        reviewer_id: input.reviewerId,
        review_note: input.note || null,
        reviewed_at: new Date().toISOString(),
        medical_review: input.approve && input.medicalReview,
        updated_at: new Date().toISOString(),
      })
      .eq("id", itemId),
  );
  await must(
    db.from("factory_audits").insert({
      item_id: itemId,
      version: item.version,
      kind: "humana",
      result: input.approve ? "ok" : "bloqueio",
      details: { note: input.note, medical_review: input.medicalReview },
    }),
  );
}

// ---------- Publicação e exportação ----------

/** Leva um item aprovado para as tabelas que o app do aluno lê. */
export async function publishItem(db: Db, itemId: string) {
  const item = await getItem(db, itemId);
  if (!item?.content) throw new FactoryError("Item sem conteúdo.");
  if (item.status !== "aprovado") throw new FactoryError("Só item aprovado pode ser publicado.");
  if (item.audit_status !== "passou" && item.audit_status !== "alerta") throw new FactoryError("Auditoria não liberou este item.");
  const batch = await getBatch(db, item.batch_id);
  if (!batch) throw new FactoryError("Lote não encontrado.");
  if (batch.provider === "simulado") throw new FactoryError("Item de simulação nunca vai ao ar.");
  if (item.content.options.length < 4 || item.content.options.length > 5) throw new FactoryError("O app aceita questões de 4 ou 5 alternativas.");

  const lot = toLot(`fabrica-${batch.id.slice(0, 8)}`, [asExportable(item)], `Fábrica: ${batch.name}`);
  await importLot(db, lot, { publish: true });
  const question = await must<{ id: string }>(db.from("questions").select("id").eq("slug", item.slug).single());
  if (item.medical_review) {
    await must(
      db
        .from("questions")
        .update({ verification: "medico_revisado", reviewed_by: item.reviewer_id, reviewed_at: new Date().toISOString() })
        .eq("id", question.id),
    );
  }
  await must(
    db.from("factory_items").update({ status: "publicado", published_question_id: question.id, updated_at: new Date().toISOString() }).eq("id", itemId),
  );
  return question.id;
}

export const asExportable = (item: Item): ExportableItem => ({
  id: item.id,
  version: item.version,
  audit_status: item.audit_status,
  status: item.status,
  estimated_cost: item.estimated_cost,
  real_cost: item.real_cost,
  content: item.content!,
});

export type ItemFilter = {
  batchId?: string;
  boardId?: string;
  areaId?: string;
  status?: string;
  audit?: string;
  search?: string;
  limit?: number;
  offset?: number;
};

export async function findItems(db: Db, filter: ItemFilter) {
  let query = db.from("factory_items").select(ITEM_COLUMNS, { count: "exact" }).order("batch_id").order("position");
  if (filter.batchId) query = query.eq("batch_id", filter.batchId);
  if (filter.boardId) query = query.eq("content->>board_id", filter.boardId);
  if (filter.areaId) query = query.eq("plan->>area_id", filter.areaId);
  if (filter.status) query = query.in("status", filter.status.split(","));
  if (filter.audit) query = query.eq("audit_status", filter.audit);
  if (filter.search) query = query.textSearch("search", filter.search, { type: "websearch", config: "portuguese" });
  const limit = Math.min(filter.limit ?? 50, 1000);
  const offset = filter.offset ?? 0;
  const { data, error, count } = await query.range(offset, offset + limit - 1);
  if (error) throw new FactoryError(error.message);
  return { items: (data ?? []) as unknown as Item[], total: count ?? 0 };
}

/** Itens para exportar: por padrão, só o que passou pela revisão. */
export async function exportItems(db: Db, filter: ItemFilter): Promise<ExportableItem[]> {
  const out: ExportableItem[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { items } = await findItems(db, { ...filter, status: filter.status ?? "aprovado,publicado", limit: 1000, offset });
    out.push(...items.filter((i) => i.content).map(asExportable));
    if (items.length < 1000) return out;
  }
}

// ---------- Orçamento e números ----------

export async function getSettings(db: Db): Promise<Settings> {
  const row = await must<Settings>(
    db.from("factory_settings").select("daily_limit_usd, monthly_limit_usd, price_input_usd, price_output_usd, draft_model, check_model, job_limit_usd").single(),
  );
  return {
    daily_limit_usd: Number(row.daily_limit_usd),
    monthly_limit_usd: Number(row.monthly_limit_usd),
    price_input_usd: Number(row.price_input_usd),
    price_output_usd: Number(row.price_output_usd),
    draft_model: row.draft_model,
    check_model: row.check_model,
    job_limit_usd: Number(row.job_limit_usd),
  };
}

export async function saveSettings(db: Db, settings: Partial<Settings>) {
  if (Object.values(settings).some((v) => typeof v === "number" && (!Number.isFinite(v) || v < 0))) throw new FactoryError("Valores precisam ser zero ou positivos.");
  await must(db.from("factory_settings").update({ ...settings, updated_at: new Date().toISOString() }).eq("id", true));
}

export async function getSpend(db: Db, batchId: string | null = null) {
  const rows = await must<{ today_usd: number; month_usd: number; batch_usd: number }[]>(db.rpc("factory_spend", { p_batch: batchId }));
  return { today: Number(rows[0]?.today_usd ?? 0), month: Number(rows[0]?.month_usd ?? 0), batch: Number(rows[0]?.batch_usd ?? 0) };
}

export type BatchSummary = Batch & {
  counts: Record<ItemStatus, number>;
  audit: Record<"passou" | "alerta" | "bloqueado" | "pendente", number>;
  cost: number;
  tokens: number;
  seconds: number;
  /** Custo por questão aprovada; null enquanto nenhuma foi aprovada. */
  costPerApproved: number | null;
  auditPassRate: number | null;
};

export async function batchSummaries(db: Db): Promise<BatchSummary[]> {
  const batches = await must<Batch[]>(db.from("factory_batches").select("*").order("created_at", { ascending: false }).limit(50));
  if (!batches.length) return [];
  const ids = batches.map((b) => b.id);
  const [items, calls] = await Promise.all([
    fetchAll<{ batch_id: string; status: ItemStatus; audit_status: Item["audit_status"] }>((a, b) =>
      db.from("factory_items").select("batch_id, status, audit_status").in("batch_id", ids).order("id").range(a, b),
    ),
    fetchAll<{ batch_id: string; estimated_cost: number; real_cost: number | null; input_tokens: number | null; output_tokens: number | null; ms: number | null }>(
      (a, b) =>
        db.from("factory_calls").select("batch_id, estimated_cost, real_cost, input_tokens, output_tokens, ms").in("batch_id", ids).order("id").range(a, b),
    ),
  ]);
  return batches.map((batch) => {
    const counts = { pendente: 0, gerando: 0, rascunho: 0, reprovado: 0, aprovado: 0, publicado: 0, erro: 0 };
    const audit = { passou: 0, alerta: 0, bloqueado: 0, pendente: 0 };
    for (const item of items.filter((i) => i.batch_id === batch.id)) {
      counts[item.status] += 1;
      if (item.status !== "pendente" && item.status !== "gerando" && item.status !== "erro") audit[item.audit_status] += 1;
    }
    const mine = calls.filter((c) => c.batch_id === batch.id);
    const cost = mine.reduce((sum, c) => sum + Number(c.real_cost ?? c.estimated_cost), 0);
    const approved = counts.aprovado + counts.publicado;
    const audited = audit.passou + audit.alerta + audit.bloqueado;
    return {
      ...batch,
      budget_usd: Number(batch.budget_usd),
      counts,
      audit,
      cost,
      tokens: mine.reduce((s, c) => s + (c.input_tokens ?? 0) + (c.output_tokens ?? 0), 0),
      seconds: Math.round(mine.reduce((s, c) => s + (c.ms ?? 0), 0) / 1000),
      costPerApproved: approved ? cost / approved : null,
      auditPassRate: audited ? (audit.passou + audit.alerta) / audited : null,
    };
  });
}

/** Desempenho dos alunos nas questões publicadas pela fábrica, as de maior erro primeiro. */
export async function studentPerformance(db: Db) {
  const items = await fetchAll<{ published_question_id: string; plan: Plan; slug: string }>((a, b) =>
    db.from("factory_items").select("published_question_id, plan, slug").not("published_question_id", "is", null).order("id").range(a, b),
  );
  const stats: { question_id: string; n: number; correct: number }[] = [];
  for (let i = 0; i < items.length; i += 200) {
    const ids = items.slice(i, i + 200).map((x) => x.published_question_id);
    stats.push(...(await must<{ question_id: string; n: number; correct: number }[]>(db.from("item_stats").select("question_id, n, correct").in("question_id", ids))));
  }
  const byId = new Map(items.map((i) => [i.published_question_id, i]));
  const rows = stats
    .filter((s) => s.n > 0)
    .map((s) => ({ slug: byId.get(s.question_id)!.slug, theme: byId.get(s.question_id)!.plan.theme, n: s.n, correctPct: Math.round((s.correct / s.n) * 100) }))
    .sort((a, b) => a.correctPct - b.correctPct);
  const answers = rows.reduce((s, r) => s + r.n, 0);
  return {
    published: items.length,
    answers,
    correctPct: answers ? Math.round(rows.reduce((s, r) => s + r.correctPct * r.n, 0) / answers) : null,
    hardest: rows.slice(0, 10),
  };
}
