// Modelos que a fábrica pode usar. Local (Ollama) por padrão; pago só com lote autorizado.
// Cada provedor devolve o texto cru: o registro, o cache e o custo ficam no pipeline.
import { z } from "zod";
import { sha256 } from "../../src/lib/factory/text";
import type { Provider } from "../../src/lib/factory/types";

export type LlmRequest = {
  stage: "rascunho" | "resolucao_cega" | "classificacao" | "comentario" | "estudo" | "revisao";
  model: string;
  system: string;
  prompt: string;
  schema: z.ZodType;
  temperature: number;
  maxTokens: number;
};

export type LlmResponse = { text: string; inputTokens: number | null; outputTokens: number | null; costUsd: number | null };

export type Llm = (request: LlmRequest) => Promise<LlmResponse>;

/** Erro que vale para o lote inteiro (servidor fora do ar, sem chave, sem crédito): pausa em vez de queimar a fila. */
export class ProviderDownError extends Error {}

const OLLAMA_URL = process.env.OLLAMA_URL || "http://127.0.0.1:11434";

export const ollama: Llm = async (request) => {
  let response: Response;
  try {
    response = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: request.model,
        // Em streaming a conexão não estoura o tempo limite em respostas longas.
        stream: true,
        think: false,
        format: z.toJSONSchema(request.schema),
        options: { temperature: request.temperature, num_ctx: 12288, num_predict: request.maxTokens },
        messages: [
          { role: "system", content: request.system },
          { role: "user", content: request.prompt },
        ],
      }),
    });
  } catch {
    throw new ProviderDownError(`Ollama não respondeu em ${OLLAMA_URL}. Abra o Ollama (ou rode "ollama serve").`);
  }
  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    if (response.status === 404) throw new ProviderDownError(`Modelo ${request.model} não está baixado no Ollama.`);
    throw new Error(`Ollama ${response.status}: ${detail.slice(0, 200)}`);
  }
  let text = "";
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const part = JSON.parse(line);
      if (part.error) throw new Error(`Ollama: ${part.error}`);
      text += part.message?.content ?? "";
      if (part.done) {
        inputTokens = part.prompt_eval_count ?? null;
        outputTokens = part.eval_count ?? null;
      }
    }
  }
  return { text, inputTokens, outputTokens, costUsd: 0 };
};

export const openrouter: Llm = async (request) => {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new ProviderDownError("Defina OPENROUTER_API_KEY no terminal do worker.");
  // Uma tentativa só: repetir chamada paga é decisão do pipeline, que reserva o custo de novo.
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "EnaQuest" },
    body: JSON.stringify({
      model: request.model,
      max_tokens: request.maxTokens,
      temperature: request.temperature,
      usage: { include: true },
      provider: { require_parameters: true },
      response_format: { type: "json_schema", json_schema: { name: "resposta", strict: false, schema: z.toJSONSchema(request.schema) } },
      messages: [
        { role: "system", content: `${request.system}\nResponda somente com um objeto JSON válido.` },
        { role: "user", content: request.prompt },
      ],
    }),
  });
  const data = (await response.json().catch(() => ({}))) as {
    choices?: { message?: { content?: string | null } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
    error?: { code?: number; message?: string };
  };
  const status = response.ok ? (data.error?.code ?? 200) : response.status;
  if ([401, 402, 403].includes(status)) throw new ProviderDownError(`OpenRouter ${status}: ${data.error?.message ?? response.statusText}`);
  if (status >= 400) throw new Error(`OpenRouter ${status}: ${data.error?.message ?? "erro"}`);
  return {
    text: data.choices?.[0]?.message?.content ?? "",
    inputTokens: data.usage?.prompt_tokens ?? null,
    outputTokens: data.usage?.completion_tokens ?? null,
    costUsd: data.usage?.cost ?? null,
  };
};

// ---------- Simulado ----------
// Texto sem valor médico, só para testar o fluxo. O app recusa publicar item de simulação.
const SYLLABLES = ["ba", "ce", "di", "fo", "gu", "la", "me", "ni", "po", "ru", "sa", "te", "vi", "xo", "zu", "ca"];

function filler(seed: string, count: number): string {
  let hex = sha256(seed);
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    if (hex.length < 4) hex = sha256(`${seed}:${i}`);
    out.push([...hex.slice(0, 3)].map((c) => SYLLABLES[parseInt(c, 16)]).join(""));
    hex = hex.slice(3);
  }
  return out.join(" ");
}

