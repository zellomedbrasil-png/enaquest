// Planeja um lote sem IA: quantas por área, quais unidades, competência, cenário, dificuldade e letra do gabarito.
import { quotas, seededShuffle } from "../server/selection";
import { DIFFICULTIES, type AreaId, type Board, type CompetencyId, type Difficulty, type KnowledgeUnit, type Plan } from "./types";
import { splitTheme } from "./curriculum";

const SCENARIOS: Record<AreaId, string[]> = {
  clinica: ["UBS", "UPA", "pronto-socorro", "enfermaria", "ambulatório"],
  pediatria: ["UBS", "UPA", "pronto-socorro pediátrico", "alojamento conjunto", "enfermaria pediátrica"],
  go: ["UBS", "pré-natal de alto risco", "maternidade", "pronto-socorro obstétrico", "ambulatório de ginecologia"],
  cirurgia: ["pronto-socorro", "UPA", "sala de trauma", "enfermaria cirúrgica", "ambulatório de cirurgia"],
  mental: ["UBS", "CAPS", "pronto-socorro", "enfermaria de hospital geral", "Consultório na Rua"],
  coletiva: ["UBS", "vigilância epidemiológica municipal", "gestão municipal de saúde", "UPA", "equipe de Saúde da Família"],
  mfc: ["UBS", "visita domiciliar", "equipe de Saúde da Família", "Consultório na Rua", "unidade rural"],
};

export type PlannerUnit = KnowledgeUnit & { risk?: "normal" | "alto" };

function pickDifficulty(weights: Partial<Record<Difficulty, number>>, position: number, total: number): Difficulty {
  const sum = DIFFICULTIES.reduce((s, d) => s + (weights[d] ?? 0), 0);
  if (!sum) return "medio";
  const point = (position + 0.5) / total;
  let acc = 0;
  for (const level of DIFFICULTIES) {
    acc += (weights[level] ?? 0) / sum;
    if (point <= acc) return level;
  }
  return "medio";
}

/**
 * Reparte `quantity` entre as áreas (proporção da banca) e, em cada área, usa primeiro
 * as unidades menos aproveitadas (usage: unidade -> itens já feitos).
 */
export function planBatch(input: {
  board: Board;
  areas: AreaId[];
  quantity: number;
  units: PlannerUnit[];
  usage?: Record<string, number>;
  seed: string;
}): Plan[] {
  const { board, areas, quantity, units, seed } = input;
  const usage = { ...(input.usage ?? {}) };
  const available = areas.filter((area) => units.some((u) => u.area_id === area));
  const missing = areas.filter((a) => !available.includes(a));
  if (missing.length) throw new Error(`Sem unidade de conhecimento para: ${missing.join(", ")}. Cadastre ou semeie unidades antes.`);

  const shares = available.map((id) => ({ id, exam_share: board.profile.area_shares[id] ?? 1 / available.length }));
  const perArea = quotas(shares, quantity);

  const topics = new Set(board.profile.recurrent_topics);
  const recurrent = (unit: PlannerUnit) => topics.has(unit.title);

  const plans: Omit<Plan, "difficulty" | "key_position">[] = [];
  for (const area of available) {
    const pool = seededShuffle(units.filter((u) => u.area_id === area), `${seed}:${area}`);
    for (let i = 0; i < (perArea[area] ?? 0); i++) {
      const unit = [...pool].sort((a, b) => (usage[a.id] ?? 0) - (usage[b.id] ?? 0) || Number(recurrent(b)) - Number(recurrent(a)))[0];
      const used = usage[unit.id] ?? 0;
      usage[unit.id] = used + 1;
      const competencies: CompetencyId[] = unit.competencies.length ? unit.competencies : ["decisao"];
      // Gira a competência quando a mesma unidade volta, para a pergunta ser outra.
      const rotation: CompetencyId[] = [...new Set<CompetencyId>([...competencies, "terapeutica", "hipotese", "propedeutica", "urgencia"])];
      const { topic, subtopic } = splitTheme(unit.title);
      plans.push({
        area_id: area,
        specialty: unit.specialty,
        theme: topic,
        subtopic,
        competency_id: rotation[used % rotation.length],
        scenario: seededShuffle(SCENARIOS[area], `${seed}:${unit.id}:${used}`)[0],
        risk_level: unit.risk ?? "normal",
        unit_id: unit.id,
      });
    }
  }

  const order = seededShuffle(plans, `${seed}:ordem`);
  const letters = board.options_count;
  const keys = seededShuffle(Array.from({ length: order.length }, (_, i) => i % letters), `${seed}:gabarito`);
  const levels = seededShuffle(
    order.map((_, i) => pickDifficulty(board.profile.difficulty_weights, i, order.length)),
    `${seed}:dificuldade`,
  );
  return order.map((plan, i) => ({ ...plan, difficulty: levels[i], key_position: keys[i] }));
}
