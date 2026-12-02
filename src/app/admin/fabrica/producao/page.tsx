import styles from "../factory.module.css";
import Link from "next/link";
import { batchSummaries, studentPerformance } from "@/lib/factory/store";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import { formatDateTime } from "@/lib/ui/labels";
import { Messages, STATUS_LABEL, usd, type Query } from "../ui";

export default async function ProductionPage({ searchParams }: { searchParams: Query }) {
  await requireEditor();
  const db = admin();
  const [query, batches, performance] = await Promise.all([searchParams, batchSummaries(db), studentPerformance(db)]);

  return (
    <div className={styles.dashboard}>
      <Messages query={query} />
      <header className={styles.pageHead}>
        <h2>Lotes de produção <small>{batches.length}</small></h2>
        <Link href="/admin/fabrica/novo" className="btn btn-primary btn-sm">
          Novo lote
        </Link>
      </header>
      <section style={{ display: "grid", gap: 8 }}>
        {batches.map((batch) => {
          const done = batch.counts.rascunho + batch.counts.aprovado + batch.counts.publicado + batch.counts.reprovado;
          return (
            <article key={batch.id} className={styles.workPanel}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <Link href={`/admin/fabrica/lote/${batch.id}`} style={{ fontWeight: 700, marginRight: "auto" }}>
                  {batch.name}
                </Link>
                <span className="pill">{STATUS_LABEL[batch.status]}</span>

              </div>
              {batch.pause_reason && <p className="muted">{batch.pause_reason}</p>}
              <div className={styles.progressLine}>
                <progress aria-label={`Produção de ${batch.name}`} max={batch.quantity || 1} value={done} />
                <span>{done} de {batch.quantity} produzidas</span>
              </div>
              <p className={styles.caption}>{batch.counts.aprovado + batch.counts.publicado} aprovadas · {batch.counts.publicado} publicadas
                {batch.counts.erro > 0 && <strong className="pill status-bad">{batch.counts.erro} com erro</strong>}
                {batch.audit.bloqueado > 0 && <strong className="pill status-pend">{batch.audit.bloqueado} bloqueadas</strong>}
              </p>
              <details className={styles.disclosure}><summary>Auditoria e custos</summary>
                <p className={styles.caption}>Modelo de produção · {batch.provider}</p>
                <p className={styles.caption}>
                Passaram na auditoria: {batch.auditPassRate === null ? "sem dados" : `${Math.round(batch.auditPassRate * 100)}%`} (
                {batch.audit.bloqueado} bloqueadas) · Custo do lote: {usd(batch.cost)} · Por aprovada:{" "}
                {batch.costPerApproved === null ? "nenhuma aprovada ainda" : usd(batch.costPerApproved)} · {batch.tokens.toLocaleString("pt-BR")} tokens ·{" "}
                {Math.round(batch.seconds / 60)} min de modelo · {formatDateTime(batch.created_at)}
              </p></details>
            </article>
          );
        })}
        {!batches.length && (
          <p className="dim">
            Nenhum lote ainda. Semeie o conhecimento (<code>npm run fabrica -- semear</code>) e crie o primeiro.
          </p>
        )}
      </section>

      <details className={styles.workPanel}>
        <summary>Desempenho dos alunos</summary>
        <p style={{ marginTop: 6 }}>
          {performance.published} publicadas · {performance.answers} respostas
          {performance.correctPct !== null && ` · ${performance.correctPct}% de acerto`}
        </p>
        {performance.hardest.length > 0 ? (
          <>
            <h3 style={{ fontSize: 15, marginTop: 8 }}>Onde mais se erra</h3>
            <ul style={{ listStyle: "disc", paddingLeft: 18 }}>
              {performance.hardest.map((row) => (
                <li key={row.slug}>
                  {row.theme}: {row.correctPct}% de acerto em {row.n} respostas
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="dim">Sem respostas ainda.</p>
        )}
      </details>
    </div>
  );
}
