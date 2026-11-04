import assert from "node:assert/strict"
import test, { afterEach, beforeEach } from "node:test"
import { GET, PATCH, POST } from "../app/api/interno/plano-apc/[id]/ficha/route"
import { POST as gerarPlano } from "../app/api/interno/plano-apc/[id]/route"
import { buildAnswers, type FormSubmission } from "./form-submissions"
import { APC_SERVICOS_FIELDS , APC_SERVICOS_FIELDS_ANTERIORES, APC_CONTABILIDADE_FIELDS_ANTERIORES } from "./apc-form-fields"
import {
  EdicaoFichaInvalidaError,
  FichaBloqueadaError,
  aplicarEdicaoFicha,
  confirmarFicha,
  consolidarAlteracoes,
  CONFIRMADO_POR_PAINEL,
} from "./plano-apc-confirmacao"
import { montarFichaApc, type FichaApcEnvelope } from "./plano-apc-extract"
import { avaliarFichaApc } from "./plano-apc-metrics"

const AGORA = new Date("2026-11-04T15:00:00.000Z")
const ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"

// Briefing da Àrtevah com os brutos reais do banco.
const PAYLOAD_ARTEVAH: Record<string, unknown> = {
  nomeFantasia: "Àrtevah Beleza Transcedental",
  faturamentoMensal: "120,00",
  novasVendasMensais: "FECHAMOS EM 9 POR MESM META CHEGAR A 20 POR MES6",
  clientesAtivos: "600",
  totalColaboradores: "6",
  equipeVendaAtiva: "3",
  taxaConversao: "20%",
  canaisAquisicao: ["Indicação"],
}
const ANSWERS = buildAnswers(PAYLOAD_ARTEVAH, [...APC_SERVICOS_FIELDS, ...APC_SERVICOS_FIELDS_ANTERIORES])

function envelope(): FichaApcEnvelope {
  return {
    versao: 1,
    sourceHash: "0".repeat(64),
    extraidoEm: AGORA.toISOString(),
    ficha: montarFichaApc({ formType: "apc_servicos", companyName: "Àrtevah", answers: ANSWERS, origensLLM: [], agora: AGORA }),
    confirmacao: null,
  }
}

test("Àrtevah bloqueia até o faturamento ser corrigido; depois confirma", () => {
  const inicial = envelope()
  assert.equal(avaliarFichaApc(inicial.ficha, { formType: "apc_servicos" }).bloqueado, true)
  assert.throws(
    () => confirmarFicha(inicial, { alteracoes: [], agora: AGORA, contexto: { formType: "apc_servicos" } }),
    FichaBloqueadaError,
  )

  const { ficha, alteracao } = aplicarEdicaoFicha(inicial.ficha, "faturamentoMensal", 120_000)
  assert.deepEqual(alteracao, { campo: "faturamentoMensal", de: 120, para: 120_000 })
  assert.equal(ficha.faturamentoMensal.confianca, "alta")
  assert.equal(ficha.faturamentoMensal.bruto, "120,00", "o bruto do briefing é preservado")

  const confirmado = confirmarFicha(
    { ...inicial, ficha },
    { alteracoes: [alteracao], agora: AGORA, contexto: { formType: "apc_servicos" } },
  )
  assert.deepEqual(confirmado.envelope.confirmacao, { confirmadoEm: AGORA.toISOString(), confirmadoPor: "painel interno", alteracoes: [alteracao] })
  assert.equal(confirmado.avaliacao.derivados.ticketMedio.valor, 13_333.33)
})

test("confirmação não depende de env nem de nome: sempre 'painel interno' + horário", () => {
  const anterior = process.env.EQUIPE_PLANO_APC
  delete process.env.EQUIPE_PLANO_APC
  const { ficha } = aplicarEdicaoFicha(envelope().ficha, "faturamentoMensal", 120_000)
  const { envelope: confirmado } = confirmarFicha({ ...envelope(), ficha }, { alteracoes: [], agora: AGORA, contexto: { formType: "apc_servicos" } })
  assert.equal(confirmado.confirmacao?.confirmadoPor, CONFIRMADO_POR_PAINEL)
  assert.equal(confirmado.confirmacao?.confirmadoEm, AGORA.toISOString())
  if (anterior !== undefined) process.env.EQUIPE_PLANO_APC = anterior
})

