// Texto: normalização, identificadores e similaridade. Tudo local, sem IA.
import { createHash } from "node:crypto";
import { similarity } from "../../../scripts/pipeline/lint";

export { similarity };

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function slugify(text: string, max = 48): string {
  return normalize(text).replace(/\s/g, "-").slice(0, max).replace(/-+$/, "") || "item";
}

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** Mesmo enunciado com outra pontuação ou acentuação dá o mesmo hash. */
export const stemHash = (stem: string) => sha256(normalize(stem));

/** A partir daqui o item é parecido demais com outro: bloqueia a publicação. */
export const SIMILARITY_BLOCK = 0.45;
/** A partir daqui vale um alerta para quem revisa. */
export const SIMILARITY_ALERT = 0.25;

export type CorpusEntry = { id: string; stem: string };

/** Enunciado mais parecido do acervo. */
export function nearest(stem: string, corpus: CorpusEntry[]): { id: string; score: number } | null {
  let best: { id: string; score: number } | null = null;
  for (const entry of corpus) {
    const score = similarity(stem, entry.stem);
    if (score > 0 && (!best || score > best.score)) best = { id: entry.id, score };
  }
  return best;
}
