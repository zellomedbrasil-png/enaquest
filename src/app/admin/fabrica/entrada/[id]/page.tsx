import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { workerState } from "@/lib/factory/jobs";
import { getImport, knownStems } from "@/lib/factory/store";
import { stemHash } from "@/lib/factory/text";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import { Messages, type Query } from "../../ui";
import { confirmAction, discardAction } from "../actions";

/** Conferência do que foi lido, antes de gravar no banco de referência. */
export default async function CheckImportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Query }) {
  await requireEditor();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const db = admin();
  const [query, source] = await Promise.all([searchParams, getImport(db, id)]);
  if (!source) notFound();

  const back = (
    <Link href="/admin/fabrica/entrada" className="muted">
      ← Voltar à entrada
    </Link>
  );

  if (source.status !== "revisar") {
    const worker = await workerState(db);
    return (
      <div style={{ display: "grid", gap: 12 }}>
        {back}
        <Messages query={query} />
        <h2 style={{ fontSize: 18 }}>{source.filename}</h2>
        {source.status === "extraindo" && (
          <div className="alert alert-info">
            {worker.alive ? "O worker está lendo o PDF. Atualize esta página em instantes." : "O PDF está na fila. Ligue o worker no computador: npm run fabrica -- worker"}
          </div>
        )}
        {source.status === "erro" && <div className="alert alert-error">{source.errors[0]?.message ?? "Não deu para ler o arquivo."}</div>}
        {source.status === "confirmado" && <div className="alert alert-ok">Já gravada no banco.</div>}
        {source.status === "descartado" && <div className="alert alert-info">Descartada.</div>}
      </div>
    );
  }

  const drafts = source.parsed ?? [];
  const known = await knownStems(
    db,
    drafts.map((q) => stemHash(q.stem)),
  );
  const flagged = drafts.filter((q) => q.warnings.length).length;

  return (
    <div style={{ display: "grid", gap: 12 }}>
      {back}
      <Messages query={query} />
      <h2 style={{ fontSize: 18 }}>{source.filename}</h2>
      <p className="muted">
        {drafts.length} questões lidas · {flagged} com aviso · {drafts.filter((q) => known.has(stemHash(q.stem))).length} já no banco
      </p>
      {source.errors.length > 0 && (
        <details className="card">
          <summary style={{ cursor: "pointer" }}>{source.errors.length} trechos que não consegui ler</summary>
          <ul style={{ listStyle: "disc", paddingLeft: 18, fontSize: 14 }}>
            {source.errors.slice(0, 50).map((error, i) => (
              <li key={i}>
                {error.at}: {error.message}
              </li>
            ))}
          </ul>
        </details>
      )}

      <form action={confirmAction} style={{ display: "grid", gap: 8 }}>
        <input type="hidden" name="id" value={source.id} />
        <input type="hidden" name="total" value={drafts.length} />
        {drafts.map((q, i) => {
          const duplicate = known.has(stemHash(q.stem));
          return (
            <details key={i} className="card" open={drafts.length <= 3 || q.warnings.length > 0}>
              <summary style={{ cursor: "pointer" }}>
                <strong>{q.number ? `Questão ${q.number}` : `Questão ${i + 1}`}</strong>{" "}
                <span className="muted">
                  · {q.options.length} alternativas · gabarito {q.annulled ? "anulada" : q.correct_index === null ? "—" : "ABCDE"[q.correct_index]}
                </span>{" "}
                {duplicate && <span className="pill">já no banco</span>}{" "}
                {q.warnings.length > 0 && <span className="pill status-pend">{q.warnings.join(" ")}</span>}
              </summary>
              <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
                <input type="hidden" name={`q${i}.number`} value={q.number ?? ""} />
                <label>
                  <input type="checkbox" name={`q${i}.keep`} defaultChecked={!duplicate} /> Gravar esta questão
                </label>
                <textarea className="textarea" name={`q${i}.stem`} rows={5} defaultValue={q.stem} aria-label="Enunciado" />
                {[0, 1, 2, 3, 4].map((o) => (
                  <label key={o} style={{ display: "grid", gridTemplateColumns: "20px 1fr", gap: 6, alignItems: "center" }}>
                    <strong>{"ABCDE"[o]}</strong>
                    <input className="input" name={`q${i}.o${o}`} defaultValue={q.options[o] ?? ""} placeholder={o === 4 ? "vazio se a prova tem 4" : ""} />
                  </label>
                ))}
                <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
                  <label>
                    Gabarito{" "}
                    <select className="select" name={`q${i}.correct`} defaultValue={q.correct_index ?? ""}>
                      <option value="">sem gabarito</option>
                      {[0, 1, 2, 3, 4].map((o) => (
                        <option key={o} value={o}>
                          {"ABCDE"[o]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <input type="checkbox" name={`q${i}.annulled`} defaultChecked={q.annulled} /> Anulada
                  </label>
                </div>
              </div>
            </details>
          );
        })}

        <div className="card" style={{ display: "grid", gap: 8 }}>
          <label>
            <input type="checkbox" name="deepen" defaultChecked /> Classificar e comentar com IA depois de gravar
          </label>
          <label>
            <input type="checkbox" name="derive" /> Também criar 3 questões inéditas de cada uma
          </label>
          <div>
            <button className="btn btn-primary">Gravar no banco</button>
          </div>
        </div>
      </form>

      <form action={discardAction}>
        <input type="hidden" name="id" value={source.id} />
        <button className="btn btn-ghost btn-sm">Descartar esta leitura</button>
      </form>
    </div>
  );
}