test("edição valida o valor", () => {
  const ficha = envelope().ficha
  assert.throws(() => aplicarEdicaoFicha(ficha, "conversao", 1.5), EdicaoFichaInvalidaError)
  assert.throws(() => aplicarEdicaoFicha(ficha, "vendedores", 2.5), EdicaoFichaInvalidaError)
  assert.throws(() => aplicarEdicaoFicha(ficha, "colaboradores", -1), EdicaoFichaInvalidaError)
  assert.throws(() => aplicarEdicaoFicha(ficha, "metaCrescimento", { pct: 20 }), EdicaoFichaInvalidaError)
  assert.equal(aplicarEdicaoFicha(ficha, "faturamentoMensal", null).ficha.faturamentoMensal.confianca, "ausente")
})

test("alterações do mesmo campo são consolidadas; ida e volta some", () => {
  assert.deepEqual(
    consolidarAlteracoes([
      { campo: "faturamentoMensal", de: 120, para: 120_000 },
      { campo: "faturamentoMensal", de: 120_000, para: 12_000 },
      { campo: "vendedores", de: 3, para: 4 },
      { campo: "vendedores", de: 4, para: 3 },
    ]),
    [{ campo: "faturamentoMensal", de: 120, para: 12_000 }],
  )
})

// --- Rotas da ficha, com Supabase e OpenAI simulados ----------------------------------------

const SUPABASE = "https://supabase.teste.local"
let gravado: FichaApcEnvelope | null = null
let logs: { action: string; details: unknown }[] = []
let chamadasOpenAI = 0
let respostas = ANSWERS
const fetchOriginal = globalThis.fetch
const envOriginal = { ...process.env }

function linha(): FormSubmission {
  return {
    id: ID, form_type: "apc_servicos", company_name: "Àrtevah", answers: respostas, read: true, webhook_delivered: true,
    created_at: AGORA.toISOString(), plano_apc_markdown: null, plano_apc_generated_at: null, plano_apc_downloaded_at: null,
    drive_folder_id: null, drive_briefing_file_id: null, drive_briefing_url: null, drive_plano_file_id: null, drive_plano_url: null,
    drive_sync_error: null, drive_synced_at: null, plano_apc_ficha: gravado,
  }
}

