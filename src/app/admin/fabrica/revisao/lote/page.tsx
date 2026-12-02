import Link from "next/link";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import { Messages, type Query } from "../../ui";
import styles from "../../factory.module.css";
import { Selection, type Candidate } from "./Selection";

const PAGE_SIZE = 100;

export default async function BatchReview({ searchParams }: { searchParams: Query }) {
  await requireEditor();
  const query = await searchParams;
  const kind = query.tipo === "banco" ? "banco" : "item";
  const page = Math.max(1, Math.min(100000, Math.trunc(Number(query.pagina)) || 1));
  const db = admin();
  const request = kind === "item"
    ? db.from("factory_items").select("id, stem, updated_at, audit_status", { count: "exact" }).eq("status", "rascunho").eq("audit_status", "passou").not("content", "is", null)
    : db.from("factory_bank").select("id, stem, updated_at", { count: "exact" }).eq("comment_status", "conferido").neq("class_status", "duvida")
        .not("comment", "is", null).eq("annulled", false).not("correct_index", "is", null);
  const { data, count, error } = await request.order("updated_at").order("id").range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (error) throw error;
  const rows: Candidate[] = data ?? [];
  const replacements = kind === "item" ? await db.from("factory_items").select("id", { count: "exact", head: true })
    .in("status", ["pendente", "gerando"]).gt("version", 0) : null;
  if (replacements?.error) throw replacements.error;
  const url = (n: number) => `?tipo=${kind}&pagina=${n}`;
  return (
    <section className={styles.dashboard}>
      <Messages query={query} />
      <div className={styles.pageHead}><h2>Aprovação em massa</h2><Link className={styles.textLink} href="/admin/fabrica/revisao">Revisão individual</Link></div>
      <nav className={styles.tabs} aria-label="Origem das questões">
        <Link href="?tipo=item" aria-current={kind === "item" ? "page" : undefined}>Questões geradas</Link>
        <Link href="?tipo=banco" aria-current={kind === "banco" ? "page" : undefined}>Banco de questões</Link>
      </nav>
      <p className="muted">{kind === "item" ? "Selecione as questões que passaram na auditoria para aprovar." : "A aprovação confirma a classificação e o comentário conferido no banco de referência."}</p>
      {!!replacements?.count && <p className="muted">Em substituição automática: {replacements.count}. <Link className={styles.textLink} href="/admin/fabrica/producao">Acompanhar produção</Link></p>}
      {rows.length ? <Selection kind={kind} rows={rows} key={kind + rows.map(r => r.id + r.updated_at).join()} />
        : <p className="card">Nenhuma questão disponível nesta página. Questões com pendências podem ser consultadas na revisão individual.</p>}
      {(page > 1 || (count ?? 0) > PAGE_SIZE) && <nav aria-label="Páginas" className={styles.pageHead}>
        {page > 1 && <Link href={url(page - 1)}>← Anterior</Link>}
        <span>Página {page} · {count} questões</span>
        {page * PAGE_SIZE < (count ?? 0) && <Link href={url(page + 1)}>Próxima →</Link>}
      </nav>}
    </section>
  );
}
