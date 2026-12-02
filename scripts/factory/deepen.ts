// Trabalhos da fila (factory_jobs): extração de PDF e, por questão, o aprofundamento.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { draftsFromText } from "../../src/lib/factory/drafts";
import { claimJob, finishJob, heartbeat, type Job, type JobKind, type JobStatus } from "../../src/lib/factory/jobs";
import { getImport, must, type Db } from "../../src/lib/factory/store";
import type { Llm } from "./providers";
import { classify, comment, derive, modelsFor, unit } from "./study";

export type JobOutcome = { status: JobStatus; note?: string; result?: Record<string, unknown> };
export type Handler = (db: Db, job: Job) => Promise<JobOutcome>;

export const ORIGINALS_BUCKET = "fabrica-originais";
const ORIGINALS_DIR = join("materiais-privados", ".fabrica", "originais");

export function pdfToText(file: string): string {
  try {
    return execFileSync("python", ["scripts/factory/pdf_text.py", file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    const stderr = String((error as { stderr?: string }).stderr ?? "").trim();
    throw new Error(stderr || "Não consegui ler o PDF (precisa de Python com PyMuPDF).");
  }
}

/** Baixa o PDF do bucket privado, guarda o original fora do Git e deixa as questões para conferência. */
const extractPdf: Handler = async (db, job) => {
  const source = await getImport(db, job.target_id);
  if (!source?.storage_path) return { status: "erro", note: "Importação sem arquivo." };
  const { data, error } = await db.storage.from(ORIGINALS_BUCKET).download(source.storage_path);
  if (error || !data) return { status: "erro", note: "O arquivo não chegou ao armazenamento. Envie de novo." };

  mkdirSync(ORIGINALS_DIR, { recursive: true });
  const file = join(ORIGINALS_DIR, source.storage_path.replaceAll("/", "-"));
  writeFileSync(file, Buffer.from(await data.arrayBuffer()));

  let text: string;
  try {
    text = pdfToText(file);
  } catch (failure) {
    const message = (failure as Error).message;
    await must(db.from("factory_imports").update({ status: "erro", errors: [{ at: "arquivo", message }] }).eq("id", source.id));
    return { status: "erro", note: message };
  }
  const { drafts, errors } = draftsFromText(text, source.key_text ?? "");
  await must(
    db
      .from("factory_imports")
      .update({ status: drafts.length ? "revisar" : "erro", parsed: drafts, errors: errors.slice(0, 500), original_path: file.replaceAll("\\", "/") })
      .eq("id", source.id),
  );
  return { status: "concluido", result: { questions: drafts.length, errors: errors.length } };
};

export type Override = { draft: Llm; check: Llm | null };

export const handlersFor = (override?: Override): Record<JobKind, Handler> => ({
  extrair_pdf: extractPdf,
  classificar: async (db, job) => classify(db, job, await modelsFor(db, job, override)),
  comentar: async (db, job) => comment(db, job, await modelsFor(db, job, override)),
  unidade: (db, job) => unit(db, job),
  derivar: async (db, job) => derive(db, job, await modelsFor(db, job, override)),
});

/** Processa a fila até esvaziar (ou até `max`). */
export async function runJobs(db: Db, options: { max?: number; log?: (line: string) => void; models?: Override; targets?: string[] } = {}) {
  const log = options.log ?? console.log;
  const handlers = handlersFor(options.models);
  let done = 0;
  while (done < (options.max ?? Infinity)) {
    const job = await claimJob(db, options.targets);
    if (!job) break;
    done += 1;
    await heartbeat(db, `${job.kind} ${job.target_id}`);
    const started = Date.now();
    let outcome: JobOutcome;
    try {
      outcome = await handlers[job.kind](db, job);
    } catch (error) {
      const message = String((error as Error).message ?? error);
      // Provedor fora do ar: devolve à fila e para, em vez de queimar tudo.
      if ((error as Error).constructor.name === "ProviderDownError") {
        await finishJob(db, job.id, "pendente", { error: message });
        log(`Parado: ${message}`);
        break;
      }
      outcome = { status: "erro", note: message };
    }
    await finishJob(db, job.id, outcome.status, { error: outcome.note ?? null, result: outcome.result ?? null });
    log(`${job.kind}: ${outcome.status}${outcome.note ? ` (${outcome.note.slice(0, 140)})` : ""} [${Math.round((Date.now() - started) / 1000)}s]`);
  }
  await heartbeat(db, null);
  return done;
}
