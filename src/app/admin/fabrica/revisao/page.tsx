import styles from "../factory.module.css";
import Link from "next/link";
import { StudyPanel } from "@/components/StudyPanel";
import type { CommentCheck, StoredComment } from "../../../../../scripts/factory/study";
import { reviewHref, reviewQueue, type QueueEntry, type QueueKind } from "@/lib/factory/review";
import { fetchAll, getItem, listAudits, must } from "@/lib/factory/store";
import { AREA_IDS, AREA_NAMES, COMPETENCY_IDS, DIFFICULTIES, type FactoryQuestion } from "@/lib/factory/types";
import type { Reveal } from "@/lib/server/questions";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import { parseSummary, parseTheory } from "@/lib/study/content";
import { LETTERS } from "@/lib/ui/labels";
import { Messages, STATUS_LABEL, type Query } from "../ui";
import { editAction } from "./actions";
import { ReviewBar } from "./ReviewBar";

const COMPETENCY_LABEL: Record<string, string> = {
  hipotese: "Hipótese diagnóstica",
  propedeutica: "Próximo exame",
  terapeutica: "Tratamento",
  urgencia: "Urgência",
  decisao: "Decisão de conduta",
  sus: "SUS e epidemiologia",
  etica: "Ética e comunicação",
};
const DIFFICULTY_LABEL: Record<string, string> = { facil: "Fácil", medio: "Média", dificil: "Difícil", muito_dificil: "Muito difícil" };
const KIND_LABEL: Record<string, string> = { estrutura: "Estrutura", similaridade: "Similaridade", resolucao_cega: "Resolução às cegas", humana: "Revisão humana" };

type Comment = Partial<StoredComment>;
type Shown = {
  title: string;
  facts: string[];
  stem: string;
  options: string[];
  correct: number | null;
  comment: Comment | null;
  warnings: { tone: "alert-error" | "alert-info"; text: string }[];
  audits: string[];
  needsAck: boolean;
  canPublish: boolean;
  decidable: boolean;
  replacement?: "working" | "exhausted";
  classification?: { area_id: string | null; curriculum_id: string | null; competency_id: string | null; difficulty: string | null; annulled: boolean };
};

const asReveal = (correct: number, c: Comment): Reveal => ({
  correctIndex: correct,
  quick: c.quick ?? "",
  reasoning: c.reasoning ?? "",
  distractors: c.distractors ?? [],
  tip: c.tip ?? "",
  pearl: c.pearl ?? "",
  competencyNote: c.competency_note ?? "",
  keyWhy: c.key_why ?? null,
  theory: parseTheory(c.theory),
  summary: parseSummary(c.summary),
  sources: [],
  stats: { n: 0, correctPct: null, optionPct: [] },
});

