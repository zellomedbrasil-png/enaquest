import { describe, expect, it } from "vitest";
import { LotSchema } from "../../../scripts/pipeline/schema";
import { loadReference } from "../../../scripts/factory/seed";
import { thinkingSteps } from "../study/blocks";
import { assembleQuestion, placeKey, type DraftOutput } from "./assemble";
import { blockTexts, overallStatus, similarityAudit, structureAudit } from "./audit";
import { analyzeStyle, DEFAULT_BOARDS, recalibrate } from "./boards";
import { guessArea, splitTheme } from "./curriculum";
import { toJsonl, toLot, toRecord, type ExportableItem } from "./export";
import { ingest, parseAnswerKey, parseCsv, parseExam } from "./ingest";
import { planBatch } from "./planner";

const reference = loadReference();
const board = DEFAULT_BOARDS[0];
const unit = reference.units.find((u) => u.area_id === "clinica")!;
const plan = planBatch({ board, areas: ["clinica"], quantity: 1, units: reference.units, seed: "t" })[0];

const output: DraftOutput = {
  stem: "Homem de 58 anos chega à UPA com queixa de três dias de evolução, sinais vitais estáveis e exame físico sem alterações relevantes. Não usa medicamentos e nega alergias. Qual é a conduta indicada?",
  options: ["Observar e reavaliar em seis horas", "Iniciar antibiótico e dar alta hoje", "Solicitar exame confirmatório antes", "Encaminhar ao ambulatório da área"],
  correct_index: 0,
  key_why: "Os dados do caso mostram estabilidade clínica e ausência de sinais de gravidade, o que permite observação com reavaliação programada.",
  quick: "Paciente estável sem sinais de gravidade pede observação e reavaliação.",
  steps: ["Separar o que no caso indica gravidade.", "Decidir se há urgência pelos sinais vitais.", "Escolher a medida proporcional ao risco encontrado."],
  distractors: [
    { index: 1, why: "Não há foco infeccioso descrito que justifique antibiótico." },
    { index: 2, why: "O exame não muda a conduta imediata neste cenário." },
    { index: 3, why: "Encaminhar sem reavaliar deixa o paciente sem seguimento." },
  ],
  tip: "Estabilidade clínica pede a medida menos invasiva primeiro.",
  pearl: "A alternativa mais agressiva costuma atrair quem não leu os sinais vitais.",
  competency_note: "Avalia a decisão proporcional ao risco do paciente.",
};

const assemble = (extra: Partial<DraftOutput> = {}, keyPosition = 2) =>
  assembleQuestion({ output: { ...output, ...extra }, plan: { ...plan, key_position: keyPosition }, unit, board, sources: reference.sources, slug: "fab-teste-1" });

const item = (content = assemble().question): ExportableItem => ({
  id: "00000000-0000-0000-0000-000000000001",
  version: 1,
  audit_status: "passou",
  status: "aprovado",
  estimated_cost: 0,
  real_cost: 0,
  content,
});

describe("conhecimento montado sem IA", () => {
  it("gera unidades com revisão, resumo e fonte a partir do acervo", () => {
    expect(reference.units.length).toBeGreaterThan(100);
    for (const u of reference.units) {
      expect(u.theory.intro.length).toBeGreaterThan(10);
      expect(u.summary.points.length).toBeGreaterThanOrEqual(3);
      expect(u.refs.length).toBeGreaterThan(0);
    }
  });
  it("monta a grade com especialidade, assunto e subassunto", () => {
    expect(reference.curriculum.length).toBeGreaterThan(100);
    expect(splitTheme("Hipertensão arterial: diagnóstico")).toEqual({ topic: "Hipertensão arterial", subtopic: "diagnóstico" });
    expect(guessArea("Gestante de 30 semanas procura a maternidade")).toBe("go");
  });
});

describe("planejamento do lote", () => {
  const plans = planBatch({ board, areas: ["clinica", "pediatria", "go"], quantity: 100, units: reference.units, seed: "piloto" });
  it("respeita quantidade e proporção da banca", () => {
    expect(plans).toHaveLength(100);
    const count = (area: string) => plans.filter((p) => p.area_id === area).length;
    expect(count("clinica") + count("pediatria") + count("go")).toBe(100);
    expect(count("clinica")).toBeGreaterThan(count("go"));
  });
  it("equilibra o gabarito entre as letras", () => {
    for (let letter = 0; letter < 4; letter++) expect(plans.filter((p) => p.key_position === letter)).toHaveLength(25);
  });
  it("espalha as unidades antes de repetir", () => {
    expect(new Set(plans.map((p) => p.unit_id)).size).toBeGreaterThan(60);
  });
  it("recusa área sem unidade de conhecimento", () => {
    expect(() => planBatch({ board, areas: ["mental"], quantity: 2, units: [], seed: "x" })).toThrow(/unidade de conhecimento/);
  });
});

