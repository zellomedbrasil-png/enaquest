import Link from "next/link";
import { IMPORT_COLUMNS, listBoards, must, type ImportRecord } from "@/lib/factory/store";
import type { Board } from "@/lib/factory/types";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import { formatDateTime } from "@/lib/ui/labels";
import { Messages, type Query } from "../ui";
import { fileAction, pasteAction } from "./actions";
import { PdfUpload } from "./PdfUpload";

const STATUS: Record<ImportRecord["status"], string> = {
  extraindo: "Lendo o PDF",
  revisar: "Aguardando conferência",
  confirmado: "Gravada",
  descartado: "Descartada",
  erro: "Não deu para ler",
};

/** De que prova é o material. Serve para os três jeitos de trazer questões. */
function ExamFields({ boards }: { boards: Board[] }) {
  return (
    <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
      <label className="label" style={{ display: "grid", gap: 4 }}>
        Banca
        <select className="select" name="board" defaultValue="">
          <option value="">Não sei / nenhuma</option>
          {boards.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      <label className="label" style={{ display: "grid", gap: 4 }}>
        Ano
        <input className="input" name="year" inputMode="numeric" maxLength={4} placeholder="2024" />
      </label>
      <label className="label" style={{ display: "grid", gap: 4 }}>
        Instituição
        <input className="input" name="institution" maxLength={80} />
      </label>
      <label className="label" style={{ display: "grid", gap: 4 }}>
        Edição ou organizadora
        <input className="input" name="edition" maxLength={80} placeholder="Acesso direto, FGV…" />
      </label>
      <label className="label" style={{ display: "grid", gap: 4 }}>
        Caderno
        <input className="input" name="booklet" maxLength={40} />
      </label>
    </div>
  );
}

function KeyField() {
  return (
    <label className="label" style={{ display: "grid", gap: 4 }}>
      Gabarito, se vier separado (ex.: 1 A, 2 C, 3 ANULADA)
      <textarea className="textarea" name="key" rows={3} />
    </label>
  );
}

export default async function EntryPage({ searchParams }: { searchParams: Query }) {
  await requireEditor();
  const db = admin();
  const [query, boards, imports] = await Promise.all([
    searchParams,
    listBoards(db),
    must<ImportRecord[]>(db.from("factory_imports").select(IMPORT_COLUMNS).neq("source_kind", "acervo").order("created_at", { ascending: false }).limit(25)),
  ]);

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Messages query={query} />
      <p className="muted">Traga questões de qualquer prova. Nada entra no banco sem você conferir. Importe só o que você tem direito de usar.</p>

      <section style={{ display: "grid", gap: 8 }}>
        <h2 style={{ fontSize: 18 }}>Colar questões</h2>
        <form action={pasteAction} className="card" style={{ display: "grid", gap: 8 }}>
          <label className="label" style={{ display: "grid", gap: 4 }}>
            Texto (uma ou várias, com as alternativas)
            <textarea className="textarea" name="content" rows={10} required placeholder={"Enunciado…\nA) …\nB) …\nC) …\nD) …\nGabarito: B"} />
          </label>
          <ExamFields boards={boards} />
          <KeyField />
          <div>
            <button className="btn btn-primary btn-sm">Ler e conferir</button>
          </div>
        </form>
      </section>

      <section style={{ display: "grid", gap: 8 }}>
        <h2 style={{ fontSize: 18 }}>Prova em PDF</h2>
        <PdfUpload>
          <label className="label" style={{ display: "grid", gap: 4 }}>
            Arquivo (até 30 MB, com texto selecionável)
            <input className="input" type="file" name="pdf" accept="application/pdf" />
          </label>
          <ExamFields boards={boards} />
          <KeyField />
        </PdfUpload>
      </section>

      <details>
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>Arquivo de dados (JSON, JSONL, CSV, TXT)</summary>
        <form action={fileAction} className="card" style={{ display: "grid", gap: 8, marginTop: 8 }}>
          <input className="input" type="file" name="file" accept=".json,.jsonl,.csv,.txt" required />
          <ExamFields boards={boards} />
          <KeyField />
          <div>
            <button className="btn btn-primary btn-sm">Ler e conferir</button>
          </div>
        </form>
      </details>

      <h2 style={{ fontSize: 18 }}>Entradas recentes</h2>
      <ul style={{ display: "grid", gap: 8 }}>
        {imports.map((row) => (
          <li key={row.id} className="card" style={{ display: "flex", gap: 8, justifyContent: "space-between", flexWrap: "wrap", alignItems: "center" }}>
            <span>
              <strong>{row.filename}</strong>{" "}
              <span className="muted">
                · {STATUS[row.status]}
                {row.status === "confirmado" && ` · ${row.imported} novas, ${row.duplicates} repetidas`}
                {row.status === "revisar" && ` · ${row.parsed?.length ?? 0} lidas`} · {formatDateTime(row.created_at)}
              </span>
            </span>
            {(row.status === "revisar" || row.status === "extraindo" || row.status === "erro") && (
              <Link className="btn btn-ghost btn-sm" href={`/admin/fabrica/entrada/${row.id}`}>
                {row.status === "revisar" ? "Conferir" : "Ver"}
              </Link>
            )}
          </li>
        ))}
        {!imports.length && <li className="dim">Nenhuma ainda.</li>}
      </ul>
    </div>
  );
}
