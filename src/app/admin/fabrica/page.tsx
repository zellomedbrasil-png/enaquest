import { Icon } from "@/components/StudyIcons";
import styles from "./factory.module.css";
import Link from "next/link";
import { jobCounts, workerState } from "@/lib/factory/jobs";
import { reviewHref, reviewQueue } from "@/lib/factory/review";
import { getSettings, getSpend, must } from "@/lib/factory/store";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import { Messages, usd, type Query } from "./ui";

/** O que fazer agora. */
export default async function FactoryHome({ searchParams }: { searchParams: Query }) {
  await requireEditor();
  const db = admin();
  const [query, queue, counts, worker, settings, spend, imports, approved] = await Promise.all([
    searchParams,
    reviewQueue(db),
    jobCounts(db),
    workerState(db),
    getSettings(db),
    getSpend(db),
    must<{ id: string; filename: string }[]>(db.from("factory_imports").select("id, filename").eq("status", "revisar").order("created_at", { ascending: false }).limit(5)),
    db.from("factory_items").select("id", { count: "exact", head: true }).eq("status", "aprovado"),
  ]);
  const waiting = counts.pendente + counts.rodando;
  const divergent = queue.filter((e) => e.reason === "Conferente discordou").length;
  const metrics = [
    { label: "Em revisão", value: queue.length },
    { label: "Divergências", value: divergent },
    { label: "Trabalhos na fila", value: waiting },
    { label: "Gasto no mês", value: usd(spend.month), detail: `Teto de ${usd(settings.monthly_limit_usd)}` },
  ];

  return (
    <div className={styles.dashboard}>
      <Messages query={query} />
      <section className={styles.hero}>
        <div className={styles.heroCopy}>
          <h2>{queue.length ? "Questões para revisar" : "Entrada de questões"}</h2>
          <p>{queue.length ? `${queue.length} ${queue.length === 1 ? "questão aguarda" : "questões aguardam"} sua decisão editorial.` : "Cole uma questão ou envie uma prova para conferência."}</p>
          <div className={styles.heroActions}>
            {queue.length > 0 && <Link href={reviewHref(queue[0])} className={styles.importButton}>Começar a revisar <Icon name="right" size={16} /></Link>}
            <Link href="/admin/fabrica/entrada" className={queue.length ? styles.heroLink : styles.importButton}>Colar ou importar</Link>
          </div>
        </div>
        <div className={styles.art} aria-hidden="true">
          <div className={styles.sheet}><i /><i /><b /><b /><b /></div>
        </div>
      </section>
      {!worker.alive && (waiting > 0 || counts.aguardando_conferencia > 0) && (
        <div className="alert alert-error">
          Processamento parado com trabalho na fila. <Link className={styles.textLink} href="/admin/fabrica/custos">Como retomar</Link>
        </div>
      )}
      {counts.aguardando_conferencia > 0 && (
        <div className="alert alert-info">
          {counts.aguardando_conferencia} comentários aguardam a conferência paga. Ajuste os tetos em <Link href="/admin/fabrica/custos">Custos e worker</Link>, ou revise
          você mesmo na fila.
        </div>
      )}
      {counts.erro > 0 && (
        <div className="alert alert-error">
          {counts.erro} trabalhos com erro. <Link href="/admin/fabrica/custos">Ver e repetir</Link>
        </div>
      )}

      {imports.length > 0 && (
        <section className="card" style={{ display: "grid", gap: 6 }}>
          <h2 style={{ fontSize: 18 }}>Leituras para conferir</h2>
          {imports.map((row) => (
            <Link key={row.id} href={`/admin/fabrica/entrada/${row.id}`}>
              {row.filename}
            </Link>
          ))}
        </section>
      )}

      <section className={styles.queue}>
        <header className={styles.queueHead}>
          <h2>Próximas na fila</h2>
          <Link href="/admin/fabrica/revisao/lote">Aprovação em massa <Icon name="right" size={16} /></Link>

        </header>
        {queue.length ? (
          <ul>
            {queue.slice(0, 3).map((entry) => (
              <li key={`${entry.kind}-${entry.id}`}>
                <Link href={reviewHref(entry)} className={styles.queueRow}>
                  <span className={styles.rowIcon}><Icon name={entry.kind === "item" ? "marker" : "book"} size={18} /></span>
                  <span className={styles.summary}><small>{entry.reason}</small><span>{entry.label || "Questão sem enunciado"}{entry.label.length === 90 && "…"}</span></span>
                  <Icon name="chevron" size={16} />
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className={styles.note}>Nenhuma questão aguardando revisão.</p>}
        {(approved.count ?? 0) > 0 && (
          <p className={styles.note}>{approved.count} questões geradas aguardam publicação em <Link href="/admin/fabrica/producao">Produção</Link>.</p>
        )}
      </section>
      <details className={styles.workPanel}><summary>Indicadores da fábrica</summary>
      <dl className={styles.metrics} aria-label="Situação da fábrica">
        {metrics.map(({ label, value, detail }) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd>{detail && <small>{detail}</small>}</div>
        ))}
      </dl>

      </details>
    </div>
  );
}
