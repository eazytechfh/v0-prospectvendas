// Diagnóstico da extração da ficha APC contra briefings reais. Fora do build e SEM ESCRITA:
// não chama getOrCreateFichaApc (que persiste) e recusa qualquer requisição ao Supabase
// que não seja GET.
//
// Uso:
//   npx tsx scripts/plano-apc-dry-run.ts [--fonte=banco|csv-legado|arquivo:<rows.json>]
//                                       [--cenario=ambos|catalogo|gpt] [--json=<saida.json>]
//                                       [--detalhe=0|1]
//
// --fonte=banco (padrão): lê form_submissions via REST com as variáveis de .env.local
//   (NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY ou NEXT_PUBLIC_SUPABASE_ANON_KEY).
// --fonte=arquivo:<rows.json>: um export JSON da tabela (array de linhas).
// --fonte=csv-legado: reconstrói os briefings do CSV do import legado, como o import gravou.
// Cenário "gpt" exige OPENAI_API_KEY; sem ela, o cenário é pulado e o relatório diz isso.

import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { loadEnvFile } from "node:process"
import { resolve } from "node:path"
import { parse } from "csv-parse/sync"
import type { FormAnswer, FormSubmission } from "../lib/form-submissions"
import { generateStructuredWithOpenAI } from "../lib/openai"
import {
  CAMPOS_CRITICOS,
  CAMPOS_FICHA_APC,
  isPlanoApcFormType,
  montarFichaApc,
  montarItensBriefing,
  montarPedidoOrigens,
  planejarExtracao,
  validarOrigensApc,
  type Campo,
  type CampoFichaApc,
  type FichaApc,
  type OrigemRejeitada,
  type OrigemValidada,
  type PlanoApcFormType,
} from "../lib/plano-apc-extract"
import { normalizarTexto } from "../lib/plano-apc-parsers"

// ---------------------------------------------------------------------------
// Argumentos e ambiente
// ---------------------------------------------------------------------------

function argumento(nome: string, padrao: string) {
  const prefixo = `--${nome}=`
  return process.argv.find((arg) => arg.startsWith(prefixo))?.slice(prefixo.length) ?? padrao
}

const FONTE = argumento("fonte", "banco")
const CENARIO = argumento("cenario", "ambos")
const SAIDA_JSON = argumento("json", "")
const DETALHE = argumento("detalhe", "1") !== "0"

const envLocal = resolve(process.cwd(), ".env.local")
if (existsSync(envLocal) && statSync(envLocal).size > 0) loadEnvFile(envLocal)

// Trava de segurança: nada de POST/PATCH/DELETE no Supabase durante o diagnóstico.
const fetchOriginal = globalThis.fetch
globalThis.fetch = (async (entrada: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const url = String(entrada instanceof Request ? entrada.url : entrada)
  const metodo = (init?.method ?? (entrada instanceof Request ? entrada.method : "GET")).toUpperCase()
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (supabase && url.startsWith(supabase.replace(/\/$/, "")) && metodo !== "GET") {
    throw new Error(`dry-run: requisição ${metodo} ao Supabase bloqueada (${url}).`)
  }
  return fetchOriginal(entrada, init)
}) as typeof fetch

// ---------------------------------------------------------------------------
// Fontes de briefings
// ---------------------------------------------------------------------------

type Briefing = Pick<FormSubmission, "id" | "form_type" | "company_name" | "answers" | "created_at">

function supabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "")
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !chave) {
    throw new Error("Defina NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (ou NEXT_PUBLIC_SUPABASE_ANON_KEY) em .env.local.")
  }
  return { url, headers: { apikey: chave, Authorization: `Bearer ${chave}` } }
}

async function lerDoBanco(): Promise<Briefing[]> {
  const { url, headers } = supabaseConfig()
  const query = new URLSearchParams({
    select: "id,form_type,company_name,answers,created_at",
    form_type: "in.(apc_servicos,apc_contabilidade)",
    order: "created_at.asc",
  })
  const resposta = await fetch(`${url}/rest/v1/form_submissions?${query}`, { headers })
  if (!resposta.ok) throw new Error(`Supabase respondeu ${resposta.status}: ${await resposta.text()}`)
  return (await resposta.json()) as Briefing[]
}

