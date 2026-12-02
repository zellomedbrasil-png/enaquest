import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { findItems, getBatch, getSpend } from "@/lib/factory/store";
import { AREA_NAMES } from "@/lib/factory/types";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import { batchControlAction } from "../../actions";
import { AuditPill, Messages, STATUS_LABEL, usd, type Query } from "../../ui";

const PAGE = 50;

export default async function BatchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Query }) {
  await requireEditor();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const db = admin();
  const batch = await getBatch(db, id);
  if (!batch) notFound();

  const query = await searchParams;
  const one = (name: string) => (typeof query[name] === "string" ? (query[name] as string) : "");
  const filter = { status: one("status"), audit: one("auditoria"), search: one("q") };
  const page = Math.max(1, Number(one("pagina")) || 1);
  const [{ items, total }, spend] = await Promise.all([
    findItems(db, {
      batchId: id,
      status: filter.status || undefined,
      audit: filter.audit || undefined,
      search: filter.search || undefined,
      limit: PAGE,
      offset: (page - 1) * PAGE,
    }),
    getSpend(db, id),
  ]);
  const open = batch.status !== "concluido" && batch.status !== "cancelado";
  const pageLink = (n: number) => `?${new URLSearchParams({ status: filter.status, auditoria: filter.audit, q: filter.search, pagina: String(n) })}`;

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <Messages query={query} />
      <section className="card">
        <h2 style={{ fontSize: 20 }}>{batch.name}</h2>
        <p style={{ marginTop: 4 }}>
          <span className="pill">{STATUS_LABEL[batch.status]}</span> {batch.provider} · autor {batch.author_model} · auditor {batch.auditor_model}
          {batch.author_model === batch.auditor_model && " (mesmo modelo: auditoria não independente)"}
        </p>
        <p className="muted" style={{ fontSize: 14 }}>
          Custo: {usd(spend.batch)} de {usd(Number(batch.budget_usd))} autorizados.
          {batch.pause_reason && ` Pausa: ${batch.pause_reason}`}
        </p>
        <form action={batchControlAction} style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
          <input type="hidden" name="id" value={batch.id} />
          {open && batch.status !== "pausado" && (
            <button className="btn btn-ghost btn-sm" name="action" value="pausar">
              Pausar
            </button>
          )}
          {batch.status === "pausado" && (
            <button className="btn btn-primary btn-sm" name="action" value="retomar">
              Retomar
            </button>
          )}
          {open && (
            <button className="btn btn-danger btn-sm" name="action" value="cancelar">
              Cancelar
            </button>
          )}
          <button className="btn btn-ghost btn-sm" name="action" value="repetir">
            Repetir os com erro
          </button>
        </form>
        <p style={{ fontSize: 14, marginTop: 8 }}>
          Exportar aprovadas:{" "}
          <a href={`/api/fabrica/questoes?lote=${batch.id}&formato=jsonl&status=aprovado,publicado`}>JSONL</a> ·{" "}
          <a href={`/api/fabrica/questoes?lote=${batch.id}&formato=lote&status=aprovado,publicado`}>lote do app (JSON)</a> · rascunhos:{" "}
          <a href={`/api/fabrica/questoes?lote=${batch.id}&formato=jsonl&status=rascunho`}>JSONL</a>
        </p>
      </section>

      <form method="get" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end" }}>
        <label className="label" style={{ display: "grid", gap: 4 }}>
          Situação
          <select className="select" name="status" defaultValue={filter.status}>
            <option value="">Todas</option>
            {["pendente", "rascunho", "aprovado", "publicado", "reprovado", "erro"].map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="label" style={{ display: "grid", gap: 4 }}>
          Auditoria
          <select className="select" name="auditoria" defaultValue={filter.audit}>
            <option value="">Todas</option>
            <option value="passou">Passou</option>
            <option value="alerta">Com alerta</option>
            <option value="bloqueado">Bloqueada</option>
            <option value="pendente">Pendente</option>
          </select>
        </label>
        <label className="label" style={{ display: "grid", gap: 4 }}>
          Buscar no texto
          <input className="input" name="q" defaultValue={filter.search} />
        </label>
        <button className="btn btn-ghost btn-sm">Filtrar</button>
      </form>

      <p className="muted">{total} itens</p>
      <ul style={{ display: "grid", gap: 8 }}>
        {items.map((item) => (
          <li key={item.id} className="card">
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <Link href={`/admin/fabrica/item/${item.id}`} style={{ fontWeight: 700, marginRight: "auto" }}>
                {item.position}. {item.plan.theme}
              </Link>
              {item.content && (item.status === "aprovado" || item.status === "publicado") && (
                <Link className="btn btn-ghost btn-sm" href={`/admin/fabrica/item/${item.id}?modo=aluno`}>Testar como aluno</Link>
              )}
              <span className="pill">{AREA_NAMES[item.plan.area_id]}</span>
              <span className="pill">{STATUS_LABEL[item.status]}</span>
              {item.content && <AuditPill status={item.audit_status} />}
            </div>
            <p className="muted" style={{ fontSize: 14, marginTop: 4 }}>
              {item.content ? `${item.content.stem.slice(0, 180)}${item.content.stem.length > 180 ? "…" : ""}` : (item.error ?? "Ainda não produzida.")}
            </p>
          </li>
        ))}
      </ul>
      {total > PAGE && (
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {page > 1 && (
            <a className="btn btn-ghost btn-sm" href={pageLink(page - 1)}>
              Anteriores
            </a>
          )}
          <span className="muted">Página {page}</span>
          {page * PAGE < total && (
            <a className="btn btn-ghost btn-sm" href={pageLink(page + 1)}>
              Próximas
            </a>
          )}
        </div>
      )}
    </div>
  );
}
