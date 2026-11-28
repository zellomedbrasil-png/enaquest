import type { StyleStats } from "@/lib/factory/boards";
import { listBoards, must } from "@/lib/factory/store";
import { AREA_IDS, AREA_NAMES, DIFFICULTIES, type Board } from "@/lib/factory/types";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import { boardProfileAction, recalibrateBoardAction, saveBoardAction } from "../actions";
import { Messages, type Query } from "../ui";

const DIFFICULTY_LABEL = { facil: "Fácil", medio: "Média", dificil: "Difícil", muito_dificil: "Muito difícil" } as const;
const percent = (value: number | undefined) => Math.round((value ?? 0) * 100);
const columns = { display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" } as const;

function NumberField({ name, label, value }: { name: string; label: string; value: number }) {
  return (
    <label className="label" style={{ display: "grid", gap: 4 }}>
      {label}
      <input className="input" type="number" name={name} min={0} max={1000} defaultValue={value} />
    </label>
  );
}

function ProfileForm({ board }: { board: Board }) {
  const p = board.profile;
  return (
    <form action={boardProfileAction} style={{ display: "grid", gap: 10, marginTop: 8 }}>
      <input type="hidden" name="id" value={board.id} />
      <strong>Peso por área (%)</strong>
      <div style={columns}>
        {AREA_IDS.map((area) => (
          <NumberField key={area} name={`area.${area}`} label={AREA_NAMES[area]} value={percent(p.area_shares[area])} />
        ))}
      </div>
      <strong>Dificuldade (%)</strong>
      <div style={columns}>
        {DIFFICULTIES.map((level) => (
          <NumberField key={level} name={`difficulty.${level}`} label={DIFFICULTY_LABEL[level]} value={percent(p.difficulty_weights[level])} />
        ))}
      </div>
      <div style={columns}>
        <NumberField name="min" label="Enunciado: mínimo de palavras" value={p.stem_words.min} />
        <NumberField name="max" label="Enunciado: máximo de palavras" value={p.stem_words.max} />
        <label className="label" style={{ display: "grid", gap: 4 }}>
          Alternativas
          <select className="select" name="options" defaultValue={board.options_count}>
            <option value="4">4</option>
            <option value="5">5</option>
          </select>
        </label>
      </div>
      <label className="label" style={{ display: "grid", gap: 4 }}>
        Regras de estilo (uma por linha)
        <textarea className="textarea" name="style" rows={4} defaultValue={p.style.join("\n")} />
      </label>
      <label className="label" style={{ display: "grid", gap: 4 }}>
        Assuntos que a banca repete (um por linha)
        <textarea className="textarea" name="topics" rows={4} defaultValue={p.recurrent_topics.join("\n")} />
      </label>
      <label className="label" style={{ display: "grid", gap: 4 }}>
        Observações
        <textarea className="textarea" name="notes" rows={2} defaultValue={p.notes} />
      </label>
      <div>
        <button className="btn btn-ghost btn-sm">Gravar perfil</button>
      </div>
    </form>
  );
}

export default async function BoardsPage({ searchParams }: { searchParams: Query }) {
  await requireEditor();
  const db = admin();
  const [query, boards] = await Promise.all([searchParams, listBoards(db)]);
  const counts = new Map(
    await Promise.all(
      boards.map(async (b) => {
        const { count } = await db.from("factory_bank").select("id", { count: "exact", head: true }).eq("board_id", b.id);
        return [b.id, count ?? 0] as const;
      }),
    ),
  );
  const ordered = [...boards].sort((a, b) => counts.get(b.id)! - counts.get(a.id)!);

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <Messages query={query} />
      <p className="muted">O perfil de cada banca orienta as questões novas. Importe provas e recalcule para trocar o palpite por medida.</p>
      {ordered.map((board) => {
        const stats = board.stats as StyleStats | null;
        const total = counts.get(board.id)!;
        const top = Object.entries(board.profile.area_shares)
          .sort((a, b) => b[1]! - a[1]!)
          .slice(0, 4);
        return (
          <article key={board.id} className="card" style={{ display: "grid", gap: 6 }}>
            <h2 style={{ fontSize: 18 }}>{board.name}</h2>
            <p>
              <span className={`pill ${board.basis === "medido" ? "status-ok" : "status-pend"}`}>{board.basis === "medido" ? "Medido" : "Provisório"}</span>{" "}
              {total} questões no banco · {board.options_count} alternativas · {board.profile.stem_words.min} a {board.profile.stem_words.max} palavras
              {board.custom && " · perfil próprio"}
            </p>
            <p className="muted" style={{ fontSize: 14 }}>
              {top.map(([area, share]) => `${AREA_NAMES[area as keyof typeof AREA_NAMES]} ${percent(share)}%`).join(" · ")}
            </p>
            {board.profile.recurrent_topics.length > 0 && (
              <p style={{ fontSize: 14 }}>Mais cobrados: {board.profile.recurrent_topics.slice(0, 6).join("; ")}.</p>
            )}
            {stats && (
              <p className="dim" style={{ fontSize: 13.5 }}>
                Enunciado médio de {stats.stem_words_avg} palavras; pergunta conduta {stats.question_types.conduta}, diagnóstico {stats.question_types.diagnostico},
                exame {stats.question_types.exame}, outras {stats.question_types.outra}.
              </p>
            )}
            {board.profile.notes && <p className="dim" style={{ fontSize: 13.5 }}>{board.profile.notes}</p>}
            {total > 0 && (
              <form action={recalibrateBoardAction}>
                <input type="hidden" name="id" value={board.id} />
                <button className="btn btn-primary btn-sm">Recalcular do banco</button>
              </form>
            )}
            <details>
              <summary style={{ cursor: "pointer" }}>Editar perfil</summary>
              <ProfileForm board={board} />
            </details>
          </article>
        );
      })}

      <form action={saveBoardAction} className="card" style={{ display: "grid", gap: 8 }}>
        <h2 style={{ fontSize: 18 }}>Criar banca</h2>
        <label className="label" style={{ display: "grid", gap: 4 }}>
          Nome
          <input className="input" name="name" required maxLength={60} />
        </label>
        <label className="label" style={{ display: "grid", gap: 4 }}>
          Alternativas
          <select className="select" name="options" defaultValue="4">
            <option value="4">4</option>
            <option value="5">5</option>
          </select>
        </label>
        <div>
          <button className="btn btn-primary btn-sm">Criar a partir do ENAMED</button>
        </div>
      </form>
    </div>
  );
}
