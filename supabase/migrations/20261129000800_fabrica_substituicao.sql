-- Uma reprovação automática nunca vira tarefa de edição humana. O histórico da versão
-- fica no item enquanto o worker prepara outra questão para a mesma posição do lote.
create function public.factory_queue_replacement() returns trigger
language plpgsql set search_path = public as $$
begin
  new.status := 'pendente';
  new.claimed_at := null;
  new.updated_at := now();
  update factory_batches set status = 'fila', finished_at = null
    where id = new.batch_id and status = 'concluido';
  return new;
end;
$$;
create trigger factory_queue_replacement before update of status, audit_status on public.factory_items
for each row when (new.status = 'rascunho' and new.audit_status in ('bloqueado','alerta'))
execute function public.factory_queue_replacement();

update public.factory_items set status = 'rascunho'
where status = 'rascunho' and audit_status in ('bloqueado','alerta');
