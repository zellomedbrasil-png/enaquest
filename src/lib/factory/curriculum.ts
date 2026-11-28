// Grade curricular hierárquica (área > especialidade > assunto > subassunto), montada sem IA
// a partir de content/temas/temario.json. A classificação é por palavra-chave.
import { AREA_IDS, AREA_NAMES, type AreaId, type CompetencyId } from "./types";
import { normalize, slugify } from "./text";

export type CurriculumNode = {
  id: string;
  area_id: AreaId;
  specialty: string;
  topic: string;
  subtopic: string | null;
  competencies: CompetencyId[];
  objectives: string[];
  risk: "normal" | "alto";
  source_ids: string[];
};

type TemarioLike = {
  temas: Partial<Record<AreaId, { tema: string; competencias: CompetencyId[]; risco: "normal" | "alto"; fontes?: string[] }[]>>;
};

// A ordem importa: a primeira especialidade que casar vence.
const SPECIALTIES: Partial<Record<AreaId, [string, string[]][]>> = {
  clinica: [
    ["Cardiologia", ["hipertens", "coronarian", "cardiac", "fibrilacao", "arritmia", "valva", "endocardite", "parada cardio", "dislipid", "infarto"]],
    ["Endocrinologia", ["diabet", "cetoacidose", "tireo", "obesidade", "adrenal", "osteoporose", "hipoglic"]],
    ["Neurologia", ["avc", "cefaleia", "convuls", "epileps", "parkinson", "demencia", "meningite"]],
    ["Pneumologia", ["asma", "dpoc", "pneumonia", "tromboembol", "derrame pleural", "tuberculose"]],
    ["Infectologia", ["dengue", "hiv", "sifilis", "hepatite", "sepse", "leptospirose", "malaria", "arbovir", "chikungunya", "infec"]],
    ["Nefrologia", ["renal", "rim", "hidroeletrol", "potassio", "sodio", "acidobas", "nefr"]],
    ["Gastroenterologia", ["cirrose", "hepatic", "dispeps", "refluxo", "diarreia", "intestinal", "digestiv", "pancreat"]],
    ["Reumatologia", ["lupus", "artrite", "gota", "vasculite", "reumat", "tecido conjuntivo", "lombalgia"]],
    ["Hematologia", ["anemia", "sangramento", "coagul", "leucemia", "falciforme", "plaquet"]],
  ],
  pediatria: [
    ["Neonatologia", ["neonat", "recem nascido", "ictericia", "reanimacao", "triagem"]],
    ["Puericultura", ["vacin", "imuniz", "aleitamento", "crescimento", "desenvolvimento", "alimentacao", "puericultura"]],
    ["Pneumologia pediátrica", ["bronquiolite", "asma", "pneumonia", "laringite", "otite", "faringo", "respirat"]],
  ],
  go: [
    ["Obstetrícia", ["pre natal", "gestac", "gravid", "parto", "eclamps", "puerper", "aborto", "hemorragia pos", "placent", "fetal", "amniot"]],
    ["Ginecologia", ["contracep", "cancer", "rastreamento", "corrimento", "vulvovagin", "sangramento uterino", "climaterio", "mama", "endometr", "infertil"]],
  ],
};

export function specialtyFor(areaId: AreaId, theme: string): string {
  const text = normalize(theme);
  const found = SPECIALTIES[areaId]?.find(([, keys]) => keys.some((k) => text.includes(k)));
  return found?.[0] ?? AREA_NAMES[areaId];
}

/** "Assunto: recorte" vira assunto e subassunto. */
export function splitTheme(theme: string): { topic: string; subtopic: string | null } {
  const [topic, ...rest] = theme.split(":");
  return { topic: topic.trim(), subtopic: rest.length ? rest.join(":").trim() : null };
}

