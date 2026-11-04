import type { FichaApcEnvelope } from "./plano-apc-types"

export type FormAnswer = {
  /** Chave do campo no payload do formulário. Ausente nos briefings anteriores a esta versão. */
  key?: string
  question: string
  answer: string | string[]
}

export type FormSubmission = {
  id: string
  form_type: "apc_servicos" | "apc_contabilidade" | "entrevista_diretoria" | "entrevista_equipe_comercial"
  company_name: string | null
  answers: FormAnswer[]
  read: boolean
  webhook_delivered: boolean
  created_at: string
  plano_apc_markdown: string | null
  plano_apc_generated_at: string | null
  plano_apc_downloaded_at: string | null
  drive_folder_id: string | null
  drive_briefing_file_id: string | null
  drive_briefing_url: string | null
  drive_plano_file_id: string | null
  drive_plano_url: string | null
  drive_sync_error: string | null
  drive_synced_at: string | null
  /** Ficha APC extraída do briefing. Nula nos registros ainda não processados. */
  plano_apc_ficha: FichaApcEnvelope | null
}

type SubmissionInput = {
  formType: FormSubmission["form_type"]
  companyName: string
  answers: FormAnswer[]
}

type SubmissionRow = {
  id: string
}

export type ActivityLogInput = {
  action: string
  submissionId?: string | null
  companyName?: string | null
  formType?: string | null
  details?: Record<string, unknown>
  tokensUsed?: number | null
  error?: string | null
}

// Segurança, etapa 1 (contenção): leitura e insert usam a anon key (as policies de select e
// insert para anon continuam: o painel ainda lê pelo navegador e os formulários públicos
// inserem). Toda escrita (update/delete) passa pelo servidor com a service role, porque a
// migration 20261105120000 remove update e delete da anon. Etapa 2: autenticação do /interno.
function getSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

  if (!url || !anonKey) {
    throw new Error("Supabase não configurado")
  }

  return { url: url.replace(/\/$/, ""), anonKey }
}

/**
 * Credencial de escrita: service role, só no servidor. Nunca prefixar com NEXT_PUBLIC_:
 * ela ignora RLS e não pode ir para o bundle do navegador.
 */
export function getSupabaseEscritaConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!url || !chave) {
    throw new Error("Supabase não configurado para escrita: defina SUPABASE_SERVICE_ROLE_KEY no servidor.")
  }

  return { url: url.replace(/\/$/, ""), chave }
}

function supabaseHeaders(anonKey: string) {
  return {
    apikey: anonKey,
    Authorization: `Bearer ${anonKey}`,
    "Content-Type": "application/json",
  }
}

export async function insertFormSubmission(input: SubmissionInput) {
  const { url, anonKey } = getSupabaseConfig()
  const response = await fetch(`${url}/rest/v1/form_submissions`, {
    method: "POST",
    headers: {
      ...supabaseHeaders(anonKey),
      Prefer: "return=representation",
    },
    body: JSON.stringify({
      form_type: input.formType,
      company_name: input.companyName,
      answers: input.answers,
    }),
    cache: "no-store",
  })

  if (!response.ok) {
    const details = await response.text()
    throw new Error(`Falha ao salvar formulário no Supabase: ${response.status} ${details}`)
  }

  const rows = (await response.json()) as SubmissionRow[]
  const submission = rows[0]

  if (!submission?.id) {
    throw new Error("Supabase não retornou o id do formulário salvo")
  }

  return submission.id
}

export async function insertFormSubmissions(inputs: SubmissionInput[]) {
  const { url, anonKey } = getSupabaseConfig()
  const response = await fetch(`${url}/rest/v1/form_submissions`, {
    method: "POST",
    headers: {
      ...supabaseHeaders(anonKey),
      Prefer: "return=minimal",
    },
    body: JSON.stringify(inputs.map((input) => ({
      form_type: input.formType,
      company_name: input.companyName,
      answers: input.answers,
      read: false,
      webhook_delivered: false,
    }))),
    cache: "no-store",
  })

  if (!response.ok) {
    const details = await response.text()
    throw new Error(`Falha ao salvar formulários no Supabase: ${response.status} ${details}`)
  }
}

export async function markWebhookDelivered(submissionId: string) {
  const { url, chave } = getSupabaseEscritaConfig()
  const response = await fetch(
    `${url}/rest/v1/form_submissions?id=eq.${encodeURIComponent(submissionId)}`,
    {
      method: "PATCH",
      headers: supabaseHeaders(chave),
      body: JSON.stringify({ webhook_delivered: true }),
      cache: "no-store",
    },
  )

  if (!response.ok) {
    const details = await response.text()
    throw new Error(`Falha ao atualizar status do webhook: ${response.status} ${details}`)
  }
}

