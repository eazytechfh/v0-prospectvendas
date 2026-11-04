-- Segurança, etapa 1 (contenção): a role anon deixa de poder ALTERAR e EXCLUIR registros.
--
-- ATENÇÃO — ORDEM DE DEPLOY:
-- Esta migration é destrutiva de PERMISSÃO (não de dado). Aplique SOMENTE DEPOIS que o /interno
-- estiver no ar na versão que escreve pelas rotas de servidor (app/api/interno/*, usando
-- SUPABASE_SERVICE_ROLE_KEY) e com SUPABASE_SERVICE_ROLE_KEY definida no ambiente do servidor.
-- Se aplicada antes, com o código antigo no ar, param de funcionar: "Notificação visualizada",
-- excluir formulário, editar/gerar o Plano APC, gravar e confirmar a ficha, marcar webhook
-- entregue e o registro do Google Drive.
--
-- O que continua para anon (de propósito):
-- - insert em form_submissions e activity_logs: os formulários públicos precisam.
-- - select em form_submissions e activity_logs: o painel ainda lê pelo navegador. A remoção
--   depende da autenticação do /interno (etapa 2).
--
-- Reverter (só em emergência): recriar as policies "update/delete para authenticated e anon"
-- de 20260805130000 e 20260805180000 e os grants revogados abaixo.

-- form_submissions: update e delete só para authenticated -------------------------------------
drop policy if exists "update para authenticated e anon" on public.form_submissions;
drop policy if exists "delete para authenticated e anon" on public.form_submissions;

create policy "update para authenticated"
  on public.form_submissions
  for update
  to authenticated
  using (true)
  with check (true);

create policy "delete para authenticated"
  on public.form_submissions
  for delete
  to authenticated
  using (true);

-- activity_logs: anon nunca teve update/delete pelas migrations; garante que continue assim ----
drop policy if exists "update para authenticated e anon" on public.activity_logs;
drop policy if exists "delete para authenticated e anon" on public.activity_logs;

-- Defesa em profundidade: sem grant de tabela, nenhuma policy futura reabre a escrita para anon.
-- TRUNCATE não passa por RLS; o PostgREST não o expõe, mas o grant padrão do Supabase existe.
revoke update, delete, truncate on table public.form_submissions from anon;
revoke update, delete, truncate on table public.activity_logs from anon;
