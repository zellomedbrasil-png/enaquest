// Os quatro blocos pedagógicos oficiais. Para mudar um nome na tela, mude só aqui.
export const BLOCKS = {
  topic_review: { title: "Revisão do tema", lead: "A teoria por trás" },
  gold_tip: { title: "Dica de ouro", lead: "Macete e armadilha" },
  how_to_think: { title: "Como pensar", lead: "Passo a passo" },
  quick_summary: { title: "Resumo", lead: "Para revisar rápido" },
} as const;

export type BlockId = keyof typeof BLOCKS;

/** "Como pensar" é guardado em texto, um passo por linha. Texto antigo de um parágrafo vira um passo só. */
export function thinkingSteps(reasoning: string): string[] {
  return reasoning
    .split(/\r?\n+/)
    .map((line) => line.replace(/^\s*(\d+[.)]|[-•])\s*/, "").trim())
    .filter(Boolean);
}
