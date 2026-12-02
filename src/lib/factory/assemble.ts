// O pedido ao modelo e a montagem da questão. O modelo escreve só o que é novo (enunciado,
// alternativas, justificativas, "Como pensar" e "Dica de ouro"); a "Revisão do tema", o "Resumo"
// e as referências vêm da unidade de conhecimento, sem gastar IA.
import { z } from "zod";
import { fixStemEnding } from "../../../scripts/pipeline/daily-plan";
import type { Source } from "../../../scripts/pipeline/schema";
import { AREA_NAMES, FactoryQuestionSchema, type Board, type FactoryQuestion, type KnowledgeUnit, type Plan } from "./types";
import { slugify } from "./text";

export const DraftOutputSchema = z.object({
  stem: z.string(),
  options: z.array(z.string()),
  correct_index: z.number().int(),
  key_why: z.string(),
  quick: z.string(),
  steps: z.array(z.string()),
  distractors: z.array(z.object({ index: z.number().int(), why: z.string() })),
  tip: z.string(),
  pearl: z.string(),
  competency_note: z.string(),
});
export type DraftOutput = z.infer<typeof DraftOutputSchema>;

/** O mesmo formato com as quantidades travadas: o modelo local segue o esquema ao pé da letra. */
export const draftSchema = (optionsCount: number) =>
  DraftOutputSchema.extend({
    options: z.array(z.string()).length(optionsCount),
    correct_index: z.number().int().min(0).max(optionsCount - 1),
    steps: z.array(z.string()).min(3).max(5),
    distractors: z
      .array(z.object({ index: z.number().int().min(0).max(optionsCount - 1), why: z.string() }))
      .length(optionsCount - 1),
  });

const DIFFICULTY_TEXT = { facil: "fácil", medio: "média", dificil: "difícil", muito_dificil: "muito difícil" } as const;
const COMPETENCY_TEXT = {
  hipotese: "formular a hipótese diagnóstica",
  propedeutica: "escolher o próximo exame",
  terapeutica: "definir o tratamento",
  urgencia: "agir na urgência",
  decisao: "decidir a conduta no contexto",
  sus: "aplicar epidemiologia, vigilância e SUS",
  etica: "agir com ética e boa comunicação",
} as const;

