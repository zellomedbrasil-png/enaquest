-- O worker pode se limitar a alguns alvos (usado nos testes, para não mexer na fila de verdade).
drop function public.factory_claim_job();

create function public.factory_claim_job(p_targets text[] default null) returns setof factory_jobs
language sql security definer set search_path = public as $$
  update factory_jobs set status = 'rodando', claimed_at = now(), attempts = attempts + 1, error = null
  where id = (
    select id from factory_jobs
    where (status = 'pendente' or (status = 'rodando' and claimed_at < now() - interval '30 minutes'))
      and (p_targets is null or target_id = any (p_targets))
    -- Extrair antes de classificar, classificar antes de comentar, comentar antes de unidade e derivadas.
    order by array_position(array['extrair_pdf', 'classificar', 'comentar', 'unidade', 'derivar'], kind), created_at
    for update skip locked
    limit 1
  )
  returning *;
$$;

revoke all on function public.factory_claim_job(text[]) from public, anon, authenticated;
grant execute on function public.factory_claim_job(text[]) to service_role;
