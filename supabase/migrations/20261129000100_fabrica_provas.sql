-- EnaQuest Factory: provas de várias bancas, questão de referência enriquecida e fila de aprofundamento.
-- Só acrescenta. Nada do que já existe é apagado nem muda de significado.

-- ---------- Caderno de prova ----------
create table factory_exams (
  id uuid primary key default gen_random_uuid(),
  board_id text not null references factory_boards (id),
  year smallint check (year between 1990 and 2100),
  institution text not null default '',
  edition text not null default '',      -- organizadora, fase, acesso direto...
  booklet text not null default '',      -- caderno ou cor
  options_count smallint check (options_count in (4, 5)),
  official_exam_id text references official_exams (id) on delete set null,
  notes text not null default '',
  created_at timestamptz not null default now(),
  unique (board_id, year, institution, edition, booklet)
);

alter table factory_imports add column exam_id uuid references factory_exams (id) on delete set null;

-- ---------- Questão de referência: origem, classificação e aprofundamento ----------
alter table factory_bank
  add column exam_id uuid references factory_exams (id) on delete set null,
  add column source_kind text not null default 'prova' check (source_kind in ('prova', 'colada', 'apostila', 'acervo')),
  add column annulled boolean not null default false,
  add column images jsonb not null default '[]',
  add column curriculum_id text references factory_curriculum (id) on delete set null,
  add column specialty text,
  add column subtopic text,
  add column competency_id text references competencies (id),
  add column difficulty text check (difficulty in ('facil', 'medio', 'dificil', 'muito_dificil')),
  add column classification jsonb,       -- confiança por campo, modelo e origem
  add column class_status text not null default 'pendente'
    check (class_status in ('pendente', 'auto', 'duvida', 'conferida')),
  add column comment jsonb,              -- comentário no formato do aluno
  add column comment_status text not null default 'sem'
    check (comment_status in ('sem', 'rascunho', 'conferido', 'divergente', 'revisado', 'reprovado')),
  add column comment_check jsonb,        -- resultado da conferência independente
  add column unit_id text references factory_units (id) on delete set null,
  add column published_question_id uuid references questions (id) on delete set null,
  add column updated_at timestamptz not null default now();

-- Questões já importadas vieram do acervo do próprio projeto ou de arquivo.
update factory_bank b set source_kind = 'acervo'
  from factory_imports i where i.id = b.import_id and i.filename like 'content/lots/%';

create index factory_bank_board on factory_bank (board_id, year);
create index factory_bank_class on factory_bank (class_status);
create index factory_bank_comment on factory_bank (comment_status);
create index factory_bank_exam on factory_bank (exam_id);

-- ---------- Fila do worker ----------
create table factory_jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('extrair_pdf', 'classificar', 'comentar', 'unidade', 'derivar')),
  target_id text not null,               -- questão de referência, importação ou unidade, conforme o tipo
  payload jsonb not null default '{}',
  status text not null default 'pendente'
    check (status in ('pendente', 'rodando', 'aguardando_conferencia', 'concluido', 'erro', 'cancelado')),
  attempts smallint not null default 0,
  error text,
  result jsonb,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  finished_at timestamptz
);
create index factory_jobs_queue on factory_jobs (status, created_at);
-- Um trabalho em aberto por tipo e alvo: pedir duas vezes não duplica gasto.
create unique index factory_jobs_open on factory_jobs (kind, target_id)
  where status in ('pendente', 'rodando', 'aguardando_conferencia');

-- Sinal de vida do worker, para o painel avisar quando ele está parado.
create table factory_worker (
  id boolean primary key default true check (id),
  last_seen timestamptz not null default now(),
  doing text
);

alter table factory_calls add column job_id uuid references factory_jobs (id) on delete set null;

alter table factory_settings
  add column draft_model text not null default 'gemma4:e4b',     -- local, rascunho
  add column check_model text not null default 'google/gemini-3.6-flash', -- pago, conferência (OpenRouter)
  add column job_limit_usd numeric(10, 2) not null default 0.20 check (job_limit_usd >= 0);

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename like 'factory\_%' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Próximo trabalho. Parado em "rodando" há mais de 30 minutos volta a valer.
create function public.factory_claim_job() returns setof factory_jobs
language sql security definer set search_path = public as $$
  update factory_jobs set status = 'rodando', claimed_at = now(), attempts = attempts + 1, error = null
  where id = (
    select id from factory_jobs
    where status = 'pendente' or (status = 'rodando' and claimed_at < now() - interval '30 minutes')
    -- Extrair antes de classificar, classificar antes de comentar, comentar antes de unidade e derivadas.
    order by array_position(array['extrair_pdf', 'classificar', 'comentar', 'unidade', 'derivar'], kind), created_at
    for update skip locked
    limit 1
  )
  returning *;
$$;

-- Reserva de custo de uma chamada paga feita por um trabalho (sem lote). Mesmos tetos do dia e do mês.
create function public.factory_reserve_job(
  p_job uuid, p_stage text, p_provider text, p_model text, p_cache_key text, p_prompt text, p_estimate numeric
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s factory_settings%rowtype;
  v record;
  v_job numeric;
  v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtext('factory_budget'));
  if not exists (select 1 from factory_jobs where id = p_job) then
    return jsonb_build_object('ok', false, 'reason', 'Trabalho não encontrado.');
  end if;

  if p_provider = 'openrouter' then
    if p_estimate <= 0 then
      return jsonb_build_object('ok', false, 'reason', 'Chamada paga sem estimativa de custo.');
    end if;
    select * into s from factory_settings;
    select * into v from factory_spend(null);
    select coalesce(sum(coalesce(real_cost, estimated_cost)), 0) into v_job from factory_calls where job_id = p_job;
    if v_job + p_estimate > s.job_limit_usd then
      return jsonb_build_object('ok', false, 'reason', format('Teto por trabalho atingido (US$ %s).', s.job_limit_usd));
    end if;
    if v.today_usd + p_estimate > s.daily_limit_usd then
      return jsonb_build_object('ok', false, 'reason', format('Teto diário atingido (US$ %s).', s.daily_limit_usd));
    end if;
    if v.month_usd + p_estimate > s.monthly_limit_usd then
      return jsonb_build_object('ok', false, 'reason', format('Teto mensal atingido (US$ %s).', s.monthly_limit_usd));
    end if;
  end if;

  insert into factory_calls (job_id, stage, provider, model, cache_key, prompt, estimated_cost)
    values (p_job, p_stage, p_provider, p_model, p_cache_key, p_prompt,
            case when p_provider = 'openrouter' then p_estimate else 0 end)
    returning id into v_id;
  return jsonb_build_object('ok', true, 'call_id', v_id);
end $$;

revoke all on function public.factory_claim_job() from public, anon, authenticated;
revoke all on function public.factory_reserve_job(uuid, text, text, text, text, text, numeric) from public, anon, authenticated;
grant execute on function public.factory_claim_job() to service_role;
grant execute on function public.factory_reserve_job(uuid, text, text, text, text, text, numeric) to service_role;

-- Arquivos originais de prova: privados, só o servidor lê.
insert into storage.buckets (id, name, public) values ('fabrica-originais', 'fabrica-originais', false)
  on conflict (id) do nothing;