async function loadItem(id: string): Promise<Shown | null> {
  const db = admin();
  const item = await getItem(db, id);
  if (!item?.content) return null;
  const q: FactoryQuestion = item.content;
  const audits = (await listAudits(db, id)).filter((a) => a.version === item.version);
  return {
    replacement: item.version > 0 && (item.status === "pendente" || item.status === "gerando") ? "working" : item.version > 0 && item.status === "erro" ? "exhausted" : undefined,
    title: `Questão gerada: ${item.plan.theme}`,
    facts: [AREA_NAMES[item.plan.area_id], item.plan.specialty, COMPETENCY_LABEL[item.plan.competency_id], DIFFICULTY_LABEL[item.plan.difficulty], `versão ${item.version}`],
    stem: q.stem,
    options: q.options,
    correct: q.correct_index,
    comment: { ...q, claims: q.claims, theory: q.theory, summary: q.summary } as Comment,
    warnings: [
      ...(item.audit_status === "bloqueado" ? [{ tone: "alert-error" as const, text: "Esta versão não passou na auditoria. Acompanhe a substituição em Produção." }] : []),
      ...(item.audit_status === "pendente" ? [{ tone: "alert-info" as const, text: "Falta a conferência pelo worker." }] : []),
      ...(item.status !== "rascunho" ? [{ tone: "alert-info" as const, text: `Situação atual: ${STATUS_LABEL[item.status] ?? item.status}.` }] : []),
    ],
    audits: audits.map((a) => {
      const details = Object.entries(a.details)
        .filter(([, v]) => v !== null && v !== "" && v !== false && !(Array.isArray(v) && !v.length))
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(" | ") : String(v)}`)
        .join(" · ");
      return `${KIND_LABEL[a.kind]}: ${a.result}${a.model ? ` (${a.model})` : ""}${details ? ` — ${details}` : ""}`;
    }),
    needsAck: item.audit_status === "alerta",
    canPublish: item.status === "rascunho",
    decidable: ["rascunho", "reprovado", "aprovado"].includes(item.status),
  };
}

async function loadBank(id: string): Promise<Shown | null> {
  const db = admin();
  const row = await must<
    | (NonNullable<Shown["classification"]> & {
        stem: string;
        options: string[];
        correct_index: number | null;
        theme: string | null;
        specialty: string | null;
        year: number | null;
        number: number | null;
        class_status: string;
        classification: { confidence?: number; model?: string } | null;
        comment: StoredComment | null;
        comment_status: string;
        comment_check: CommentCheck | null;
        factory_boards: { name: string } | null;
      })
    | null
  >(
    db
      .from("factory_bank")
      .select(
        "stem, options, correct_index, annulled, area_id, curriculum_id, competency_id, difficulty, theme, specialty, year, number, class_status, classification, comment, comment_status, comment_check, factory_boards(name)",
      )
      .eq("id", id)
      .maybeSingle(),
  );
  if (!row) return null;
  const check = row.comment_check;
  const warnings: Shown["warnings"] = [];
  if (row.annulled) warnings.push({ tone: "alert-info", text: "Questão anulada pela banca." });
  if (row.class_status === "duvida") warnings.push({ tone: "alert-info", text: "Classificação em dúvida: confira o assunto abaixo." });
  if (row.comment_status === "rascunho") warnings.push({ tone: "alert-info", text: "Comentário da IA local, ainda sem conferência. Leia com desconfiança." });
  if (row.comment?.key_concern) warnings.push({ tone: "alert-error", text: `Gabarito questionado: ${row.comment.key_concern}` });
  if (check && !check.agrees) warnings.push({ tone: "alert-error", text: `O conferente respondeu ${check.answered}; o gabarito é ${check.key}.` });
  if (check?.dangerous_content) warnings.push({ tone: "alert-error", text: `Conteúdo perigoso: ${check.dangerous_content}` });
  if (check?.copied) warnings.push({ tone: "alert-error", text: "O texto está parecido demais com o material de apoio." });
  for (const error of check?.errors ?? []) warnings.push({ tone: error.severity === "critico" ? "alert-error" : "alert-info", text: `${error.field}: ${error.problem}` });

  return {
    title: [row.factory_boards?.name, row.year, row.number ? `questão ${row.number}` : null].filter(Boolean).join(" · ") || "Questão de prova",
    facts: [
      row.area_id ? AREA_NAMES[row.area_id as keyof typeof AREA_NAMES] : "Sem classificação",
      row.specialty,
      row.theme,
      row.competency_id ? COMPETENCY_LABEL[row.competency_id] : null,
      row.difficulty ? DIFFICULTY_LABEL[row.difficulty] : null,
      row.classification?.confidence !== undefined ? `confiança ${Math.round(row.classification.confidence * 100)}%` : null,
    ].filter((f): f is string => Boolean(f)),
    stem: row.stem,
    options: row.options,
    correct: row.correct_index,
    comment: row.comment,
    warnings,
    audits: check ? [`Conferido por ${check.model}`] : [],
    needsAck: false,
    canPublish: false,
    decidable: true,
    classification: row,
  };
}

function Field({ name, label, value, rows = 2 }: { name: string; label: string; value: string; rows?: number }) {
  return (
    <label className="label" style={{ display: "grid", gap: 4 }}>
      {label}
      <textarea className="textarea" name={name} rows={rows} defaultValue={value} />
    </label>
  );
}

async function Editor({ kind, id, shown }: { kind: QueueKind; id: string; shown: Shown }) {
  const c = shown.comment;
  const nodes = shown.classification
    ? await fetchAll<{ id: string; area_id: string; topic: string; subtopic: string | null }>((a, b) =>
        admin().from("factory_curriculum").select("id, area_id, topic, subtopic").order("area_id").order("topic").range(a, b),
      )
    : [];
  const pick = (name: string, label: string, value: string | null, options: [string, string][]) => (
    <label className="label" style={{ display: "grid", gap: 4 }}>
      {label}
      <select className="select" name={name} defaultValue={value ?? ""}>
        <option value="">—</option>
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <details id="editar" className={styles.workPanel}>
      <summary>Editar questão</summary>
      <form key={id} action={editAction} style={{ display: "grid", gap: 8, marginTop: 8 }}>
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="id" value={id} />
        {shown.classification && (
          <>
            {pick("area_id", "Área", shown.classification.area_id, AREA_IDS.map((a) => [a, AREA_NAMES[a]]))}
            {pick(
              "curriculum_id",
              "Assunto (define a área)",
              shown.classification.curriculum_id,
              nodes.map((n) => [n.id, `${AREA_NAMES[n.area_id as keyof typeof AREA_NAMES]} · ${n.topic}${n.subtopic ? `: ${n.subtopic}` : ""}`]),
            )}
            {pick("competency_id", "Competência", shown.classification.competency_id, COMPETENCY_IDS.map((k) => [k, COMPETENCY_LABEL[k]]))}
            {pick("difficulty", "Dificuldade", shown.classification.difficulty, DIFFICULTIES.map((k) => [k, DIFFICULTY_LABEL[k]]))}
            <label>
              <input type="checkbox" name="annulled" defaultChecked={shown.classification.annulled} /> Anulada
            </label>
          </>
        )}
        <Field name="stem" label="Enunciado" value={shown.stem} rows={6} />
        {[0, 1, 2, 3, 4].map((i) => (
          <label key={i} className="label" style={{ display: "grid", gap: 4 }}>
            Alternativa {LETTERS[i]}
            <input className="input" name={`option.${i}`} defaultValue={shown.options[i] ?? ""} />
          </label>
        ))}
        <label className="label" style={{ display: "grid", gap: 4 }}>
          Gabarito
          <select className="select" name="correct" defaultValue={shown.correct ?? ""}>
            <option value="">sem gabarito</option>
            {[0, 1, 2, 3, 4].map((i) => (
              <option key={i} value={i}>
                {LETTERS[i]}
              </option>
            ))}
          </select>
        </label>
        {c && (
          <>
            <Field name="quick" label="Resposta rápida" value={c.quick ?? ""} />
            <Field name="key_why" label="Por que a correta é correta" value={c.key_why ?? ""} rows={3} />
            <Field name="reasoning" label="Como pensar (um passo por linha)" value={c.reasoning ?? ""} rows={5} />
            {[0, 1, 2, 3, 4]
              .filter((i) => i !== shown.correct && i < shown.options.length)
              .map((i) => (
                <Field key={i} name={`why.${i}`} label={`Por que ${LETTERS[i]} está errada`} value={c.distractors?.find((d) => d.index === i)?.why ?? ""} />
              ))}
            <Field name="tip" label="Macete" value={c.tip ?? ""} />
            <Field name="pearl" label="Armadilha" value={c.pearl ?? ""} />
            <Field name="competency_note" label="O que a questão cobra" value={c.competency_note ?? ""} />
          </>
        )}
        <div>
          <button className="btn btn-ghost btn-sm">Gravar alterações</button>
        </div>
      </form>
    </details>
  );
}

export default async function ReviewPage({ searchParams }: { searchParams: Query }) {
  await requireEditor();
  const [query, queue] = await Promise.all([searchParams, reviewQueue(admin())]);
  const kind: QueueKind | null = query.t === "item" || query.t === "banco" ? query.t : null;
  const wanted = kind && typeof query.id === "string" && /^[0-9a-f-]{36}$/.test(query.id) ? { kind, id: query.id } : null;
  const current: Pick<QueueEntry, "kind" | "id"> | undefined = wanted ?? queue[0];
  const shown = current ? await (current.kind === "item" ? loadItem(current.id) : loadBank(current.id)) : null;

  if (!current || !shown) {
    return (
      <div style={{ display: "grid", gap: 12 }}>
        <Messages query={query} />
        <div className="card">
          <h2 style={{ fontSize: 18 }}>Nada para revisar</h2>
          <p className="muted">
            Traga questões em <Link href="/admin/fabrica/entrada">Colar e importar</Link> ou crie um lote em <Link href="/admin/fabrica/producao">Produção</Link>.
          </p>
        </div>
      </div>
    );
  }

  if (shown.replacement) {
    return (
      <section className={styles.workPanel}>
        <h2>{shown.replacement === "working" ? "Questão em substituição" : "Tentativas de geração encerradas"}</h2>
        <p>{shown.replacement === "working"
          ? "O worker vai gerar e auditar outro caso para esta posição do lote."
          : "A questão ficou fora da fila de aprovação. Consulte o resultado do lote em Produção."}</p>
        <div className={styles.pageHead}>
          <Link className={styles.textLink} href="/admin/fabrica/producao">Acompanhar produção</Link>
          <Link className={styles.textLink} href="/admin/fabrica/revisao/lote">Ver questões prontas para aprovar</Link>
        </div>
      </section>
    );
  }

  const position = queue.findIndex((e) => e.id === current.id);
  // Questão já decidida sai da fila: a próxima passa a ser a primeira que sobrou.
  const prev = position > 0 ? queue[position - 1] : null;
  const next = position >= 0 ? (queue[position + 1] ?? null) : (queue[0] ?? null);

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <Messages query={query} />
      <header className={styles.reviewHead}>
        <p>{position >= 0 ? `Revisão · ${position + 1} de ${queue.length} na fila · ${queue[position].reason}` : `Fora da fila · ${queue.length} esperando`}</p>
        <div className={styles.pageHead}><h2>{shown.title}</h2><Link className={styles.textLink} href="/admin/fabrica/revisao/lote">Aprovação em massa</Link></div>
        <p>{shown.facts.join(" · ")}</p>
      </header>
      {shown.warnings.map((warning, i) => (
        <div key={i} className={`alert ${warning.tone}`}>
          {warning.text}
        </div>
      ))}

      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", alignItems: "start" }}>
        <div style={{ display: "grid", gap: 12 }}>
          <article className={styles.workPanel}>
            <p className="stem">{shown.stem}</p>
            <ol className={styles.options}>
              {shown.options.map((option, i) => (
                <li key={i} data-correct={i === shown.correct || undefined}>
                  {LETTERS[i]}. {option} {i === shown.correct ? "(gabarito)" : ""}
                  {shown.comment?.distractors?.find((d) => d.index === i) && i !== shown.correct && (
                    <span className="muted" style={{ display: "block", fontSize: 13.5 }}>
                      {shown.comment.distractors.find((d) => d.index === i)!.why}
                    </span>
                  )}
                </li>
              ))}
            </ol>
            {shown.comment?.key_why && (
              <p style={{ marginTop: 10 }}>
                <strong>Por quê:</strong> {shown.comment.key_why}
              </p>
            )}
            {(shown.comment?.claims?.length ?? 0) > 0 && (
              <details className={styles.disclosure}><summary>Referências do comentário</summary><ul className={styles.caption}>
                {shown.comment!.claims!.map((claim, i) => (
                  <li key={i}>
                    {claim.claim} <span className="dim">({claim.source_id}, {claim.locator})</span>
                  </li>
                ))}
              </ul></details>
            )}
          </article>
          {shown.audits.length > 0 && (
            <details className={styles.workPanel} open={shown.needsAck || shown.warnings.some(w => w.tone === "alert-error")}><summary>Resultados da auditoria</summary><ul className={styles.caption}>
              {shown.audits.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul></details>
          )}
        </div>
        <div style={{ display: "grid", gap: 12 }}>
          <ReviewBar
            key={`barra-${current.id}`}
            kind={current.kind}
            id={current.id}
            prevHref={prev ? reviewHref(prev) : null}
            nextHref={next ? reviewHref(next) : null}
            needsAck={shown.needsAck}
            canPublish={shown.canPublish}
            decidable={shown.decidable}
          />
          {shown.comment && shown.correct !== null && <details className={styles.workPanel}><summary>Comentário de estudo</summary><StudyPanel key={`blocos-${current.id}`} reveal={asReveal(shown.correct, shown.comment)} wrong /></details>}
        </div>
      </div>

      {shown.decidable && <Editor kind={current.kind} id={current.id} shown={shown} />}
    </div>
  );
}
