// Semeadura sem IA: bancas, currículo, unidades de conhecimento e banco de referência,
// tudo a partir do que o projeto já tem em content/.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { TemarioSchema } from "../pipeline/daily-plan";
import { LotSchema, SourceSchema, type Lot, type Source } from "../pipeline/schema";
import { DEFAULT_BOARDS } from "../../src/lib/factory/boards";
import { buildCurriculum } from "../../src/lib/factory/curriculum";
import { ingest } from "../../src/lib/factory/ingest";
import { buildUnits } from "../../src/lib/factory/knowledge";
import { must, saveImport, seedReference, type Db } from "../../src/lib/factory/store";
import { sha256 } from "../../src/lib/factory/text";

const LOTS_DIR = "content/lots";

function readLots(): { file: string; lot: Lot }[] {
  if (!existsSync(LOTS_DIR)) return [];
  const lots: { file: string; lot: Lot }[] = [];
  for (const name of readdirSync(LOTS_DIR).filter((f) => f.endsWith(".json"))) {
    const parsed = LotSchema.safeParse(JSON.parse(readFileSync(join(LOTS_DIR, name), "utf8")));
    if (parsed.success) lots.push({ file: join(LOTS_DIR, name), lot: parsed.data });
  }
  return lots;
}

export function loadReference() {
  const temario = TemarioSchema.parse(JSON.parse(readFileSync("content/temas/temario.json", "utf8")));
  const catalog = z.object({ sources: z.array(SourceSchema) }).parse(JSON.parse(readFileSync("content/sources/catalogo.json", "utf8"))).sources;
  const lots = readLots();
  const sources = new Map<string, Source>(catalog.map((s) => [s.id, s]));
  for (const { lot } of lots) for (const source of lot.sources) sources.set(source.id, source);
  const curriculum = buildCurriculum(temario);
  // Lotes em partes repetem as questões do lote completo: uma vez por slug.
  const questions = [...new Map(lots.flatMap(({ lot }) => lot.questions).map((q) => [q.slug, q])).values()];
  return { boards: DEFAULT_BOARDS, curriculum, units: buildUnits(questions, curriculum), sources: [...sources.values()], lots };
}

export async function seed(db: Db, log: (line: string) => void = console.log) {
  const reference = loadReference();
  const result = await seedReference(db, reference);
  log(`Bancas novas: ${result.boards}. Currículo: ${result.curriculum} assuntos. Unidades de conhecimento novas ou alteradas: ${result.units}.`);

  const done = await must<{ sha256: string }[]>(db.from("factory_imports").select("sha256"));
  const seen = new Set(done.map((d) => d.sha256));
  // Maior primeiro, para o lote completo entrar antes das partes.
  for (const { file, lot } of [...reference.lots].sort((a, b) => b.lot.questions.length - a.lot.questions.length)) {
    const text = readFileSync(file, "utf8");
    const hash = sha256(text);
    if (seen.has(hash)) continue;
    const exam = lot.official_exam;
    const records = lot.questions.map((q) => ({ ...q, year: exam?.year }));
    const outcome = await saveImport(db, {
      filename: file.replaceAll("\\", "/"),
      format: "json",
      hash,
      original: null,
      originalPath: file.replaceAll("\\", "/"),
      boardId: exam ? "enamed" : null,
      sourceKind: "acervo",
      result: ingest(JSON.stringify(records), "json"),
    });
    log(`Banco de referência: ${file}: ${outcome.imported} novas, ${outcome.duplicates} repetidas, ${outcome.errors} erros.`);
  }
  return result;
}
