-- =====================================================================
-- Cestou · 016: coordenadas das 9 lojas do 014, pegas no Google Maps e conferidas (coord_origem = 'manual')
--
-- O Nominatim só achou o centro da quadra QNM 11 (o mesmo ponto para o Assaí e o Dia a Dia) e nada para
-- as outras 7. Aqui as 9 entram à mão.
-- - Loja que já tem coord_origem 'manual' não é sobrescrita (alguém já corrigiu à mão depois).
-- - Teste de sanidade antes de gravar: Ceilândia em lat -15,86 a -15,78 e lng -48,16 a -48,04; Águas Lindas
--   em lat -15,80 a -15,70 e lng -48,33 a -48,22. Fora disso, ou loja não encontrada, aborta tudo dizendo
--   qual loja (nada é gravado).
-- - O CEP não muda: o do Assaí continua 72215010 (o da nota fiscal), mesmo que o Google mostre 72215-110.
--
-- Ordem: depois do 014 (as lojas vêm dele). Pode rodar de novo.
-- =====================================================================

do $$
declare
  r      record;
  v_loja uuid;
  v_ok   boolean;
begin
  for r in
    select * from (values
      ('assai',     'assai-ceilandia',    'Assaí Ceilândia',            '06057223032022', 'Ceilândia',    -15.820891, -48.101069),
      ('dia-a-dia', 'dd-ceilandia-qnm11', 'Dia a Dia Ceilândia QNM 11', null,             'Ceilândia',    -15.820518, -48.102123),
      ('dia-a-dia', 'dd-ceilandia-br070', 'Dia a Dia Ceilândia BR-070', null,             'Ceilândia',    -15.783927, -48.121582),
      ('dia-a-dia', 'dd-ceilandia-qnn30', 'Dia a Dia Ceilândia QNN 30', null,             'Ceilândia',    -15.833805, -48.113079),
      ('ultrabox',  'ub-ceilandia-sul',   'Ultrabox Ceilândia Sul',     null,             'Ceilândia',    -15.836750, -48.110483),
      ('tatico',    'tatico-ceilandia',   'Tático Ceilândia',           null,             'Ceilândia',    -15.828817, -48.116620),
      ('ultrabox',  'ub-aguas-lindas',    'Ultrabox Águas Lindas',      null,             'Águas Lindas', -15.755002, -48.255472),
      ('tatico',    'tatico-al-1',        'Tático Águas Lindas I',      null,             'Águas Lindas', -15.741598, -48.271244),
      ('tatico',    'tatico-al-2',        'Tático Águas Lindas II',     null,             'Águas Lindas', -15.735237, -48.286521)
    ) v(slug, id_externo, nome, cnpj, zona, lat, lng)
  loop
    v_ok := case r.zona
      when 'Ceilândia'    then r.lat between -15.86 and -15.78 and r.lng between -48.16 and -48.04
      when 'Águas Lindas' then r.lat between -15.80 and -15.70 and r.lng between -48.33 and -48.22
      else false end;
    if not v_ok then
      raise exception '016: coordenada de "%" (%, %) fora de %. Nada foi gravado.', r.nome, r.lat, r.lng, r.zona;
    end if;

    -- a mesma loja do 014: pelo CNPJ, pelo id externo na rede ou pelo nome na rede
    select l.id into v_loja
      from lojas l join redes rd on rd.id = l.rede_id
     where (r.cnpj is not null and l.cnpj = r.cnpj)
        or (rd.slug = r.slug and (l.id_externo_loja = r.id_externo or l.nome = r.nome))
     order by (r.cnpj is not null and l.cnpj = r.cnpj) desc
     limit 1;
    if v_loja is null then
      raise exception '016: loja "%" não encontrada (rode o 014 antes). Nada foi gravado.', r.nome;
    end if;

    update lojas
       set lat = r.lat, lng = r.lng, coord_origem = 'manual'
     where id = v_loja and coord_origem is distinct from 'manual';
  end loop;
end $$;

-- Conferência (as 9 com lat/lng e 'manual'; nenhuma loja a menos de 50 m de outra):
-- select l.nome, l.lat, l.lng, l.coord_origem from lojas l join redes r on r.id = l.rede_id
--  where r.slug in ('assai', 'dia-a-dia', 'ultrabox', 'tatico') order by 1;
