-- Aprovação editorial, auditoria e trabalho derivado na mesma transação.
create or replace function public.factory_approve_selection(p_kind text, p_rows jsonb, p_editor uuid)
returns integer language plpgsql set search_path = public as $$
declare
  approved integer;
begin
  if not exists (select 1 from profiles where id = p_editor and role in ('editor','admin')) then
    raise exception 'Perfil sem acesso editorial';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 100 then
    raise exception 'Selecione de 1 a 100 questões';
  end if;
  if p_kind = 'item' then
    with changed as (
      update factory_items i set status = 'aprovado', reviewer_id = p_editor,
        reviewed_at = now(), updated_at = now(), medical_review = false, review_note = null
      from jsonb_to_recordset(p_rows) as chosen(id uuid, updated_at timestamptz, acknowledge_alert boolean)
      where i.id = chosen.id and i.updated_at = chosen.updated_at and i.status = 'rascunho'
        and i.content is not null and (i.audit_status = 'passou' or (
          i.audit_status = 'alerta' and chosen.acknowledge_alert and exists (
            select 1 from factory_audits a where a.item_id = i.id and a.version = i.version and a.result = 'alerta'
          )
        ))
      returning i.id, i.version, i.audit_status
    )
    insert into factory_audits(item_id, version, kind, result, details)
      select id, version, 'humana', 'ok', jsonb_build_object('origem','lote','editor',p_editor,'medical_review',false,'alertas_lidos',audit_status = 'alerta') from changed;
    get diagnostics approved = row_count;
  elsif p_kind = 'banco' then
    with changed as (
      update factory_bank b set comment_status = 'revisado', class_status = 'conferida',
        classification = coalesce(b.classification, '{}'::jsonb) || jsonb_build_object(
          'review', jsonb_build_object('by',p_editor,'at',now(),'medical',false,'note','','origem','lote')),
        updated_at = now()
      from jsonb_to_recordset(p_rows) as chosen(id uuid, updated_at timestamptz)
      where b.id = chosen.id and b.updated_at = chosen.updated_at and b.comment_status = 'conferido'
        and b.class_status <> 'duvida' and b.comment is not null and not b.annulled and b.correct_index is not null
      returning b.id
    ), queued as (
      insert into factory_jobs(kind, target_id) select 'unidade', id::text from changed
      on conflict do nothing
    )
    select count(*) into approved from changed;
  else
    raise exception 'Tipo de questão inválido';
  end if;
  return approved;
end;
$$;
revoke all on function public.factory_approve_selection(text,jsonb,uuid) from public, anon, authenticated;
grant execute on function public.factory_approve_selection(text,jsonb,uuid) to service_role;
