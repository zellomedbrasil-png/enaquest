import { listBoards, listUnits } from "@/lib/factory/store";
import { AREA_IDS, AREA_NAMES } from "@/lib/factory/types";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import { createBatchAction } from "../actions";
import { Messages, type Query } from "../ui";

export default async function NewBatchPage({ searchParams }: { searchParams: Query }) {
  await requireEditor();
  const db = admin();
  const [query, boards, units] = await Promise.all([searchParams, listBoards(db), listUnits(db)]);
  const field = { display: "grid", gap: 4 } as const;

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <Messages query={query} />
      <form action={createBatchAction} className="card" style={{ display: "grid", gap: 12 }}>
        <label className="label" style={field}>
          Nome do lote
          <input className="input" name="name" required maxLength={80} />
        </label>
        <label className="label" style={field}>
          Banca
          <select className="select" name="board" defaultValue="enamed">
            {boards.map((board) => (
              <option key={board.id} value={board.id}>
                {board.name} ({board.options_count} alternativas{board.basis === "provisorio" ? ", perfil provisório" : ""})
              </option>
            ))}
          </select>
        </label>
        <fieldset style={{ border: 0, padding: 0, display: "flex", gap: 10, flexWrap: "wrap" }}>
          <legend className="label">Áreas (número de unidades de conhecimento)</legend>
          {AREA_IDS.map((area) => {
            const count = units.filter((u) => u.area_id === area).length;
            return (
              <label key={area}>
                <input type="checkbox" name="areas" value={area} disabled={!count} /> {AREA_NAMES[area]} ({count})
              </label>
            );
          })}
        </fieldset>
        <label className="label" style={field}>
          Quantidade (1 a 500)
          <input className="input" name="quantity" type="number" min="1" max="500" defaultValue="10" required />
        </label>
        <label className="label" style={field}>
          Onde gerar
          <select className="select" name="provider" defaultValue="ollama">
            <option value="ollama">Modelo local (Ollama), sem custo</option>
            <option value="openrouter">Pago (OpenRouter), só com autorização</option>
            <option value="simulado">Simulação, para testar o fluxo (nunca vai ao ar)</option>
          </select>
        </label>
        <label className="label" style={field}>
          Modelo autor (vazio: gemma4:e4b no local)
          <input className="input" name="authorModel" placeholder="gemma4:e4b" />
        </label>
        <label className="label" style={field}>
          Modelo auditor (vazio: o mesmo do autor; um diferente é melhor)
          <input className="input" name="auditorModel" />
        </label>
        <div className="card-2" style={{ display: "grid", gap: 8 }}>
          <label className="label" style={field}>
            Teto deste lote (US$), só para o pago
            <input className="input" name="budget" type="number" min="0" step="0.01" defaultValue="0" />
          </label>
          <label>
            <input type="checkbox" name="authorized" /> Autorizo gasto externo neste lote, até o teto acima e dentro dos tetos diário e mensal.
          </label>
        </div>
        <div>
          <button className="btn btn-primary">Criar lote</button>
        </div>
      </form>
      <p className="muted" style={{ fontSize: 14 }}>
        O lote entra na fila. Quem produz é o worker, no seu computador: <code>npm run fabrica -- worker</code>.
      </p>
    </div>
  );
}
