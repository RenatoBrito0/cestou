-- =====================================================================
-- Cestou · 011: categoria do produto = departamento limpo
--
-- O robô agora coleta pelas prateleiras oficiais do Atacadão e grava o departamento
-- (Grãos, Mercearia, Laticínios, Carnes e Ovos, Limpeza, Higiene). Este arquivo converte
-- as categorias finas gravadas antes ("Arroz branco", "Detergente", "Folha dupla"...).
-- Produtos de fora da cesta que a busca antiga trouxe ganham Hortifrúti ou Bebidas;
-- o que não se encaixa fica sem categoria (frios, salsicha e peixe ficam fora de "Carnes e Ovos",
-- que no app vira o chip "Frango e Carne"). A ordem dos "when" importa (leite condensado é
-- Mercearia antes de "leite" virar Laticínios).
--
-- Ordem: 001, 003, 004, 005, 006, 002, 007, 008, 009, 010, 011. Pode rodar de novo.
-- =====================================================================

update produtos p
   set categoria = x.departamento
  from (
    select id, case
      when c ~ '^(arroz|feijao|graos|farinha|floco|polvilho|amido|aveia)' then 'Grãos'
      when c ~ '^(leite condensado|leite de coco|creme culinario)' then 'Mercearia'
      when c ~ '^(leite|iogurte|bebida lactea|bebida proteica|queijo|manteiga|margarina|cream cheese|requeijao)' then 'Laticínios'
      when c ~ '^(corte de frango|frango|carne|linguica|ovo)' then 'Carnes e Ovos'
      when c ~ '^(detergente|lava roupa|amaciante|agua sanitaria|desinfetante|desodorizador|alcool|sabao|saco de lixo|limpador|esponja|multiuso)' then 'Limpeza'
      when c ~ '^(folha|papel higienico|sabonete|creme dental|escova dental|fio dental|absorvente|shampoo|condicionador|aerossol|desodorante)' then 'Higiene'
      when c ~ '^(legume|fruta|verdura|alho|batata$)' then 'Hortifrúti'
      when c ~ '^(suco|refrigerante|cerveja|agua mineral)' then 'Bebidas'
      when c ~ '^(oleo|azeite|acucar|cafe|achocolatado|massa|macarrao|molho|sal$|tempero|ervas|ketchup|maionese|vinagre|biscoito|atum|milho|ervilha|demais conservas|gelatina|doce|batata|pao)' then 'Mercearia'
    end as departamento
      from (select id, cestou_sem_acento(trim(categoria)) as c from produtos
             where categoria is not null
               and categoria not in ('Grãos', 'Mercearia', 'Laticínios', 'Carnes e Ovos', 'Limpeza', 'Higiene', 'Hortifrúti', 'Bebidas')) f
  ) x
 where p.id = x.id
   and p.categoria is distinct from x.departamento;

-- Conferência:
-- select coalesce(categoria, '(sem)') as departamento, count(*) from produtos group by 1 order by 2 desc;