export async function recordActivityLog(input: ActivityLogInput) {
  try {
    const { url, anonKey } = getSupabaseConfig()
    const response = await fetch(`${url}/rest/v1/activity_logs`, {
      method: "POST",
      headers: {
        ...supabaseHeaders(anonKey),
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        action: input.action,
        submission_id: input.submissionId ?? null,
        company_name: input.companyName ?? null,
        form_type: input.formType ?? null,
        details: input.details ?? null,
        tokens_used: input.tokensUsed ?? null,
        error: input.error ?? null,
      }),
      cache: "no-store",
    })

    if (!response.ok) {
      const details = await response.text()
      throw new Error(`Falha ao registrar log de atividade: ${response.status} ${details}`)
    }
  } catch (error) {
    console.error("Falha ao registrar log de atividade:", error)
  }
}

export function buildAnswers(
  payload: Record<string, unknown>,
  fields: ReadonlyArray<readonly [key: string, question: string]>,
): FormAnswer[] {
  return fields.map(([key, question]) => ({
    key,
    question,
    answer: Array.isArray(payload[key])
      ? payload[key].map(String)
      : String(payload[key] ?? ""),
  }))
}

export function getString(payload: Record<string, unknown>, key: string) {
  return typeof payload[key] === "string" ? payload[key] : ""
}

/**
 * Verifica se já existe uma submissão com o mesmo form_type e company_name
 * nos últimos `windowMinutes` minutos. Usado para evitar duplicatas.
 */
export async function findRecentDuplicate(
  formType: FormSubmission["form_type"],
  companyName: string,
  windowMinutes = 5,
) {
  const { url, anonKey } = getSupabaseConfig()
  const since = new Date(Date.now() - windowMinutes * 60 * 1000).toISOString()
  const query = new URLSearchParams({
    select: "id",
    form_type: `eq.${formType}`,
    company_name: `eq.${companyName}`,
    created_at: `gte.${since}`,
    limit: "1",
  })
  const response = await fetch(`${url}/rest/v1/form_submissions?${query}`, {
    headers: supabaseHeaders(anonKey),
    cache: "no-store",
  })
  if (!response.ok) return null
  const rows = (await response.json()) as { id: string }[]
  return rows[0] ?? null
}

const submissionSelectColumns =
  "id,form_type,company_name,answers,read,webhook_delivered,created_at,plano_apc_markdown,plano_apc_generated_at,plano_apc_downloaded_at,drive_folder_id,drive_briefing_file_id,drive_briefing_url,drive_plano_file_id,drive_plano_url,drive_sync_error,drive_synced_at,plano_apc_ficha"

export async function getFormSubmissions(options?: {
  formType?: FormSubmission["form_type"]
  limit?: number
}) {
  const { url, anonKey } = getSupabaseConfig()
  const query = new URLSearchParams({
    select: submissionSelectColumns,
    order: "created_at.desc",
  })
  if (options?.formType) query.set("form_type", `eq.${options.formType}`)
  if (options?.limit) query.set("limit", String(options.limit))
  const response = await fetch(`${url}/rest/v1/form_submissions?${query}`, {
    headers: supabaseHeaders(anonKey),
    cache: "no-store",
  })

  if (!response.ok) {
    const details = await response.text()
    throw new Error(`Falha ao carregar formulários do Supabase: ${response.status} ${details}`)
  }

  return (await response.json()) as FormSubmission[]
}

export async function getFormSubmissionById(id: string) {
  const { url, anonKey } = getSupabaseConfig()
  const query = new URLSearchParams({
    select: submissionSelectColumns,
    id: `eq.${id}`,
    limit: "1",
  })
  const response = await fetch(`${url}/rest/v1/form_submissions?${query}`, {
    headers: supabaseHeaders(anonKey),
    cache: "no-store",
  })

  if (!response.ok) {
    const details = await response.text()
    throw new Error(`Falha ao carregar formulário do Supabase: ${response.status} ${details}`)
  }

  const submissions = (await response.json()) as FormSubmission[]
  return submissions[0] ?? null
}

