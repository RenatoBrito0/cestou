-- =====================================================================
-- Cestou · 011: categoria do produto = departamento limpo
--
-- O robô coleta pelas prateleiras oficiais do Atacadão (catálogo de supermercado) e grava o
-- departamento: Grãos, Mercearia, Bebidas, Laticínios, Carnes e Frios, Hortifrúti, Limpeza,
-- Higiene e Pet Shop. Este arquivo acerta o que foi gravado antes:
--   - categorias finas da busca antiga ("Arroz branco", "Detergente", "Folha dupla"...);
--   - o antigo "Carnes e Ovos": ovos vão para Hortifrúti, o resto para Carnes e Frios;
--   - frios, salsicha e peixe que tinham ficado sem categoria entram em Carnes e Frios;
--   - farinhas, flocos e aveia saem de Grãos e vão para Mercearia (como no site).
-- O que não se encaixa fica sem categoria até a próxima coleta (que grava pelo caminho do produto).
-- A ordem dos "when" importa (leite condensado é Mercearia antes de "leite" virar Laticínios).
--
-- Ordem: 001, 003, 004, 005, 006, 002, 007, 008, 009, 010, 011. Pode rodar de novo.
-- =====================================================================

update produtos p
   set categoria = x.departamento
  from (
    select id, case
      when c is null then
        case when n ~ '^(mortadela|presunto|apresuntado|salsicha|file de (peixe|tilapia))' then 'Carnes e Frios' end
      when c = 'carnes e ovos' then
        case when n ~ '^ovo' then 'Hortifrúti' else 'Carnes e Frios' end
      when c = 'graos' then
        case when n ~ '^(farinha|floco|polvilho|amido|aveia|fuba)' then 'Mercearia' else 'Grãos' end
      when c ~ '^(arroz|feijao|graos)' then 'Grãos'
      when c ~ '^(leite condensado|leite de coco|creme culinario)' then 'Mercearia'
      when c ~ '^(leite|iogurte|bebida lactea|bebida proteica|queijo|manteiga|margarina|cream cheese|requeijao)' then 'Laticínios'
      when c ~ '^ovo' then 'Hortifrúti'
      when c ~ '^(corte de frango|frango|carne|linguica|apresuntado|mortadela|presunto|salsicha|peixe|hamburguer|embutido)' then 'Carnes e Frios'
      when c ~ '^(detergente|lava roupa|amaciante|agua sanitaria|desinfetante|desodorizador|alcool|sabao|saco de lixo|limpador|esponja|multiuso|papel toalha|guardanapo)' then 'Limpeza'
      when c ~ '^(folha|papel higienico|sabonete|creme dental|escova dental|fio dental|absorvente|shampoo|condicionador|aerossol|desodorante)' then 'Higiene'
      when c ~ '^(legume|fruta|verdura|alho|batata$)' then 'Hortifrúti'
      when c ~ '^(suco|refrigerante|cerveja|agua mineral|vinho|energetico)' then 'Bebidas'
      when c ~ '^(racao|petisco)' then 'Pet Shop'
      when c ~ '^(farinha|floco|polvilho|amido|aveia|oleo|azeite|acucar|cafe|achocolatado|massa|macarrao|molho|sal$|tempero|ervas|ketchup|maionese|vinagre|biscoito|atum|milho|ervilha|demais conservas|gelatina|doce|batata|pao)' then 'Mercearia'
    end as departamento
      from (select id, cestou_sem_acento(trim(categoria)) as c, nome_busca as n from produtos
             where categoria is null
                or categoria = 'Grãos'
                or categoria not in ('Grãos', 'Mercearia', 'Bebidas', 'Laticínios', 'Carnes e Frios',
                                     'Hortifrúti', 'Limpeza', 'Higiene', 'Pet Shop')) f
  ) x
 where p.id = x.id
   and p.categoria is distinct from x.departamento;

-- Conferência:
-- select coalesce(categoria, '(sem)') as departamento, count(*) from produtos group by 1 order by 2 desc;
