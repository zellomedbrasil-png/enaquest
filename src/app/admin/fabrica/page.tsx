import Link from "next/link";
import { batchSummaries, getSettings, getSpend, studentPerformance } from "@/lib/factory/store";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import { formatDateTime } from "@/lib/ui/labels";
import { saveBudgetAction } from "./actions";
import { Messages, STATUS_LABEL, usd, type Query } from "./ui";

export default async function FactoryHome({ searchParams }: { searchParams: Query }) {
  const { profile } = await requireEditor();
  const db = admin();
  const [query, batches, settings, spend, performance] = await Promise.all([
    searchParams,
    batchSummaries(db),
    getSettings(db),
    getSpend(db),
    studentPerformance(db),
  ]);
  const isAdmin = profile.role === "admin";

  return (
    <div style={{ display: "grid", gap: 18 }}>
      <Messages query={query} />

      <section className="card" aria-labelledby="orcamento">
        <h2 id="orcamento" style={{ fontSize: 18 }}>
          Orçamento externo
        </h2>
        <p style={{ margin: "6px 0" }}>
          Hoje: <strong>{usd(spend.today)}</strong> de {usd(settings.daily_limit_usd)} · No mês: <strong>{usd(spend.month)}</strong> de{" "}
          {usd(settings.monthly_limit_usd)}
        </p>
        <p className="muted" style={{ fontSize: 13.5 }}>
          Com teto zero, nenhuma chamada paga acontece. Modelo local (Ollama) não consome orçamento. Ao bater em um teto, o lote pausa sozinho.
        </p>
        {isAdmin && (
          <form action={saveBudgetAction} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end", marginTop: 8 }}>
            {(
              [
                ["daily", "Teto diário (US$)", settings.daily_limit_usd],
                ["monthly", "Teto mensal (US$)", settings.monthly_limit_usd],
                ["priceIn", "Preço entrada (US$/M tokens)", settings.price_input_usd],
                ["priceOut", "Preço saída (US$/M tokens)", settings.price_output_usd],
              ] as const
            ).map(([name, label, value]) => (
              <label key={name} className="label" style={{ display: "grid", gap: 4 }}>
                {label}
                <input className="input" name={name} type="number" min="0" step="0.01" defaultValue={value} style={{ width: 170 }} />
              </label>
            ))}
            <button className="btn btn-primary btn-sm">Gravar tetos</button>
          </form>
        )}
      </section>

      <section style={{ display: "grid", gap: 8 }}>
        <h2 style={{ fontSize: 18 }}>Lotes ({batches.length})</h2>
        {batches.map((batch) => {
          const done = batch.counts.rascunho + batch.counts.aprovado + batch.counts.publicado + batch.counts.reprovado;
          return (
            <article key={batch.id} className="card">
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <Link href={`/admin/fabrica/lote/${batch.id}`} style={{ fontWeight: 700, marginRight: "auto" }}>
                  {batch.name}
                </Link>
                <span className="pill">{STATUS_LABEL[batch.status]}</span>
                <span className="pill">{batch.provider}</span>
              </div>
              {batch.pause_reason && <p className="muted">{batch.pause_reason}</p>}
              <p style={{ fontSize: 14.5, marginTop: 6 }}>
                {done} de {batch.quantity} produzidas · {batch.counts.aprovado + batch.counts.publicado} aprovadas · {batch.counts.publicado} publicadas ·{" "}
                {batch.counts.erro} com erro
              </p>
              <p className="muted" style={{ fontSize: 14 }}>
                Passaram na auditoria: {batch.auditPassRate === null ? "sem dados" : `${Math.round(batch.auditPassRate * 100)}%`} (
                {batch.audit.bloqueado} bloqueadas) · Custo do lote: {usd(batch.cost)} · Por aprovada:{" "}
                {batch.costPerApproved === null ? "nenhuma aprovada ainda" : usd(batch.costPerApproved)} · {batch.tokens.toLocaleString("pt-BR")} tokens ·{" "}
                {Math.round(batch.seconds / 60)} min de modelo · {formatDateTime(batch.created_at)}
              </p>
            </article>
          );
        })}
        {!batches.length && (
          <p className="dim">
            Nenhum lote ainda. Semeie o conhecimento (<code>npm run fabrica -- semear</code>) e crie o primeiro.
          </p>
        )}
      </section>

      <section className="card">
        <h2 style={{ fontSize: 18 }}>Desempenho dos alunos nas questões da fábrica</h2>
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
      </section>
    </div>
  );
}