export function buildPrompt(board: Board, unit: KnowledgeUnit, plan: Plan, avoid: string[] = [], feedback: string | null = null) {
  const system = [
    `Você é médico e escreve questões originais de múltipla escolha no padrão da banca: ${board.name}. Português do Brasil, sem markdown.`,
    ...board.profile.style.map((line) => `- ${line}`),
    `- Enunciado com ${board.profile.stem_words.min} a ${board.profile.stem_words.max} palavras, terminando em "?".`,
    `- Exatamente ${board.options_count} alternativas, sem letra no início, com uma única correta. A correta não pode ser a mais longa.`,
    "- Use somente o material fornecido. Não invente dose, número ou critério.",
    "- O estudante NÃO vê o material: nunca escreva 'o material', 'o texto', 'o protocolo fornecido' ou 'conforme citado' em nenhum campo.",
    "- O enunciado descreve um paciente ou situação concreta (idade, queixa, achados) sem entregar a resposta.",
    "- Nunca cite alternativas pela letra ou pela posição (nada de 'alternativa A' ou 'a primeira opção'): elas serão embaralhadas.",
    "Campos: quick = resposta e motivo central em 8 a 40 palavras; key_why = por que a correta é correta, 30 a 70 palavras;",
    "steps = de 3 a 5 passos de raciocínio, na ordem em que o estudante deve pensar (método, não repetição da teoria);",
    `distractors = uma entrada para CADA uma das ${board.options_count - 1} alternativas erradas, com o índice (começando em 0) e o motivo em uma frase;`,
    "tip = macete de prova em uma frase completa de 8 a 30 palavras; pearl = armadilha clássica em uma frase completa de 8 a 40 palavras;",
    "competency_note = o que a questão avalia, em uma frase.",
  ].join("\n");

  const material = JSON.stringify({
    revisao: unit.theory,
    resumo: unit.summary,
    erros_frequentes: unit.frequent_errors.slice(0, 4),
    macetes: unit.exam_tips.slice(0, 4),
    fatos_com_fonte: unit.refs.map((r) => r.claim).slice(0, 8),
  });

  const prompt = [
    `Área: ${AREA_NAMES[plan.area_id]} (${plan.specialty})`,
    `Tema: ${unit.title}`,
    `Cenário: ${plan.scenario}`,
    `Competência avaliada: ${COMPETENCY_TEXT[plan.competency_id]}`,
    `Dificuldade: ${DIFFICULTY_TEXT[plan.difficulty]}`,
    avoid.length ? `Já existem questões sobre este tema. Escreva um caso diferente destes:\n${avoid.slice(0, 3).map((s) => `- ${s.slice(0, 220)}`).join("\n")}` : "",
    `<material>\n${material}\n</material>`,
    feedback ? `Sua versão anterior foi recusada. Corrija: ${feedback}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  return { system, prompt };
}

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/** Move a alternativa correta para a posição planejada (equilíbrio do gabarito, sem IA). */
export function placeKey<T extends { options: string[]; correct_index: number; distractors: { index: number; why: string }[] }>(draft: T, position: number): T {
  const from = draft.correct_index;
  const to = position % draft.options.length;
  if (from === to || from < 0 || from >= draft.options.length) return draft;
  const swap = (i: number) => (i === from ? to : i === to ? from : i);
  const options = draft.options.map((_, i) => draft.options[swap(i)]);
  return {
    ...draft,
    options,
    correct_index: to,
    distractors: draft.distractors.map((d) => ({ ...d, index: swap(d.index) })).sort((a, b) => a.index - b.index),
  };
}

export type Assembled = { question: FactoryQuestion; notes: string[] };

export function assembleQuestion(input: {
  output: DraftOutput;
  plan: Plan;
  unit: KnowledgeUnit;
  board: Board;
  sources: Source[];
  slug: string;
  today?: Date;
}): Assembled {
  const { output, plan, unit, board, sources, slug } = input;
  const notes: string[] = [];

  // Macete ou armadilha rasos: aproveita o da unidade em vez de pagar outra chamada.
  let tip = output.tip.trim();
  if (words(tip) < 5 && unit.exam_tips[0]) {
    tip = unit.exam_tips[0];
    notes.push("Macete veio da unidade de conhecimento.");
  }
  let pearl = output.pearl.trim();
  if (words(pearl) < 5 && unit.frequent_errors[0]) {
    pearl = unit.frequent_errors[0];
    notes.push("Armadilha veio da unidade de conhecimento.");
  }

  const placed = placeKey(
    {
      options: output.options.map((o) => o.replace(/^\s*\(?[A-Ea-e][).:-]\s+/, "").trim()),
      correct_index: output.correct_index,
      distractors: output.distractors.filter((d) => d.index !== output.correct_index && d.index >= 0 && d.index < output.options.length),
    },
    plan.key_position,
  );

  const cited = new Set(unit.refs.map((r) => r.source_id));
  const references = sources.filter((s) => cited.has(s.id));
  const expires = new Date(input.today ?? new Date());
  expires.setFullYear(expires.getFullYear() + 2);

  const question = FactoryQuestionSchema.parse({
    slug,
    area_id: plan.area_id,
    competency_id: plan.competency_id,
    theme: unit.title,
    scenario: plan.scenario,
    difficulty: plan.difficulty,
    risk_level: plan.risk_level,
    expires_on: expires.toISOString().slice(0, 10),
    stem: fixStemEnding(output.stem),
    exams: null,
    ...placed,
    quick: output.quick.trim(),
    key_why: output.key_why.trim(),
    reasoning: output.steps.map((s) => s.trim()).filter(Boolean).join("\n"),
    tip,
    pearl,
    competency_note: output.competency_note.trim(),
    theory: unit.theory,
    summary: unit.summary,
    claims: unit.refs.filter((r) => references.some((s) => s.id === r.source_id)),
    board_id: board.id,
    specialty: unit.specialty,
    topic: plan.theme,
    subtopic: plan.subtopic,
    tags: [...new Set([board.id, plan.area_id, slugify(unit.specialty), slugify(plan.theme), plan.competency_id, plan.difficulty])],
    knowledge_unit_id: unit.id,
    references,
  });
  return { question, notes };
}
