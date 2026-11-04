import assert from "node:assert/strict"
import test from "node:test"
import { OpenAIStructuredOutputError, generateStructuredWithOpenAI } from "./openai"

const PEDIDO = {
  system: "sistema",
  user: "briefing sigiloso",
  schemaName: "origens_ficha_apc",
  schema: { type: "object", additionalProperties: false, required: ["campos"], properties: { campos: { type: "array" } } },
  maxTokens: 4_000,
}

function respostaFalsa(status: number, corpo: unknown) {
  return new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } })
}

async function comAmbiente<T>(fn: () => Promise<T>) {
  const anterior = { key: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL }
  process.env.OPENAI_API_KEY = "sk-teste-secreta"
  delete process.env.OPENAI_MODEL
  try {
    return await fn()
  } finally {
    if (anterior.key === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = anterior.key
    if (anterior.model === undefined) delete process.env.OPENAI_MODEL
    else process.env.OPENAI_MODEL = anterior.model
  }
}

test("corpo enviado tem response_format json_schema estrito, temperature 0 e max_tokens baixo", async () => {
  let corpo: any
  let url = ""
  await comAmbiente(() =>
    generateStructuredWithOpenAI(PEDIDO, async (input, init) => {
      url = String(input)
      corpo = JSON.parse(String(init?.body))
      return respostaFalsa(200, { choices: [{ message: { role: "assistant", content: '{"campos":[]}' }, finish_reason: "stop" }], usage: { total_tokens: 42 } })
    }),
  ).then((resultado) => {
    assert.deepEqual(resultado, { data: { campos: [] }, tokensUsed: 42 })
  })

  assert.equal(url, "https://api.openai.com/v1/chat/completions")
  assert.equal(corpo.model, "gpt-4.1")
  assert.equal(corpo.temperature, 0)
  assert.equal(corpo.max_tokens, 4_000)
  assert.deepEqual(corpo.response_format, {
    type: "json_schema",
    json_schema: { name: "origens_ficha_apc", strict: true, schema: PEDIDO.schema },
  })
  assert.deepEqual(corpo.messages, [
    { role: "system", content: "sistema" },
    { role: "user", content: "briefing sigiloso" },
  ])
})

test("JSON inválido, vazio, truncado ou recusado gera erro tipado", async () => {
  const casos = [
    { choices: [{ message: { role: "assistant", content: "não é json" }, finish_reason: "stop" }] },
    { choices: [{ message: { role: "assistant", content: "" }, finish_reason: "stop" }] },
    { choices: [] },
    { choices: [{ message: { role: "assistant", content: '{"campos":' }, finish_reason: "length" }] },
    { choices: [{ message: { role: "assistant", content: "", refusal: "não posso" }, finish_reason: "stop" }] },
  ]
  for (const corpo of casos) {
    await comAmbiente(() =>
      assert.rejects(generateStructuredWithOpenAI(PEDIDO, async () => respostaFalsa(200, corpo)), OpenAIStructuredOutputError),
    )
  }
})

test("erro HTTP não expõe a chave nem o briefing", async () => {
  await comAmbiente(async () => {
    await assert.rejects(
      generateStructuredWithOpenAI(PEDIDO, async () => respostaFalsa(429, { error: { message: "Rate limit" } })),
      (erro: Error) => {
        assert.match(erro.message, /429 Rate limit/)
        assert.doesNotMatch(erro.message, /sk-teste-secreta|briefing sigiloso|Bearer/)
        return true
      },
    )
  })
})

test("sem OPENAI_API_KEY não chama a API", async () => {
  const anterior = process.env.OPENAI_API_KEY
  delete process.env.OPENAI_API_KEY
  let chamou = false
  try {
    await assert.rejects(
      generateStructuredWithOpenAI(PEDIDO, async () => {
        chamou = true
        return respostaFalsa(200, {})
      }),
      /OPENAI_API_KEY/,
    )
  } finally {
    if (anterior !== undefined) process.env.OPENAI_API_KEY = anterior
  }
  assert.equal(chamou, false)
})
