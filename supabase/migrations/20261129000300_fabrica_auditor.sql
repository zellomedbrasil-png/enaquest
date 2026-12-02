-- Quem confere pode ser de outro provedor: autor local (grátis) e auditor pago, com teto.
alter table factory_batches
  add column auditor_provider text check (auditor_provider in ('ollama', 'openrouter', 'simulado'));

-- A reserva de um lote só exige autorização e teto quando a CHAMADA é paga: já vale por p_provider.
