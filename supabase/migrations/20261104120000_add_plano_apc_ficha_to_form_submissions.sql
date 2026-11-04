-- Entrega 1 do pipeline do Plano APC: ficha extraída e normalizada do briefing.
-- Guarda o envelope inteiro { versao, sourceHash, extraidoEm, ficha, confirmacao }.
-- Aditiva: registros existentes ficam com null e continuam funcionando.
alter table public.form_submissions
  add column if not exists plano_apc_ficha jsonb;

comment on column public.form_submissions.plano_apc_ficha is
  'Envelope versionado da ficha APC (FichaApcEnvelope). Nulo até a primeira geração do Plano APC.';

-- TODO(segurança): as policies de form_submissions concedem acesso à role anon, o que inclui
-- esta coluna. Tratar em ticket próprio junto com a autenticação do /interno.
