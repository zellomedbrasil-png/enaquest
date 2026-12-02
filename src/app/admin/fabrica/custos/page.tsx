import { jobCounts, workerState } from "@/lib/factory/jobs";
import { getSettings, getSpend, must } from "@/lib/factory/store";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import { formatDateTime } from "@/lib/ui/labels";
import { retryJobsAction, saveBudgetAction } from "../actions";
import { Messages, usd, type Query } from "../ui";

export default async function CostsPage({ searchParams }: { searchParams: Query }) {
  const { profile } = await requireEditor();
  const db = admin();
  const [query, settings, spend, worker, counts, failures] = await Promise.all([
    searchParams,
    getSettings(db),
    getSpend(db),
    workerState(db),
    jobCounts(db),
    must<{ id: string; kind: string; status: string; error: string | null; created_at: string }[]>(
      db.from("factory_jobs").select("id, kind, status, error, created_at").in("status", ["erro", "aguardando_conferencia"]).order("created_at", { ascending: false }).limit(15),
    ),
  ]);
  const field = (name: string, label: string, value: string | number, type: "number" | "text" = "number") => (
    <label className="label" style={{ display: "grid", gap: 4 }}>
      {label}
      <input className="input" name={name} type={type} min={type === "number" ? "0" : undefined} step={type === "number" ? "0.01" : undefined} defaultValue={value} />
    </label>
  );

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Messages query={query} />

      <section className="card" style={{ display: "grid", gap: 6 }}>
        <h2 style={{ fontSize: 18 }}>Worker</h2>
        <p>
          <span className={`pill ${worker.alive ? "status-ok" : "status-bad"}`}>{worker.alive ? "Ligado" : "Parado"}</span>{" "}
          {worker.lastSeen ? `último sinal em ${formatDateTime(worker.lastSeen)}` : "nunca rodou"}
          {worker.doing ? ` · ${worker.doing}` : ""}
        </p>
        {!worker.alive && (
          <p className="muted">
            No computador, na pasta do projeto, com o Ollama aberto: <code>npm run fabrica -- worker</code>
          </p>
        )}
        <p>
          Fila: {counts.pendente} esperando · {counts.rodando} em andamento · {counts.aguardando_conferencia} aguardando conferência paga · {counts.erro} com erro ·{" "}
          {counts.concluido} concluídos
        </p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {counts.erro > 0 && (
            <form action={retryJobsAction}>
              <input type="hidden" name="from" value="erro" />
              <button className="btn btn-ghost btn-sm">Repetir os com erro</button>
            </form>
          )}
          {counts.aguardando_conferencia > 0 && (
            <form action={retryJobsAction}>
              <input type="hidden" name="from" value="aguardando_conferencia" />
              <button className="btn btn-ghost btn-sm">Retomar os que aguardam conferência</button>
            </form>
          )}
        </div>
        {failures.length > 0 && (
          <ul style={{ fontSize: 13.5, listStyle: "disc", paddingLeft: 18 }}>
            {failures.map((job) => (
              <li key={job.id}>
                {job.kind}: {job.error ?? job.status}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card" style={{ display: "grid", gap: 8 }} aria-labelledby="orcamento">
        <h2 id="orcamento" style={{ fontSize: 18 }}>
          Orçamento externo
        </h2>
        <p>
          Hoje: <strong>{usd(spend.today)}</strong> de {usd(settings.daily_limit_usd)} · No mês: <strong>{usd(spend.month)}</strong> de {usd(settings.monthly_limit_usd)}
        </p>
        <p className="muted" style={{ fontSize: 13.5 }}>
          Com teto zero, nenhuma chamada paga acontece e os comentários esperam. A conferência paga também precisa da OPENROUTER_API_KEY no terminal do worker ou no
          .env.local.
        </p>
        {profile.role === "admin" ? (
          <form action={saveBudgetAction} style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", alignItems: "end" }}>
            {field("daily", "Teto diário (US$)", settings.daily_limit_usd)}
            {field("monthly", "Teto mensal (US$)", settings.monthly_limit_usd)}
            {field("job", "Teto por questão aprofundada (US$)", settings.job_limit_usd)}
            {field("priceIn", "Preço entrada (US$/M tokens)", settings.price_input_usd)}
            {field("priceOut", "Preço saída (US$/M tokens)", settings.price_output_usd)}
            {field("draft", "Modelo local (rascunho)", settings.draft_model, "text")}
            {field("check", "Modelo pago (conferência)", settings.check_model, "text")}
            <button className="btn btn-primary btn-sm">Gravar</button>
          </form>
        ) : (
          <p className="muted">Só o administrador altera tetos e modelos.</p>
        )}
      </section>
    </div>
  );
}
