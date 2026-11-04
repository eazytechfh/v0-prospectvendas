# Prospect Vendas

Projeto Next.js do Prospect Vendas.

## Desenvolvimento

Execute:

```bash
pnpm dev
```

## Plano APC: ficha e alertas

Gerar o Plano APC é um clique. Antes da redação, o código extrai do briefing uma ficha com os
números e a confiança de cada um, e calcula derivados e alertas (sanity-checks). Nada bloqueia a
geração: campo ambíguo, ou envolvido num alerta de inconsistência, vai para o relatório sem
cifra. Os alertas ficam registrados no log de atividade ("Plano APC: alertas da ficha").

## Ordem de deploy

### Migration da ficha (`20261104120000_add_plano_apc_ficha_to_form_submissions.sql`)

Aplique a migration **antes** de fazer o merge/deploy do código que a usa. A consulta do painel
já pede a coluna `plano_apc_ficha`; onde ela não existir, o `/interno` inteiro deixa de carregar.
A migration é aditiva (coluna `jsonb` nula), então é segura de aplicar com a versão antiga do
código no ar.

1. Aplicar `20261104120000_add_plano_apc_ficha_to_form_submissions.sql` em cada ambiente.
2. Conferir que a coluna existe (`select plano_apc_ficha from form_submissions limit 1`).
3. Merge e deploy do código.

### Restrição das policies anon (`20261104180000_restrict_anon_writes.sql`)

Ordem **inversa** à da ficha: primeiro o código, depois a migration.

O `/interno` não escreve mais direto no Supabase pelo navegador. Toda escrita (marcar como lido,
excluir, gerar/editar o plano, gravar a ficha, webhook, Google Drive) passa por rotas
de servidor (`app/api/interno/*`) com a service role. A migration remove `update` e `delete` da
role `anon` em `form_submissions` e `activity_logs`. Ela mexe só em permissão, não em dado, mas
quebra os botões do painel se for aplicada com o código antigo no ar.

1. Definir `SUPABASE_SERVICE_ROLE_KEY` nas variáveis de ambiente do servidor (nunca com prefixo
   `NEXT_PUBLIC_`). Sem ela, as escritas falham com erro explícito; não há fallback para a anon.
2. Deploy do código e conferência no `/interno`: "Notificação visualizada", excluir e gerar plano.
3. Só então aplicar `20261104180000_restrict_anon_writes.sql`.

Continuam liberados para `anon`: `insert` (os formulários públicos) e `select` (o painel ainda lê
pelo navegador). Remover o `select` depende da autenticação do `/interno`, que é a próxima etapa.

## Variáveis de ambiente

| Variável | Onde | Uso |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | servidor e navegador | URL do projeto Supabase |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | servidor e navegador | leitura e insert (formulários públicos) |
| `SUPABASE_SERVICE_ROLE_KEY` | **só servidor** | toda escrita (update/delete) do painel e das rotas |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | só servidor | extração da ficha e redação do Plano APC |
| `GOOGLE_DRIVE_*` | só servidor | envio de briefing e plano ao Google Drive (opcional) |