/** Confere se a coluna da migration 20261104120000 existe no banco apontado. */
async function colunaFichaExiste(): Promise<string> {
  const { url, headers } = supabaseConfig()
  const resposta = await fetch(`${url}/rest/v1/form_submissions?select=id,plano_apc_ficha&limit=1`, { headers })
  if (resposta.ok) return "sim"
  const corpo = await resposta.text()
  return /plano_apc_ficha/.test(corpo) ? `NÃO (${resposta.status}: coluna inexistente)` : `indeterminado (${resposta.status})`
}

function lerDeArquivo(caminho: string): Briefing[] {
  const linhas = JSON.parse(readFileSync(resolve(process.cwd(), caminho), "utf8")) as Briefing[]
  return linhas.filter((linha) => isPlanoApcFormType(linha.form_type))
}

// Mesma montagem de scripts/legacy-import/import-apc-servicos.ts (que roda ao ser importado).
function lerCsvLegado(): Briefing[] {
  const csv = readFileSync(resolve(process.cwd(), "scripts/legacy-import/apc-servicos-legado.csv"), "utf8")
  const linhas = parse(csv, { bom: true, columns: true, skip_empty_lines: true, trim: false }) as Record<string, string>[]
  const metadados = [
    "Nome do Contato principal (Cliente)", "Nome Contato", "Telefone", "CNPJ", "Website", "Redes Sociais",
    "Segmento", "Faturamento", "Atendentes", "Funcionários Comercial", "Clientes", "Endereço da Empresa",
  ]
  const cabecalhos = Object.keys(linhas[0] ?? {})
  const primeira = cabecalhos.indexOf("Quais os principais marcos que moldaram a história da sua empresa? Quais desafios ou conquistas foram mais marcantes?")
  const ultima = cabecalhos.indexOf("Qual o impacto direto ou indireto desses gargalos e frustrações nos resultados da empresa?")
  const abertas = cabecalhos.slice(primeira, ultima + 1)
  const starchyVistos = new Set<string>()

  return linhas
    .filter((linha) => {
      const starchy = linha["Nome Empresa (Razão Social)"].trim().toLocaleLowerCase("pt-BR") === "starchy"
      if (!starchy || linha.Data.trim() !== "25/06/2026") return true
      if (starchyVistos.has(linha.Data.trim())) return false
      starchyVistos.add(linha.Data.trim())
      return true
    })
    .map((linha, indice) => {
      const answers: FormAnswer[] = [{ question: "Observação", answer: "⚠️ Dados migrados do formulário antigo, estrutura de perguntas anterior à atualização" }]
      for (const pergunta of [...metadados, ...abertas]) {
        const resposta = linha[pergunta]?.trim()
        if (resposta) answers.push({ question: pergunta, answer: resposta })
      }
      const [dia, mes, ano] = linha.Data.trim().split("/")
      return {
        id: `csv-${indice + 1}`,
        form_type: "apc_servicos" as const,
        company_name: linha["Nome Empresa (Razão Social)"].trim(),
        answers,
        created_at: `${ano}-${mes}-${dia}T00:00:00.000Z`,
      }
    })
}

// ---------------------------------------------------------------------------
// Extração em dry-run
// ---------------------------------------------------------------------------

type Origem = "catálogo" | "gpt" | "—"

type ResultadoCampo = {
  campo: CampoFichaApc
  existeNoFormulario: boolean
  origem: Origem
} & Campo<unknown>

type ConsumoGpt = {
  chamadas: number
  promptTokens: number | null
  completionTokens: number | null
  totalTokens: number | null
  latenciaMs: number
  camposPedidos: CampoFichaApc[]
  rejeitadas: OrigemRejeitada[]
  erro: string | null
}

type ResultadoBriefing = {
  id: string
  formType: PlanoApcFormType
  grupo: string
  empresa: string
  createdAt: string
  campos: ResultadoCampo[]
  bloqueado: { ambiguos: CampoFichaApc[]; ausentes: CampoFichaApc[] }
  gpt: ConsumoGpt | null
}

