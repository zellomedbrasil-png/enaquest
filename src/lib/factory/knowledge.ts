// Unidades de conhecimento montadas sem IA a partir do acervo que já tem revisão e resumo.
import type { LotQuestion } from "../../../scripts/pipeline/schema";
import { matchNode, specialtyFor, type CurriculumNode } from "./curriculum";
import { UnitSchema, type KnowledgeUnit } from "./types";
import { slugify } from "./text";

const unique = (items: string[]) => [...new Set(items.map((i) => i.trim()).filter(Boolean))];

/** Questões do mesmo tema alimentam a mesma unidade. Sem revisão, resumo ou fonte, não vira unidade. */
export function buildUnits(questions: LotQuestion[], nodes: CurriculumNode[]): KnowledgeUnit[] {
  const groups = new Map<string, LotQuestion[]>();
  for (const q of questions) {
    if (!q.theory || !q.summary || !q.claims.length || q.official?.annulled) continue;
    const id = `${q.area_id}-${slugify(q.theme, 60)}`;
    groups.set(id, [...(groups.get(id) ?? []), q]);
  }
  const units: KnowledgeUnit[] = [];
  for (const [id, group] of groups) {
    const base = group[0];
    const refs = new Map<string, { claim: string; source_id: string; locator: string }>();
    for (const claim of group.flatMap((q) => q.claims)) refs.set(`${claim.source_id}|${claim.claim}`, claim);
    const parsed = UnitSchema.safeParse({
      id,
      curriculum_id: matchNode(base.theme, nodes, base.area_id)?.id ?? null,
      area_id: base.area_id,
      specialty: specialtyFor(base.area_id, base.theme),
      title: base.theme,
      theory: base.theory,
      summary: base.summary,
      frequent_errors: unique(group.map((q) => q.pearl)),
      exam_tips: unique(group.map((q) => q.tip)),
      refs: [...refs.values()].slice(0, 12),
      competencies: unique(group.map((q) => q.competency_id)),
      origin: "acervo",
    });
    if (parsed.success) units.push(parsed.data);
  }
  return units;
}
