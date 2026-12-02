// Leitura de prova em texto corrido (PDF extraído ou colado). Sem IA: o que não der para entender
// vira aviso, para a pessoa corrigir na conferência antes de gravar.

export type ParsedQuestion = {
  number: number | null;
  stem: string;
  options: string[];
  /** Letra do gabarito ("A".."E"), ou null quando não há. */
  key: string | null;
  annulled: boolean;
  warnings: string[];
};

export type ParsedExam = { questions: ParsedQuestion[]; errors: { at: string; message: string }[] };

const LETTERS = "ABCDE";
const ANNULLED = "ANULADA";

/** Gabarito em texto: "1 A", "01-B", "Questão 2: C", "07 ANULADA", em linhas ou em grade. */
export function parseAnswerKey(text: string): Map<number, string> {
  const key = new Map<number, string>();
  const pattern = /(?:^|[\s,;|])(?:quest[ãa]o\s*|q\s*)?(\d{1,3})\s*[-–—.):=]?\s*(anulada|anul\.?|[A-E]|\*|X)(?=\s|$|[,;|])/gim;
  for (const match of text.matchAll(pattern)) {
    const value = match[2].toUpperCase();
    key.set(Number(match[1]), LETTERS.includes(value) && value.length === 1 ? value : ANNULLED);
  }
  return key;
}

/** Tira cabeçalho e rodapé repetidos (páginas separadas por \f) e junta palavra hifenizada na quebra. */
export function cleanExamText(text: string): string {
  const pages = text.replace(/\r\n?/g, "\n").replace(/ /g, " ").split("\f");
  const seen = new Map<string, number>();
  if (pages.length >= 3) {
    for (const page of pages) {
      for (const line of new Set(page.split("\n").map((l) => l.trim().replace(/\d+/g, "#")))) {
        if (line.length > 3) seen.set(line, (seen.get(line) ?? 0) + 1);
      }
    }
  }
  const repeated = (line: string) => (seen.get(line.trim().replace(/\d+/g, "#")) ?? 0) > pages.length / 2;
  const isMarker = (line: string) => /^\s*(quest[ãa]o\s*\d|\d{1,3}\s*[.)]|\(?[A-E]\))/i.test(line);
  return pages
    .map((page) =>
      page
        .split("\n")
        .filter((line) => isMarker(line) || !repeated(line))
        .join("\n"),
    )
    .join("\n")
    .replace(/(\p{Ll})-\n(\p{Ll})/gu, "$1$2");
}

type Mark = { index: number; end: number; letter: string };

// Uma questão não passa disso. O limite mantém a leitura rápida em apostilas de centenas de páginas.
const MAX_QUESTION = 12_000;

/** Marcas de alternativa em ordem (A, B, C, D e talvez E). Fora de ordem não conta. */
function optionMarks(input: string): Mark[] {
  const body = input.slice(0, MAX_QUESTION);
  const patterns = [
    // "A)", "(A)", "a)", "A.", "A -", ou a letra sozinha na linha.
    /^[ \t]*(?:\(([A-Ea-e])\)|([A-Ea-e])\)|([A-E])\.(?=\s)|([A-E])[ \t]*[-–—](?=\s)|([A-E])[ \t]*$)[ \t]*/gm,
    // Alternativas na mesma linha: "(A) um (B) dois" ou "A) um B) dois".
    /(?:^|\s)(?:\(([A-E])\)|([A-E])\))\s*/g,
  ];
  let best: Mark[] = [];
  for (const pattern of patterns) {
    const found = [...body.matchAll(pattern)].map((m) => ({
      index: m.index!,
      end: m.index! + m[0].length,
      letter: m.slice(1).find(Boolean)!.toUpperCase(),
    }));
    // A última sequência que começa em A é a das alternativas; listas anteriores ficam no enunciado.
    for (let start = found.length - 1; start >= 0; start--) {
      if (found[start].letter !== "A") continue;
      const chain = [found[start]];
      for (const mark of found.slice(start + 1)) if (mark.letter === LETTERS[chain.length]) chain.push(mark);
      if (chain.length >= 4) {
        if (chain.length > best.length) best = chain;
        break;
      }
    }
    if (best.length) return best;
  }
  return best;
}

type Segment = { number: number | null; body: string };

/** Corta o texto nos começos de questão. Aceita "QUESTÃO 1", "Questão 01 -", "1.", "01)" e "01 -". */
function segments(text: string): Segment[] {
  const explicit = [...text.matchAll(/^[ \t]*(?:quest[ãa]o|q\.)[ \t]*(?:n[ºo°.]*[ \t]*)?(\d{1,3})\b[ \t]*[-–—:.)]?[ \t]*/gim)];
  const cut = (marks: RegExpMatchArray[]) =>
    marks.map((m, i) => ({ number: Number(m[1]), body: text.slice(m.index! + m[0].length, marks[i + 1]?.index ?? text.length) }));
  if (explicit.length) return cut(explicit);

  const bare = [...text.matchAll(/^[ \t]*(\d{1,3})[ \t]*(?:[.)](?=\s)|[-–—](?=\s))[ \t]*/gm)];
  const accepted: RegExpMatchArray[] = [];
  for (const mark of bare) {
    const previous = accepted.at(-1);
    if (!previous) {
      accepted.push(mark);
      continue;
    }
    const step = Number(mark[1]) - Number(previous[1]);
    // Só é questão nova se a numeração segue e a anterior já teve alternativas: lista no enunciado não corta.
    if (step >= 1 && step <= 3 && optionMarks(text.slice(previous.index! + previous[0].length, mark.index)).length >= 4) accepted.push(mark);
  }
  const numbered = cut(accepted).filter((s) => optionMarks(s.body).length >= 4);
  if (numbered.length) return cut(accepted);

  return optionMarks(text).length >= 4 ? [{ number: null, body: text }] : [];
}