function grupoDe(briefing: Briefing) {
  const novo = briefing.answers?.some((resposta) => typeof resposta.key === "string" && resposta.key.length > 0)
  if (briefing.form_type === "apc_contabilidade") return novo ? "apc_contabilidade" : "apc_contabilidade (sem key)"
  return novo ? "apc_servicos (form atual)" : briefing.answers?.some((r) => r.question === "Observação") ? "apc_servicos (legado CSV)" : "apc_servicos (sem key)"
}

/** Chama a OpenAI pelo mesmo helper da produção, capturando usage detalhado e latência. */
async function pedirOrigens(pedido: ReturnType<typeof montarPedidoOrigens>) {
  let usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } = {}
  const fetchComUsage: typeof fetch = async (entrada, init) => {
    const resposta = await fetch(entrada, init)
    const copia = resposta.clone()
    usage = ((await copia.json().catch(() => ({}))) as { usage?: typeof usage }).usage ?? {}
    return resposta
  }
  const inicio = performance.now()
  const { data } = await generateStructuredWithOpenAI(pedido, fetchComUsage)
  return { data, usage, latenciaMs: Math.round(performance.now() - inicio) }
}

async function extrairDryRun(briefing: Briefing, comGpt: boolean, agora: Date): Promise<ResultadoBriefing> {
  if (!isPlanoApcFormType(briefing.form_type)) throw new Error(`form_type inesperado: ${briefing.form_type}`)
  const formType = briefing.form_type
  const answers = briefing.answers ?? []
  const { existentes, resolvidosPeloCatalogo, pendentes } = planejarExtracao(formType, answers)

  let aceitas: OrigemValidada[] = []
  let gpt: ConsumoGpt | null = null

  if (comGpt && pendentes.length > 0) {
    const itens = montarItensBriefing(answers)
    gpt = { chamadas: 1, promptTokens: null, completionTokens: null, totalTokens: null, latenciaMs: 0, camposPedidos: [...pendentes], rejeitadas: [], erro: null }
    try {
      const { data, usage, latenciaMs } = await pedirOrigens(montarPedidoOrigens(itens, pendentes))
      gpt.latenciaMs = latenciaMs
      gpt.promptTokens = usage.prompt_tokens ?? null
      gpt.completionTokens = usage.completion_tokens ?? null
      gpt.totalTokens = usage.total_tokens ?? null
      const validadas = validarOrigensApc(data, { camposPermitidos: pendentes, itens })
      aceitas = validadas.aceitas
      gpt.rejeitadas = validadas.rejeitadas
    } catch (erro) {
      gpt.erro = erro instanceof Error ? erro.message : String(erro)
    }
  } else if (comGpt) {
    gpt = { chamadas: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, latenciaMs: 0, camposPedidos: [], rejeitadas: [], erro: null }
  }

  const ficha = montarFichaApc({ formType, companyName: briefing.company_name, answers, origensLLM: aceitas, agora })
  const viaGpt = new Set(aceitas.map((origem) => origem.campo))

  const campos: ResultadoCampo[] = CAMPOS_FICHA_APC.map((campo) => {
    const valor = (ficha as FichaApc)[campo] as Campo<unknown>
    const origem: Origem = resolvidosPeloCatalogo.has(campo) ? "catálogo" : viaGpt.has(campo) ? "gpt" : "—"
    return { campo, existeNoFormulario: existentes.has(campo), origem, ...valor }
  })

  const criticos = (CAMPOS_CRITICOS[formType] as CampoFichaApc[]).filter((campo) => existentes.has(campo))
  const porNome = new Map(campos.map((campo) => [campo.campo, campo]))
  const bloqueado = {
    ambiguos: criticos.filter((campo) => porNome.get(campo)?.confianca === "ambigua"),
    ausentes: criticos.filter((campo) => porNome.get(campo)?.confianca === "ausente"),
  }

  return {
    id: briefing.id,
    formType,
    grupo: grupoDe(briefing),
    empresa: ficha.empresa.nomeFantasia || briefing.company_name || "(sem nome)",
    createdAt: briefing.created_at,
    campos,
    bloqueado,
    gpt,
  }
}

// ---------------------------------------------------------------------------
// Relatório
// ---------------------------------------------------------------------------

