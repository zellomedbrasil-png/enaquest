// Comandos da EnaQuest Factory. Por padrão falam com o Supabase LOCAL; outro banco só com --remoto.
//
//   npm run fabrica -- semear
//   npm run fabrica -- lote --nome="Piloto" --banca=enamed --areas=clinica,pediatria,go --quantidade=100
//   npm run fabrica -- worker [--lote=<id>] [--max=10]
//   npm run fabrica -- status
//   npm run fabrica -- importar prova.pdf --banca=enamed [--gabarito=gabarito.txt]
//   npm run fabrica -- exportar --lote=<id> [--formato=jsonl|lote] [--status=rascunho,aprovado] --saida=arquivo
import { execFileSync, execSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { toJsonl, toLot } from "../../src/lib/factory/export";
import { formatOf, ingest, parseAnswerKey } from "../../src/lib/factory/ingest";
import { batchSummaries, createBatch, exportItems, getSpend, retryFailed, saveImport, setBatchStatus, type Db } from "../../src/lib/factory/store";
import { sha256 } from "../../src/lib/factory/text";
import { AREA_IDS, PROVIDERS, type AreaId, type Provider } from "../../src/lib/factory/types";
import { pendingBatches, runBatch } from "./pipeline";
import { seed } from "./seed";

const args = process.argv.slice(2);
const command = args.find((a) => !a.startsWith("--"));
const positional = args.filter((a) => !a.startsWith("--")).slice(1);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

function connect(): Db {
  let url: string;
  let key: string;
  if (flag("remoto")) {
    config({ path: ".env.local", quiet: true });
    url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  } else {
    const status = execSync("npx supabase status -o env", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const read = (name: string) => status.match(new RegExp(`^${name}="?([^"\\r\\n]+)"?`, "m"))?.[1] ?? "";
    url = read("API_URL");
    key = read("SERVICE_ROLE_KEY");
    if (!/127\.0\.0\.1|localhost/.test(url)) throw new Error("Supabase local fora do ar. Rode: npx supabase start");
  }
  if (!url || !key) throw new Error("Sem endereço ou chave do Supabase.");
  console.log(`Banco: ${new URL(url).host}${flag("remoto") ? " (REMOTO)" : " (local)"}`);
  return createClient(url, key, { auth: { persistSession: false } });
}

function readDocument(file: string): string {
  if (file.toLowerCase().endsWith(".pdf")) {
    return execFileSync("python", ["scripts/factory/pdf_text.py", file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  }
  return readFileSync(file, "utf8");
}

async function main() {
  if (!command) throw new Error("Comandos: semear, lote, worker, status, importar, exportar, pausar, retomar, cancelar, repetir.");
  const db = connect();
  const batchId = option("lote") ?? positional[0];

  if (command === "semear") {
    await seed(db);
    return;
  }

  if (command === "lote") {
    const provider = (option("provedor") ?? "ollama") as Provider;
    if (!PROVIDERS.includes(provider)) throw new Error(`Provedores: ${PROVIDERS.join(", ")}.`);
    const areas = (option("areas") ?? "clinica,pediatria,go").split(",") as AreaId[];
    if (areas.some((a) => !AREA_IDS.includes(a))) throw new Error(`Áreas: ${AREA_IDS.join(", ")}.`);
    const model = option("modelo") ?? (provider === "ollama" ? "gemma4:e4b" : provider === "simulado" ? "simulado-autor" : "");
    if (!model) throw new Error("Informe --modelo=empresa/modelo.");
    const batch = await createBatch(db, {
      name: option("nome") ?? `Lote ${new Date().toISOString().slice(0, 16)}`,
      boardId: option("banca") ?? "enamed",
      areas,
      quantity: Number(option("quantidade") ?? 10),
      provider,
      authorModel: model,
      auditorModel: option("auditor") ?? (provider === "simulado" ? "simulado-auditor" : model),
      budgetUsd: Number(option("orcamento") ?? 0),
      paidAuthorized: flag("autorizo-gasto"),
    });
    console.log(`Lote criado: ${batch.id}\nRode: npm run fabrica -- worker --lote=${batch.id}`);
    return;
  }

  if (command === "worker") {
    const ids = batchId ? [batchId] : await pendingBatches(db);
    if (!ids.length) console.log("Nada na fila.");
    for (const id of ids) {
      console.log(`\nLote ${id}`);
      const status = await runBatch(db, id, { max: option("max") ? Number(option("max")) : undefined });
      console.log(`Situação: ${status}`);
    }
    return;
  }

  if (command === "pausar" || command === "retomar" || command === "cancelar") {
    if (!batchId) throw new Error("Informe o lote.");
    if (command === "pausar") await setBatchStatus(db, batchId, "pausado", "Pausado pelo usuário.");
    else if (command === "cancelar") await setBatchStatus(db, batchId, "cancelado");
    else await setBatchStatus(db, batchId, "fila");
    console.log("Feito.");
    return;
  }

  if (command === "repetir") {
    if (!batchId) throw new Error("Informe o lote.");
    console.log(`${await retryFailed(db, batchId)} itens voltaram para a fila.`);
    return;
  }

  if (command === "status") {
    const spend = await getSpend(db);
    console.log(`Gasto externo: hoje US$ ${spend.today.toFixed(4)}, mês US$ ${spend.month.toFixed(4)}.`);
    for (const b of await batchSummaries(db)) {
      console.log(
        `\n${b.id}  ${b.name} [${b.status}]${b.pause_reason ? ` ${b.pause_reason}` : ""}\n  ${b.provider} ${b.author_model} · ${b.quantity} itens · ` +
          Object.entries(b.counts).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(", ") +
          `\n  auditoria: ${Object.entries(b.audit).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(", ") || "nada ainda"} · custo US$ ${b.cost.toFixed(4)} · ${b.tokens} tokens · ${Math.round(b.seconds / 60)} min de modelo`,
      );
    }
    return;
  }

  if (command === "importar") {
    const file = positional[0];
    if (!file) throw new Error("Uso: fabrica importar <arquivo> [--banca=] [--gabarito=]");
    const format = formatOf(file);
    if (!format) throw new Error("Formatos: json, jsonl, csv, pdf, txt.");
    const bytes = readFileSync(file);
    const hash = sha256(bytes.toString("base64"));
    // Preserva o original fora do Git (materiais-privados está no .gitignore e no .vercelignore).
    const kept = join("materiais-privados", ".fabrica", "originais", `${hash.slice(0, 12)}-${basename(file)}`);
    mkdirSync(dirname(kept), { recursive: true });
    copyFileSync(file, kept);
    const keyFile = option("gabarito");
    const result = ingest(readDocument(file), format, keyFile ? parseAnswerKey(readDocument(keyFile)) : undefined);
    const saved = await saveImport(db, {
      filename: basename(file),
      format,
      hash,
      original: null,
      originalPath: kept.replaceAll("\\", "/"),
      boardId: option("banca") ?? null,
      result,
    });
    console.log(`${saved.imported} importadas, ${saved.duplicates} repetidas, ${saved.errors} com erro de extração.`);
    for (const error of result.errors.slice(0, 15)) console.log(`  · ${error.at}: ${error.message}`);
    return;
  }

  if (command === "exportar") {
    const output = option("saida");
    if (!output) throw new Error("Informe --saida=arquivo.");
    const items = await exportItems(db, { batchId, status: option("status") });
    if (!items.length) throw new Error("Nada para exportar. Use --status=rascunho para levar rascunhos.");
    const format = option("formato") ?? "jsonl";
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(
      output,
      format === "lote" ? JSON.stringify(toLot(`fabrica-${(batchId ?? "geral").slice(0, 8)}`, items, "Exportado pela fábrica."), null, 2) + "\n" : toJsonl(items),
    );
    console.log(`${items.length} questões em ${output}.`);
    return;
  }

  throw new Error(`Comando desconhecido: ${command}`);
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
