// Ingestão: lê JSON, JSONL, CSV e texto extraído de PDF. Nada de IA. Cada problema vira um
// erro registrado, sem derrubar o arquivo inteiro.
import { AREA_IDS, type AreaId } from "./types";
import { guessArea } from "./curriculum";
import { normalize, stemHash } from "./text";

export type ImportedQuestion = {
  number: number | null;
  stem: string;
  options: string[];
  correct_index: number | null;
  area_id: AreaId;
  theme: string | null;
  year: number | null;
  stem_hash: string;
};
export type IngestResult = { questions: ImportedQuestion[]; errors: { at: string; message: string }[]; duplicates: number };
export type IngestFormat = "json" | "jsonl" | "csv" | "pdf" | "txt";

type Raw = Record<string, unknown>;

export function formatOf(filename: string): IngestFormat | null {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  return (["json", "jsonl", "csv", "pdf", "txt"] as const).find((f) => f === ext) ?? null;
}

const first = (raw: Raw, ...keys: string[]) => {
  for (const key of keys) {
    const value = raw[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
};

function toIndex(value: unknown, options: number): number | null {
  if (typeof value === "number") return Number.isInteger(value) && value >= 0 && value < options ? value : null;
  if (typeof value !== "string") return null;
  const letter = value.trim().toUpperCase();
  const index = /^[A-E]$/.test(letter) ? letter.charCodeAt(0) - 65 : /^\d$/.test(letter) ? Number(letter) : -1;
  return index >= 0 && index < options ? index : null;
}

function toOptions(raw: Raw): string[] {
  const list = first(raw, "options", "alternativas", "alternatives");
  if (Array.isArray(list)) return list.map((o) => (typeof o === "string" ? o : String((o as Raw)?.text ?? (o as Raw)?.texto ?? ""))).map((o) => o.trim());
  if (list && typeof list === "object") return Object.keys(list as Raw).sort().map((k) => String((list as Raw)[k]).trim());
  return ["a", "b", "c", "d", "e"]
    .map((l) => first(raw, `alternativa_${l}`, `alternativa ${l}`, `opcao_${l}`, l))
    .filter((o) => o !== undefined)
    .map((o) => String(o).trim());
}

function normalizeRecord(raw: Raw): ImportedQuestion | string {
  const stem = String(first(raw, "stem", "enunciado", "question", "pergunta", "text") ?? "").trim();
  if (stem.split(/\s+/).length < 5) return "Enunciado ausente ou curto demais.";
  const options = toOptions(raw).filter(Boolean);
  if (options.length < 4 || options.length > 5) return `Esperava 4 ou 5 alternativas; encontrei ${options.length}.`;
  const area = String(first(raw, "area_id", "area") ?? "");
  const official = raw.official as Raw | undefined;
  const number = Number(first(raw, "number", "numero", "question_number") ?? official?.number);
  const year = Number(first(raw, "year", "ano"));
  return {
    number: Number.isInteger(number) && number > 0 ? number : null,
    stem,
    options,
    correct_index: official?.annulled ? null : toIndex(first(raw, "correct_index", "gabarito", "answer", "resposta"), options.length),
    area_id: (AREA_IDS as readonly string[]).includes(area) ? (area as AreaId) : guessArea(`${area} ${stem}`),
    theme: (first(raw, "theme", "tema", "assunto") as string | undefined) ?? null,
    year: Number.isInteger(year) && year > 1990 && year < 2100 ? year : null,
    stem_hash: stemHash(stem),
  };
}

export function parseCsv(text: string): Raw[] {
  const clean = text.replace(/^﻿/, "");
  const header = clean.split(/\r?\n/, 1)[0] ?? "";
  const separator = header.split(";").length > header.split(",").length ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === separator) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  const [head, ...body] = rows;
  if (!head) return [];
  const keys = head.map((h) => normalize(h).replace(/\s/g, "_"));
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i]?.trim() ?? ""])));
}

/** Gabarito em texto: "1 A", "01-B", "Questão 2: C". */
export function parseAnswerKey(text: string): Map<number, string> {
  const key = new Map<number, string>();
  for (const match of text.matchAll(/(?:^|\s)(?:quest[ãa]o\s*)?(\d{1,3})\s*[-.):]?\s*([A-E])(?=\s|$|[,;])/gim)) {
    key.set(Number(match[1]), match[2].toUpperCase());
  }
  return key;
}

/** Texto corrido de prova (PDF extraído): "QUESTÃO 1", enunciado, alternativas "A) ..." ou "(A) ...". */
export function parseExamText(text: string, answerKey = new Map<number, string>()): { records: Raw[]; errors: { at: string; message: string }[] } {
  const records: Raw[] = [];
  const errors: { at: string; message: string }[] = [];
  const parts = text.split(/^\s*QUEST[ÃA]O\s+(\d{1,3})\b.*$/gim);
  for (let i = 1; i < parts.length; i += 2) {
    const number = Number(parts[i]);
    const body = parts[i + 1] ?? "";
    const marks = [...body.matchAll(/^\s*(?:\(([A-E])\)|([A-E])\)|([A-E])\s*$)\s*/gm)];
    const ordered = marks.filter((m, index) => (m[1] ?? m[2] ?? m[3]) === "ABCDE"[index]);
    if (ordered.length < 4) {
      errors.push({ at: `questão ${number}`, message: "Não encontrei as alternativas em ordem." });
      continue;
    }
    const stem = body.slice(0, ordered[0].index).replace(/\s+/g, " ").trim();
    const options = ordered.map((m, index) =>
      body
        .slice(m.index! + m[0].length, ordered[index + 1]?.index ?? body.length)
        .replace(/\s+/g, " ")
        .trim(),
    );
    records.push({ number, stem, options, gabarito: answerKey.get(number) ?? "" });
  }
  if (!records.length && !errors.length) errors.push({ at: "arquivo", message: 'Nenhum marcador "QUESTÃO n" encontrado.' });
  return { records, errors };
}

export function ingest(text: string, format: IngestFormat, answerKey?: Map<number, string>): IngestResult {
  const errors: IngestResult["errors"] = [];
  let records: Raw[] = [];
  try {
    if (format === "jsonl") {
      text.split(/\r?\n/).forEach((line, i) => {
        if (!line.trim()) return;
        try {
          records.push(JSON.parse(line));
        } catch {
          errors.push({ at: `linha ${i + 1}`, message: "JSON inválido." });
        }
      });
    } else if (format === "json") {
      const data = JSON.parse(text.replace(/^﻿/, ""));
      const list = Array.isArray(data) ? data : (data.questions ?? data.questoes);
      if (!Array.isArray(list)) throw new Error("O JSON precisa ser uma lista ou ter a chave questions.");
      records = list;
    } else if (format === "csv") {
      records = parseCsv(text);
    } else {
      const parsed = parseExamText(text, answerKey);
      records = parsed.records;
      errors.push(...parsed.errors);
    }
  } catch (error) {
    errors.push({ at: "arquivo", message: error instanceof Error ? error.message : String(error) });
  }

  const questions: ImportedQuestion[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  records.forEach((raw, i) => {
    const result = normalizeRecord(raw ?? {});
    if (typeof result === "string") errors.push({ at: `registro ${i + 1}`, message: result });
    else if (seen.has(result.stem_hash)) duplicates += 1;
    else {
      seen.add(result.stem_hash);
      questions.push(result);
    }
  });
  return { questions, errors, duplicates };
}
