-- Entrada de material em duas etapas: o que foi lido fica aguardando conferência antes de entrar no banco.
alter table factory_imports
  add column status text not null default 'confirmado'
    check (status in ('extraindo', 'revisar', 'confirmado', 'descartado', 'erro')),
  add column source_kind text not null default 'prova' check (source_kind in ('prova', 'colada', 'apostila', 'acervo')),
  add column parsed jsonb,        -- questões lidas, ainda não gravadas no banco
  add column storage_path text,   -- original no bucket privado
  add column key_text text;       -- gabarito informado junto
