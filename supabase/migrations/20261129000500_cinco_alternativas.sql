-- O app aceita questões de 4 ou 5 alternativas (provas de residência usam 5).

insert into exam_tracks (id, name, options_count, questions_count, duration_minutes) values
  ('enamed', 'ENAMED e ENARE acesso direto', 4, 100, 300),
  ('residencia', 'Residência médica (instituições)', 5, 100, 300)
  on conflict (id) do nothing;

-- A contagem por alternativa precisa da 5ª posição: somar em posição que não existe daria nulo.
alter table item_stats alter column option_counts set default '{0,0,0,0,0}';
update item_stats set option_counts = option_counts || 0 where cardinality(option_counts) = 4;

-- Vale para o que entrar de agora em diante, sem revalidar linhas antigas.
alter table questions
  add constraint options_four_or_five check (jsonb_array_length(options) between 4 and 5) not valid;
