import { fetchAll, listUnits, sourcesById } from "@/lib/factory/store";
import { AREA_IDS, AREA_NAMES } from "@/lib/factory/types";
import { normalize } from "@/lib/factory/text";
import { requireEditor } from "@/lib/server/session";
import { admin } from "@/lib/supabase/admin";
import { reviewUnitAction, saveUnitAction } from "../actions";
import { Messages, type Query } from "../ui";

const EXAMPLE = {
  area_id: "clinica",
  specialty: "Pneumologia",
  title: "Tromboembolismo pulmonar: diagnóstico inicial",
  theory: { title: "Tromboembolismo pulmonar", intro: "Duas ou três frases situando o tema.", sections: [{ heading: "Quando suspeitar", items: ["Primeiro ponto"] }] },
  summary: { title: "TEP em um minuto", points: [{ label: "Conceito", text: "..." }, { label: "Exame", text: "..." }, { label: "Conduta", text: "..." }] },
  frequent_errors: ["Erro comum"],
  exam_tips: ["Macete"],
  refs: [{ claim: "Afirmação conferida", source_id: "id-de-uma-fonte-cadastrada", locator: "página" }],
  competencies: ["propedeutica"],
};

export default async function KnowledgePage({ searchParams }: { searchParams: Query }) {
  await requireEditor();
  const db = admin();
  const [query, units, curriculum, sources, items] = await Promise.all([
    searchParams,
    listUnits(db),
    fetchAll<{ id: string; area_id: string; specialty: string; topic: string; subtopic: string | null }>((a, b) =>
      db.from("factory_curriculum").select("id, area_id, specialty, topic, subtopic").order("area_id").order("specialty").order("topic").range(a, b),
    ),
    sourcesById(db),
    fetchAll<{ unit_id: string; slug: string }>((a, b) => db.from("factory_items").select("unit_id, slug").not("stem", "is", null).order("id").range(a, b)),
  ]);
  const area = typeof query.area === "string" ? query.area : "";
  const search = typeof query.q === "string" ? normalize(query.q) : "";
  const filtered = units.filter((u) => (!area || u.area_id === area) && (!search || normalize(`${u.title} ${u.specialty}`).includes(search)));
  const related = new Map<string, number>();
  for (const item of items) related.set(item.unit_id, (related.get(item.unit_id) ?? 0) + 1);

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Messages query={query} />
      <form method="get" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end" }}>
        <label className="label" style={{ display: "grid", gap: 4 }}>
          Área
          <select className="select" name="area" defaultValue={area}>
            <option value="">Todas</option>
            {AREA_IDS.map((id) => (
              <option key={id} value={id}>
                {AREA_NAMES[id]}
              </option>
            ))}
          </select>
        </label>
        <label className="label" style={{ display: "grid", gap: 4 }}>
          Buscar
          <input className="input" name="q" defaultValue={typeof query.q === "string" ? query.q : ""} />
        </label>
        <button className="btn btn-ghost btn-sm">Filtrar</button>
      </form>

      <h2 style={{ fontSize: 18 }}>
        Unidades de conhecimento ({filtered.length} de {units.length})
      </h2>
      <ul style={{ display: "grid", gap: 8 }}>
        {filtered.slice(0, 60).map((unit) => (
          <li key={unit.id} className="card">
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <strong style={{ marginRight: "auto" }}>{unit.title}</strong>
              <span className="pill">{unit.specialty}</span>
              <span className="pill">{related.get(unit.id) ?? 0} questões</span>
              <span className="pill">{unit.reviewed ? "Conferida" : "Não conferida"}</span>
            </div>
            <details style={{ marginTop: 6 }}>
              <summary style={{ cursor: "pointer" }}>Ver conteúdo</summary>
              <p style={{ marginTop: 6 }}>{unit.theory.intro}</p>
              <ul style={{ listStyle: "disc", paddingLeft: 18, fontSize: 14 }}>
                {unit.summary.points.map((point) => (
                  <li key={point.label}>
                    <strong>{point.label}:</strong> {point.text}
                  </li>
                ))}
              </ul>
              <p className="muted" style={{ fontSize: 13.5, marginTop: 6 }}>
                Erros frequentes: {unit.frequent_errors.join(" | ") || "nenhum"}. Macetes: {unit.exam_tips.join(" | ") || "nenhum"}.
              </p>
              <p className="dim" style={{ fontSize: 13 }}>
                Versão {unit.version} · {unit.origin} · fontes: {[...new Set(unit.refs.map((r) => r.source_id))].join(", ") || "nenhuma"}
              </p>
              <form action={reviewUnitAction} style={{ marginTop: 6 }}>
                <input type="hidden" name="id" value={unit.id} />
                <button className="btn btn-ghost btn-sm" name="reviewed" value={unit.reviewed ? "nao" : "sim"}>
                  {unit.reviewed ? "Desmarcar conferência" : "Marcar como conferida"}
                </button>
              </form>
            </details>
          </li>
        ))}
      </ul>
      {filtered.length > 60 && <p className="dim">Mostrando 60. Use o filtro.</p>}

      <details className="card">
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>Cadastrar ou atualizar unidade (JSON)</summary>
        <form action={saveUnitAction} style={{ display: "grid", gap: 8, marginTop: 8 }}>
          <textarea
            className="textarea"
            name="unit"
            aria-label="Unidade em JSON"
            defaultValue={JSON.stringify(EXAMPLE, null, 2)}
            style={{ minHeight: 320, fontFamily: "monospace", fontSize: 13 }}
          />
          <p className="muted" style={{ fontSize: 13.5 }}>
            Fontes cadastradas: {sources.map((s) => s.id).join(", ")}.
          </p>
          <div>
            <button className="btn btn-primary btn-sm">Gravar unidade</button>
          </div>
        </form>
      </details>

      <details className="card">
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>Grade curricular ({curriculum.length} assuntos)</summary>
        {AREA_IDS.map((id) => (
          <div key={id} style={{ marginTop: 8 }}>
            <h3 style={{ fontSize: 15 }}>{AREA_NAMES[id]}</h3>
            <ul style={{ listStyle: "disc", paddingLeft: 18, fontSize: 14 }}>
              {curriculum
                .filter((node) => node.area_id === id)
                .map((node) => (
                  <li key={node.id}>
                    {node.specialty} › {node.topic}
                    {node.subtopic && ` › ${node.subtopic}`}
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </details>
    </div>
  );
}
