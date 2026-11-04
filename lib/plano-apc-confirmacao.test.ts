import assert from "node:assert/strict"
import test, { afterEach, beforeEach } from "node:test"
import { POST as gerarPlano } from "../app/api/interno/plano-apc/[id]/route"
import { buildAnswers, type FormSubmission } from "./form-submissions"
import { APC_SERVICOS_FIELDS, APC_SERVICOS_FIELDS_ANTERIORES } from "./apc-form-fields"
import { textoComAcoes } from "./plano-apc-calendario.fixtures"
import {
  EdicaoFichaInvalidaError,
  FichaBloqueadaError,
  aplicarEdicaoFicha,
  confirmarFicha,
  consolidarAlteracoes,
} from "./plano-apc-confirmacao"
import { montarFichaApc, type FichaApcEnvelope } from "./plano-apc-extract"
import { NOTA_INCONSISTENCIA, avaliarFichaApc, fichaParaRedacao } from "./plano-apc-metrics"
import { campoAlta } from "./plano-apc-parsers"

const AGORA = new Date("2026-11-04T15:00:00.000Z")
const ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
const CAMPOS_DA_EPOCA = [...APC_SERVICOS_FIELDS, ...APC_SERVICOS_FIELDS_ANTERIORES]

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
const ANSWERS = buildAnswers(PAYLOAD_ARTEVAH, CAMPOS_DA_EPOCA)

function fichaArtevah() {
  return montarFichaApc({ formType: "apc_servicos", companyName: "Àrtevah", answers: ANSWERS, origensLLM: [], agora: AGORA })
}

function envelope(): FichaApcEnvelope {
  return { versao: 1, sourceHash: "0".repeat(64), extraidoEm: AGORA.toISOString(), ficha: fichaArtevah(), confirmacao: null }
}

// --- Ficha para redação: nada bloqueia --------------------------------------------------------

test("Àrtevah: faturamento ambíguo segue sem cifra; vendas e clientes continuam confirmados", () => {
  const redacao = fichaParaRedacao(fichaArtevah(), { formType: "apc_servicos" })
  assert.equal(redacao.avaliacaoOriginal.bloqueado, true, "os alertas continuam calculados")
  assert.ok(redacao.avaliacaoOriginal.alertas.some((a) => a.codigo === "ticket_implausivel"))
  // O alerta do ticket nasce do candidato: só o faturamento é suspeito.
  assert.deepEqual(redacao.rebaixados, [])
  assert.equal(redacao.ficha.faturamentoMensal.confianca, "ambigua")
  assert.equal(redacao.ficha.vendasMes.valor, 9)
  assert.equal(redacao.ficha.clientesAtivos.valor, 600)
  assert.equal(redacao.avaliacao.derivados.ticketMedio.valor, null, "sem faturamento confirmado, sem ticket")
})

test("inconsistência entre valores confirmados rebaixa os dois campos para sem cifra", () => {
  const ficha = { ...fichaArtevah(), vendedores: campoAlta("12", 12), colaboradores: campoAlta("10", 10) }
  const redacao = fichaParaRedacao(ficha, { formType: "apc_servicos" })
  assert.deepEqual(redacao.rebaixados.sort(), ["colaboradores", "vendedores"])
  for (const campo of ["vendedores", "colaboradores"] as const) {
    assert.equal(redacao.ficha[campo].confianca, "ambigua")
    assert.equal(redacao.ficha[campo].valor, null)
    assert.equal(redacao.ficha[campo].nota, NOTA_INCONSISTENCIA)
  }
  assert.equal(redacao.avaliacao.derivados.receitaPorVendedor.valor, null)
})

test("ficha sem alerta bloqueante passa intacta", () => {
  const { ficha } = aplicarEdicaoFicha(fichaArtevah(), "faturamentoMensal", 120_000)
  const redacao = fichaParaRedacao(ficha, { formType: "apc_servicos" })
  assert.equal(redacao.avaliacaoOriginal.bloqueado, false)
  assert.equal(redacao.ficha, ficha)
})

// --- Funções puras da confirmação (a lib continua no repositório, fora do fluxo) -------------

test("confirmarFicha: bloqueia com bloqueio aberto e registra 'painel interno' + horário", () => {
  assert.throws(() => confirmarFicha(envelope(), { alteracoes: [], agora: AGORA, contexto: { formType: "apc_servicos" } }), FichaBloqueadaError)
  const { ficha, alteracao } = aplicarEdicaoFicha(fichaArtevah(), "faturamentoMensal", 120_000)
  const { envelope: confirmado } = confirmarFicha({ ...envelope(), ficha }, { alteracoes: [alteracao], agora: AGORA, contexto: { formType: "apc_servicos" } })
  assert.deepEqual(confirmado.confirmacao, { confirmadoEm: AGORA.toISOString(), confirmadoPor: "painel interno", alteracoes: [alteracao] })
})