export async function savePlanoApc(submissionId: string, markdown: string) {
  const { url, chave } = getSupabaseEscritaConfig()
  const generatedAt = new Date().toISOString()
  const response = await fetch(
    `${url}/rest/v1/form_submissions?id=eq.${encodeURIComponent(submissionId)}`,
    {
      method: "PATCH",
      headers: supabaseHeaders(chave),
      body: JSON.stringify({
        plano_apc_markdown: markdown,
        plano_apc_generated_at: generatedAt,
      }),
      cache: "no-store",
    },
  )

  if (!response.ok) {
    const details = await response.text()
    throw new Error(`Falha ao salvar o Plano APC: ${response.status} ${details}`)
  }

  return generatedAt
}

export async function savePlanoApcFicha(submissionId: string, envelope: FichaApcEnvelope) {
  const { url, chave } = getSupabaseEscritaConfig()
  const response = await fetch(
    `${url}/rest/v1/form_submissions?id=eq.${encodeURIComponent(submissionId)}`,
    {
      method: "PATCH",
      headers: supabaseHeaders(chave),
      body: JSON.stringify({ plano_apc_ficha: envelope }),
      cache: "no-store",
    },
  )

  if (!response.ok) {
    const details = await response.text()
    throw new Error(`Falha ao salvar a ficha do Plano APC: ${response.status} ${details}`)
  }
}

export async function markPlanoApcDownloaded(submissionId: string) {
  const { url, chave } = getSupabaseEscritaConfig()
  const downloadedAt = new Date().toISOString()
  const response = await fetch(
    `${url}/rest/v1/form_submissions?id=eq.${encodeURIComponent(submissionId)}&plano_apc_downloaded_at=is.null`,
    {
      method: "PATCH",
      headers: supabaseHeaders(chave),
      body: JSON.stringify({ plano_apc_downloaded_at: downloadedAt }),
      cache: "no-store",
    },
  )

  if (!response.ok) {
    const details = await response.text()
    throw new Error(`Falha ao registrar download do Plano APC: ${response.status} ${details}`)
  }
}

export async function saveDriveDocument(
  submissionId: string,
  documentType: "briefing" | "plano",
  result: { folderId: string; fileId: string; webViewLink: string },
) {
  const { url, chave } = getSupabaseEscritaConfig()
  const prefix = documentType === "briefing" ? "drive_briefing" : "drive_plano"
  const response = await fetch(`${url}/rest/v1/form_submissions?id=eq.${encodeURIComponent(submissionId)}`, {
    method: "PATCH",
    headers: supabaseHeaders(chave),
    body: JSON.stringify({
      drive_folder_id: result.folderId,
      [`${prefix}_file_id`]: result.fileId,
      [`${prefix}_url`]: result.webViewLink,
      drive_sync_error: null,
      drive_synced_at: new Date().toISOString(),
    }),
    cache: "no-store",
  })
  if (!response.ok) throw new Error(`Falha ao registrar arquivo do Drive: ${response.status}`)
}

export async function saveDriveSyncError(submissionId: string, error: unknown) {
  const { url, chave } = getSupabaseEscritaConfig()
  const message = error instanceof Error ? error.message : "Falha desconhecida no Google Drive."
  const response = await fetch(`${url}/rest/v1/form_submissions?id=eq.${encodeURIComponent(submissionId)}`, {
    method: "PATCH",
    headers: supabaseHeaders(chave),
    body: JSON.stringify({ drive_sync_error: message.slice(0, 500) }),
    cache: "no-store",
  })
  if (!response.ok) console.error(`Falha ao registrar erro do Drive: ${response.status}`)
}

export async function markSubmissionRead(submissionId: string) {
  const { url, chave } = getSupabaseEscritaConfig()
  const response = await fetch(`${url}/rest/v1/form_submissions?id=eq.${encodeURIComponent(submissionId)}`, {
    method: "PATCH",
    headers: supabaseHeaders(chave),
    body: JSON.stringify({ read: true }),
    cache: "no-store",
  })
  if (!response.ok) throw new Error(`Falha ao marcar o formulário como lido: ${response.status}`)
}

/** Exclui e confirma que algo foi excluído (0 linhas = id inexistente). */
export async function deleteFormSubmission(submissionId: string) {
  const { url, chave } = getSupabaseEscritaConfig()
  const response = await fetch(`${url}/rest/v1/form_submissions?id=eq.${encodeURIComponent(submissionId)}`, {
    method: "DELETE",
    headers: { ...supabaseHeaders(chave), Prefer: "return=representation" },
    cache: "no-store",
  })
  if (!response.ok) throw new Error(`Falha ao excluir o formulário: ${response.status}`)
  const linhas = (await response.json()) as { id: string }[]
  return linhas.length > 0
}