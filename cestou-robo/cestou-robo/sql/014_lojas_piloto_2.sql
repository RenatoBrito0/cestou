-- =====================================================================
-- Cestou · 014: lojas do piloto que faltavam (Assaí, Dia a Dia, Ultrabox e Tático em Ceilândia e Águas Lindas)
--
-- Entram SEM coordenada: `npm run geocodificar` (robô) procura no OpenStreetMap e grava lat/lng.
-- Até lá a loja não aparece no mapa nem no ranking, mas já recebe preço de NFC-e pelo CNPJ.
-- lojas.coord_origem: de onde veio a coordenada.
--   manual        = conferida à mão (as do 006)
--   geocoder      = OpenStreetMap pelo endereço
--   geocoder-cep  = OpenStreetMap só pelo CEP: ponto aproximado (o app avisa "localização aproximada")
--
-- Ordem: depois do 013 (as redes novas vêm dele). Pode rodar de novo: atualiza nome e endereço,
-- nunca apaga uma coordenada que já foi gravada.
-- =====================================================================

alter table lojas add column if not exists coord_origem text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'lojas_coord_origem_check') then
    alter table lojas add constraint lojas_coord_origem_check check (coord_origem in ('manual', 'geocoder', 'geocoder-cep'));
  end if;
end $$;
-- As coordenadas que já existiam foram postas à mão (006)
update lojas set coord_origem = 'manual' where lat is not null and coord_origem is null;

-- Assaí de Ceilândia já criado por uma nota (CNPJ da nota real): só ganha o nome certo
update lojas set nome = 'Assaí Ceilândia' where cnpj = '06057223032022' and nome <> 'Assaí Ceilândia';

with v(slug, id_externo, nome, endereco, cidade, uf, cep, cnpj) as (values
  ('assai',     'assai-ceilandia',   'Assaí Ceilândia',              'QNM 11, Lote 6, Ceilândia Sul',                          'Ceilândia',             'DF', '72215010', '06057223032022'),
  ('dia-a-dia', 'dd-ceilandia-qnm11', 'Dia a Dia Ceilândia QNM 11',  'QNM 11, Lote 5, Ceilândia Sul',                          'Ceilândia',             'DF', '72215110', null),
  ('dia-a-dia', 'dd-ceilandia-qnn30', 'Dia a Dia Ceilândia QNN 30',  'QNN 30, Área Especial, Lotes C/D, Ceilândia Sul',        'Ceilândia',             'DF', '72220303', null),
  ('dia-a-dia', 'dd-ceilandia-br070', 'Dia a Dia Ceilândia BR-070',  'Rodovia BR-070, Km 8, em frente ao Setor O',             'Ceilândia',             'DF', null,       null),
  ('ultrabox',  'ub-ceilandia-sul',  'Ultrabox Ceilândia Sul',       'QNN 30, Área Especial K, Ceilândia Sul',                 'Ceilândia',             'DF', '72220311', null),
  ('tatico',    'tatico-ceilandia',  'Tático Ceilândia',             'QNN 28, Área Especial B, Loja 01, Ceilândia Sul',        'Ceilândia',             'DF', null,       null),
  ('ultrabox',  'ub-aguas-lindas',   'Ultrabox Águas Lindas',        'Rodovia BR-070, Km 26, Gleba Lote A, Entrada do Coimbra', 'Águas Lindas de Goiás', 'GO', '72910001', null),
  ('tatico',    'tatico-al-1',       'Tático Águas Lindas I',        'Quadra 45, Conjunto B, Parque da Barragem Setor 08',     'Águas Lindas de Goiás', 'GO', null,       null),
  ('tatico',    'tatico-al-2',       'Tático Águas Lindas II',       'Quadra Gleba, Jardim da Barragem III',                   'Águas Lindas de Goiás', 'GO', null,       null)
), alvo as (
  select r.id as rede_id, v.*,
         -- a mesma loja: pelo CNPJ, pelo id externo na rede ou pelo nome na rede
         (select l.id from lojas l
           where (v.cnpj is not null and l.cnpj = v.cnpj)
              or (l.rede_id = r.id and (l.id_externo_loja = v.id_externo or l.nome = v.nome))
           order by (v.cnpj is not null and l.cnpj = v.cnpj) desc
           limit 1) as loja_id
    from v join redes r on r.slug = v.slug
), atualizadas as (
  update lojas l
     set nome = a.nome, endereco = a.endereco, cidade = a.cidade, uf = a.uf,
         cep = coalesce(a.cep, l.cep), cnpj = coalesce(l.cnpj, a.cnpj),
         id_externo_loja = case when l.id_externo_loja like 'nfce-%' then a.id_externo else l.id_externo_loja end
    from alvo a
   where l.id = a.loja_id and a.cnpj is null          -- loja com CNPJ (Assaí) já foi tratada acima: só renomeia
  returning l.id
)
insert into lojas (rede_id, id_externo_loja, nome, endereco, cidade, uf, cep, cnpj, ativa)
select a.rede_id, a.id_externo, a.nome, a.endereco, a.cidade, a.uf, a.cep, a.cnpj, true
  from alvo a
 where a.loja_id is null;

-- Conferência:
-- select r.nome as rede, l.nome, l.cep, l.cnpj, l.lat, l.lng, l.coord_origem from lojas l join redes r on r.id = l.rede_id
--  where r.slug in ('assai', 'dia-a-dia', 'ultrabox', 'tatico') order by 1, 2;
