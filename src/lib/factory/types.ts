// Formatos da fábrica. A questão é a mesma do app (LotQuestion) mais os dados de produção.
import { z } from "zod";
import { AREA_IDS, COMPETENCY_IDS, DIFFICULTIES, LotQuestionSchema, SourceSchema } from "../../../scripts/pipeline/schema";
import { SummarySchema, TheorySchema } from "../study/content";

export { AREA_IDS, COMPETENCY_IDS, DIFFICULTIES };
export type AreaId = (typeof AREA_IDS)[number];
export type CompetencyId = (typeof COMPETENCY_IDS)[number];
export type Difficulty = (typeof DIFFICULTIES)[number];

export const AREA_NAMES: Record<AreaId, string> = {
  clinica: "Clínica Médica",
  pediatria: "Pediatria",
  go: "Ginecologia e Obstetrícia",
  cirurgia: "Cirurgia Geral",
  mental: "Saúde Mental",
  coletiva: "Saúde Coletiva",
  mfc: "Medicina de Família e Comunidade",
};

/** Provedores: "ollama" roda no computador (sem custo), "openrouter" é pago, "simulado" é para testes. */
export const PROVIDERS = ["ollama", "openrouter", "simulado"] as const;
export type Provider = (typeof PROVIDERS)[number];

export const ClaimSchema = z.object({ claim: z.string(), source_id: z.string(), locator: z.string() });

export const UnitSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  curriculum_id: z.string().nullable().default(null),
  area_id: z.enum(AREA_IDS),
  specialty: z.string().min(2),
  title: z.string().min(3),
  theory: TheorySchema,
  summary: SummarySchema,
  frequent_errors: z.array(z.string()).default([]),
  exam_tips: z.array(z.string()).default([]),
  refs: z.array(ClaimSchema).default([]),
  competencies: z.array(z.enum(COMPETENCY_IDS)).default([]),
  origin: z.enum(["acervo", "ia", "manual"]).default("acervo"),
});
export type KnowledgeUnit = z.infer<typeof UnitSchema>;

export const BoardProfileSchema = z.object({
  style: z.array(z.string()).default([]),
  area_shares: z.partialRecord(z.enum(AREA_IDS), z.number()).default({}),
  difficulty_weights: z.partialRecord(z.enum(DIFFICULTIES), z.number()).default({}),
  stem_words: z.object({ min: z.number(), max: z.number() }).default({ min: 40, max: 180 }),
  recurrent_topics: z.array(z.string()).default([]),
  notes: z.string().default(""),
});
export type BoardProfile = z.infer<typeof BoardProfileSchema>;

export type Board = {
  id: string;
  name: string;
  options_count: number;
  basis: "medido" | "provisorio";
  profile: BoardProfile;
  stats: Record<string, unknown> | null;
  custom: boolean;
};

/** O que se planeja para um item antes de chamar qualquer modelo. */
export const PlanSchema = z.object({
  area_id: z.enum(AREA_IDS),
  specialty: z.string(),
  theme: z.string(),
  subtopic: z.string().nullable(),
  competency_id: z.enum(COMPETENCY_IDS),
  scenario: z.string(),
  difficulty: z.enum(DIFFICULTIES),
  risk_level: z.enum(["normal", "alto"]),
  unit_id: z.string().nullable(),
  /** Posição que a alternativa correta deve ocupar, para equilibrar o gabarito sem IA. */
  key_position: z.number().int().min(0).max(4),
});
export type Plan = z.infer<typeof PlanSchema>;

/** Questão completa produzida pela fábrica. */
export const FactoryQuestionSchema = LotQuestionSchema.extend({
  board_id: z.string(),
  specialty: z.string(),
  topic: z.string(),
  subtopic: z.string().nullable(),
  tags: z.array(z.string()).min(1),
  knowledge_unit_id: z.string().nullable(),
  /** Fontes completas citadas em "claims", para a exportação ser autossuficiente. */
  references: z.array(SourceSchema),
});
export type FactoryQuestion = z.infer<typeof FactoryQuestionSchema>;
