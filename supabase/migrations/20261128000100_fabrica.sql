-- EnaQuest Factory: fábrica de questões.
-- Só acrescenta tabelas "factory_*". Nenhuma tabela do app muda.
-- Tudo fechado por RLS, sem política de leitura: só o servidor (service role) acessa.

-- ---------- DNA das bancas ----------
create table factory_boards (
  id text primary key,
  name text not null,
  options_count smallint not null default 4 check (options_count in (4, 5)),
  -- 'medido': calculado a partir de provas importadas. 'provisorio': palpite a calibrar.
  basis text not null default 'provisorio' check (basis in ('medido', 'provisorio')),
  profile jsonb not null,   -- regras de estilo, pesos por área, dificuldade, cenários
  stats jsonb,              -- medidas locais sobre o banco importado (sem IA)
  custom boolean not null default false,
  updated_at timestamptz not null default now()
);

-- ---------- Currículo (área > assunto > subassunto) ----------
create table factory_curriculum (
  id text primary key,
  area_id text not null references matrix_areas (id),
  specialty text not null,
  topic text not null,
  subtopic text,
  competencies text[] not null default '{}',
  objectives text[] not null default '{}',
  risk text not null default 'normal' check (risk in ('normal', 'alto')),
  source_ids text[] not null default '{}'
);
create index factory_curriculum_area on factory_curriculum (area_id);

-- ---------- Unidades de conhecimento ----------
create table factory_units (
  id text primary key,
  curriculum_id text references factory_curriculum (id) on delete set null,
  area_id text not null references matrix_areas (id),
  specialty text not null,
  title text not null,
  theory jsonb not null,          -- explicação-base (vira a "Revisão do tema")
  summary jsonb not null,         -- pontos-chave (vira o "Resumo")
  frequent_errors text[] not null default '{}',
  exam_tips text[] not null default '{}',
  refs jsonb not null default '[]',   -- [{source_id, locator, claim}]
  competencies text[] not null default '{}',
  origin text not null default 'acervo',  -- 'acervo' (montada sem IA), 'ia', 'manual'
  reviewed boolean not null default false,
  version integer not null default 1,
  content_hash text not null,
  updated_at timestamptz not null default now()
);
create index factory_units_area on factory_units (area_id);

-- ---------- Ingestão ----------
create table factory_imports (
  id uuid primary key default gen_random_uuid(),
  filename text not null,
  format text not null check (format in ('json', 'jsonl', 'csv', 'pdf', 'txt')),
  sha256 text not null,
  original text,                  -- conteúdo original, quando cabe
  original_path text,             -- cópia local, para arquivos grandes ou PDF
  board_id text references factory_boards (id) on delete set null,
  imported integer not null default 0,
  duplicates integer not null default 0,
  errors jsonb not null default '[]',
  created_at timestamptz not null default now()
);

-- Banco de referência: questões importadas. Serve para DNA e similaridade; nunca vai ao ar sozinho.
create table factory_bank (
  id uuid primary key default gen_random_uuid(),
  import_id uuid references factory_imports (id) on delete cascade,
  board_id text references factory_boards (id) on delete set null,
  year smallint,
  number integer,
  area_id text references matrix_areas (id),
  theme text,
  stem text not null,
  options jsonb not null,
  correct_index smallint,
  stem_hash text not null unique,
  created_at timestamptz not null default now()
);

