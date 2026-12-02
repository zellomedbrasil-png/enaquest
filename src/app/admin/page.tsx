import Link from "next/link";
import styles from "./inbox.module.css";
import { markReviewedAction, publishQuestionAction, retireQuestionAction } from "@/app/actions";
import { QuestionImages } from "@/components/QuestionView";
import { getInbox, type InboxQuestion } from "@/lib/server/editorial";
import { LETTERS } from "@/lib/ui/labels";

type Kind = "attention" | "quarantined" | "unreviewed";

const queues = {
  attention: { title: "Aguardando publicação", lead: "Estas questões estão fora do ar. Confira o conteúdo e decida quais liberar para os alunos." },
  quarantined: { title: "Publicação suspensa", lead: "Estas questões saíram do ar após denúncias ou inconsistências nas respostas. Confira o motivo antes de republicar." },
  unreviewed: { title: "Revisão médica", lead: "Estas questões já estão no ar. Confira o conteúdo para registrar a revisão médica." },
};

function reasonText(reason: string) {
  return reason.replace(/^segunda_opiniao:\s*/i, "Segunda avaliação · ")
    .replace(/^resolucao_cega:\s*/i, "Resolução independente · ")
    .replace(/^checagem:\s*/i, "Conferência · ");
}

function QuestionCard({ question, kind }: { question: InboxQuestion; kind: Kind }) {
  return (
    <details className={styles.question}>
      <summary>
        <span className={styles.preview}>
          <strong>{question.theme}{question.official_number ? ` · Questão ${question.official_number}` : ""}</strong>
          <span className={styles.excerpt}>{question.stem}</span>
          {question.hold_reason && <span className={styles.warning}>{reasonText(question.hold_reason)}</span>}
          {question.risk_level === "alto" && <span className={styles.warning}>Alto risco</span>}
          {question.annulled && <span className={styles.warning}>Questão anulada</span>}
        </span>
        <span className={styles.inspect}>Conferir</span>
      </summary>
      <div className={styles.body}>
        <p className="stem" style={{ marginTop: 8 }}>
          {question.stem}
        </p>
        <QuestionImages images={question.images} />
        {question.exams?.map((table) => (
          <div key={table.title} style={{ marginTop: 8 }}>
            <div className="eyebrow">{table.title}</div>
            <table className="exam-table">
              <tbody>
                {table.rows.map((row) => (
                  <tr key={row[0]}>
                    <td>{row[0]}</td>
                    <td>{row[1]}</td>
                    <td>{row[2] ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        <ol style={{ marginTop: 10, display: "grid", gap: 4 }}>
          {question.options.map((text, i) => (
            <li key={i} style={i === question.key ? { color: "var(--ok)", fontWeight: 700 } : undefined}>
              {LETTERS[i]}. {text} {i === question.key ? "(gabarito)" : ""}
            </li>
          ))}
        </ol>
        {question.quick && (
          <div className="layer layer-quick">
            <h4>Em 20 segundos</h4>
            <p>{question.quick}</p>
          </div>
        )}
        {question.sources.length > 0 && (
          <ul className="muted" style={{ fontSize: 13.5, marginTop: 8, listStyle: "disc", paddingLeft: 18 }}>
            {question.sources.map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.title}
                </a>{" "}
                ({s.publisher}, {s.year}) {s.locator ?? ""}
              </li>
            ))}
          </ul>
        )}
        {kind === "unreviewed" && (
          <p style={{ fontSize: 13.5, marginTop: 8 }}>
            <a href={`/app/questao/${question.slug}`} target="_blank" rel="noopener noreferrer">
              Abrir como o aluno vê, com o comentário completo
            </a>
          </p>
        )}
        <p className={styles.origin}>Área · {question.area_id}{question.lot_id && ` · Lote ${question.lot_id}`}</p>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10, alignItems: "center" }}>
        {kind !== "unreviewed" && (
          <form action={publishQuestionAction}>
            <input type="hidden" name="id" value={question.id} />
            <button className="btn btn-primary btn-sm">{kind === "quarantined" ? "Republicar para os alunos" : "Publicar para os alunos"}</button>
          </form>
        )}
        {kind !== "attention" && (
          <form action={markReviewedAction}>
            <input type="hidden" name="id" value={question.id} />
            <button className="btn btn-ghost btn-sm">Registrar revisão médica</button>
          </form>
        )}
        <details className={styles.retire}><summary>{kind === "unreviewed" ? "Tirar do ar" : "Arquivar questão"}</summary>
        <form action={retireQuestionAction} style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <input type="hidden" name="id" value={question.id} />
          <input name="reason" className="input" maxLength={500} placeholder="Motivo (opcional)" aria-label="Motivo para retirar" />
          <button className="btn btn-danger btn-sm">Confirmar retirada</button>
        </form></details>
      </div></div>
    </details>
  );
}

// Os testes de banco criam estes dois formatos de questão com slug exclusivo.
function isTestExample(question: InboxQuestion) {
  if (!/^teste-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(question.slug)) return false;
  return (question.theme === "Tema de teste" && question.stem === `Enunciado de teste ${question.slug}. Qual é a conduta?`)
    || (question.theme === "Questão de teste" && /^Enunciado de teste \d+\. Qual é a alternativa marcada como correta\?$/.test(question.stem));
}

export default async function AdminHome({ searchParams }: { searchParams: Promise<{ fila?: string }> }) {
  const [inbox, query] = await Promise.all([getInbox(), searchParams]);
  const kind: Kind = query.fila === "quarantined" || query.fila === "unreviewed" ? query.fila : "attention";
  const items = inbox[kind];
  const examples = items.filter(isTestExample);
  const editorial = items.filter(question => !isTestExample(question));
  return (
    <div className={styles.inbox}>
      <h1>Pendências editoriais</h1>
      <nav aria-label="Filas editoriais" className={styles.queues}>
        {(Object.keys(queues) as Kind[]).map((key) => (
          <Link key={key} href={key === "attention" ? "/admin" : `/admin?fila=${key}`} aria-current={key === kind ? "page" : undefined}>
            {queues[key].title} <span>{inbox.counts[key]}</span>
          </Link>
        ))}
      </nav>
      <p className={styles.lead}>{queues[kind].lead}{kind === "quarantined" && <> <Link href="/admin/moderacao">Consultar denúncias</Link></>}</p>
      <section className={styles.list} aria-label={queues[kind].title}>
        {editorial.map(question => <QuestionCard key={question.id} question={question} kind={kind} />)}
        {!editorial.length && <p className={styles.empty}>{examples.length ? "Esta lista contém apenas exemplos de teste." : "Nenhuma questão nesta fila."}</p>}
      </section>
      {examples.length > 0 && (
        <details className={styles.examples}>
          <summary>Exemplos de teste ({examples.length})</summary>
          <div className={styles.list}>{examples.map(question => <QuestionCard key={question.id} question={question} kind={kind} />)}</div>
        </details>
      )}
      {inbox.counts[kind] > items.length && <p className={styles.origin}>Exibindo as {items.length} questões mais recentes de {inbox.counts[kind]}.</p>}
    </div>
  );
}
