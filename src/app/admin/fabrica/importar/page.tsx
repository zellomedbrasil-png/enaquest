import { listBoards, must } from "@/lib/factory/store";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import { formatDateTime } from "@/lib/ui/labels";
import { importAction } from "../actions";
import { Messages, type Query } from "../ui";

type ImportRow = {
  id: string;
  filename: string;
  format: string;
  imported: number;
  duplicates: number;
  errors: { at: string; message: string }[];
  created_at: string;
};

export default async function ImportPage({ searchParams }: { searchParams: Query }) {
  await requireEditor();
  const db = admin();
  const [query, boards, imports] = await Promise.all([
    searchParams,
    listBoards(db),
    must<ImportRow[]>(
      db.from("factory_imports").select("id, filename, format, imported, duplicates, errors, created_at").order("created_at", { ascending: false }).limit(30),
    ),
  ]);

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <Messages query={query} />
      <p className="muted">
        As questões importadas entram no banco de referência (similaridade e DNA das bancas) e nunca vão ao ar sozinhas. Importe só o que você tem direito de usar.
      </p>
      <form action={importAction} className="card" style={{ display: "grid", gap: 8 }}>
        <label className="label" style={{ display: "grid", gap: 4 }}>
          Arquivo (JSON, JSONL, CSV ou TXT, até 900 KB)
          <input className="input" type="file" name="file" accept=".json,.jsonl,.csv,.txt" required />
        </label>
        <label className="label" style={{ display: "grid", gap: 4 }}>
          Banca
          <select className="select" name="board" defaultValue="">
            <option value="">Nenhuma</option>
            {boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className="label" style={{ display: "grid", gap: 4 }}>
          Gabarito (só para TXT), um por linha: 1 A
          <textarea className="textarea" name="key" />
        </label>
        <div>
          <button className="btn btn-primary btn-sm">Importar</button>
        </div>
        <p className="muted" style={{ fontSize: 13.5 }}>
          PDF e arquivos grandes: <code>npm run fabrica -- importar prova.pdf --banca=enamed --gabarito=gabarito.txt</code>
        </p>
      </form>

      <h2 style={{ fontSize: 18 }}>Importações</h2>
      <ul style={{ display: "grid", gap: 8 }}>
        {imports.map((row) => (
          <li key={row.id} className="card">
            <strong>{row.filename}</strong>{" "}
            <span className="muted">
              · {row.imported} novas · {row.duplicates} repetidas · {row.errors.length} erros · {formatDateTime(row.created_at)}
            </span>
            {row.errors.length > 0 && (
              <details>
                <summary style={{ cursor: "pointer" }}>Erros de extração</summary>
                <ul style={{ listStyle: "disc", paddingLeft: 18, fontSize: 14 }}>
                  {row.errors.slice(0, 30).map((error, i) => (
                    <li key={i}>
                      {error.at}: {error.message}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </li>
        ))}
        {!imports.length && <li className="dim">Nenhuma ainda.</li>}
      </ul>
    </div>
  );
}
