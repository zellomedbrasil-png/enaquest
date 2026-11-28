// DNA das bancas: perfis de partida e medidas locais (sem IA) sobre as questões importadas.
import { AREA_IDS, type AreaId, type Board, type BoardProfile } from "./types";
import { normalize } from "./text";

const SHARES_2026: Record<AreaId, number> = { clinica: 0.18, pediatria: 0.16, go: 0.15, cirurgia: 0.14, mental: 0.14, coletiva: 0.12, mfc: 0.11 };
const DIFFICULTY = { facil: 0.15, medio: 0.45, dificil: 0.3, muito_dificil: 0.1 };

const BASE_STYLE = [
  "Caso clínico curto e direto, de 5 a 12 linhas, terminando em uma única pergunta.",
  "Cenário do médico generalista no SUS: UBS, UPA, pronto-socorro ou enfermaria.",
  "Predomina conduta; depois hipótese diagnóstica e exame confirmatório.",
  "Alternativas de tamanho parecido, sem 'todas as anteriores'.",
];

const profile = (extra: Partial<BoardProfile> = {}): BoardProfile => ({
  style: BASE_STYLE,
  area_shares: SHARES_2026,
  difficulty_weights: DIFFICULTY,
  stem_words: { min: 40, max: 180 },
  recurrent_topics: [],
  notes: "",
  ...extra,
});

export const DEFAULT_BOARDS: Board[] = [
  {
    id: "enamed",
    name: "ENAMED (também usado no ENARE acesso direto)",
    options_count: 4,
    basis: "medido",
    stats: null,
    custom: false,
    profile: profile({ notes: "Proporção por área lida no caderno 1 do ENAMED 2026 (docs/matriz-enamed-2026.md). Uma única prova: reavaliar com mais cadernos." }),
  },
  {
    id: "revalida",
    name: "Revalida (INEP), 1ª etapa",
    options_count: 4,
    basis: "provisorio",
    stats: null,
    custom: false,
    profile: profile({
      area_shares: { clinica: 0.2, cirurgia: 0.2, go: 0.2, pediatria: 0.2, coletiva: 0.1, mfc: 0.1 },
      notes: "Perfil provisório: calibrar importando provas oficiais antes de confiar nas proporções.",
    }),
  },
  // Residências: ponto de partida sem medida nenhuma. O formato e as proporções saem das provas importadas.
  residency("enare", "ENARE (provas próprias, antes de usar o ENAMED)", 5),
  residency("usp-sp", "USP (São Paulo)"),
  residency("usp-rp", "USP Ribeirão Preto"),
  residency("unifesp", "UNIFESP"),
  residency("sus-sp", "SUS-SP"),
  residency("unicamp", "UNICAMP"),
  residency("hcpa", "HCPA (Porto Alegre)"),
  residency("uerj", "UERJ"),
  residency("scmsp", "Santa Casa de São Paulo"),
];

function residency(id: string, name: string, options: 4 | 5 = 4): Board {
  return {
    id,
    name,
    options_count: options,
    basis: "provisorio",
    stats: null,
    custom: false,
    profile: profile({
      style: ["Caso clínico objetivo, terminando em uma única pergunta.", "Alternativas de tamanho parecido, sem 'todas as anteriores'."],
      area_shares: { clinica: 0.2, cirurgia: 0.2, go: 0.2, pediatria: 0.2, coletiva: 0.2 },
      notes: "Perfil provisório, inclusive o número de alternativas: importe provas desta banca e recalcule.",
    }),
  };
}

export type StyleStats = {
  questions: number;
  stem_words_avg: number;
  question_types: Record<"conduta" | "diagnostico" | "exame" | "outra", number>;
  scenarios: Record<string, number>;
  area_counts: Partial<Record<AreaId, number>>;
  recurrent_terms: [string, number][];
};

const SCENARIOS: [string, RegExp][] = [
  ["UBS", /\b(ubs|unidade basica|unidade de saude da familia)\b/],
  ["UPA", /\b(upa|pronto atendimento)\b/],
  ["pronto-socorro", /\b(pronto socorro|emergencia)\b/],
  ["enfermaria", /\b(enfermaria|internad[oa])\b/],
  ["maternidade", /\b(maternidade|centro obstetrico)\b/],
  ["ambulatório", /\bambulatorio\b/],
];

const TERMS = [
  "hipertens", "diabet", "dengue", "tuberculose", "pneumonia", "asma", "gestante", "pre natal", "vacin", "trauma", "sifilis",
  "hiv", "depress", "suicid", "violencia", "etica", "sigilo", "notificacao", "avc", "infarto", "apendicite", "aleitamento",
];

export function analyzeStyle(items: { stem: string; area_id?: AreaId | null }[]): StyleStats {
  const stats: StyleStats = {
    questions: items.length,
    stem_words_avg: 0,
    question_types: { conduta: 0, diagnostico: 0, exame: 0, outra: 0 },
    scenarios: {},
    area_counts: {},
    recurrent_terms: [],
  };
  const terms = new Map<string, number>();
  let words = 0;
  for (const item of items) {
    const text = normalize(item.stem);
    words += text.split(" ").length;
    const ask = normalize(item.stem.split(/(?<=[.!?])\s+/).pop() ?? item.stem);
    const type = /conduta|tratamento|manejo|prescri|orientacao/.test(ask)
      ? "conduta"
      : /exame|investigacao|propedeutic/.test(ask)
        ? "exame"
        : /diagnostico|hipotese|causa/.test(ask)
          ? "diagnostico"
          : "outra";
    stats.question_types[type] += 1;
    for (const [name, pattern] of SCENARIOS) if (pattern.test(text)) stats.scenarios[name] = (stats.scenarios[name] ?? 0) + 1;
    if (item.area_id && AREA_IDS.includes(item.area_id)) stats.area_counts[item.area_id] = (stats.area_counts[item.area_id] ?? 0) + 1;
    for (const term of TERMS) if (text.includes(term)) terms.set(term, (terms.get(term) ?? 0) + 1);
  }
  stats.stem_words_avg = items.length ? Math.round(words / items.length) : 0;
  stats.recurrent_terms = [...terms].sort((a, b) => b[1] - a[1]).slice(0, 10);
  return stats;
}
