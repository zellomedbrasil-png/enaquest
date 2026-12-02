import styles from "../factory.module.css";
import { EntryFormats } from "./EntryFormats";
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
    <details className={styles.disclosure}><summary>Identificação da prova (opcional)</summary><div className={styles.fieldGrid}>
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
    </div></details>
  );
}

function KeyField() {
  return (
    <label className="label" style={{ display: "grid", gap: 4 }}>
      Gabarito separado (opcional)
      <textarea className="textarea" name="key" rows={2} placeholder="1 A, 2 C, 3 ANULADA" />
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
    <div className={styles.dashboard}>
      <Messages query={query} />
      <EntryFormats panels={[
        <form key="texto" action={pasteAction} className={styles.entryForm}>
          <label className="label" style={{ display: "grid", gap: 4 }}>
            Texto (uma ou várias, com as alternativas)
            <textarea className="textarea" name="content" rows={10} required placeholder={"Enunciado…\nA) …\nB) …\nC) …\nD) …\nGabarito: B"} />
          </label>
          <ExamFields boards={boards} />
          <KeyField />
          <div>
            <button className="btn btn-primary btn-sm">Ler e conferir</button>
          </div>
        </form>,
        <PdfUpload key="pdf">
          <label className="label" style={{ display: "grid", gap: 4 }}>
            Arquivo (até 30 MB, com texto selecionável)
            <input className="input" type="file" name="pdf" accept="application/pdf" />
          </label>
          <ExamFields boards={boards} />
          <KeyField />
        </PdfUpload>,
        <form key="arquivo" action={fileAction} className={styles.entryForm}>
          <label className="label">Arquivo JSON, JSONL, CSV ou TXT
            <input className="input" type="file" name="file" accept=".json,.jsonl,.csv,.txt" required />
          </label>
          <ExamFields boards={boards} />
          <KeyField />
          <div>
            <button className="btn btn-primary btn-sm">Ler e conferir</button>
          </div>
        </form>,
      ]} />
      <p className={styles.caption}>Use material autorizado. Você confere as questões antes de gravá-las no banco.</p>

      <details className={styles.workPanel}><summary>Histórico de entradas</summary>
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
      </ul></details>
    </div>
  );
}