describe("montagem da questão", () => {
  it("move o gabarito sem perder a ligação com as justificativas", () => {
    const placed = placeKey({ options: ["a", "b", "c", "d"], correct_index: 0, distractors: [{ index: 2, why: "sobre c" }] }, 2);
    expect(placed.options[2]).toBe("a");
    expect(placed.correct_index).toBe(2);
    expect(placed.options[placed.distractors[0].index]).toBe("c");
  });
  it("traz os quatro blocos, referências e dados obrigatórios", () => {
    const { question } = assemble();
    expect(question.correct_index).toBe(2);
    const blocks = blockTexts(question);
    expect(Object.keys(blocks)).toEqual(["topic_review", "gold_tip", "how_to_think", "quick_summary"]);
    for (const text of Object.values(blocks)) expect(text.length).toBeGreaterThan(40);
    expect(question.theory).toEqual(unit.theory);
    expect(question.references.length).toBeGreaterThan(0);
    expect(question.knowledge_unit_id).toBe(unit.id);
    expect(thinkingSteps(question.reasoning)).toHaveLength(3);
  });
  it("aproveita o macete da unidade quando o modelo devolve um raso", () => {
    const { question, notes } = assemble({ tip: "Grupo C" });
    expect(question.tip).toBe(unit.exam_tips[0]);
    expect(notes.length).toBe(1);
  });
});

describe("auditoria local", () => {
  it("aprova uma questão bem formada", () => {
    expect(structureAudit(assemble().question, 4).result).toBe("ok");
  });
  it("bloqueia menção a letra, ao material e passos de menos", () => {
    const problems = (extra: Partial<DraftOutput>) => JSON.stringify(structureAudit(assemble(extra).question, 4).details.problems);
    expect(problems({ quick: "A alternativa A é a correta neste caso clínico." })).toContain("letra");
    expect(problems({ key_why: "Conforme o material, a observação é a medida indicada para este paciente estável." })).toContain("material");
    expect(problems({ steps: ["Um passo só, sem sequência nenhuma."] })).toContain("3 passos");
  });
  it("bloqueia quando os blocos são cópias uns dos outros", () => {
    const question = assemble().question;
    const copy = { ...question, tip: question.theory!.intro, pearl: question.theory!.intro, reasoning: [question.theory!.intro, question.theory!.intro, question.theory!.intro].join("\n"), competency_note: question.theory!.intro };
    expect(structureAudit(copy, 4).result).toBe("bloqueio");
  });
  it("bloqueia enunciado repetido e deixa passar um diferente", () => {
    const corpus = [{ id: "banco:1", stem: output.stem }];
    expect(similarityAudit(output.stem, corpus).result).toBe("bloqueio");
    expect(similarityAudit("Lactente de seis meses é levado à unidade básica para consulta de rotina de puericultura.", corpus).result).toBe("ok");
  });
  it("só libera depois da resolução às cegas, e o bloqueio prevalece", () => {
    expect(overallStatus([{ kind: "estrutura", result: "ok" }])).toBe("pendente");
    expect(overallStatus([{ kind: "estrutura", result: "ok" }, { kind: "resolucao_cega", result: "ok" }])).toBe("passou");
    expect(overallStatus([{ kind: "similaridade", result: "alerta" }, { kind: "resolucao_cega", result: "ok" }])).toBe("alerta");
    expect(overallStatus([{ kind: "resolucao_cega", result: "bloqueio" }])).toBe("bloqueado");
  });
});

