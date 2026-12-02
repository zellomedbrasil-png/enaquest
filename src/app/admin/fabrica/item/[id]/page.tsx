import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { StudyPanel } from "@/components/StudyPanel";
import { getItem, listAudits, must } from "@/lib/factory/store";
import { AREA_NAMES, type FactoryQuestion } from "@/lib/factory/types";
import { requireEditor } from "@/lib/server/session";
import { StudentPreview } from "./StudentPreview";
import { toPublicQuestion, type Reveal } from "@/lib/server/questions";
import { admin } from "@/lib/supabase/admin";
import { formatDateTime, LETTERS } from "@/lib/ui/labels";
import { editItemAction, publishItemAction, reviewItemAction } from "../../actions";
import { AuditPill, Messages, STATUS_LABEL, usd, type Query } from "../../ui";

const KIND_LABEL: Record<string, string> = {
  estrutura: "Estrutura e blocos",
  similaridade: "Similaridade",
  resolucao_cega: "Resolução às cegas",
  humana: "Revisão humana",
};

/** O revisor vê os quatro blocos exatamente como o aluno veria. */
const asReveal = (q: FactoryQuestion): Reveal => ({
  correctIndex: q.correct_index,
  quick: q.quick,
  reasoning: q.reasoning,
  distractors: q.distractors,
  tip: q.tip,
  pearl: q.pearl,
  competencyNote: q.competency_note,
  keyWhy: q.key_why ?? null,
  theory: q.theory ?? null,
  summary: q.summary ?? null,
  sources: q.references.map((source) => ({ ...source, locator: q.claims.find((claim) => claim.source_id === source.id)?.locator ?? null })),
  stats: { n: 0, correctPct: null, optionPct: [] },
});

