"use server";

// Ações do painel da fábrica. Cada uma confere quem está pedindo (ações são alcançáveis por POST direto).
// Dinheiro (tetos e lote pago) é só do administrador.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { DEFAULT_BOARDS } from "@/lib/factory/boards";
import { retryJobs } from "@/lib/factory/jobs";
import * as store from "@/lib/factory/store";
import { slugify } from "@/lib/factory/text";
import { AREA_IDS, BoardProfileSchema, DIFFICULTIES, PROVIDERS, UnitSchema } from "@/lib/factory/types";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";

const BASE = "/admin/fabrica";
const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const uuid = (form: FormData, name = "id") => z.uuid().parse(form.get(name));

/** Roda a ação e volta para a página com a mensagem. redirect fica fora do try de propósito. */
async function run(path: string, work: () => Promise<string | { to: string; message: string }>): Promise<never> {
  let target = path;
  let kind = "ok";
  let message: string;
  try {
    const result = await work();
    if (typeof result === "string") message = result;
    else {
      target = result.to;
      message = result.message;
    }
  } catch (error) {
    if (!(error instanceof store.FactoryError || error instanceof z.ZodError || error instanceof SyntaxError)) throw error;
    kind = "erro";
    message =
      error instanceof z.ZodError
        ? error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
        : error instanceof SyntaxError
          ? "JSON inválido."
          : error.message;
  }
  revalidatePath(BASE, "layout");
  redirect(`${target}?${kind}=${encodeURIComponent(message.slice(0, 300))}`);
}

async function requireAdmin() {
  const session = await requireEditor();
  if (session.profile.role !== "admin") throw new store.FactoryError("Só o administrador mexe em dinheiro.");
  return session;
}

export async function saveBudgetAction(form: FormData) {
  await requireEditor();
  await run(`${BASE}/custos`, async () => {
    await requireAdmin();
    await store.saveSettings(admin(), {
      daily_limit_usd: Number(text(form, "daily") || 0),
      monthly_limit_usd: Number(text(form, "monthly") || 0),
      job_limit_usd: Number(text(form, "job") || 0),
      price_input_usd: Number(text(form, "priceIn") || 0),
      price_output_usd: Number(text(form, "priceOut") || 0),
      draft_model: text(form, "draft") || "gemma4:e4b",
      check_model: text(form, "check"),
    });
    return "Tetos e modelos gravados.";
  });
}

export async function retryJobsAction(form: FormData) {
  await requireEditor();
  await run(`${BASE}/custos`, async () => {
    const from = z.enum(["erro", "aguardando_conferencia"]).parse(form.get("from"));
    return `${await retryJobs(admin(), from)} trabalhos voltaram para a fila.`;
  });
}

export async function createBatchAction(form: FormData) {
  const { user, profile } = await requireEditor();
  await run(`${BASE}/novo`, async () => {
    const provider = z.enum(PROVIDERS).parse(text(form, "provider"));
    if (provider === "openrouter" && profile.role !== "admin") throw new store.FactoryError("Só o administrador cria lote pago.");
    const defaultModel = provider === "ollama" ? "gemma4:e4b" : provider === "simulado" ? "simulado-autor" : "";
    const authorModel = text(form, "authorModel") || defaultModel;
    if (!authorModel) throw new store.FactoryError("Informe o modelo (empresa/modelo).");
    const batch = await store.createBatch(admin(), {
      name: text(form, "name") || "Lote sem nome",
      boardId: text(form, "board"),
      areas: z.array(z.enum(AREA_IDS)).parse(form.getAll("areas")),
      quantity: Number(text(form, "quantity")),
      provider,
      authorModel,
      auditorModel: text(form, "auditorModel") || (provider === "simulado" ? "simulado-auditor" : authorModel),
      budgetUsd: Number(text(form, "budget") || 0),
      paidAuthorized: form.get("authorized") === "on",
      createdBy: user.id,
    });
    return { to: `${BASE}/lote/${batch.id}`, message: "Lote na fila. Rode o worker para produzir." };
  });
}

export async function batchControlAction(form: FormData) {
  await requireEditor();
  const id = uuid(form);
  const action = z.enum(["pausar", "retomar", "cancelar", "repetir"]).parse(form.get("action"));
  await run(`${BASE}/lote/${id}`, async () => {
    const db = admin();
    if (action === "repetir") return `${await store.retryFailed(db, id)} itens voltaram para a fila.`;
    const batch = await store.getBatch(db, id);
    if (!batch) throw new store.FactoryError("Lote não encontrado.");
    if (batch.status === "concluido" || batch.status === "cancelado") throw new store.FactoryError("O lote já terminou.");
    await store.setBatchStatus(
      db,
      id,
      action === "pausar" ? "pausado" : action === "cancelar" ? "cancelado" : "fila",
      action === "pausar" ? "Pausado no painel." : null,
    );
    return "Feito.";
  });
}

