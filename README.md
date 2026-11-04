# Prospect Vendas

Projeto Next.js do Prospect Vendas.

## Desenvolvimento

Execute:

```bash
pnpm dev
```

## Plano APC: confirmação da ficha

Antes de gerar o Plano APC, o painel `/interno` mostra a ficha extraída do briefing para
conferência. A confirmação grava `confirmadoPor: "painel interno"` e o horário. O painel ainda
não tem autenticação, então não há como registrar quem confirmou; nenhuma variável de ambiente
é necessária para essa tela.

## Ordem de deploy

### Migration da ficha (`20261104120000_add_plano_apc_ficha_to_form_submissions.sql`)

Aplique a migration **antes** de fazer o merge/deploy do código que a usa. A consulta do painel
já pede a coluna `plano_apc_ficha`; onde ela não existir, o `/interno` inteiro deixa de carregar.
A migration é aditiva (coluna `jsonb` nula), então é segura de aplicar com a versão antiga do
código no ar.

1. Aplicar `20261104120000_add_plano_apc_ficha_to_form_submissions.sql` em cada ambiente.
2. Conferir que a coluna existe (`select plano_apc_ficha from form_submissions limit 1`).
3. Merge e deploy do código.
