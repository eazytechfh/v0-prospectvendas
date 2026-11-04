type ChatCompletionMessage = {
  role: "assistant" | "user" | "system"
  content: string
  refusal?: string | null
}

type ChatCompletionChoice = {
  message: ChatCompletionMessage
  finish_reason: string
}

type ChatCompletionPayload = {
  choices?: ChatCompletionChoice[]
  usage?: { total_tokens?: number }
  error?: { message?: string }
}

export async function generateWithOpenAI(options: { system: string; user: string }) {
  const apiKey = process.env.OPENAI_API_KEY

  if (!apiKey) {
    throw new Error("OPENAI_API_KEY não configurada.")
  }

  const model = process.env.OPENAI_MODEL || "gpt-4.1"

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: options.system },
        { role: "user", content: options.user },
      ],
      max_tokens: 32000,
    }),
  })

  const payload = (await response.json()) as ChatCompletionPayload

  if (!response.ok) {
    throw new Error(`Falha na chamada à OpenAI: ${response.status} ${payload.error?.message ?? ""}`)
  }

  const text = payload.choices?.[0]?.message?.content?.trim()

  if (!text) {
    throw new Error("A OpenAI não retornou conteúdo.")
  }

  return { text, tokensUsed: payload.usage?.total_tokens ?? null }
}

export type StructuredOpenAIRequest = {
  system: string
  user: string
  schemaName: string
  schema: Record<string, unknown>
  maxTokens: number
}

export class OpenAIStructuredOutputError extends Error {}

/**
 * Chamada separada para saída estruturada (JSON Schema estrito, temperatura 0).
 * Devolve o JSON já parseado, mas sem validação semântica: quem chama deve validar
 * o conteúdo em runtime. O response_format da API não substitui essa validação.
 */
export async function generateStructuredWithOpenAI(
  options: StructuredOpenAIRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<{ data: unknown; tokensUsed: number | null }> {
  const apiKey = process.env.OPENAI_API_KEY

  if (!apiKey) {
    throw new Error("OPENAI_API_KEY não configurada.")
  }

  const model = process.env.OPENAI_MODEL || "gpt-4.1"

  const response = await fetchImpl("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: options.system },
        { role: "user", content: options.user },
      ],
      temperature: 0,
      max_tokens: options.maxTokens,
      response_format: {
        type: "json_schema",
        json_schema: { name: options.schemaName, strict: true, schema: options.schema },
      },
    }),
  })

  const payload = (await response.json().catch(() => ({}))) as ChatCompletionPayload

  if (!response.ok) {
    // Só status e mensagem da API: nunca headers, chave ou o briefing enviado.
    throw new Error(`Falha na chamada estruturada à OpenAI: ${response.status} ${payload.error?.message ?? ""}`.trim())
  }

  const choice = payload.choices?.[0]

  if (choice?.message?.refusal) {
    throw new OpenAIStructuredOutputError("A OpenAI recusou a extração estruturada.")
  }

  if (choice?.finish_reason === "length") {
    throw new OpenAIStructuredOutputError("A extração estruturada foi truncada pelo limite de tokens.")
  }

  const content = choice?.message?.content?.trim()

  if (!content) {
    throw new OpenAIStructuredOutputError("A OpenAI não retornou JSON na extração estruturada.")
  }

  let data: unknown
  try {
    data = JSON.parse(content)
  } catch {
    throw new OpenAIStructuredOutputError("A OpenAI retornou JSON inválido na extração estruturada.")
  }

  return { data, tokensUsed: payload.usage?.total_tokens ?? null }
}