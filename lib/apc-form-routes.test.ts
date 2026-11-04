// Ponta a ponta das rotas públicas dos formulários APC: a rota real recebe o payload que o
// front monta, grava no Supabase e dispara o webhook. Só a rede é simulada.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import test, { afterEach, beforeEach } from "node:test"
import { POST as postContabilidade } from "../app/api/form-submissions/contabilidade/route"
import { POST as postServicos } from "../app/api/form-submissions/servicos/route"
import { APC_CONTABILIDADE_FIELDS, APC_SERVICOS_FIELDS } from "./apc-form-fields"
import type { FormAnswer } from "./form-submissions"

const SUPABASE = "https://supabase.teste.local"
const ID_GRAVADO = "11111111-2222-3333-4444-555555555555"

type Chamada = { url: string; metodo: string; corpo: unknown; chave: string | null }

let chamadas: Chamada[] = []
let duplicadaExistente = false
let falhaNoInsert = false
const fetchOriginal = globalThis.fetch
const envOriginal = { ...process.env }
const logOriginal = console.log
const erroOriginal = console.error

beforeEach(() => {
  chamadas = []
  duplicadaExistente = false
  falhaNoInsert = false
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-teste"
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-teste"
  for (const chave of ["GOOGLE_DRIVE_CLIENT_ID", "GOOGLE_DRIVE_CLIENT_SECRET", "GOOGLE_DRIVE_REFRESH_TOKEN", "GOOGLE_DRIVE_ROOT_FOLDER_ID"]) {
    delete process.env[chave]
  }
  console.log = () => undefined
  console.error = () => undefined

  globalThis.fetch = (async (entrada: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(entrada)
    const metodo = (init?.method ?? "GET").toUpperCase()
    const corpo = typeof init?.body === "string" ? JSON.parse(init.body) : null
    chamadas.push({ url, metodo, corpo, chave: (init?.headers as Record<string, string> | undefined)?.apikey ?? null })

    if (url.startsWith(`${SUPABASE}/rest/v1/form_submissions`)) {
      if (metodo === "GET") return Response.json(duplicadaExistente ? [{ id: "duplicada" }] : [])
      if (metodo === "POST") {
        if (falhaNoInsert) return new Response("erro", { status: 500 })
        return Response.json([{ id: ID_GRAVADO }], { status: 201 })
      }
      if (metodo === "PATCH") return new Response(null, { status: 204 })
    }
    if (url.startsWith("https://eazytech-n8n.")) return new Response("ok")
    throw new Error(`fetch inesperado no teste: ${metodo} ${url}`)
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = fetchOriginal
  process.env = { ...envOriginal }
  console.log = logOriginal
  console.error = erroOriginal
})

function requisicao(payload: unknown) {
  return new Request("http://localhost/api/form-submissions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
}

const esperarMicrotarefas = () => new Promise((resolver) => setTimeout(resolver, 10))

function insercao() {
  const insert = chamadas.filter((c) => c.metodo === "POST" && c.url === `${SUPABASE}/rest/v1/form_submissions`)
  assert.equal(insert.length, 1, "deve haver exatamente um insert")
  return insert[0].corpo as { form_type: string; company_name: string; answers: FormAnswer[] }
}

// Payload como app/page.tsx monta: FormData (strings) + canaisAquisicao em array.
// Com "Não" em processoIntegrado/possuiCRM, descricaoIntegracao e qualCRM nem são renderizados.
const PAYLOAD_SERVICOS: Record<string, unknown> = Object.fromEntries(
  APC_SERVICOS_FIELDS.map(([chave]) => [chave, `resposta ${chave}`]),
)
PAYLOAD_SERVICOS.nomeFantasia = "Àrtevah Estúdio"
PAYLOAD_SERVICOS.faturamentoMensal = "120"
PAYLOAD_SERVICOS.canaisAquisicao = ["Indicação", "Instagram"]
PAYLOAD_SERVICOS.processoIntegrado = "Não"
PAYLOAD_SERVICOS.possuiCRM = "Não"
delete PAYLOAD_SERVICOS.descricaoIntegracao
delete PAYLOAD_SERVICOS.qualCRM

// Payload como app/diagnostico-contabilidade/page.tsx monta: o objeto do useState inteiro.
const PAYLOAD_CONTABILIDADE: Record<string, unknown> = Object.fromEntries(
  APC_CONTABILIDADE_FIELDS.map(([chave]) => [chave, `resposta ${chave}`]),
)
PAYLOAD_CONTABILIDADE.nomeEscritorio = "Blumen Contabilidade"
PAYLOAD_CONTABILIDADE.faturamentoMensal = "4milhoes"
for (const chave of ["objetivosComerciais", "indicadoresDesempenho", "canaisAquisicao", "gargalosDesafios", "campanhasPagas"]) {
  PAYLOAD_CONTABILIDADE[chave] = ["Opção A", "Opção B"]
}

const CASOS = [
  { nome: "APC Serviços", post: postServicos, payload: PAYLOAD_SERVICOS, fields: APC_SERVICOS_FIELDS, formType: "apc_servicos", empresa: "Àrtevah Estúdio", webhook: "cc42a81b" },
  { nome: "APC Contabilidade", post: postContabilidade, payload: PAYLOAD_CONTABILIDADE, fields: APC_CONTABILIDADE_FIELDS, formType: "apc_contabilidade", empresa: "Blumen Contabilidade", webhook: "webhook/contabilidade" },
] as const

for (const caso of CASOS) {
  test(`${caso.nome}: submissão grava o registro com key, pergunta e resposta de cada campo`, async () => {
    const resposta = await caso.post(requisicao(caso.payload))
    assert.equal(resposta.status, 200)
    assert.deepEqual(await resposta.json(), { success: true })

    const gravado = insercao()
    assert.equal(gravado.form_type, caso.formType)
    assert.equal(gravado.company_name, caso.empresa)
    assert.equal(gravado.answers.length, caso.fields.length)

    caso.fields.forEach(([chave, pergunta], indice) => {
      const item = gravado.answers[indice]
      assert.equal(item.key, chave)
      assert.equal(item.question, pergunta)
      const enviado = caso.payload[chave]
      assert.deepEqual(item.answer, Array.isArray(enviado) ? enviado.map(String) : String(enviado ?? ""))
    })

    // Webhook recebe o payload original e o registro é marcado como entregue.
    await esperarMicrotarefas()
    const webhook = chamadas.find((c) => c.url.includes(caso.webhook))
    assert.ok(webhook, "webhook não disparado")
    assert.deepEqual(webhook.corpo, caso.payload)
    assert.ok(
      chamadas.some((c) => c.metodo === "PATCH" && c.url.includes(ID_GRAVADO) && (c.corpo as Record<string, unknown>)?.webhook_delivered === true),
      "webhook_delivered não foi marcado",
    )
  })

  test(`${caso.nome}: duplicada em 5 min não grava de novo e responde sucesso`, async () => {
    duplicadaExistente = true
    const resposta = await caso.post(requisicao(caso.payload))
    assert.equal(resposta.status, 200)
    assert.equal(chamadas.filter((c) => c.metodo === "POST").length, 0)
  })

  test(`${caso.nome}: falha no Supabase responde 500 sem disparar webhook`, async () => {
    falhaNoInsert = true
    const resposta = await caso.post(requisicao(caso.payload))
    assert.equal(resposta.status, 500)
    await esperarMicrotarefas()
    assert.ok(!chamadas.some((c) => c.url.includes(caso.webhook)))
  })
}

test("rota pública: insert usa a anon key; marcar webhook (update) usa a service role", async () => {
  await postServicos(requisicao(PAYLOAD_SERVICOS))
  await esperarMicrotarefas()
  const insert = chamadas.find((c) => c.metodo === "POST" && c.url === `${SUPABASE}/rest/v1/form_submissions`)
  const patch = chamadas.find((c) => c.metodo === "PATCH" && c.url.includes(ID_GRAVADO))
  assert.equal(insert?.chave, "anon-teste")
  assert.equal(patch?.chave, "service-teste")
})

// As chaves que o front envia precisam ser as mesmas das listas da rota; senão a resposta
// é gravada como "" sem erro nenhum.
test("chaves do front de Serviços batem com APC_SERVICOS_FIELDS", () => {
  const pagina = readFileSync(resolve(__dirname, "../app/page.tsx"), "utf8")
  const nomes = new Set([...pagina.matchAll(/\b(?:name|id)="([^"]+)"/g)].map((m) => m[1]))
  nomes.add("canaisAquisicao") // enviado à parte, a partir do estado
  assert.deepEqual(APC_SERVICOS_FIELDS.map(([chave]) => chave).filter((chave) => !nomes.has(chave)), [])
})

test("chaves do front de Contabilidade batem com APC_CONTABILIDADE_FIELDS", () => {
  const pagina = readFileSync(resolve(__dirname, "../app/diagnostico-contabilidade/page.tsx"), "utf8")
  const estado = pagina.split("useState({")[1]?.split("})")[0] ?? ""
  const chaves = [...estado.matchAll(/^\s*([\wÀ-ÿ]+):/gm)].map((m) => m[1])
  const rota = APC_CONTABILIDADE_FIELDS.map(([chave]) => chave)
  assert.deepEqual([...chaves].sort(), [...rota].sort())
})