export async function reviewItemAction(form: FormData) {
  const { user } = await requireEditor();
  const id = uuid(form);
  await run(`${BASE}/item/${id}`, async () => {
    const approve = form.get("decision") === "aprovar";
    await store.reviewItem(admin(), id, {
      approve,
      reviewerId: user.id,
      note: text(form, "note"),
      acknowledgeAlerts: form.get("alerts") === "on",
      medicalReview: form.get("medical") === "on",
    });
    return approve ? "Aprovado. Falta publicar." : "Reprovado.";
  });
}

export async function publishItemAction(form: FormData) {
  await requireEditor();
  const id = uuid(form);
  await run(`${BASE}/item/${id}`, async () => {
    await store.publishItem(admin(), id);
    revalidatePath("/admin");
    return "Publicada no app.";
  });
}

export async function editItemAction(form: FormData) {
  const { user } = await requireEditor();
  const id = uuid(form);
  await run(`${BASE}/item/${id}`, async () => {
    const { version, status } = await store.editItem(admin(), id, JSON.parse(text(form, "content")), user.id);
    return `Versão ${version} gravada. Auditoria: ${status}.${status === "pendente" ? " Rode o worker para a resolução às cegas." : ""}`;
  });
}

export async function saveUnitAction(form: FormData) {
  await requireEditor();
  await run(`${BASE}/conhecimento`, async () => {
    const raw = JSON.parse(text(form, "unit"));
    const unit = UnitSchema.parse({ ...raw, id: raw.id || `${raw.area_id}-${slugify(String(raw.title ?? ""), 60)}`, origin: "manual" });
    const db = admin();
    const known = new Set((await store.sourcesById(db)).map((s) => s.id));
    const unknown = unit.refs.filter((r) => !known.has(r.source_id)).map((r) => r.source_id);
    if (unknown.length) throw new store.FactoryError(`Fonte não cadastrada: ${unknown.join(", ")}.`);
    const saved = await store.saveUnits(db, [unit], { overwriteReviewed: true });
    return saved ? `Unidade ${unit.id} gravada.` : "Nada mudou.";
  });
}

export async function reviewUnitAction(form: FormData) {
  await requireEditor();
  const id = z.string().min(1).max(100).parse(form.get("id"));
  await run(`${BASE}/conhecimento`, async () => {
    await store.must(admin().from("factory_units").update({ reviewed: form.get("reviewed") === "sim" }).eq("id", id));
    return "Unidade atualizada.";
  });
}

export async function recalibrateBoardAction(form: FormData) {
  await requireEditor();
  await run(`${BASE}/bancas`, async () => {
    const { after, questions } = await store.recalibrateBoard(admin(), text(form, "id"));
    return `${after.name}: perfil recalculado com ${questions} questões.`;
  });
}

/** Formulário do perfil: porcentagens por área e dificuldade, tamanho do enunciado e regras de estilo. */
export async function boardProfileAction(form: FormData) {
  await requireEditor();
  await run(`${BASE}/bancas`, async () => {
    const db = admin();
    const board = (await store.listBoards(db)).find((b) => b.id === text(form, "id"));
    if (!board) throw new store.FactoryError("Banca não encontrada.");
    const shares = (prefix: string, keys: readonly string[]) =>
      Object.fromEntries(keys.map((k) => [k, Number(form.get(`${prefix}.${k}`) || 0) / 100]).filter(([, v]) => (v as number) > 0));
    const lines = (name: string) => text(form, name).split("\n").map((l) => l.trim()).filter(Boolean);
    const profile = BoardProfileSchema.parse({
      style: lines("style"),
      area_shares: shares("area", AREA_IDS),
      difficulty_weights: shares("difficulty", DIFFICULTIES),
      stem_words: { min: Number(text(form, "min")), max: Number(text(form, "max")) },
      recurrent_topics: lines("topics"),
      notes: text(form, "notes"),
    });
    await store.saveBoard(db, { ...board, options_count: Number(text(form, "options")) === 5 ? 5 : 4, profile });
    return `${board.name}: perfil gravado.`;
  });
}

export async function saveBoardAction(form: FormData) {
  await requireEditor();
  await run(`${BASE}/bancas`, async () => {
    const db = admin();
    const boards = await store.listBoards(db);
    const existing = boards.find((b) => b.id === text(form, "id"));
    const name = text(form, "name") || existing?.name;
    if (!name) throw new store.FactoryError("Dê um nome ao perfil.");
    const raw = text(form, "profile");
    const base = existing ?? DEFAULT_BOARDS[0];
    const id = existing?.id ?? slugify(name, 40);
    if (!existing && boards.some((b) => b.id === id)) throw new store.FactoryError("Já existe um perfil com esse nome.");
    await store.saveBoard(db, {
      id,
      name,
      options_count: z.union([z.literal(4), z.literal(5)]).parse(Number(text(form, "options") || base.options_count)),
      basis: existing?.basis ?? "provisorio",
      profile: BoardProfileSchema.parse(raw ? JSON.parse(raw) : base.profile),
      stats: existing?.stats ?? null,
      custom: existing?.custom ?? true,
    });
    return `Perfil ${id} gravado.`;
  });
}