function curto(valor: unknown, limite = 70) {
  const texto = valor === null || valor === undefined ? "∅" : typeof valor === "string" ? valor : JSON.stringify(valor)
  const umaLinha = texto.replace(/\s+/g, " ").trim()
  return umaLinha.length > limite ? `${umaLinha.slice(0, limite - 1)}…` : umaLinha || '""'
}

function imprimirBriefing(resultado: ResultadoBriefing) {
  const bloqueio = resultado.bloqueado.ambiguos.length > 0 ? `BLOQUEADO (ambíguo: ${resultado.bloqueado.ambiguos.join(", ")})` : "liberado"
  const faltando = resultado.bloqueado.ausentes.length > 0 ? ` | crítico ausente: ${resultado.bloqueado.ausentes.join(", ")}` : ""
  console.log(`\n### ${resultado.empresa}  [${resultado.grupo}]  ${resultado.createdAt.slice(0, 10)}  id=${resultado.id}`)
  console.log(`    ${bloqueio}${faltando}`)
  if (resultado.gpt) {
    const g = resultado.gpt
    console.log(
      `    gpt: ${g.chamadas} chamada(s), tokens ${g.promptTokens ?? "?"} in + ${g.completionTokens ?? "?"} out = ${g.totalTokens ?? "?"}, ${g.latenciaMs} ms`
      + (g.rejeitadas.length ? `, ${g.rejeitadas.length} origem(ns) rejeitada(s): ${g.rejeitadas.map((r) => `${r.origem.campo}:${r.motivo}`).join(", ")}` : "")
      + (g.erro ? `, ERRO: ${g.erro}` : ""),
    )
  }
  for (const campo of resultado.campos) {
    if (!campo.existeNoFormulario) continue
    console.log(
      `    ${campo.campo.padEnd(18)} ${campo.confianca.padEnd(7)} ${campo.origem.padEnd(8)} valor=${curto(campo.valor, 30)} cand=${curto(campo.valorCandidato, 30)} bruto=${curto(campo.bruto, 60)}`
      + (campo.nota ? `\n${" ".repeat(42)}nota: ${curto(campo.nota, 120)}` : ""),
    )
  }
}

type Resumo = {
  grupo: string
  briefings: number
  alta: number
  ambigua: number
  ausente: number
  bloqueadosAmbiguo: number
  bloqueadosAmbiguoOuAusente: number
  chamadasGpt: number
  tokens: number
  latenciaMs: number
}

function resumir(resultados: ResultadoBriefing[]): Resumo[] {
  const grupos = new Map<string, ResultadoBriefing[]>()
  for (const resultado of resultados) grupos.set(resultado.grupo, [...(grupos.get(resultado.grupo) ?? []), resultado])
  grupos.set("TOTAL", resultados)

  return [...grupos].map(([grupo, lista]) => {
    const campos = lista.flatMap((r) => r.campos.filter((c) => c.existeNoFormulario))
    const conta = (confianca: string) => campos.filter((c) => c.confianca === confianca).length
    return {
      grupo,
      briefings: lista.length,
      alta: conta("alta"),
      ambigua: conta("ambigua"),
      ausente: conta("ausente"),
      bloqueadosAmbiguo: lista.filter((r) => r.bloqueado.ambiguos.length > 0).length,
      bloqueadosAmbiguoOuAusente: lista.filter((r) => r.bloqueado.ambiguos.length + r.bloqueado.ausentes.length > 0).length,
      chamadasGpt: lista.reduce((soma, r) => soma + (r.gpt?.chamadas ?? 0), 0),
      tokens: lista.reduce((soma, r) => soma + (r.gpt?.totalTokens ?? 0), 0),
      latenciaMs: lista.reduce((soma, r) => soma + (r.gpt?.latenciaMs ?? 0), 0),
    }
  })
}

