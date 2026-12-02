// Auditoria mínima: as partes locais (estrutura, quatro blocos, similaridade) e o resultado geral.
// A resolução às cegas por um modelo fica no worker (scripts/factory/pipeline.ts).
import { lintDraft } from "../../../scripts/pipeline/lint";
import { thinkingSteps } from "../study/blocks";
import { FactoryQuestionSchema, type FactoryQuestion } from "./types";
import { nearest, similarity, SIMILARITY_ALERT, SIMILARITY_BLOCK, type CorpusEntry } from "./text";

export type AuditKind = "estrutura" | "similaridade" | "resolucao_cega" | "humana";
export type AuditResult = "ok" | "alerta" | "bloqueio";
export type Audit = { kind: AuditKind; result: AuditResult; details: Record<string, unknown>; model?: string | null };
export type AuditStatus = "pendente" | "passou" | "alerta" | "bloqueado";

const LETTER_REFERENCE = /\b(alternativa|opção|opcao|letra|item)\s+[A-E]\b|\b(primeira|segunda|terceira|quarta|quinta|última)\s+(alternativa|opção)/i;

// O aluno não vê o material de base: citá-lo é vazamento do pedido feito ao modelo.
const MATERIAL_REFERENCE = /\b(no|o|ao|pelo|do|conforme|segundo)\s+material\b|\bmaterial (fornecido|de apoio|apresentado)\b|\b(texto|resumo) fornecido\b/i;

/** O texto de cada um dos quatro blocos pedagógicos, como o aluno vê. */
export function blockTexts(q: FactoryQuestion) {
  const theory = q.theory
    ? [q.theory.title, q.theory.intro, ...q.theory.sections.flatMap((s) => [s.heading, s.body ?? "", ...(s.items ?? [])]), q.theory.alert ?? ""].join(" ")
    : "";
  const summary = q.summary ? [q.summary.title, ...q.summary.points.flatMap((p) => [p.label, p.text, ...(p.sub ?? [])])].join(" ") : "";
  return {
    topic_review: theory.trim(),
    gold_tip: `${q.tip} ${q.pearl}`.trim(),
    how_to_think: `${q.reasoning} ${q.competency_note}`.trim(),
    quick_summary: summary.trim(),
  };
}

export function structureAudit(question: unknown, optionsCount: number): Audit {
  const parsed = FactoryQuestionSchema.safeParse(question);
  if (!parsed.success) {
    return {
      kind: "estrutura",
      result: "bloqueio",
      details: { problems: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`) },
    };
  }
  const q = parsed.data;
  const problems: string[] = [];
  const warnings: string[] = [];

  for (const issue of lintDraft(q, { expectedOptions: optionsCount })) (issue.fatal ? problems : warnings).push(issue.message);

  const blocks = blockTexts(q);
  const missing = Object.entries(blocks).filter(([, text]) => text.split(/\s+/).length < 6);
  if (missing.length) problems.push(`Bloco pedagógico vazio ou raso: ${missing.map(([id]) => id).join(", ")}.`);
  if (thinkingSteps(q.reasoning).length < 3) problems.push('"Como pensar" precisa de pelo menos 3 passos.');

  const ids = Object.keys(blocks) as (keyof typeof blocks)[];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      if (similarity(blocks[ids[i]], blocks[ids[j]]) >= 0.5) problems.push(`Os blocos ${ids[i]} e ${ids[j]} dizem quase a mesma coisa.`);
    }
  }

  const free = [q.quick, q.key_why ?? "", q.reasoning, q.tip, q.pearl, ...q.distractors.map((d) => d.why)];
  if (free.some((t) => LETTER_REFERENCE.test(t))) problems.push("O comentário cita alternativa pela letra ou posição, e elas são embaralhadas.");

  if ([q.stem, ...q.options, ...free].some((t) => MATERIAL_REFERENCE.test(t))) {
    problems.push("O texto cita 'o material' de base, que o aluno não vê. Reescreva sem essa referência.");
  }

  if (!q.references.length || !q.claims.length) problems.push("Sem referência rastreável.");
  else warnings.push("Referências herdadas da unidade de conhecimento: conferir se sustentam esta questão.");

  const onlyInherited = warnings.length === 1 && warnings[0].startsWith("Referências herdadas");
  return {
    kind: "estrutura",
    result: problems.length ? "bloqueio" : warnings.length && !onlyInherited ? "alerta" : "ok",
    details: { problems, warnings },
  };
}

export function similarityAudit(stem: string, corpus: CorpusEntry[]): Audit {
  const found = nearest(stem, corpus);
  const score = found?.score ?? 0;
  return {
    kind: "similaridade",
    result: score >= SIMILARITY_BLOCK ? "bloqueio" : score >= SIMILARITY_ALERT ? "alerta" : "ok",
    details: { nearest: found?.id ?? null, score: Math.round(score * 100) / 100, compared: corpus.length },
  };
}

/** Pior resultado entre as auditorias. Sem a resolução às cegas, continua pendente. */
export function overallStatus(audits: Pick<Audit, "kind" | "result">[]): AuditStatus {
  if (audits.some((a) => a.result === "bloqueio")) return "bloqueado";
  if (!audits.some((a) => a.kind === "resolucao_cega")) return "pendente";
  return audits.some((a) => a.result === "alerta") ? "alerta" : "passou";
}