function describe(details: Record<string, unknown>) {
  return Object.entries(details)
    .filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(" | ") : String(v)}`)
    .join(" · ");
}

export default async function ItemPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Query }) {
  await requireEditor();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const db = admin();
  const item = await getItem(db, id);
  if (!item) notFound();
  const query = await searchParams;
  const q = item.content;
  const canTest = item.status === "aprovado" || item.status === "publicado";
  if (query.modo === "aluno" && canTest && q) {
    return (
      <div style={{ display: "grid", gap: 16 }}>
        <Link href={`/admin/fabrica/lote/${item.batch_id}?status=${item.status}`}>Voltar às questões do lote</Link>
        <StudentPreview key={item.id} question={toPublicQuestion({ ...q, id: item.id, slug: item.slug })} reveal={asReveal(q)} />
      </div>
    );
  }
  const [audits, versions] = await Promise.all([
    listAudits(db, id),
    must<{ version: number; reason: string; created_at: string }[]>(
      db.from("factory_item_versions").select("version, reason, created_at").eq("item_id", id).order("version"),
    ),
  ]);

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <Messages query={query} />
      <p>
        <Link href={`/admin/fabrica/lote/${item.batch_id}`}>Voltar ao lote</Link>
      </p>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <strong style={{ marginRight: "auto" }}>
          {item.position}. {item.plan.theme}
        </strong>
        {canTest && q && <Link className="btn btn-ghost btn-sm" href={`/admin/fabrica/item/${item.id}?modo=aluno`}>Testar como aluno</Link>}
        <span className="pill">{STATUS_LABEL[item.status]}</span>
        {q && <AuditPill status={item.audit_status} />}
      </div>
      <p className="muted" style={{ fontSize: 14 }}>
        {AREA_NAMES[item.plan.area_id]} · {item.plan.specialty} · {item.plan.subtopic ?? "sem subassunto"} · {item.plan.difficulty} · versão {item.version} · custo
        estimado {usd(Number(item.estimated_cost))} · unidade {item.unit_id ?? "nenhuma"}
      </p>

      {!q && <div className="alert alert-error">{item.error ?? "Ainda não produzida."}</div>}

      {q && (
        <>
          <article className="card">
            <p className="stem">{q.stem}</p>
            <ol style={{ marginTop: 10, display: "grid", gap: 4 }}>
              {q.options.map((option, i) => (
                <li key={i} style={i === q.correct_index ? { color: "var(--ok)", fontWeight: 700 } : undefined}>
                  {LETTERS[i]}. {option} {i === q.correct_index ? "(gabarito)" : ""}
                </li>
              ))}
            </ol>
            <h3 style={{ fontSize: 16, marginTop: 12 }}>Justificativa do gabarito</h3>
            <p>{q.key_why ?? q.quick}</p>
            <h3 style={{ fontSize: 16, marginTop: 12 }}>Por que as outras estão erradas</h3>
            <ul style={{ listStyle: "disc", paddingLeft: 18 }}>
              {q.distractors.map((d) => (
                <li key={d.index}>
                  <strong>{LETTERS[d.index]}:</strong> {d.why}
                </li>
              ))}
            </ul>
            <h3 style={{ fontSize: 16, marginTop: 12 }}>Referências</h3>
            <ul style={{ listStyle: "disc", paddingLeft: 18, fontSize: 14 }}>
              {q.references.map((source) => (
                <li key={source.id}>
                  <a href={source.url} target="_blank" rel="noopener noreferrer">
                    {source.title}
                  </a>{" "}
                  ({source.publisher}, {source.year})
                  <ul style={{ listStyle: "circle", paddingLeft: 18 }}>
                    {q.claims
                      .filter((c) => c.source_id === source.id)
                      .map((c) => (
                        <li key={c.claim}>
                          {c.claim} <span className="dim">{c.locator}</span>
                        </li>
                      ))}
                  </ul>
                </li>
              ))}
            </ul>
            <p className="dim" style={{ fontSize: 13, marginTop: 8 }}>
              Tags: {q.tags.join(", ")}
            </p>
          </article>

          <StudyPanel reveal={asReveal(q)} wrong />

          <section className="card">
            <h2 style={{ fontSize: 18 }}>Auditoria</h2>
            <ul style={{ display: "grid", gap: 6, marginTop: 6 }}>
              {audits.map((audit, i) => (
                <li key={i} style={{ fontSize: 14, opacity: audit.version === item.version ? 1 : 0.55 }}>
                  <strong>{KIND_LABEL[audit.kind]}:</strong> {audit.result} (versão {audit.version}
                  {audit.model ? `, ${audit.model}` : ""}) {describe(audit.details)}
                </li>
              ))}
            </ul>
          </section>

          {["rascunho", "aprovado", "reprovado"].includes(item.status) && (
            <form action={reviewItemAction} className="card" style={{ display: "grid", gap: 8 }}>
              <h2 style={{ fontSize: 18 }}>Revisão</h2>
              <input type="hidden" name="id" value={item.id} />
              <label className="label" style={{ display: "grid", gap: 4 }}>
                Observação (fonte conferida, motivo da reprovação)
                <textarea className="textarea" name="note" defaultValue={item.review_note ?? ""} maxLength={1000} />
              </label>
              {item.audit_status === "alerta" && (
                <label>
                  <input type="checkbox" name="alerts" /> Li os alertas da auditoria
                </label>
              )}
              <label>
                <input type="checkbox" name="medical" /> Sou médico, li a questão inteira e conferi as fontes (publica com o selo de revisada por médico)
              </label>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="btn btn-primary btn-sm" name="decision" value="aprovar">
                  Aprovar
                </button>
                <button className="btn btn-danger btn-sm" name="decision" value="reprovar">
                  Reprovar
                </button>
              </div>
            </form>
          )}

          {item.status === "aprovado" && (
            <form action={publishItemAction} className="card" style={{ display: "grid", gap: 8 }}>
              <input type="hidden" name="id" value={item.id} />
              <p>Publicar coloca a questão no app dos alunos deste banco de dados.</p>
              <div>
                <button className="btn btn-primary btn-sm">Publicar no app</button>
              </div>
            </form>
          )}

          {item.status === "publicado" && (
            <p>
              Publicada. Para tirar do ar ou reportar, use o <Link href="/admin">painel editorial</Link>.
            </p>
          )}

          {["rascunho", "aprovado", "reprovado"].includes(item.status) && (
            <details className="card">
              <summary style={{ cursor: "pointer", fontWeight: 600 }}>Editar o conteúdo (JSON)</summary>
              <form action={editItemAction} style={{ display: "grid", gap: 8, marginTop: 8 }}>
                <input type="hidden" name="id" value={item.id} />
                <textarea
                  className="textarea"
                  name="content"
                  aria-label="Conteúdo em JSON"
                  defaultValue={JSON.stringify(q, null, 2)}
                  style={{ minHeight: 360, fontFamily: "monospace", fontSize: 13 }}
                />
                <p className="muted" style={{ fontSize: 13.5 }}>
                  reasoning é o &quot;Como pensar&quot;, um passo por linha (\n). tip e pearl formam a &quot;Dica de ouro&quot;. theory é a &quot;Revisão do tema&quot; e summary o
                  &quot;Resumo&quot;. Mudar enunciado, alternativas ou gabarito pede nova resolução às cegas pelo worker.
                </p>
                <div>
                  <button className="btn btn-ghost btn-sm">Gravar nova versão</button>
                </div>
              </form>
            </details>
          )}

          <p className="dim" style={{ fontSize: 13 }}>
            Versões: {versions.map((v) => `${v.version} (${v.reason}, ${formatDateTime(v.created_at)})`).join("; ")}
          </p>
        </>
      )}
    </div>
  );
}