function imprimirResumo(titulo: string, resumos: Resumo[], comGpt: boolean) {
  const pct = (parte: number, total: number) => (total ? `${((100 * parte) / total).toFixed(0)}%` : "-").padStart(5)
  console.log(`\n=== RESUMO: ${titulo} ===`)
  console.log("grupo                         n   alta  ambíg  ausen  bloq(ambíg)  bloq(+ausente)" + (comGpt ? "  chamadas  tokens/brief  ms/brief" : ""))
  for (const r of resumos) {
    const total = r.alta + r.ambigua + r.ausente
    const comChamada = Math.max(r.chamadasGpt, 1)
    console.log(
      `${r.grupo.padEnd(28)} ${String(r.briefings).padStart(3)}  ${pct(r.alta, total)}  ${pct(r.ambigua, total)}  ${pct(r.ausente, total)}  `
      + `${`${r.bloqueadosAmbiguo}/${r.briefings}`.padStart(11)}  ${`${r.bloqueadosAmbiguoOuAusente}/${r.briefings}`.padStart(14)}`
      + (comGpt ? `  ${String(r.chamadasGpt).padStart(8)}  ${String(Math.round(r.tokens / comChamada)).padStart(12)}  ${String(Math.round(r.latenciaMs / comChamada)).padStart(8)}` : ""),
    )
  }
  console.log("% sobre os campos que existem no formulário do form_type. bloq(ambíg) = algum campo de CAMPOS_CRITICOS ambíguo;")
  console.log("bloq(+ausente) também conta crítico ausente. tokens/ms são médias por briefing que chamou a OpenAI.")
}

const CASOS_CONHECIDOS = ["artevah", "blumen"]

function imprimirCasosConhecidos(resultados: ResultadoBriefing[]) {
  console.log("\n--- Casos conhecidos ---")
  for (const caso of CASOS_CONHECIDOS) {
    const achados = resultados.filter((r) => normalizarTexto(r.empresa).includes(caso))
    if (achados.length === 0) console.log(`${caso}: NÃO ENCONTRADO nesta fonte`)
    for (const r of achados) {
      const fat = r.campos.find((c) => c.campo === "faturamentoMensal")!
      console.log(`${r.empresa} [${r.grupo}]: faturamento bruto=${curto(fat.bruto)} → ${fat.confianca}, valor=${curto(fat.valor)}, cand=${curto(fat.valorCandidato)} | ${fat.nota ?? ""}`)
    }
  }
}

// ---------------------------------------------------------------------------

async function main() {
  const briefings = FONTE === "banco" ? await lerDoBanco() : FONTE === "csv-legado" ? lerCsvLegado() : FONTE.startsWith("arquivo:") ? lerDeArquivo(FONTE.slice(8)) : null
  if (!briefings) throw new Error(`Fonte desconhecida: ${FONTE}`)

  console.log(`Fonte: ${FONTE} | briefings APC: ${briefings.length} | modo: DRY-RUN (sem escrita)`)
  if (FONTE === "banco") console.log(`Coluna plano_apc_ficha neste banco: ${await colunaFichaExiste()}`)

  const agora = new Date()
  const cenarios: { nome: string; comGpt: boolean }[] = []
  if (CENARIO !== "gpt") cenarios.push({ nome: "(a) só catálogo, sem OpenAI", comGpt: false })
  if (CENARIO !== "catalogo") {
    if (process.env.OPENAI_API_KEY) cenarios.push({ nome: "(b) catálogo + GPT", comGpt: true })
    else console.log("\n(b) catálogo + GPT: PULADO, OPENAI_API_KEY não definida.")
  }

  const saida: Record<string, unknown> = { fonte: FONTE, geradoEm: agora.toISOString() }
  for (const cenario of cenarios) {
    const resultados: ResultadoBriefing[] = []
    for (const briefing of briefings) resultados.push(await extrairDryRun(briefing, cenario.comGpt, agora))

    console.log(`\n\n================ CENÁRIO ${cenario.nome} ================`)
    if (DETALHE) resultados.forEach(imprimirBriefing)
    imprimirCasosConhecidos(resultados)
    const resumos = resumir(resultados)
    imprimirResumo(cenario.nome, resumos, cenario.comGpt)
    saida[cenario.comGpt ? "gpt" : "catalogo"] = { resumos, resultados }
  }

  if (SAIDA_JSON) {
    writeFileSync(resolve(process.cwd(), SAIDA_JSON), JSON.stringify(saida, null, 2))
    console.log(`\nJSON completo em ${SAIDA_JSON}`)
  }
}

main().catch((erro) => {
  console.error("Dry-run falhou:", erro instanceof Error ? erro.message : erro)
  process.exitCode = 1
})