beforeEach(() => {
  gravado = null
  logs = []
  chamadasOpenAI = 0
  respostas = ANSWERS
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon"
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-teste"
  process.env.OPENAI_API_KEY = "sk-teste"
  delete process.env.EQUIPE_PLANO_APC // a tela não pode depender dela
  console.log = () => undefined
  console.error = () => undefined
  globalThis.fetch = (async (entrada: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(entrada)
    const metodo = (init?.method ?? "GET").toUpperCase()
    const corpo = typeof init?.body === "string" ? JSON.parse(init.body) : null
    if (url.startsWith("https://api.openai.com")) {
      chamadasOpenAI += 1
      return Response.json({ error: { message: "You have no credits remaining." } }, { status: 429 })
    }
    if (url.startsWith(`${SUPABASE}/rest/v1/form_submissions`)) {
      if (metodo === "GET") return Response.json([linha()])
      if (metodo === "PATCH") {
        if (corpo?.plano_apc_ficha) gravado = corpo.plano_apc_ficha
        return new Response(null, { status: 204 })
      }
    }
    if (url.startsWith(`${SUPABASE}/rest/v1/activity_logs`)) {
      logs.push({ action: corpo.action, details: corpo.details })
      return new Response(null, { status: 201 })
    }
    throw new Error(`fetch inesperado: ${metodo} ${url}`)
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = fetchOriginal
  process.env = { ...envOriginal }
})

const ctx = { params: Promise.resolve({ id: ID }) }
const req = (metodo: string, corpo?: unknown) =>
  new Request(`http://localhost/api/plano-apc/${ID}/ficha`, { method: metodo, headers: { "Content-Type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined })

test("rotas: briefing legado com OpenAI sem crédito abre só com o catálogo e não grava", async () => {
  respostas = [
    { question: "Observação", answer: "Dados migrados" },
    { question: "Faturamento", answer: "R$ 900.000,00" },
    { question: "Vocês utilizam sistema de CRM?", answer: "Não" },
  ]
  const aberta = await GET(req("GET"), ctx)
  assert.equal(aberta.status, 200)
  const corpo = (await aberta.json()) as { persistida: boolean; aviso: string; legado: boolean; avaliacao: { bloqueado: boolean } }
  assert.ok(chamadasOpenAI > 0)
  assert.equal(corpo.persistida, false)
  assert.match(corpo.aviso, /no credits remaining/)
  assert.equal(corpo.legado, true)
  assert.equal(corpo.avaliacao.bloqueado, false, "legado ambíguo é qualitativo, não bloqueia")
  assert.equal(gravado, null, "não grava ficha lida só pelo catálogo")
})

test("rotas: Àrtevah bloqueia, editar grava e desbloqueia, confirmar libera a geração", async () => {
  const aberta = await GET(req("GET"), ctx)
  assert.equal(aberta.status, 200)
  const corpo = (await aberta.json()) as { persistida: boolean; avaliacao: { bloqueado: boolean }; equipe?: unknown }
  assert.equal(chamadasOpenAI, 0, "formulário atual: o catálogo resolve tudo")
  assert.equal(corpo.persistida, true)
  assert.equal(corpo.avaliacao.bloqueado, true)
  assert.equal(corpo.equipe, undefined, "não há mais lista de equipe")

  // A geração recusa sem confirmação.
  const semConfirmar = await gerarPlano(new Request("http://localhost", { method: "POST", body: "{}" }), ctx)
  assert.equal(semConfirmar.status, 409)

  // Confirmar com bloqueio aberto é recusado.
  const bloqueada = await POST(req("POST", { alteracoes: [] }), ctx)
  assert.equal(bloqueada.status, 409)

  const editada = await PATCH(req("PATCH", { campo: "faturamentoMensal", valor: 120_000 }), ctx)
  assert.equal(editada.status, 200)
  const { alteracao, avaliacao } = (await editada.json()) as { alteracao: unknown; avaliacao: { bloqueado: boolean } }
  assert.equal(avaliacao.bloqueado, false, JSON.stringify(avaliacao))
  assert.equal(gravado?.ficha.faturamentoMensal.valor, 120_000)
  assert.ok(logs.some((l) => l.action === "Plano APC: campo da ficha editado"))

  // Um "confirmadoPor" vindo do cliente é ignorado: não há como verificá-lo sem autenticação.
  const confirmada = await POST(req("POST", { confirmadoPor: "Qualquer nome", alteracoes: [alteracao] }), ctx)
  assert.equal(confirmada.status, 200)
  assert.equal(gravado?.confirmacao?.confirmadoPor, "painel interno")
  assert.ok(gravado?.confirmacao?.confirmadoEm)
  assert.deepEqual(gravado?.confirmacao?.alteracoes, [alteracao])
  const logConfirmacao = logs.find((l) => l.action === "Plano APC: ficha confirmada")
  assert.equal((logConfirmacao?.details as { confirmadoPor: string }).confirmadoPor, "painel interno")

  // Editar depois de confirmar desfaz a confirmação.
  await PATCH(req("PATCH", { campo: "vendedores", valor: 2 }), ctx)
  assert.equal(gravado?.confirmacao, null)
})

test("rotas: campo não editável dá 400", async () => {
  assert.equal((await PATCH(req("PATCH", { campo: "icp", valor: 1 }), ctx)).status, 400)
})