export function buildCurriculum(temario: TemarioLike): CurriculumNode[] {
  const nodes: CurriculumNode[] = [];
  const seen = new Set<string>();
  for (const area of AREA_IDS) {
    for (const item of temario.temas[area] ?? []) {
      let id = `${area}-${slugify(item.tema, 60)}`;
      for (let n = 2; seen.has(id); n++) id = `${area}-${slugify(item.tema, 56)}-${n}`;
      seen.add(id);
      const { topic, subtopic } = splitTheme(item.tema);
      nodes.push({
        id,
        area_id: area,
        specialty: specialtyFor(area, item.tema),
        topic,
        subtopic,
        competencies: item.competencias,
        objectives: [`Decidir corretamente em ${(subtopic ?? topic).toLowerCase()} no cenário do generalista.`],
        risk: item.risco,
        source_ids: item.fontes ?? [],
      });
    }
  }
  return nodes;
}

const STOP = new Set(["para", "como", "com", "sem", "dos", "das", "uma", "que", "por", "aos", "mais", "apos", "conduta", "diagnostico", "tratamento"]);
const keywords = (text: string) => new Set(normalize(text).split(" ").filter((w) => w.length > 2 && !STOP.has(w)));

/** Nó do currículo que melhor descreve um texto solto (título de unidade, questão importada). */
export function matchNode(text: string, nodes: CurriculumNode[], areaId?: AreaId): CurriculumNode | null {
  const words = keywords(text);
  let best: { node: CurriculumNode; score: number } | null = null;
  for (const node of nodes) {
    if (areaId && node.area_id !== areaId) continue;
    const keys = keywords(`${node.topic} ${node.subtopic ?? ""}`);
    if (!keys.size) continue;
    let hit = 0;
    for (const key of keys) if (words.has(key)) hit += 1;
    const score = hit / keys.size;
    if (hit >= 1 && score >= 0.34 && (!best || score > best.score)) best = { node, score };
  }
  return best?.node ?? null;
}

/** Candidatos de assunto para um enunciado, para a IA escolher entre poucos. */
export function rankNodes<T extends Pick<CurriculumNode, "topic" | "subtopic" | "area_id">>(text: string, nodes: T[], limit = 14): T[] {
  const words = keywords(text);
  const area = guessArea(text);
  return nodes
    .map((node) => {
      const keys = keywords(`${node.topic} ${node.subtopic ?? ""}`);
      let hit = 0;
      for (const key of keys) if (words.has(key)) hit += 1;
      return { node, score: (keys.size ? hit / keys.size : 0) + hit * 0.1 + (node.area_id === area ? 0.15 : 0) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.node);
}

const AREA_KEYS: [AreaId, string[]][] = [
  ["go", ["gestante", "gestacao", "gravida", "puerpera", "parto", "menstrua", "contracep", "vaginal", "utero", "mamografia"]],
  ["pediatria", ["lactente", "crianca", "recem nascido", "escolar", "pre escolar", "meses de idade", "anos de idade e a mae"]],
  ["cirurgia", ["trauma", "abdome agudo", "apendic", "hernia", "colecist", "pos operatorio", "queimadura", "cirurg", "ferimento"]],
  ["mental", ["depress", "ansiedade", "suicid", "psicose", "esquizofren", "caps", "alcool", "bipolar"]],
  ["coletiva", ["incidencia", "prevalencia", "vigilancia", "notificacao", "sus", "indicador", "epidemiolog", "sensibilidade", "especificidade"]],
  ["mfc", ["visita domiciliar", "equipe de saude da familia", "genograma", "ciap", "metodo clinico centrado"]],
];

/** Área provável de uma questão importada sem classificação. Sem pista, cai em Clínica. */
export function guessArea(text: string): AreaId {
  const haystack = ` ${normalize(text)} `;
  let best: { area: AreaId; hits: number } = { area: "clinica", hits: 0 };
  for (const [area, keys] of AREA_KEYS) {
    const hits = keys.filter((k) => haystack.includes(k)).length;
    if (hits > best.hits) best = { area, hits };
  }
  return best.area;
}
