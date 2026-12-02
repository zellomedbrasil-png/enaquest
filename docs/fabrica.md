# EnaQuest Factory

Fábrica de questões do EnaQuest: **gerar uma vez, validar, guardar e distribuir muitas vezes**. Usa o mesmo Next.js e Supabase do app; o aluno nunca dispara chamada de IA.

## Como rodar (no computador)

Precisa do Docker Desktop e do [Ollama](https://ollama.com) com um modelo baixado (`ollama list`; o piloto usou `gemma4:e4b`).

```powershell
npx supabase start
```

```powershell
npx supabase migration up
```

```powershell
npm run fabrica -- semear
```

```powershell
npm run fabrica -- lote --nome="Meu lote" --banca=enamed --areas=clinica,pediatria,go --quantidade=10
```

```powershell
npm run fabrica -- worker
```

Painel: `node scripts/dev-local.mjs dev`, entre com uma conta e abra `/admin/fabrica`. A conta precisa ter papel `editor` ou `admin` (`npm run dev:make-admin`). Tetos de gasto e lote pago só com `admin`.

Os comandos falam com o **Supabase local**. Para outro banco é preciso pedir: `--remoto` (usa `.env.local`).

| Comando (`npm run fabrica -- …`) | O que faz |
|---|---|
| `semear` | Bancas, grade curricular, unidades de conhecimento e banco de referência, sem IA |
| `lote …` | Planeja um lote. `--provedor=ollama\|openrouter\|simulado`, `--modelo=`, `--auditor=`, `--orcamento=`, `--autorizo-gasto` |
| `worker [--lote=id] [--max=n]` | Produz o que está na fila; pode ser interrompido e retomado |
| `status` | Lotes, auditoria, custo e tokens |
| `pausar\|retomar\|cancelar\|repetir --lote=id` | Controle da fila |
| `importar arquivo [--banca=] [--gabarito=]` | JSON, JSONL, CSV, TXT ou PDF (usa Python com PyMuPDF) |
| `exportar --lote=id --saida=arquivo [--formato=jsonl\|lote] [--status=]` | Padrão: só aprovadas e publicadas |

## Fluxo de uma questão

1. **Plano** (sem IA): proporção por área da banca, unidade menos usada, competência, cenário, dificuldade e posição do gabarito.
2. **Unidade de conhecimento**: fornece a *Revisão do tema*, o *Resumo* e as referências. O modelo não as reescreve.
3. **Rascunho** (uma chamada): enunciado, alternativas, justificativas, *Como pensar* e *Dica de ouro*. Até 3 tentativas, dizendo ao modelo o que corrigir.
4. **Auditoria** (abaixo).
5. Fica como **rascunho**. Só vai ao ar depois de **aprovação humana** e do botão **Publicar**.

### Auditoria

| Etapa | Usa IA | Bloqueia quando |
|---|---|---|
| Estrutura e blocos | Não | Falta bloco, justificativa ou referência; blocos repetidos; menos de 3 passos; cita alternativa pela letra ou "o material"; pistas de escrita (`scripts/pipeline/lint.ts`) |
| Similaridade | Não | Trigramas ≥ 45% iguais a questão do banco importado, do app ou da fábrica (alerta a partir de 25%) |
| Resolução às cegas | Sim | O auditor, sem ver o gabarito, responde outra letra |
| Revisão humana | Não | Reprovação |

Item bloqueado não pode ser aprovado; item sem resolução às cegas também não. Editar enunciado, alternativas ou gabarito exige nova resolução (rode o worker). **Quando autor e auditor são o mesmo modelo, a auditoria não é independente** e o painel avisa. Concordância não prova que a questão está certa.

## Os quatro blocos

| Interface | Nome técnico (exportação) | No banco do app (`explanations`) |
|---|---|---|
| Revisão do tema | `topic_review` | `theory` |
| Dica de ouro | `gold_tip` | `tip` + `pearl` |
| Como pensar | `how_to_think` | `reasoning` (um passo por linha) + `competency_note` |
| Resumo | `quick_summary` | `summary` |

Os nomes da tela ficam em `src/lib/study/blocks.ts`. A justificativa do gabarito (`quick`, `key_why`) e das erradas (`distractors`) não são blocos: são o comentário da questão. Nenhuma tabela do app mudou.

## Custos

- Modelo local: zero de gasto externo. O painel mostra tokens e minutos.
- Pago (OpenRouter, `OPENROUTER_API_KEY` no terminal do worker): exige, ao mesmo tempo, lote com autorização marcada, teto do lote, teto diário e teto mensal maiores que zero. Todos começam em zero.
- Antes de cada chamada, `factory_reserve` reserva o custo estimado dentro dos três tetos (uma reserva por vez). Sem folga, o lote **pausa**.
- Prompt, resposta, tokens, custo estimado e real ficam em `factory_calls`, que também é o cache: o mesmo pedido não é pago duas vezes.
- A reserva usa os preços informados no painel. **Ajuste-os ao modelo escolhido** e defina também um limite no provedor: o teto do sistema não substitui a fatura.
- O gerador diário antigo (`content:diario`, GitHub Actions) é separado: tem o próprio limite (`QUESTOES_LIMITE_DOLARES`), publica sozinho e **não entra** nos tetos da fábrica.

## Banco de dados

Migração `supabase/migrations/20261128000100_fabrica.sql` (só acrescenta; tudo fechado por RLS, acesso apenas pelo servidor).

| Tabela | Conteúdo |
|---|---|
| `factory_boards` | DNA das bancas: perfil, base (medido ou provisório) e medidas |
| `factory_curriculum` | Área › especialidade › assunto › subassunto, competências, objetivos e risco |
| `factory_units` | Unidades de conhecimento versionadas |
| `factory_imports`, `factory_bank` | Arquivos importados, erros de extração e questões de referência |
| `factory_batches`, `factory_items` | Lotes, fila e questões (conteúdo completo em JSON) |
| `factory_item_versions`, `factory_audits` | Histórico e auditorias |
| `factory_calls`, `factory_settings` | Log de IA, cache, livro-caixa e tetos |

## Código

| Pasta | Papel |
|---|---|
| `src/lib/factory/` | Regras sem IA e acesso ao banco, usados pelo painel e pelos comandos |
| `scripts/factory/` | Comandos, semeadura, provedores de modelo e worker |
| `src/app/admin/fabrica/` | Painel |
| `src/app/api/fabrica/questoes` | API para a equipe editorial: `banca`, `area`, `lote`, `status`, `auditoria`, `q`, `limite`, `pagina`, `formato=json\|jsonl\|lote` |

O aluno recebe as questões publicadas pelas telas que já existem. O formato `lote` é o mesmo de `content:publicar`, e leva as questões a outro banco sem copiar as tabelas da fábrica.

## Testes

```powershell
npm test
```

```powershell
npm run test:db
```

```powershell
npm run test:e2e
```

## Colocar no ar (não foi feito)

Cada passo muda o site de verdade e precisa da sua autorização:

1. Aplicar a migração no Supabase de produção.
2. Enviar o código para a `main` (a Vercel publica sozinha).
3. Escolher como levar conteúdo: semear e produzir direto no banco remoto (`--remoto`), ou produzir no local, exportar em `formato=lote` e usar `content:publicar`. **Atenção:** `content:publicar` roda as próprias checagens (pagas) e publica o que passa.

O worker não roda na Vercel: ele precisa de um computador ligado (o seu, para o modelo local).

## Provas de residência, colagem e aprofundamento

1. **Colar e importar** (`/admin/fabrica/entrada`): cole questões, envie o PDF da prova ou um arquivo. Nada entra no banco sem a conferência.
2. **Worker ligado**: `npm run fabrica -- worker` (fica esperando trabalho; `--uma-vez` processa o que há e sai). Ele lê PDF, classifica, comenta, monta a unidade de conhecimento e cria as inéditas.
3. **Revisão** (`/admin/fabrica/revisao`): fila única. Atalhos: A aprova, Shift+A aprova e publica (só questões geradas), R reprova (com motivo), J e K navegam, E edita.
4. **Bancas**: "Recalcular do banco" ajusta o perfil com as provas importadas. Vira "Medido" com 60 classificações conferidas.

A IA local escreve o rascunho. A conferência é de um modelo pago e só roda com tetos acima de zero (Custos e worker) e `OPENROUTER_API_KEY`. Sem isso, o comentário fica aguardando.

Questões de 5 alternativas publicadas vão para a trilha `residencia`: aparecem no Treino, mas não no Plantão, no plano do dia nem no teste de nível. Questões de prova importadas ficam no banco da fábrica; esta versão não publica o texto original delas.

## Limites conhecidos

- O modelo local é pequeno. Há erros clínicos que a auditoria automática não pega: **todo rascunho precisa de leitura médica**.
- As referências são herdadas da unidade; confira se sustentam a questão específica.
- As unidades de conhecimento vieram do acervo escrito por IA e começam como "não conferidas".
- A grade e a classificação de área usam palavras-chave; a especialidade pode sair genérica.
- Similaridade é por texto, não por sentido: dois casos iguais com outras palavras passam.
- Só há unidades para as áreas do acervo; tema novo exige cadastrar a unidade, com fonte cadastrada.
- O modelo local erra classificação (já trocou infarto com supra por sem supra) mesmo com confiança alta: confira antes de recalcular o perfil de uma banca.
- PDF digitalizado (só imagem) não é lido: falta OCR. Figuras das provas não são importadas.

## Plano de expansão

1. Revisão médica do piloto; marcar as unidades conferidas e corrigir as que geraram erro.
2. Baixar um segundo modelo local de outra família para o auditor, ou autorizar um auditor pago com teto baixo.
3. Importar mais provas oficiais (ENAMED, Revalida) para medir o DNA em vez de usar perfil provisório.
4. Completar unidades para Cirurgia, Saúde Mental, Coletiva e Família, e subir para lotes de 300 a 500.
5. Simulados montados das publicadas; flashcards e perguntas frequentes a partir das unidades.
6. Busca por sentido (pgvector) quando o acervo passar de alguns milhares.
