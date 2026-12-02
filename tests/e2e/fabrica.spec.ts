// Painel da fábrica no navegador: lote simulado, produção pelo worker, revisão dos quatro blocos,
// publicação e exportação. Roda no Supabase local e apaga o que cria.
import { execFileSync, execSync } from "node:child_process";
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

  await page.goto("/admin/fabrica/producao");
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

test("revisão por teclado: edita, aprova e publica a questão gerada", async ({ page }) => {
  execSync("npm run -s fabrica -- semear", { stdio: "ignore" });
  const user = await signUp(page);
  await db.from("profiles").update({ role: "admin" }).eq("id", user.id);
  const { data: previous } = await db.from("factory_batches").select("id").eq("name", `${name} teclado`);
  expect(previous).toHaveLength(0);

  await page.goto("/admin/fabrica/novo");
  await page.getByLabel("Nome do lote").fill(`${name} teclado`);
  await page.getByRole("checkbox", { name: /Clínica Médica/ }).check();
  await page.getByLabel("Quantidade").fill("1");
  await page.getByLabel("Onde gerar").selectOption("simulado");
  await page.getByRole("button", { name: "Criar lote" }).click();
  await expect(page.getByRole("status")).toContainText("Lote na fila");
  const id = page.url().match(/lote\/([0-9a-f-]{36})/)![1];
  try {
    execSync(`npm run -s fabrica -- worker --lote=${id}`, { stdio: "ignore", timeout: 60_000 });
    // Só neste teste: o lote passa por local, para exercitar a publicação.
    await db.from("factory_batches").update({ provider: "ollama" }).eq("id", id);
    const { data: item } = await db.from("factory_items").select("id").eq("batch_id", id).single();

    await page.goto(`/admin/fabrica/revisao?t=item&id=${item!.id}`);
    await expect(page.getByRole("navigation", { name: "Fábrica" }).getByRole("link", { name: /Revisão/ })).toHaveAttribute("aria-current", "page");
    await page.locator("body").press("e");
    await expect(page.getByLabel("Enunciado")).toBeVisible();
    await page.getByLabel("Macete").fill("Macete reescrito por mim durante o teste de revisão.");
    await page.getByRole("button", { name: "Gravar alterações" }).click();
    await expect(page.getByRole("status").first()).toContainText("Versão 2 gravada");

    await page.locator("body").press("r");
    await expect(page.getByRole("alert").filter({ hasText: "motivo" })).toBeVisible();
    await page.getByRole("heading", { level: 1 }).click();
    const alerts = page.getByLabel("Li os alertas da auditoria");
    if (await alerts.isVisible()) await alerts.check();
    await page.getByRole("heading", { level: 1 }).click();
    await page.locator("body").press("Shift+A");
    await expect.poll(async () => (await db.from("factory_items").select("status").eq("id", item!.id).single()).data!.status).toBe("publicado");
  } finally {
    const { data } = await db.from("factory_items").select("published_question_id").eq("batch_id", id);
    const published = (data ?? []).map((i) => i.published_question_id).filter(Boolean);
    if (published.length) await db.from("questions").delete().in("id", published);
    await db.from("factory_calls").delete().eq("batch_id", id);
    await db.from("factory_batches").delete().eq("id", id);
  }
});

test("banco, início e custos abrem sem rolagem lateral no celular", async ({ page }) => {
  const user = await signUp(page);
  await db.from("profiles").update({ role: "admin" }).eq("id", user.id);
  for (const path of ["", "/entrada", "/revisao", "/banco?origem=tudo", "/producao", "/bancas", "/custos"]) {
    await page.goto(`/admin/fabrica${path}`);
    await expect(page.getByRole("navigation", { name: "Fábrica" })).toBeVisible();
    await expect(page.getByText("Application error")).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `rolagem lateral em ${path || "início"}`).toBeLessThanOrEqual(1);
  }
});

