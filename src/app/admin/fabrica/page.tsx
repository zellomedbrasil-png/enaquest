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
  const kpi = (value: string | number, label: string) => (
    <li className="kpi" style={{ gridTemplateColumns: "1fr" }}>
      <span className="kpi-value">{value}</span>
      <span className="kpi-label">{label}</span>
    </li>
  );

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Messages query={query} />

      <ul className="kpi-grid" aria-label="Situação">
        {kpi(queue.length, "esperando sua revisão")}
        {kpi(divergent, "com divergência do conferente")}
        {kpi(waiting, "trabalhos na fila")}
        {kpi(usd(spend.month), `gasto no mês (teto ${usd(settings.monthly_limit_usd)})`)}
      </ul>

      {!worker.alive && (waiting > 0 || counts.aguardando_conferencia > 0) && (
        <div className="alert alert-error">
          O worker está parado e há trabalho esperando. No computador: <code>npm run fabrica -- worker</code>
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

      <section className="card" style={{ display: "grid", gap: 8 }}>
        <h2 style={{ fontSize: 18 }}>Trazer questões</h2>
        <p className="muted">Cole uma questão ou envie uma prova. A fábrica classifica, comenta e aprende o assunto.</p>
        <div>
          <Link href="/admin/fabrica/entrada" className="btn btn-primary btn-sm">
            Colar ou importar
          </Link>
        </div>
      </section>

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

      <section className="card" style={{ display: "grid", gap: 8 }}>
        <h2 style={{ fontSize: 18 }}>Revisar</h2>
        {queue.length ? (
          <>
            <ul style={{ display: "grid", gap: 6 }}>
              {queue.slice(0, 6).map((entry) => (
                <li key={entry.id}>
                  <span className="pill">{entry.reason}</span> <Link href={reviewHref(entry)}>{entry.label}…</Link>
                </li>
              ))}
            </ul>
            <div>
              <Link href={reviewHref(queue[0])} className="btn btn-primary btn-sm">
                Começar a revisar ({queue.length})
              </Link>
            </div>
          </>
        ) : (
          <p className="dim">Fila vazia.</p>
        )}
        {(approved.count ?? 0) > 0 && (
          <p className="muted">
            {approved.count} geradas aprovadas e ainda não publicadas, em <Link href="/admin/fabrica/producao">Produção</Link>.
          </p>
        )}
      </section>
    </div>
  );
}