const flat = (value: string) => value.replace(/\s+/g, " ").trim();
const FIGURE = /\b(figura|imagem (?:a seguir|abaixo)|eletrocardiograma (?:a seguir|abaixo)|radiografia (?:a seguir|abaixo)|gr[áa]fico (?:a seguir|abaixo)|observe a)\b/i;
const INLINE_KEY = /^[ \t]*(?:gabarito(?: oficial| comentado)?|resposta(?: correta)?|alternativa correta)[ \t]*[:\-–][ \t]*(?:letra[ \t]*)?(anulada|[A-E])\b.*$/im;

export function parseExam(input: string, answerKey = new Map<number, string>()): ParsedExam {
  let text = cleanExamText(input);
  const key = new Map(answerKey);

  // Parte comentada (apostilas): dela só interessa a letra de cada questão. O comentário não é lido.
  const commented = /^[ \t]*gabarito comentado[ \t]*$/im.exec(text);
  if (commented) {
    const tail = text.slice(commented.index);
    for (const m of tail.matchAll(/^[ \t]*quest[ãa]o[ \t]+(\d{1,3})\b(?:(?!^[ \t]*quest[ãa]o[ \t]+\d)[\s\S])*?^[ \t]*gabarito[ \t]*:[ \t]*(anulada|[A-E])\b/gim)) {
      const value = m[2].toUpperCase();
      if (!key.has(Number(m[1]))) key.set(Number(m[1]), value.length === 1 ? value : ANNULLED);
    }
    text = text.slice(0, commented.index);
  }

  // Gabarito no fim do próprio caderno.
  const heading = /^[ \t]*gabarito(?: geral| oficial| definitivo| preliminar)?[ \t]*$/im.exec(text);
  if (heading) {
    const tail = parseAnswerKey(text.slice(heading.index + heading[0].length));
    if (tail.size >= 3) {
      for (const [n, letter] of tail) if (!key.has(n)) key.set(n, letter);
      text = text.slice(0, heading.index);
    }
  }

  const questions: ParsedQuestion[] = [];
  const errors: ParsedExam["errors"] = [];
  for (const segment of segments(text)) {
    const at = segment.number ? `questão ${segment.number}` : "texto colado";
    let body = segment.body;
    const inline = INLINE_KEY.exec(body);
    if (inline) body = body.slice(0, inline.index);

    const marks = optionMarks(body);
    if (marks.length < 4) {
      errors.push({ at, message: "Não encontrei as alternativas em ordem." });
      continue;
    }
    const stem = flat(body.slice(0, marks[0].index));
    const options = marks.map((m, i) => flat(body.slice(m.end, marks[i + 1]?.index ?? body.length)));

    const raw = inline?.[1].toUpperCase() ?? (segment.number ? key.get(segment.number) : undefined) ?? null;
    const annulled = raw === ANNULLED || /\bquest[ãa]o anulada\b/i.test(segment.body);
    let letter = raw && raw !== ANNULLED && !annulled ? raw : null;
    const warnings: string[] = [];
    if (letter && LETTERS.indexOf(letter) >= options.length) {
      warnings.push(`O gabarito (${letter}) não existe entre as alternativas.`);
      letter = null;
    }
    if (!letter && !annulled) warnings.push("Sem gabarito.");
    if (FIGURE.test(stem)) warnings.push("O enunciado cita figura, que não foi importada.");
    if (options.some((o) => !o)) warnings.push("Há alternativa vazia.");
    if (options.some((o) => o.length > 400)) warnings.push("Alternativa muito longa: pode ter engolido outro texto.");
    if (stem.split(" ").length < 5) warnings.push("Enunciado curto demais.");
    questions.push({ number: segment.number, stem, options, key: letter, annulled, warnings });
  }
  // Buraco na numeração é questão perdida na leitura: avisa em vez de sumir calada.
  const numbers = new Set([...questions.map((q) => q.number), ...errors.map((e) => Number(e.at.replace(/\D/g, "")))].filter((n): n is number => Boolean(n)));
  if (numbers.size > 1) {
    const [first, last] = [Math.min(...numbers), Math.max(...numbers)];
    for (let n = first + 1; n < last && errors.length < 200; n++) {
      if (!numbers.has(n)) errors.push({ at: `questão ${n}`, message: "Não apareceu na leitura. Confira no original e cole à parte." });
    }
  }
  if (!questions.length && !errors.length) {
    errors.push({ at: "arquivo", message: "Não encontrei questões. Cada uma precisa de enunciado e alternativas de A a D (ou E)." });
  }
  return { questions, errors };
}
