// Exportação para o site/app. JSON no formato de lote (o mesmo de content:publicar) e
// JSONL com os quatro blocos pelos nomes técnicos.
import { LotSchema, type Lot, type Source } from "../../../scripts/pipeline/schema";
import { BLOCKS, thinkingSteps } from "../study/blocks";
import type { FactoryQuestion } from "./types";

export type ExportableItem = {
  id: string;
  version: number;
  audit_status: string;
  status: string;
  estimated_cost: number;
  real_cost: number;
  content: FactoryQuestion;
};

export function toRecord(item: ExportableItem) {
  const q = item.content;
  return {
    id: item.id,
    slug: q.slug,
    board: q.board_id,
    area: q.area_id,
    specialty: q.specialty,
    topic: q.topic,
    subtopic: q.subtopic,
    competency: q.competency_id,
    difficulty: q.difficulty,
    stem: q.stem,
    options: q.options,
    correct_index: q.correct_index,
    key_justification: q.key_why ?? q.quick,
    quick_answer: q.quick,
    distractors: q.distractors,
    references: q.references.map((source) => ({
      ...source,
      claims: q.claims.filter((c) => c.source_id === source.id).map((c) => ({ claim: c.claim, locator: c.locator })),
    })),
    blocks: {
      topic_review: { label: BLOCKS.topic_review.title, ...q.theory },
      gold_tip: { label: BLOCKS.gold_tip.title, tip: q.tip, trap: q.pearl },
      how_to_think: { label: BLOCKS.how_to_think.title, steps: thinkingSteps(q.reasoning), goal: q.competency_note },
      quick_summary: { label: BLOCKS.quick_summary.title, ...q.summary },
    },
    tags: q.tags,
    version: item.version,
    status: item.status,
    audit_status: item.audit_status,
    estimated_cost_usd: Number(item.estimated_cost),
    real_cost_usd: Number(item.real_cost),
    knowledge_unit_id: q.knowledge_unit_id,
  };
}

export const toJsonl = (items: ExportableItem[]) => items.map((item) => JSON.stringify(toRecord(item))).join("\n") + (items.length ? "\n" : "");

export function toLot(id: string, items: ExportableItem[], notes: string): Lot {
  const sources = new Map<string, Source>();
  for (const item of items) for (const source of item.content.references) sources.set(source.id, source);
  // LotSchema descarta os campos que são só da fábrica.
  return LotSchema.parse({ id, notes, sources: [...sources.values()], questions: items.map((item) => item.content) });
}
