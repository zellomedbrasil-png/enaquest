import styles from "../factory.module.css";
import Link from "next/link";
import { listBoards } from "@/lib/factory/store";
import { AREA_IDS, AREA_NAMES } from "@/lib/factory/types";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import { Messages, type Query } from "../ui";
import { bulkAction } from "./actions";

const PAGE = 40;
const CLASS_LABEL: Record<string, string> = { pendente: "Sem classificação", auto: "Classificada pela IA", duvida: "Classificação em dúvida", conferida: "Classificação conferida" };
const COMMENT_LABEL: Record<string, string> = {
  sem: "Sem comentário",
  rascunho: "Aguarda conferência",
  conferido: "Conferido",
  divergente: "Divergente",
  revisado: "Revisado por você",
  reprovado: "Reprovado",
};
const COMMENT_TONE: Record<string, string> = { conferido: "status-ok", revisado: "status-ok", divergente: "status-bad", reprovado: "status-bad", rascunho: "status-pend" };

type Row = {
  id: string;
  stem: string;
  year: number | null;
  number: number | null;
  area_id: keyof typeof AREA_NAMES | null;
  theme: string | null;
  class_status: string;
  comment_status: string;
  annulled: boolean;
  correct_index: number | null;
  source_kind: string;
  factory_boards: { name: string } | null;
};

export default async function BankPage({ searchParams }: { searchParams: Query }) {
  await requireEditor();
  const db = admin();
  const query = await searchParams;
  const value = (name: string) => (typeof query[name] === "string" ? (query[name] as string) : "");
  const filters = { banca: value("banca"), ano: value("ano"), area: value("area"), classificacao: value("classificacao"), comentario: value("comentario"), q: value("q"), origem: value("origem") };
  const page = Math.max(1, Number(value("pagina")) || 1);

  // Por padrão, o acervo do próprio projeto não aparece: o foco são as provas e colagens.
  let select = db
    .from("factory_bank")
    .select("id, stem, year, number, area_id, theme, class_status, comment_status, annulled, correct_index, source_kind, factory_boards(name)", { count: "exact" })
    .order("created_at", { ascending: false })
    .order("number");
  if (filters.origem !== "tudo") select = filters.origem ? select.eq("source_kind", filters.origem) : select.neq("source_kind", "acervo");
  if (filters.banca) select = select.eq("board_id", filters.banca);
  if (Number(filters.ano)) select = select.eq("year", Number(filters.ano));
  if (filters.area) select = select.eq("area_id", filters.area);
  if (filters.classificacao) select = select.eq("class_status", filters.classificacao);
  if (filters.comentario) select = select.eq("comment_status", filters.comentario);
  if (filters.q) select = select.ilike("stem", `%${filters.q.replace(/[%_\\]/g, "")}%`);

  const [boards, { data, count }] = await Promise.all([listBoards(db), select.range((page - 1) * PAGE, page * PAGE - 1)]);
  const rows = (data ?? []) as unknown as Row[];
  const total = count ?? 0;
  const url = (n: number) => `?${new URLSearchParams({ ...filters, pagina: String(n) })}`;
  const self = url(page);
  const choose = (name: keyof typeof filters, label: string, options: [string, string][]) => (
    <label className="label" style={{ display: "grid", gap: 4 }}>
      {label}
      <select className="select" name={name} defaultValue={filters[name]}>
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );

  const advancedCount = Object.entries(filters).filter(([key, val]) => key !== "q" && val).length;
  return (
    <div className={styles.dashboard}>
      <Messages query={query} />
      <form key={self} className={styles.workPanel}>
        <h2>Buscar no banco</h2>
        <div className={styles.searchBar}>
          <input type="search" className="input" aria-label="Texto do enunciado" name="q" defaultValue={filters.q} placeholder="Buscar por trecho do enunciado" />
          <button className="btn btn-primary btn-sm">Buscar</button>
        </div>
        <details open={advancedCount > 0} className={styles.disclosure}>
          <summary>Filtros{advancedCount > 0 && ` (${advancedCount} ativos)`}</summary>
          <div className={styles.fieldGrid}>
        {choose("banca", "Banca", [["", "Todas"], ...boards.map((b): [string, string] => [b.id, b.name])])}
        <label className="label" style={{ display: "grid", gap: 4 }}>
          Ano
          <input className="input" name="ano" inputMode="numeric" defaultValue={filters.ano} />
        </label>
        {choose("area", "Área", [["", "Todas"], ...AREA_IDS.map((a): [string, string] => [a, AREA_NAMES[a]])])}
        {choose("classificacao", "Classificação", [["", "Todas"], ...Object.entries(CLASS_LABEL)])}
        {choose("comentario", "Comentário", [["", "Todos"], ...Object.entries(COMMENT_LABEL)])}
        {choose("origem", "Origem", [["", "Provas e colagens"], ["prova", "Provas"], ["colada", "Coladas"], ["acervo", "Acervo do projeto"], ["tudo", "Tudo"]])}
          </div>
          <button className="btn btn-ghost btn-sm">Aplicar filtros</button>
        </details>
        {(filters.q || advancedCount > 0) && <Link className={styles.textLink} href="/admin/fabrica/banco">Limpar busca e filtros</Link>}
      </form>

      <h2 className={styles.sectionTitle}>Resultados <small>{total}</small></h2>

      <form action={bulkAction} className={styles.bankList}>
        <input type="hidden" name="back" value={self} />
        {rows.length > 0 && (
          <div className={styles.bulkBar}>
            <span style={{ marginRight: "auto" }}>Questões selecionadas</span>
            <button className="btn btn-ghost btn-sm" name="action" value="classificar">
              Classificar
            </button>
            <button className="btn btn-ghost btn-sm" name="action" value="comentar">
              Comentar
            </button>
            <button className="btn btn-ghost btn-sm" name="action" value="derivar">
              Criar 3 inéditas de cada
            </button>
          </div>
        )}
        {rows.map((row) => (
          <article key={row.id} className={styles.bankRow}>
            <input type="checkbox" name="id" value={row.id} aria-label={`Marcar: ${row.stem.slice(0, 60)}`} />
            <div style={{ display: "grid", gap: 4 }}>
              <Link href={`/admin/fabrica/revisao?t=banco&id=${row.id}`}>{row.stem.length > 170 ? `${row.stem.slice(0, 170)}…` : row.stem}</Link>
              <p style={{ display: "flex", gap: 6, flexWrap: "wrap", fontSize: 13 }}>
                <span className="muted">
                  {[row.factory_boards?.name, row.year, row.number ? `nº ${row.number}` : null, row.area_id ? AREA_NAMES[row.area_id] : null, row.theme].filter(Boolean).join(" · ")}
                </span>
                <span className={`pill ${row.class_status === "duvida" ? "status-pend" : ""}`}>{CLASS_LABEL[row.class_status]}</span>
                <span className={`pill ${COMMENT_TONE[row.comment_status] ?? ""}`}>{COMMENT_LABEL[row.comment_status]}</span>
                {row.annulled && <span className="pill">Anulada</span>}
                {!row.annulled && row.correct_index === null && <span className="pill status-pend">Sem gabarito</span>}
              </p>
            </div>
          </article>
        ))}
        {!rows.length && <p className="dim">Nenhuma questão encontrada. Altere a busca ou os filtros.</p>}
      </form>

      <p style={{ display: "flex", gap: 8, justifyContent: "space-between" }}>
        {page > 1 ? <Link href={url(page - 1)}>← Anteriores</Link> : <span />}
        {page * PAGE < total ? <Link href={url(page + 1)}>Próximas →</Link> : <span />}
      </p>
    </div>
  );
}