export const simulated: Llm = async (request) => {
  const seed = sha256(request.prompt).slice(0, 12);
  const answer = (value: unknown) => ({ text: JSON.stringify(value), inputTokens: 100, outputTokens: 80, costUsd: 0 });
  if (request.stage === "classificacao") {
    const found = request.prompt.match(/^- ([a-z0-9-]+) \| ([a-z]+) \|/m);
    return answer({ area_id: found?.[2] ?? "clinica", curriculum_id: found?.[1] ?? "nenhum", subtopic: null, competency_id: "decisao", difficulty: "medio", confidence: 0.9 });
  }
  if (request.stage === "comentario") {
    const total = request.prompt.split("\n").filter((l) => /^[A-E]\. /.test(l)).length;
    const key = "ABCDE".indexOf(request.prompt.match(/^Gabarito oficial: ([A-E])/m)?.[1] ?? "A");
    const source = request.prompt.match(/^\* ([a-z0-9-]+):/m)?.[1];
    return answer({
      quick: `Resposta simulada ${filler(`${seed}:q`, 8)}.`,
      key_why: `Motivo simulado do gabarito ${filler(`${seed}:k`, 14)}.`,
      steps: [1, 2, 3].map((n) => `Passo simulado ${n}: ${filler(`${seed}:p${n}`, 8)}.`),
      distractors: Array.from({ length: total }, (_, i) => i)
        .filter((i) => i !== key)
        .map((index) => ({ index, why: `Erro simulado ${filler(`${seed}:d${index}`, 6)}.` })),
      tip: `Macete simulado para teste ${filler(`${seed}:t`, 6)}.`,
      pearl: `Armadilha simulada para teste ${filler(`${seed}:a`, 6)}.`,
      competency_note: `Avalia o fluxo simulado ${filler(`${seed}:c`, 4)}.`,
      claims: source ? [{ claim: `Fato simulado ${filler(`${seed}:f`, 5)}.`, source_id: source, locator: "simulado" }] : [],
      key_concern: null,
    });
  }
  if (request.stage === "estudo") {
    return answer({
      theory: { title: "Tema simulado", intro: `Abertura simulada ${filler(`${seed}:i`, 12)}.`, sections: [{ heading: "Seção simulada", body: filler(`${seed}:b`, 20) }] },
      summary: { title: "Resumo simulado", points: [1, 2, 3, 4].map((n) => ({ label: `Ponto ${n}`, text: filler(`${seed}:r${n}`, 8) })) },
    });
  }
  if (request.stage === "revisao") return answer({ errors: [], dangerous_content: null });
  if (request.stage === "resolucao_cega") {
    const lines = request.prompt.split("\n").filter((l) => /^[A-E]\. /.test(l));
    const index = lines.findIndex((l) => l.includes("conduta simulada correta"));
    return {
      text: JSON.stringify({ answer_index: Math.max(index, 0), confident: true, other_defensible: [], stem_problem: null }),
      inputTokens: 100,
      outputTokens: 40,
      costUsd: 0,
    };
  }
  const count = request.system.includes("Exatamente 5") ? 5 : 4;
  const options = ["conduta simulada correta", "outra opção simulada um", "outra opção simulada dois", "outra opção simulada três", "outra opção simulada quatro"]
    .slice(0, count)
    .map((o, i) => `${o} ${filler(`${seed}:o${i}`, 2)}`);
  const output = {
    stem: `Questão simulada, sem valor médico. ${filler(`${seed}:s`, 45)}. Qual é a conduta?`,
    options,
    correct_index: 0,
    key_why: `Texto simulado explicando a resposta correta ${filler(`${seed}:k`, 12)}.`,
    quick: `Texto simulado de resposta rápida ${filler(`${seed}:q`, 8)}.`,
    steps: [1, 2, 3].map((n) => `Passo simulado ${n}: ${filler(`${seed}:p${n}`, 8)}.`),
    distractors: options.slice(1).map((_, i) => ({ index: i + 1, why: `Motivo simulado do erro ${filler(`${seed}:d${i}`, 6)}.` })),
    tip: `Macete simulado para teste ${filler(`${seed}:t`, 6)}.`,
    pearl: `Armadilha simulada para teste ${filler(`${seed}:a`, 6)}.`,
    competency_note: `Avalia o fluxo simulado ${filler(`${seed}:c`, 4)}.`,
  };
  return { text: JSON.stringify(output), inputTokens: 500, outputTokens: 300, costUsd: 0 };
};

export const PROVIDER_FUNCTIONS: Record<Provider, Llm> = { ollama, openrouter, simulado: simulated };
