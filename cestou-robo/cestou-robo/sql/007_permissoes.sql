-- =====================================================================
-- Cestou · 007: permissões (GRANTs) para a API do Supabase
--
-- Projetos novos do Supabase NÃO dão acesso automático às tabelas criadas
-- pelo SQL Editor: sem isto, o app recebe "permission denied for table lojas"
-- e "permission denied for view v_preco_vigente".
--
-- O que este arquivo libera:
--   anon / authenticated -> só LEITURA do que o app mostra. O RLS (001/003)
--                           continua filtrando: só lojas ativas, só equivalências
--                           aprovadas; precos_manuais, coleta_config, coletas e
--                           precos_suspeitos seguem fechados.
--   service_role         -> tudo (painel e scripts administrativos).
--
-- Pode rodar quantas vezes quiser. Ordem: 001, 003, 004, 005, 006, 002, 007.
-- =====================================================================

grant usage on schema public to anon, authenticated, service_role;

-- Leitura pública (filtrada pelo RLS)
grant select on redes, lojas, produtos, precos, historico_precos,
                cesta_itens, cesta_equivalencias
   to anon, authenticated;

-- Views com security_invoker: quem consulta precisa de SELECT na view e nas tabelas de baixo
grant select on v_preco_vigente, v_cesta_loja, v_quedas_24h to anon, authenticated;

-- RPCs do app (já concedidas no 003/005; repetidas aqui para o arquivo ser completo)
grant execute on function cestou_buscar(text, float8, float8, float8, boolean, int) to anon, authenticated;
grant execute on function cestou_ranking(uuid, float8, float8, float8)            to anon, authenticated;
grant execute on function cestou_historico(uuid, uuid, int)                        to anon, authenticated;
grant execute on function cestou_comparar_lista(jsonb, uuid[], int)                to anon, authenticated;

-- Relato de preço por usuário logado (fora do MVP, mas a policy já existe no 003)
grant insert, select on reportes_preco to authenticated;
grant execute on function cestou_registrar_nfce(jsonb) to authenticated;

-- service_role: acesso total (o robô usa DATABASE_URL como postgres, mas o painel e
-- scripts com a chave service_role passam pela API)
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Conferência (deve listar SELECT para anon nas 7 tabelas e 3 views):
-- select table_name, privilege_type from information_schema.role_table_grants
--  where grantee = 'anon' order by 1;