-- ---------- Produção ----------
create table factory_batches (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  board_id text not null references factory_boards (id),
  area_ids text[] not null,
  quantity integer not null check (quantity between 1 and 500),
  provider text not null check (provider in ('ollama', 'openrouter', 'simulado')),
  author_model text not null,
  auditor_model text not null,
  budget_usd numeric(10, 4) not null default 0 check (budget_usd >= 0),
  paid_authorized boolean not null default false,
  status text not null default 'fila' check (status in ('fila', 'rodando', 'pausado', 'concluido', 'cancelado')),
  pause_reason text,
  created_by uuid references profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create table factory_items (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references factory_batches (id) on delete cascade,
  position integer not null,
  slug text not null unique,
  plan jsonb not null,            -- área, tema, competência, cenário, dificuldade, unidade
  unit_id text references factory_units (id) on delete set null,
  status text not null default 'pendente'
    check (status in ('pendente', 'gerando', 'rascunho', 'reprovado', 'aprovado', 'publicado', 'erro')),
  audit_status text not null default 'pendente' check (audit_status in ('pendente', 'passou', 'alerta', 'bloqueado')),
  content jsonb,                  -- questão completa com os quatro blocos
  version integer not null default 0,
  tags text[] not null default '{}',
  stem text generated always as (content ->> 'stem') stored,
  search tsvector generated always as (
    to_tsvector('portuguese'::regconfig, coalesce(content ->> 'stem', '') || ' ' || coalesce(plan ->> 'theme', ''))
  ) stored,
  estimated_cost numeric(10, 6) not null default 0,
  real_cost numeric(10, 6) not null default 0,
  attempts smallint not null default 0,
  error text,
  claimed_at timestamptz,
  reviewer_id uuid references profiles (id) on delete set null,
  review_note text,
  reviewed_at timestamptz,
  medical_review boolean not null default false,
  published_question_id uuid references questions (id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (batch_id, position)
);
create index factory_items_status on factory_items (status);
create index factory_items_batch on factory_items (batch_id, status);
create index factory_items_search on factory_items using gin (search);

create table factory_item_versions (
  item_id uuid not null references factory_items (id) on delete cascade,
  version integer not null,
  content jsonb not null,
  reason text not null,
  created_by uuid references profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (item_id, version)
);

create table factory_audits (
  id bigint generated always as identity primary key,
  item_id uuid not null references factory_items (id) on delete cascade,
  version integer not null,
  kind text not null check (kind in ('estrutura', 'similaridade', 'resolucao_cega', 'humana')),
  result text not null check (result in ('ok', 'alerta', 'bloqueio')),
  details jsonb not null default '{}',
  model text,
  created_at timestamptz not null default now()
);
create index factory_audits_item on factory_audits (item_id, version);

-- ---------- Dinheiro, logs e cache ----------
create table factory_settings (
  id boolean primary key default true check (id),
  daily_limit_usd numeric(10, 2) not null default 0 check (daily_limit_usd >= 0),
  monthly_limit_usd numeric(10, 2) not null default 0 check (monthly_limit_usd >= 0),
  -- Preço usado para reservar o custo antes de cada chamada paga (US$ por milhão de tokens).
  price_input_usd numeric(10, 4) not null default 1,
  price_output_usd numeric(10, 4) not null default 5,
  updated_at timestamptz not null default now()
);
insert into factory_settings default values;

-- Cada chamada de IA: prompt, resposta, tokens e custo. É o log, o cache e o livro-caixa.
create table factory_calls (
  id bigint generated always as identity primary key,
  batch_id uuid references factory_batches (id) on delete set null,
  item_id uuid references factory_items (id) on delete set null,
  stage text not null,
  provider text not null,
  model text not null,
  cache_key text not null,
  prompt text not null,
  response text,
  input_tokens integer,
  output_tokens integer,
  ms integer,
  estimated_cost numeric(10, 6) not null default 0,
  real_cost numeric(10, 6),
  status text not null default 'reservado' check (status in ('reservado', 'ok', 'erro')),
  error text,
  created_at timestamptz not null default now()
);
create index factory_calls_cache on factory_calls (cache_key) where status = 'ok';
create index factory_calls_batch on factory_calls (batch_id);
create index factory_calls_time on factory_calls (created_at);

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename like 'factory\_%' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Quanto já foi comprometido. Chamada sem custo real informado conta pela reserva.
create function public.factory_spend(p_batch uuid default null)
returns table (today_usd numeric, month_usd numeric, batch_usd numeric)
language sql stable security definer set search_path = public as $$
  select
    coalesce(sum(coalesce(real_cost, estimated_cost)) filter (
      where (created_at at time zone 'America/Sao_Paulo')::date = (now() at time zone 'America/Sao_Paulo')::date), 0),
    coalesce(sum(coalesce(real_cost, estimated_cost)) filter (
      where date_trunc('month', created_at at time zone 'America/Sao_Paulo') = date_trunc('month', now() at time zone 'America/Sao_Paulo')), 0),
    coalesce(sum(coalesce(real_cost, estimated_cost)) filter (where batch_id = p_batch), 0)
  from factory_calls;
$$;

-- Reserva o custo ANTES da chamada. Sem folga em qualquer teto (lote, dia, mês), recusa.
create function public.factory_reserve(
  p_batch uuid, p_item uuid, p_stage text, p_provider text, p_model text,
  p_cache_key text, p_prompt text, p_estimate numeric
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  b factory_batches%rowtype;
  s factory_settings%rowtype;
  v record;
  v_id bigint;
begin
  -- Uma reserva por vez: dois workers não podem gastar a mesma folga.
  perform pg_advisory_xact_lock(hashtext('factory_budget'));
  select * into b from factory_batches where id = p_batch;
  if not found then return jsonb_build_object('ok', false, 'reason', 'Lote não encontrado.'); end if;

  if p_provider = 'openrouter' then
    if not b.paid_authorized then
      return jsonb_build_object('ok', false, 'reason', 'Lote sem autorização para gasto externo.');
    end if;
    if p_estimate <= 0 then
      return jsonb_build_object('ok', false, 'reason', 'Chamada paga sem estimativa de custo.');
    end if;
    select * into s from factory_settings;
    select * into v from factory_spend(p_batch);
    if v.batch_usd + p_estimate > b.budget_usd then
      return jsonb_build_object('ok', false, 'reason', format('Teto do lote atingido (US$ %s).', b.budget_usd));
    end if;
    if v.today_usd + p_estimate > s.daily_limit_usd then
      return jsonb_build_object('ok', false, 'reason', format('Teto diário atingido (US$ %s).', s.daily_limit_usd));
    end if;
    if v.month_usd + p_estimate > s.monthly_limit_usd then
      return jsonb_build_object('ok', false, 'reason', format('Teto mensal atingido (US$ %s).', s.monthly_limit_usd));
    end if;
  end if;

  insert into factory_calls (batch_id, item_id, stage, provider, model, cache_key, prompt, estimated_cost)
    values (p_batch, p_item, p_stage, p_provider, p_model, p_cache_key, p_prompt,
            case when p_provider = 'openrouter' then p_estimate else 0 end)
    returning id into v_id;
  return jsonb_build_object('ok', true, 'call_id', v_id);
end $$;

-- Pega o próximo item da fila. Item parado em "gerando" há muito tempo (worker caiu) volta a valer.
create function public.factory_claim(p_batch uuid) returns setof factory_items
language sql security definer set search_path = public as $$
  update factory_items set status = 'gerando', claimed_at = now(), attempts = attempts + 1, updated_at = now()
  where id = (
    select id from factory_items
    where batch_id = p_batch
      and (status = 'pendente' or (status = 'gerando' and claimed_at < now() - interval '30 minutes'))
    order by position
    for update skip locked
    limit 1
  )
  returning *;
$$;

revoke all on function public.factory_spend(uuid) from public, anon, authenticated;
revoke all on function public.factory_reserve(uuid, uuid, text, text, text, text, text, numeric) from public, anon, authenticated;
revoke all on function public.factory_claim(uuid) from public, anon, authenticated;
grant execute on function public.factory_spend(uuid) to service_role;
grant execute on function public.factory_reserve(uuid, uuid, text, text, text, text, text, numeric) to service_role;
grant execute on function public.factory_claim(uuid) to service_role;
