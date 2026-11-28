"use server";

// Entrada de material: colar, enviar PDF ou arquivo, conferir e gravar.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { draftsFromText } from "@/lib/factory/drafts";
import { formatOf, ingest, parseAnswerKey } from "@/lib/factory/ingest";
import { enqueue } from "@/lib/factory/jobs";
import * as store from "@/lib/factory/store";
import { sha256 } from "@/lib/factory/text";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";

const BASE = "/admin/fabrica/entrada";
const BUCKET = "fabrica-originais";
const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const back = (path: string, kind: "ok" | "erro", message: string): never => redirect(`${path}?${kind}=${encodeURIComponent(message.slice(0, 300))}`);

async function examFrom(input: { board: string; year: string; institution: string; edition: string; booklet: string }) {
  if (!input.board) return null;
  const year = Number(input.year);
  return store.findOrCreateExam(admin(), {
    boardId: input.board,
    year: Number.isInteger(year) && year >= 1990 && year <= 2100 ? year : null,
    institution: input.institution,
    edition: input.edition,
    booklet: input.booklet,
  });
}

const examFields = (form: FormData) => ({
  board: text(form, "board"),
  year: text(form, "year"),
  institution: text(form, "institution"),
  edition: text(form, "edition"),
  booklet: text(form, "booklet"),
});

export async function pasteAction(form: FormData) {
  await requireEditor();
  const content = text(form, "content");
  if (!content) back(BASE, "erro", "Cole o texto da questão.");
  const key = text(form, "key");
  const { drafts, errors } = draftsFromText(content, key);
  if (!drafts.length) back(BASE, "erro", errors[0]?.message ?? "Não encontrei questões no texto.");
  const board = text(form, "board");
  const id = await store.createDraftImport(admin(), {
    filename: `Colagem: ${drafts[0].stem.slice(0, 60)}`,
    format: "txt",
    hash: sha256(content),
    boardId: board || null,
    examId: await examFrom(examFields(form)),
    sourceKind: "colada",
    status: "revisar",
    parsed: drafts,
    errors,
    original: content,
    keyText: key || null,
  });
  redirect(`${BASE}/${id}`);
}

export async function fileAction(form: FormData) {
  await requireEditor();
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return back(BASE, "erro", "Escolha um arquivo.");
  if (file.size > 900_000) back(BASE, "erro", "Arquivo de dados acima de 900 KB: use npm run fabrica -- importar.");
  const format = formatOf(file.name);
  if (!format || format === "pdf") return back(BASE, "erro", "Aqui: JSON, JSONL, CSV ou TXT. Para PDF use o quadro de PDF.");
  const content = await file.text();
  const key = text(form, "key");
  const result = ingest(content, format, key ? parseAnswerKey(key) : undefined);
  if (!result.questions.length) back(BASE, "erro", result.errors[0]?.message ?? "Nada para importar.");
  const board = text(form, "board");
  const id = await store.createDraftImport(admin(), {
    filename: file.name,
    format,
    hash: sha256(content),
    boardId: board || null,
    examId: await examFrom(examFields(form)),
    sourceKind: "prova",
    status: "revisar",
    parsed: result.questions.map((q) => ({
      number: q.number,
      stem: q.stem,
      options: q.options,
      correct_index: q.correct_index,
      annulled: q.annulled,
      warnings: q.correct_index === null && !q.annulled ? ["Sem gabarito."] : [],
    })),
    errors: result.errors,
    keyText: key || null,
  });
  redirect(`${BASE}/${id}`);
}

const PdfInput = z.object({
  filename: z.string().min(1).max(200),
  size: z.number().int().positive().max(30_000_000),
  board: z.string().max(60),
  year: z.string().max(4),
  institution: z.string().max(80),
  edition: z.string().max(80),
  booklet: z.string().max(40),
  key: z.string().max(5000),
});

/** O PDF vai direto do navegador para o armazenamento: o servidor só entrega o endereço de envio. */
export async function createPdfUpload(raw: unknown): Promise<{ ok: true; importId: string; url: string } | { ok: false; message: string }> {
  await requireEditor();
  const parsed = PdfInput.safeParse(raw);
  if (!parsed.success) return { ok: false, message: "PDF de até 30 MB." };
  const input = parsed.data;
  const path = `${Date.now()}-${input.filename.normalize("NFD").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-80)}`;
  const { data, error } = await admin().storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) return { ok: false, message: "Não consegui preparar o envio." };
  const importId = await store.createDraftImport(admin(), {
    filename: input.filename,
    format: "pdf",
    hash: sha256(`${path}:${input.size}`),
    boardId: input.board || null,
    examId: await examFrom(input),
    sourceKind: "prova",
    status: "extraindo",
    storagePath: path,
    keyText: input.key || null,
  });
  return { ok: true, importId, url: data.signedUrl };
}

/** Depois do envio, o worker extrai o texto. */
export async function pdfUploaded(importId: string) {
  await requireEditor();
  await enqueue(admin(), "extrair_pdf", [z.uuid().parse(importId)]);
  revalidatePath(BASE);
}

export async function confirmAction(form: FormData) {
  await requireEditor();
  const id = z.uuid().parse(form.get("id"));
  const total = Number(form.get("total"));
  const drafts: store.DraftQuestion[] = [];
  for (let i = 0; i < Math.min(total, 500); i++) {
    if (form.get(`q${i}.keep`) !== "on") continue;
    const options = [0, 1, 2, 3, 4].map((o) => text(form, `q${i}.o${o}`)).filter(Boolean);
    const correct = text(form, `q${i}.correct`);
    drafts.push({
      number: Number(form.get(`q${i}.number`)) || null,
      stem: text(form, `q${i}.stem`),
      options,
      correct_index: correct === "" ? null : Number(correct),
      annulled: form.get(`q${i}.annulled`) === "on",
      warnings: [],
    });
  }
  let message: string;
  try {
    const result = await store.confirmImport(admin(), id, drafts);
    let queued = 0;
    if (form.get("deepen") === "on" && result.ids.length) {
      queued = await enqueue(admin(), "classificar", result.ids);
      await enqueue(admin(), "comentar", result.ids, { derive: form.get("derive") === "on" ? 3 : 0 });
    }
    message = `${result.imported} gravadas, ${result.duplicates} já existiam.${queued ? ` ${queued} na fila de aprofundamento.` : ""}`;
  } catch (error) {
    if (!(error instanceof store.FactoryError)) throw error;
    return back(`${BASE}/${id}`, "erro", error.message);
  }
  revalidatePath("/admin/fabrica", "layout");
  back(BASE, "ok", message);
}

export async function discardAction(form: FormData) {
  await requireEditor();
  const id = z.uuid().parse(form.get("id"));
  await store.must(admin().from("factory_imports").update({ status: "descartado", parsed: null }).eq("id", id));
  revalidatePath(BASE);
  back(BASE, "ok", "Importação descartada.");
}
