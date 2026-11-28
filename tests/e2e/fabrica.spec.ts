// Painel da fábrica no navegador: lote simulado, produção pelo worker, revisão dos quatro blocos,
// publicação e exportação. Roda no Supabase local e apaga o que cria.
import { execSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { db, signUp } from "./support";

const name = `E2E fábrica ${Date.now()}`;
let batchId = "";

test.afterAll(async () => {
  if (!batchId) return;
  const { data } = await db.from("factory_items").select("published_question_id").eq("batch_id", batchId);
  const published = (data ?? []).map((i) => i.published_question_id).filter(Boolean);
  if (published.length) await db.from("questions").delete().in("id", published);
  await db.from("factory_calls").delete().eq("batch_id", batchId);
  await db.from("factory_batches").delete().eq("id", batchId);
});

test("aluno não entra na fábrica nem usa a API", async ({ page }) => {
  await signUp(page);
  await page.goto("/admin/fabrica");
  await expect(page).not.toHaveURL(/\/admin/);
  const response = await page.request.get("/api/fabrica/questoes");
  expect(response.status()).toBe(403);
});

test("editor cria o lote, revisa os quatro blocos, publica e exporta", async ({ page }) => {
  execSync("npm run -s fabrica -- semear", { stdio: "ignore" });
  const user = await signUp(page);
  await db.from("profiles").update({ role: "admin" }).eq("id", user.id);

  await page.goto("/admin/fabrica/novo");
  await page.getByLabel("Nome do lote").fill(name);
  await page.getByRole("checkbox", { name: /Clínica Médica/ }).check();
  await page.getByLabel("Quantidade").fill("1");
  await page.getByLabel("Onde gerar").selectOption("simulado");
  await page.getByRole("button", { name: "Criar lote" }).click();
  await expect(page.getByRole("status")).toContainText("Lote na fila");
  batchId = page.url().match(/lote\/([0-9a-f-]{36})/)![1];

  execSync(`npm run -s fabrica -- worker --lote=${batchId}`, { stdio: "ignore", timeout: 60_000 });
  await page.goto(`/admin/fabrica/lote/${batchId}`);
  await page.getByRole("link", { name: /^1\./ }).click();

  for (const block of ["Revisão do tema", "Dica de ouro", "Como pensar", "Resumo"]) {
    await page.getByRole("tab", { name: new RegExp(block) }).click();
    await expect(page.getByRole("tabpanel")).toContainText(block);
  }

  const alerts = page.getByLabel("Li os alertas da auditoria");
  if (await alerts.isVisible()) await alerts.check();
  await page.getByRole("button", { name: "Aprovar" }).click();
  await expect(page.getByRole("status")).toContainText("Aprovado");

  // Item de simulação é recusado na publicação.
  await page.getByRole("button", { name: "Publicar no app" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "simulação" })).toBeVisible();

  // Só neste teste: o lote passa por local, para exercitar a publicação pela tela.
  await db.from("factory_batches").update({ provider: "ollama" }).eq("id", batchId);
  await page.getByRole("button", { name: "Publicar no app" }).click();
  await expect(page.getByRole("status")).toContainText("Publicada no app");

  const exported = await page.request.get(`/api/fabrica/questoes?lote=${batchId}&formato=jsonl`);
  expect(exported.status()).toBe(200);
  const record = JSON.parse((await exported.text()).trim());
  expect(Object.keys(record.blocks)).toEqual(["topic_review", "gold_tip", "how_to_think", "quick_summary"]);

  await page.goto("/admin/fabrica");
  await expect(page.getByRole("link", { name })).toBeVisible();
  await expect(page.getByText("1 publicadas").first()).toBeVisible();
});

test("editor cola uma questão, confere e grava no banco de referência", async ({ page }) => {
  const user = await signUp(page);
  await db.from("profiles").update({ role: "editor" }).eq("id", user.id);
  const marker = `colagem-${Date.now()}`;
  const stem = `Paciente de 40 anos do caso ${marker} procura a unidade com febre há dois dias. Qual é a conduta?`;
  try {
    await page.goto("/admin/fabrica/entrada");
    await page.getByLabel("Texto (uma ou várias, com as alternativas)").fill(`${stem}\nA) Um.\nB) Dois.\nC) Três.\nD) Quatro.\nE) Cinco.\nGabarito: C`);
    await page.getByRole("button", { name: "Ler e conferir" }).first().click();
    await expect(page.getByText("1 questões lidas")).toBeVisible();
    await page.getByRole("checkbox", { name: "Classificar e comentar com IA depois de gravar" }).uncheck();
    await page.getByRole("button", { name: "Gravar no banco" }).click();
    await expect(page.getByRole("status")).toContainText("1 gravadas");
    const { data } = await db.from("factory_bank").select("options, correct_index, source_kind").eq("stem", stem).single();
    expect(data).toMatchObject({ correct_index: 2, source_kind: "colada" });
    expect(data!.options).toHaveLength(5);
  } finally {
    await db.from("factory_bank").delete().eq("stem", stem);
    await db.from("factory_imports").delete().like("filename", `Colagem: %${marker.slice(0, 8)}%`);
  }
});
