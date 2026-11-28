import type { StyleStats } from "@/lib/factory/boards";
import { listBoards } from "@/lib/factory/store";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import { saveBoardAction } from "../actions";
import { Messages, type Query } from "../ui";

export default async function BoardsPage({ searchParams }: { searchParams: Query }) {
  await requireEditor();
  const [query, boards] = await Promise.all([searchParams, listBoards(admin())]);

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <Messages query={query} />
      {boards.map((board) => {
        const stats = board.stats as StyleStats | null;
        return (
          <article key={board.id} className="card">
            <h2 style={{ fontSize: 18 }}>{board.name}</h2>
            <p>
              <span className="pill">{board.basis === "medido" ? "Medido em prova" : "Provisório"}</span> {board.options_count} alternativas ·{" "}
              {board.profile.stem_words.min} a {board.profile.stem_words.max} palavras
              {board.custom && " · perfil próprio"}
            </p>
            {board.profile.notes && <p className="muted" style={{ fontSize: 14 }}>{board.profile.notes}</p>}
            {stats ? (
              <p style={{ fontSize: 14, marginTop: 6 }}>
                Medido em {stats.questions} questões importadas: enunciado com {stats.stem_words_avg} palavras em média; conduta {stats.question_types.conduta},
                diagnóstico {stats.question_types.diagnostico}, exame {stats.question_types.exame}, outras {stats.question_types.outra}. Cenários:{" "}
                {Object.entries(stats.scenarios).map(([k, v]) => `${k} ${v}`).join(", ") || "nenhum"}. Termos recorrentes:{" "}
                {stats.recurrent_terms.map(([k, v]) => `${k} (${v})`).join(", ") || "nenhum"}.
              </p>
            ) : (
              <p className="dim" style={{ fontSize: 14 }}>
                Sem provas importadas desta banca: importe para medir o estilo.
              </p>
            )}
            <details style={{ marginTop: 8 }}>
              <summary style={{ cursor: "pointer" }}>Editar perfil</summary>
              <form action={saveBoardAction} style={{ display: "grid", gap: 8, marginTop: 8 }}>
                <input type="hidden" name="id" value={board.id} />
                <input type="hidden" name="options" value={board.options_count} />
                <textarea
                  className="textarea"
                  name="profile"
                  aria-label={`Perfil de ${board.name}`}
                  defaultValue={JSON.stringify(board.profile, null, 2)}
                  style={{ minHeight: 260, fontFamily: "monospace", fontSize: 13 }}
                />
                <div>
                  <button className="btn btn-ghost btn-sm">Gravar perfil</button>
                </div>
              </form>
            </details>
          </article>
        );
      })}

      <form action={saveBoardAction} className="card" style={{ display: "grid", gap: 8 }}>
        <h2 style={{ fontSize: 18 }}>Criar perfil próprio</h2>
        <label className="label" style={{ display: "grid", gap: 4 }}>
          Nome
          <input className="input" name="name" required maxLength={60} />
        </label>
        <label className="label" style={{ display: "grid", gap: 4 }}>
          Alternativas
          <select className="select" name="options" defaultValue="4">
            <option value="4">4</option>
            <option value="5">5 (só exportação: o app aceita 4)</option>
          </select>
        </label>
        <div>
          <button className="btn btn-primary btn-sm">Criar a partir do ENAMED</button>
        </div>
      </form>
    </div>
  );
}