describe("ingestão", () => {
  it("lê CSV com aspas e ponto e vírgula", () => {
    const rows = parseCsv('numero;enunciado;alternativa_a;gabarito\n1;"Texto; com ""aspas""";Uma;A\n');
    expect(rows[0].enunciado).toBe('Texto; com "aspas"');
  });
  it("registra erros sem derrubar o arquivo e deduplica", () => {
    const line = JSON.stringify({ enunciado: "Qual é a conduta para este paciente estável?", alternativas: ["a", "b", "c", "d"], gabarito: "B" });
    const result = ingest(`${line}\n{quebrado\n${line}\n{"enunciado":"curto"}`, "jsonl");
    expect(result.questions).toHaveLength(1);
    expect(result.questions[0].correct_index).toBe(1);
    expect(result.duplicates).toBe(1);
    expect(result.errors).toHaveLength(2);
  });
  it("extrai prova em texto corrido (PDF) com gabarito", () => {
    const text = "QUESTÃO 1\nPaciente de 30 anos procura a unidade com febre há dois dias.\nQual é a conduta?\nA) Hidratar e orientar.\nB) Internar.\nC) Pedir tomografia.\nD) Prescrever antibiótico.\n";
    const result = ingest(text, "pdf", parseAnswerKey("1 - A"));
    expect(result.errors).toEqual([]);
    expect(result.questions[0].options).toHaveLength(4);
    expect(result.questions[0].options[3]).toBe("Prescrever antibiótico.");
    expect(result.questions[0].correct_index).toBe(0);
  });
  const alternatives = (letters = "ABCD", style = (l: string) => `${l}) `) => [...letters].map((l) => `${style(l)}Opção ${l} do caso.`).join("\n");
  const stem = (n: number) => `Paciente número ${n} procura a unidade com febre há dois dias. Qual é a conduta?`;

  it("entende numeração '1.' sem se confundir com lista no enunciado", () => {
    const text = `1. ${stem(1)}
Achados:
1. Febre alta.
2. Tosse seca.
${alternatives()}
2. ${stem(2)}
${alternatives("ABCDE", (l) => `(${l}) `)}
`;
    const { questions, errors } = parseExam(text, parseAnswerKey("1 B  2 ANULADA"));
    expect(errors).toEqual([]);
    expect(questions.map((q) => [q.number, q.options.length, q.key, q.annulled])).toEqual([
      [1, 4, "B", false],
      [2, 5, null, true],
    ]);
    expect(questions[0].stem).toContain("Tosse seca.");
  });
  it("lê 'Questão 01 -' com gabarito no fim do caderno", () => {
    const block = (n: string) => `Questão ${n} - ${stem(Number(n))}
${alternatives("ABCD", (l) => `${l}. `)}`;
    const { questions } = parseExam(`${block("01")}
${block("02")}
${block("03")}
GABARITO
01 A
02 C
03 D
`);
    expect(questions.map((q) => q.key)).toEqual(["A", "C", "D"]);
    expect(questions[2].options[3]).toBe("Opção D do caso.");
  });
  it("aceita uma questão colada sem número, com o gabarito na própria colagem", () => {
    const { questions } = parseExam(`${stem(9)}
(A) Um. (B) Dois. (C) Três. (D) Quatro. (E) Cinco.
Gabarito: letra E
`);
    expect(questions).toHaveLength(1);
    expect(questions[0]).toMatchObject({ number: null, key: "E" });
    expect(questions[0].options).toHaveLength(5);
    expect(questions[0].warnings).toEqual([]);
  });
  it("tira cabeçalho repetido entre páginas", () => {
    const page = (n: number) => `PROVA DE RESIDENCIA 2024
${n}) ${stem(n)}
${alternatives()}
`;
    const { questions } = parseExam([page(1), page(2), page(3)].join(""));
    expect(questions).toHaveLength(3);
    expect(questions.every((q) => !q.options.join(" ").includes("PROVA DE"))).toBe(true);
  });
  it("mede o estilo sem IA", () => {
    const stats = analyzeStyle([{ stem: "Paciente atendido na UBS com dengue. Qual é a conduta?", area_id: "clinica" }]);
    expect(stats.question_types.conduta).toBe(1);
    expect(stats.scenarios.UBS).toBe(1);
  });
});

describe("exportação", () => {
  it("gera um lote que o app sabe importar", () => {
    const lot = toLot("fabrica-teste", [item()], "teste");
    expect(() => LotSchema.parse(lot)).not.toThrow();
    expect(lot.questions[0].theory).toBeDefined();
    expect(lot.sources.length).toBeGreaterThan(0);
  });
  it("leva os quatro blocos pelos nomes técnicos", () => {
    const record = toRecord(item());
    expect(record.blocks.topic_review.label).toBe("Revisão do tema");
    expect(record.blocks.gold_tip.label).toBe("Dica de ouro");
    expect(record.blocks.how_to_think.steps).toHaveLength(3);
    expect(record.blocks.quick_summary.label).toBe("Resumo");
    expect(toJsonl([item()]).trim().split("\n")).toHaveLength(1);
  });
});

describe("DNA da banca", () => {
  const rows = Array.from({ length: 80 }, (_, i) => ({
    stem: "Paciente atendido na unidade com queixa há dois dias, sem outros sintomas. Qual é a conduta?",
    options: ["a", "b", "c", "d", "e"],
    area_id: i < 60 ? ("cirurgia" as const) : ("clinica" as const),
    difficulty: "dificil" as const,
    curriculum_id: i < 60 ? "tema-a" : "tema-b",
    class_status: "conferida",
  }));

  it("aproxima o perfil do que foi importado, sem zerar o ponto de partida", () => {
    const next = recalibrate(board, rows, new Map([["tema-a", "Abdome agudo"]]));
    expect(next.options_count).toBe(5);
    expect(next.basis).toBe("medido");
    expect(next.profile.area_shares.cirurgia!).toBeGreaterThan(0.55);
    expect(next.profile.area_shares.pediatria!).toBeGreaterThan(0);
    expect(next.profile.recurrent_topics[0]).toBe("Abdome agudo");
  });
  it("com poucas questões conferidas continua provisório", () => {
    expect(recalibrate(board, rows.slice(0, 10)).basis).toBe("provisorio");
  });
});