test("envia um PDF de duas colunas, o worker lê e as questões chegam para conferência", async ({ page }, info) => {
  const user = await signUp(page);
  await db.from("profiles").update({ role: "editor" }).eq("id", user.id);
  const file = info.outputPath("prova-e2e.pdf");
  // Duas colunas, gabarito separado: o texto é artificial, só para o leitor.
  const script = `
import sys, pymupdf
doc = pymupdf.open()
page = doc.new_page()
for column, numbers in ((40, (1, 2)), (320, (3, 4))):
    y = 60
    for n in numbers:
        lines = [f"{n}. Paciente do caso de teste {n} procura a unidade com febre.", "Qual e a conduta?", "A) Opcao um.", "B) Opcao dois.", "C) Opcao tres.", "D) Opcao quatro."]
        text = chr(10).join(lines)
        page.insert_textbox(pymupdf.Rect(column, y, column + 240, y + 150), text, fontsize=10)
        y += 170
doc.save(sys.argv[1])
`;
  execFileSync("python", ["-c", script, file]);
  let importId = "";
  try {
    await page.goto("/admin/fabrica/entrada");
    await page.getByRole("group", { name: "Formato de entrada" }).getByRole("button", { name: "Enviar PDF" }).click();
    await page.locator('input[name="pdf"]').setInputFiles(file);
    await page.locator("form").filter({ has: page.locator('input[name="pdf"]') }).getByLabel("Gabarito").fill("1 A 2 B 3 C 4 ANULADA");
    await page.locator("form").filter({ has: page.locator('input[name="pdf"]') }).getByRole("button", { name: "Enviar PDF" }).click();
    await page.waitForURL(/entrada\/[0-9a-f-]{36}/);
    importId = page.url().match(/entrada\/([0-9a-f-]{36})/)![1];
    execSync("npm run -s fabrica -- worker --uma-vez", { stdio: "ignore", timeout: 90_000 });
    await page.reload();
    await expect(page.getByText("4 questões lidas")).toBeVisible();
    const { data } = await db.from("factory_imports").select("parsed").eq("id", importId).single();
    expect(data!.parsed.map((q: { correct_index: number | null; annulled: boolean }) => [q.correct_index, q.annulled])).toEqual([
      [0, false],
      [1, false],
      [2, false],
      [null, true],
    ]);
  } finally {
    if (importId) {
      const { data } = await db.from("factory_imports").select("storage_path").eq("id", importId).single();
      if (data?.storage_path) await db.storage.from("fabrica-originais").remove([data.storage_path]);
      await db.from("factory_jobs").delete().eq("target_id", importId);
      await db.from("factory_imports").delete().eq("id", importId);
    }
  }
});

test("aprovação em massa preserva alterações concorrentes e enfileira somente os comentários aprovados", async ({ page }) => {
  const user = await signUp(page);
  const marker = `massa-${user.id}`;
  const ids: string[] = [];
  try {
    await db.from("profiles").update({ role: "editor" }).eq("id", user.id).throwOnError();
    for (const n of [1, 2, 3]) {
      const { data } = await db.from("factory_bank").insert({
        stem: `${marker} ${n}`, options: ["A", "B", "C", "D"], correct_index: 0,
        stem_hash: `${marker}-${n}`, comment: { quick: "Comentário de teste." }, comment_status: "conferido",
      }).select("id").single().throwOnError();
      ids.push(data!.id);
    }
    await page.goto("/admin/fabrica/revisao/lote?tipo=banco");
    const all = page.getByRole("checkbox", { name: /Selecionar esta página/ });
    await all.check();
    await all.uncheck();
    for (const n of [1, 2, 3]) await page.getByRole("checkbox", { name: `${marker} ${n}` }).check();
    await db.from("factory_bank").update({ comment_status: "divergente", updated_at: new Date().toISOString() }).eq("id", ids[2]).throwOnError();
    await page.getByRole("button", { name: "Aprovar selecionadas (3)" }).click();
    await expect(page.getByRole("status")).toContainText("2 de 3 aprovadas");
    const { data: jobs } = await db.from("factory_jobs").select("target_id").eq("kind", "unidade").in("target_id", ids).throwOnError();
    expect(jobs!.map(j => j.target_id).sort()).toEqual(ids.slice(0, 2).sort());
  } finally {
    if (ids.length) {
      await db.from("factory_jobs").delete().in("target_id", ids);
      await db.from("factory_bank").delete().in("id", ids);
    }
    await db.auth.admin.deleteUser(user.id);
  }
});