test("edição valida o valor e preserva o bruto", () => {
  const ficha = fichaArtevah()
  assert.throws(() => aplicarEdicaoFicha(ficha, "conversao", 1.5), EdicaoFichaInvalidaError)
  assert.throws(() => aplicarEdicaoFicha(ficha, "vendedores", 2.5), EdicaoFichaInvalidaError)
  assert.throws(() => aplicarEdicaoFicha(ficha, "colaboradores", -1), EdicaoFichaInvalidaError)
  assert.throws(() => aplicarEdicaoFicha(ficha, "metaCrescimento", { pct: 20 }), EdicaoFichaInvalidaError)
  assert.equal(aplicarEdicaoFicha(ficha, "faturamentoMensal", 120_000).ficha.faturamentoMensal.bruto, "120,00")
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

// --- Geração em um clique, com Supabase e OpenAI simulados ------------------------------------

const SUPABASE = "https://supabase.teste.local"
let logs: { action: string; details: unknown; error: unknown }[] = []
let promptsRedacao: string[] = []
let planoSalvo: string | null = null
let respostaOpenAI: () => Response
const fetchOriginal = globalThis.fetch
const envOriginal = { ...process.env }

function linha(): FormSubmission {
  return {
    id: ID, form_type: "apc_servicos", company_name: "Àrtevah", answers: ANSWERS, read: true, webhook_delivered: true,
    created_at: AGORA.toISOString(), plano_apc_markdown: null, plano_apc_generated_at: null, plano_apc_downloaded_at: null,
    drive_folder_id: null, drive_briefing_file_id: null, drive_briefing_url: null, drive_plano_file_id: null, drive_plano_url: null,
    drive_sync_error: null, drive_synced_at: null, plano_apc_ficha: null,
  }
}

beforeEach(() => {
  logs = []
  promptsRedacao = []
  planoSalvo = null
  respostaOpenAI = () => Response.json({ choices: [{ message: { content: textoComAcoes().replace("Texto.", "A empresa fecha 9 vendas por mês, com meta de 20 e 600 clientes ativos." ) }, finish_reason: "stop" }], usage: { total_tokens: 100 } })
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon"
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-teste"
  process.env.OPENAI_API_KEY = "sk-teste"
  delete process.env.EQUIPE_PLANO_APC
  console.log = () => undefined
  console.error = () => undefined
  globalThis.fetch = (async (entrada: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(entrada)
    const metodo = (init?.method ?? "GET").toUpperCase()
    const corpo = typeof init?.body === "string" ? JSON.parse(init.body) : null
    if (url.startsWith("https://api.openai.com")) {
      promptsRedacao.push(corpo.messages[1].content)
      return respostaOpenAI()
    }
    if (url.startsWith(`${SUPABASE}/rest/v1/form_submissions`)) {
      if (metodo === "GET") return Response.json([linha()])
      if (metodo === "PATCH") {
        if (corpo?.plano_apc_markdown) planoSalvo = corpo.plano_apc_markdown
        return new Response(null, { status: 204 })
      }
    }
    if (url.startsWith(`${SUPABASE}/rest/v1/activity_logs`)) {
      logs.push({ action: corpo.action, details: corpo.details, error: corpo.error })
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
const gerar = () => gerarPlano(new Request("http://localhost", { method: "POST", body: "{}" }), ctx)

test("um clique: Àrtevah (antes bloqueada) gera e publica, sem tela e sem env", async () => {
  const resposta = await gerar()
  assert.equal(resposta.status, 200, await resposta.clone().text())
  assert.ok(planoSalvo, "o plano foi publicado")
  assert.match(planoSalvo!, /### 8\.2\. Cronograma/)

  // O faturamento ambíguo não chega ao prompt: nem cifra, nem bruto, nem candidato.
  assert.equal(promptsRedacao.length, 1)
  assert.doesNotMatch(promptsRedacao[0], /120,00|R\$ 120/)
  assert.match(promptsRedacao[0], /"semCifra"[\s\S]*"faturamentoMensal"/)
})

test("um clique: alertas da Entrega 2 são registrados no activity_log, sem bloquear", async () => {
  await gerar()
  const log = logs.find((l) => l.action === "Plano APC: alertas da ficha")
  const alertas = (log?.details as { alertas: { codigo: string; bloqueante: boolean }[] }).alertas
  assert.ok(alertas.some((a) => a.codigo === "ticket_implausivel" && a.bloqueante))
  assert.ok(alertas.some((a) => a.codigo === "critico_faturamentoMensal"))
  assert.ok(logs.some((l) => l.action === "Plano APC: geração concluída"))
})

test("um clique: OpenAI sem crédito devolve erro e registra, sem publicar", async () => {
  respostaOpenAI = () => Response.json({ error: { message: "You have no credits remaining." } }, { status: 429 })
  const resposta = await gerar()
  assert.equal(resposta.status, 500)
  assert.equal(planoSalvo, null)
  assert.ok(logs.some((l) => l.action === "Plano APC: erro na geração" && /no credits/.test(String(l.error))))
})
