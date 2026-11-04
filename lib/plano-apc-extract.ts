// Entrega 1: extração e normalização da ficha APC.
//
// Fluxo: hash do briefing → reutiliza a ficha persistida se versão e hash batem →
// catálogo (chave/pergunta) resolve o que for possível → o LLM aponta apenas a ORIGEM
// (campo, trecho verbatim, pergunta verbatim) dos campos restantes → o código confere a
// origem contra o briefing → parsers determinísticos produzem valor/candidato/confiança/nota →
// envelope validado e persistido.

import { createHash } from "node:crypto"
import { savePlanoApcFicha, type FormAnswer, type FormSubmission } from "./form-submissions"
import { generateStructuredWithOpenAI } from "./openai"
import { camposDoSlot, camposExistentesNoFormulario, resolverRespostas, type RespostaResolvida, type SlotCatalogo } from "./plano-apc-catalog"
import {
  brutoDaResposta,
  campoAmbiguo,
  campoAusente,
  normalizarTexto,
  parseCanais,
  parseCicloDias,
  parseConversao,
  parseCrm,
  parseDissertativo,
  parseFaturamento,
  parseInteiro,
  parseMetaCrescimento,
  parseVendasEMeta,
  respostaAusente,
  type RespostaBruta,
} from "./plano-apc-parsers"
import { formatAnswer } from "./plano-apc-prompt"
import {
  CAMPOS_DISSERTATIVOS_APC,
  CAMPOS_FICHA_APC,
  FICHA_APC_VERSAO,
  isPlanoApcFormType,
  type Campo,
  type CampoFichaApc,
  type FichaApc,
  type FichaApcEnvelope,
  type MetaCrescimentoApc,
  type OrigemCampoApc,
  type PlanoApcFormType,
} from "./plano-apc-types"

export * from "./plano-apc-types"

const ROTULO_FORMULARIO: Record<PlanoApcFormType, string> = {
  apc_servicos: "APC Serviços",
  apc_contabilidade: "APC Contabilidade",
}

// ---------------------------------------------------------------------------
// Data vigente (America/Sao_Paulo), nunca vinda do LLM
// ---------------------------------------------------------------------------

export const FUSO_PLANO_APC = "America/Sao_Paulo"

export function dataVigente(agora: Date): { anoVigente: number; mesVigente: number } {
  const partes = new Intl.DateTimeFormat("en-US", { timeZone: FUSO_PLANO_APC, year: "numeric", month: "numeric" }).formatToParts(agora)
  const ano = Number(partes.find((parte) => parte.type === "year")?.value)
  const mes = Number(partes.find((parte) => parte.type === "month")?.value)
  if (!Number.isInteger(ano) || !Number.isInteger(mes)) throw new Error("Não foi possível calcular a data vigente.")
  return { anoVigente: ano, mesVigente: mes }
}

// ---------------------------------------------------------------------------
// Hash canônico da origem
// ---------------------------------------------------------------------------

export function serializacaoCanonica(valor: unknown): string {
  if (valor === undefined) return "null"
  if (valor === null || typeof valor !== "object") return JSON.stringify(valor)
  if (Array.isArray(valor)) return `[${valor.map(serializacaoCanonica).join(",")}]`
  const objeto = valor as Record<string, unknown>
  const chaves = Object.keys(objeto).filter((chave) => objeto[chave] !== undefined).sort()
  return `{${chaves.map((chave) => `${JSON.stringify(chave)}:${serializacaoCanonica(objeto[chave])}`).join(",")}}`
}

export function calcularSourceHash(submission: Pick<FormSubmission, "form_type" | "company_name" | "answers">) {
  const origem = {
    form_type: submission.form_type,
    company_name: submission.company_name ?? null,
    answers: submission.answers ?? [],
  }
  return createHash("sha256").update(serializacaoCanonica(origem)).digest("hex")
}

// ---------------------------------------------------------------------------
// Briefing achatado (mesmo formato P:/R: do prompt de redação)
// ---------------------------------------------------------------------------

export type ItemBriefing = {
  pergunta: string
  resposta: RespostaBruta
  /** Resposta como aparece no briefing enviado ao LLM. */
  respostaFormatada: string
}

export function montarItensBriefing(answers: readonly FormAnswer[]): ItemBriefing[] {
  return answers.map((item) => {
    const resposta = item.answer ?? ""
    return {
      pergunta: String(item.question ?? ""),
      resposta,
      respostaFormatada: formatAnswer(Array.isArray(resposta) ? resposta.map(String) : String(resposta)),
    }
  })
}

export function briefingComoTexto(itens: readonly ItemBriefing[]) {
  return itens.map((item) => `P: ${item.pergunta}\nR: ${item.respostaFormatada}`).join("\n\n")
}

// ---------------------------------------------------------------------------
// Pedido de origens ao LLM
// ---------------------------------------------------------------------------

export const MAX_TOKENS_EXTRACAO = 4_000
export const NOME_SCHEMA_ORIGENS = "origens_ficha_apc"

const DESCRICAO_CAMPOS: Record<CampoFichaApc, string> = {
  faturamentoMensal: "faturamento mensal atual da empresa",
  vendasMes: "quantidade de novas vendas (contratos) fechadas por mês atualmente",
  metaVendasMes: "quantidade de novas vendas por mês que a empresa gostaria de fechar (meta)",
  clientesAtivos: "quantidade de clientes ativos",
  colaboradores: "número total de colaboradores",
  vendedores: "número de pessoas dedicadas a vendas",
  conversao: "taxa de conversão de propostas em vendas",
  cicloVendasDias: "tempo médio do ciclo de vendas",
  metaCrescimento: "meta de crescimento de receita e o ano a que se refere",
  canaisAquisicao: "canais de onde vêm os clientes",
  crm: "uso de sistema de CRM e qual é",
  icp: "perfil de cliente ideal",
  diferencial: "diferencial competitivo",
  concorrentes: "principais concorrentes",
  motivoPerda: "motivos de perda de vendas para concorrentes",
  objecoes: "objeções dos clientes para não fechar",
  tratamentoObjecoes: "como a equipe trata as objeções",
  estruturaEquipe: "estrutura e funções da equipe comercial",
  remuneracao: "remuneração variável ou comissões",
  treinamento: "treinamento de vendedores",
  gargaloPrincipal: "maior gargalo do comercial",
  visaoLongoPrazo: "visão de longo prazo da empresa",
}

export const SYSTEM_PROMPT_ORIGENS = `Você localiza dados dentro de um briefing de perguntas (P:) e respostas (R:). Não interpreta, não calcula e não resume.

Para cada campo pedido que estiver respondido no briefing, devolva um item com:
- campo: o identificador do campo, exatamente como listado.
- perguntaOriginal: a pergunta copiada exatamente como aparece depois de "P: ".
- trechoBruto: o trecho da resposta daquela pergunta copiado exatamente, caractere por caractere, como uma substring contígua do texto depois de "R: ". Não corrija, não traduza, não reformate, não complete, não junte trechos de respostas diferentes.

Regras:
- Nunca converta números, unidades, moedas, percentuais ou datas. Copie o texto como está.
- No máximo um item por campo.
- Se o dado do campo não estiver no briefing, ou a resposta for "Não respondido", não inclua o campo.
- Para campos de texto, copie a resposta inteira da pergunta correspondente.`

export function schemaOrigens(campos: readonly CampoFichaApc[]) {
  return {
    type: "object",
    additionalProperties: false,
    required: ["campos"],
    properties: {
      campos: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["campo", "trechoBruto", "perguntaOriginal"],
          properties: {
            campo: { type: "string", enum: [...campos] },
            trechoBruto: { type: "string" },
            perguntaOriginal: { type: "string" },
          },
        },
      },
    },
  }
}

export type PedidoOrigensApc = {
  system: string
  user: string
  schemaName: string
  schema: Record<string, unknown>
  maxTokens: number
}

export function montarPedidoOrigens(itens: readonly ItemBriefing[], campos: readonly CampoFichaApc[]): PedidoOrigensApc {
  const listaCampos = campos.map((campo) => `- ${campo}: ${DESCRICAO_CAMPOS[campo]}`).join("\n")
  return {
    system: SYSTEM_PROMPT_ORIGENS,
    user: `Campos pedidos:\n${listaCampos}\n\nBriefing:\n\n${briefingComoTexto(itens)}`,
    schemaName: NOME_SCHEMA_ORIGENS,
    schema: schemaOrigens(campos),
    maxTokens: MAX_TOKENS_EXTRACAO,
  }
}

// ---------------------------------------------------------------------------
// Validação das origens devolvidas pelo LLM
// ---------------------------------------------------------------------------

export class ExtracaoOrigensInvalidaError extends Error {}

export type OrigemValidada = OrigemCampoApc & { campo: CampoFichaApc; item: ItemBriefing }
export type OrigemRejeitada = { origem: OrigemCampoApc; motivo: "campo_desconhecido" | "campo_duplicado" | "pergunta_inexistente" | "trecho_inexistente" }

function ehObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor)
}

/**
 * Valida o JSON do LLM. Estrutura ausente/inválida/incompleta lança erro (nada é persistido).
 * Itens com campo desconhecido, duplicado ou origem que não existe no briefing são rejeitados.
 */
export function validarOrigensApc(
  data: unknown,
  contexto: { camposPermitidos: readonly CampoFichaApc[]; itens: readonly ItemBriefing[] },
): { aceitas: OrigemValidada[]; rejeitadas: OrigemRejeitada[] } {
  if (data === undefined || data === null) throw new ExtracaoOrigensInvalidaError("A extração não retornou JSON.")
  if (!ehObjeto(data)) throw new ExtracaoOrigensInvalidaError("A extração retornou um JSON que não é um objeto.")

  const chavesExtras = Object.keys(data).filter((chave) => chave !== "campos")
  if (chavesExtras.length > 0) throw new ExtracaoOrigensInvalidaError(`A extração retornou propriedades não permitidas: ${chavesExtras.join(", ")}.`)
  if (!Array.isArray(data.campos)) throw new ExtracaoOrigensInvalidaError('A extração não retornou a lista "campos".')

  const origens: OrigemCampoApc[] = data.campos.map((item, indice) => {
    if (!ehObjeto(item)) throw new ExtracaoOrigensInvalidaError(`Item ${indice} da extração não é um objeto.`)
    const chaves = Object.keys(item).sort().join(",")
    if (chaves !== "campo,perguntaOriginal,trechoBruto") {
      throw new ExtracaoOrigensInvalidaError(`Item ${indice} da extração está incompleto ou tem propriedades extras.`)
    }
    if (typeof item.campo !== "string" || typeof item.trechoBruto !== "string" || typeof item.perguntaOriginal !== "string") {
      throw new ExtracaoOrigensInvalidaError(`Item ${indice} da extração tem tipos inválidos.`)
    }
    return { campo: item.campo, trechoBruto: item.trechoBruto, perguntaOriginal: item.perguntaOriginal }
  })

  const permitidos = new Set<string>(contexto.camposPermitidos)
  const ocorrencias = new Map<string, number>()
  for (const origem of origens) ocorrencias.set(origem.campo, (ocorrencias.get(origem.campo) ?? 0) + 1)

  const aceitas: OrigemValidada[] = []
  const rejeitadas: OrigemRejeitada[] = []

  for (const origem of origens) {
    if (!permitidos.has(origem.campo)) {
      rejeitadas.push({ origem, motivo: "campo_desconhecido" })
      continue
    }
    if ((ocorrencias.get(origem.campo) ?? 0) > 1) {
      rejeitadas.push({ origem, motivo: "campo_duplicado" })
      continue
    }
    const pergunta = origem.perguntaOriginal.trim()
    const candidatos = contexto.itens.filter((item) => item.pergunta.trim() === pergunta && pergunta.length > 0)
    if (candidatos.length === 0) {
      rejeitadas.push({ origem, motivo: "pergunta_inexistente" })
      continue
    }
    const trecho = origem.trechoBruto.trim()
    const item = candidatos.find((candidato) => trecho.length > 0 && candidato.respostaFormatada.includes(trecho))
    if (!item) {
      rejeitadas.push({ origem, motivo: "trecho_inexistente" })
      continue
    }
    aceitas.push({ campo: origem.campo as CampoFichaApc, trechoBruto: trecho, perguntaOriginal: item.pergunta, item })
  }

  return { aceitas, rejeitadas }
}

// ---------------------------------------------------------------------------
// Montagem da ficha (pura)
// ---------------------------------------------------------------------------

const UFS = new Set(["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"])

/** Extrai "Cidade/UF" de um endereço quando o padrão é inequívoco; senão, "". */
export function extrairCidade(endereco: string) {
  const regex = /([A-Za-zÀ-ÿ'. ]+?)\s*(?:-|–|\/|,)\s*([A-Za-z]{2})(?![A-Za-zÀ-ÿ])/g
  let encontrada = ""
  let match: RegExpExecArray | null
  while ((match = regex.exec(endereco))) {
    const uf = match[2].toUpperCase()
    const cidade = match[1].split(/[,\-–]/).pop()?.trim() ?? ""
    if (UFS.has(uf) && /[A-Za-zÀ-ÿ]{2}/.test(cidade)) encontrada = `${cidade}/${uf}`
  }
  return encontrada
}

function textoSimples(resposta: RespostaBruta | undefined) {
  const bruto = brutoDaResposta(resposta).trim()
  return respostaAusente(bruto) ? "" : bruto
}

const CAMPOS_TEXTUAIS = new Set<CampoFichaApc>([...CAMPOS_DISSERTATIVOS_APC, "canaisAquisicao"])

/** Campos em que "não temos" é uma resposta completa, não uma resposta curta demais. */
const CAMPOS_NEGATIVA_INFORMATIVA = new Set<string>(["remuneracao", "treinamento", "estruturaEquipe"])

/** Para origem vinda do LLM: se o trecho é a resposta inteira, usa o valor original (preserva listas). */
function respostaDaOrigem(origem: OrigemValidada): RespostaBruta {
  return origem.trechoBruto === origem.item.respostaFormatada.trim() ? origem.item.resposta : origem.trechoBruto
}

function campoDaOrigemLLM(origem: OrigemValidada, anoVigente: number): Campo<unknown> {
  const resposta = respostaDaOrigem(origem)
  const trecho = origem.trechoBruto
  const perguntaNormalizada = normalizarTexto(origem.perguntaOriginal)

  let campo: Campo<unknown>
  switch (origem.campo) {
    case "faturamentoMensal":
      campo = parseFaturamento(trecho, { periodoIndefinido: !/\b(mensal|mes|mensais)\b/.test(perguntaNormalizada) })
      break
    case "vendasMes":
      campo = parseVendasEMeta(trecho).vendas
      break
    case "metaVendasMes":
      campo = parseVendasEMeta(trecho).meta
      break
    case "clientesAtivos":
    case "colaboradores":
    case "vendedores":
      campo = parseInteiro(trecho)
      break
    case "conversao":
      campo = parseConversao(trecho)
      break
    case "cicloVendasDias":
      campo = parseCicloDias(trecho)
      break
    case "metaCrescimento":
      campo = parseMetaCrescimento(trecho, anoVigente)
      break
    case "canaisAquisicao":
      campo = parseCanais(resposta)
      break
    case "crm":
      campo = parseCrm(trecho, null)
      break
    default:
      campo = parseDissertativo(resposta, { aceitaNegativa: CAMPOS_NEGATIVA_INFORMATIVA.has(origem.campo) })
  }

  // Origem apontada pelo LLM (não pelo catálogo) é uma inferência sobre o briefing:
  // dado numérico/estruturado nunca sai com confiança alta sem confirmação humana.
  if (campo.confianca === "alta" && !CAMPOS_TEXTUAIS.has(origem.campo)) {
    return campoAmbiguo(
      campo.bruto,
      campo.valor,
      `Origem identificada por IA na pergunta "${origem.perguntaOriginal}"; confirmar antes de usar.`,
    )
  }
  return campo
}

function respostaDoSlot(resolvidas: Map<SlotCatalogo, RespostaResolvida>, slot: SlotCatalogo): RespostaBruta | undefined {
  return resolvidas.get(slot)?.resposta.answer
}

/** Número puro de um campo com unidade na pergunta ("em dias") ganha a unidade antes do parser. */
function comUnidade(resposta: RespostaBruta, formato: "dias" | "percentual" | undefined): RespostaBruta {
  if (!formato || typeof resposta !== "string" || !/^\s*\d+(?:[.,]\d+)?\s*$/.test(resposta)) return resposta
  return formato === "dias" ? `${resposta.trim()} dias` : `${resposta.trim()}%`
}

/** Meta de crescimento do formulário atual: percentual e ano em dois campos. */
function metaCrescimentoComposta(resolvidas: Map<SlotCatalogo, RespostaResolvida>, anoVigente: number): Campo<MetaCrescimentoApc> {
  const pct = brutoDaResposta(respostaDoSlot(resolvidas, "metaCrescimento.pct")).trim()
  const ano = brutoDaResposta(respostaDoSlot(resolvidas, "metaCrescimento.ano")).trim()
  if (respostaAusente(pct)) return campoAusente([pct, ano].filter(Boolean).join(" / "))
  const percentual = /%/.test(pct) ? pct : `${pct}%`
  return parseMetaCrescimento(/^\d{4}$/.test(ano) ? `${percentual} em ${ano}` : percentual, anoVigente)
}

/** Campos resolvidos pelo catálogo e campos que ainda precisam de origem. */
export function planejarExtracao(formType: PlanoApcFormType, answers: readonly FormAnswer[]) {
  const resolvidas = resolverRespostas(formType, answers)
  const existentes = camposExistentesNoFormulario(formType)
  const resolvidosPeloCatalogo = new Set<CampoFichaApc>()
  for (const slot of resolvidas.keys()) for (const campo of camposDoSlot(slot)) resolvidosPeloCatalogo.add(campo)

  const pendentes = CAMPOS_FICHA_APC.filter((campo) => existentes.has(campo) && !resolvidosPeloCatalogo.has(campo))
  return { resolvidas, existentes, resolvidosPeloCatalogo, pendentes }
}

export type EntradaMontagemFicha = {
  formType: PlanoApcFormType
  companyName: string | null
  answers: readonly FormAnswer[]
  origensLLM: readonly OrigemValidada[]
  agora: Date
}

export function montarFichaApc(entrada: EntradaMontagemFicha): FichaApc {
  const { formType, answers, origensLLM, agora } = entrada
  const { anoVigente, mesVigente } = dataVigente(agora)
  const { resolvidas, existentes } = planejarExtracao(formType, answers)
  const rotulo = ROTULO_FORMULARIO[formType]

  const campos = new Map<CampoFichaApc, Campo<unknown>>()
  // Uma resposta ausente nunca apaga um campo já lido de outro slot (ex.: o campo novo
  // "vendasMes" vazio não sobrescreve o "vendasEMeta" de um briefing antigo).
  const definir = (campo: CampoFichaApc, valor: Campo<unknown>) => {
    const atual = campos.get(campo)
    if (atual && atual.confianca !== "ausente" && valor.confianca === "ausente") return
    campos.set(campo, valor)
  }

  for (const [slot, resolvida] of resolvidas) {
    const resposta = resolvida.resposta.answer
    switch (slot) {
      case "faturamentoMensal":
        definir("faturamentoMensal", parseFaturamento(resposta, { periodoIndefinido: resolvida.entrada.periodoIndefinido }))
        break
      case "vendasEMeta": {
        const { vendas, meta } = parseVendasEMeta(resposta)
        definir("vendasMes", vendas)
        definir("metaVendasMes", meta)
        break
      }
      case "clientesAtivos":
      case "colaboradores":
      case "vendedores":
      // Entrega 7: vendas atuais e meta vêm em campos numéricos separados.
      case "vendasMes":
      case "metaVendasMes":
        definir(slot, parseInteiro(resposta))
        break
      case "conversao":
        definir("conversao", parseConversao(comUnidade(resposta, resolvida.entrada.formato)))
        break
      case "cicloVendasDias":
        definir("cicloVendasDias", parseCicloDias(comUnidade(resposta, resolvida.entrada.formato)))
        break
      case "metaCrescimento":
        definir("metaCrescimento", parseMetaCrescimento(resposta, anoVigente))
        break
      case "metaCrescimento.pct":
      case "metaCrescimento.ano":
        definir("metaCrescimento", metaCrescimentoComposta(resolvidas, anoVigente))
        break
      case "canaisAquisicao":
        definir("canaisAquisicao", parseCanais(resposta))
        break
      case "crm.usa":
      case "crm.nome":
        definir("crm", parseCrm(respostaDoSlot(resolvidas, "crm.usa") ?? null, respostaDoSlot(resolvidas, "crm.nome") ?? null))
        break
      case "empresa.nomeFantasia":
      case "empresa.razaoSocial":
      case "empresa.responsavel":
      case "empresa.endereco":
        break
      default:
        definir(slot, parseDissertativo(resposta, { aceitaNegativa: CAMPOS_NEGATIVA_INFORMATIVA.has(slot) }))
    }
  }

  // O LLM só preenche o que o catálogo não resolveu.
  for (const origem of origensLLM) {
    if (!campos.has(origem.campo) && existentes.has(origem.campo)) definir(origem.campo, campoDaOrigemLLM(origem, anoVigente))
  }

  const campoFinal = (campo: CampoFichaApc): Campo<unknown> =>
    campos.get(campo)
    ?? (existentes.has(campo)
      ? campoAusente("", "Pergunta correspondente não localizada no briefing.")
      : campoAusente("", `O formulário ${rotulo} não tem pergunta para este campo.`))

  const ficha = {
    anoVigente,
    mesVigente,
    empresa: {
      nomeFantasia: textoSimples(respostaDoSlot(resolvidas, "empresa.nomeFantasia")) || entrada.companyName?.trim() || "",
      razaoSocial: textoSimples(respostaDoSlot(resolvidas, "empresa.razaoSocial")),
      responsavel: textoSimples(respostaDoSlot(resolvidas, "empresa.responsavel")),
      cidade: extrairCidade(textoSimples(respostaDoSlot(resolvidas, "empresa.endereco"))),
    },
  } as FichaApc

  for (const campo of CAMPOS_FICHA_APC) {
    ;(ficha as Record<CampoFichaApc, Campo<unknown>>)[campo] = campoFinal(campo)
  }

  return ficha
}

// ---------------------------------------------------------------------------
// Validação do envelope
// ---------------------------------------------------------------------------

export class FichaApcInvalidaError extends Error {}

function validarCampo(nome: string, campo: unknown) {
  if (!ehObjeto(campo)) throw new FichaApcInvalidaError(`Campo ${nome} ausente ou inválido.`)
  if (typeof campo.bruto !== "string") throw new FichaApcInvalidaError(`Campo ${nome}: "bruto" precisa ser texto.`)
  if (campo.nota !== undefined && typeof campo.nota !== "string") throw new FichaApcInvalidaError(`Campo ${nome}: "nota" inválida.`)
  if (!("valor" in campo) || !("valorCandidato" in campo)) throw new FichaApcInvalidaError(`Campo ${nome}: valor ou candidato ausente.`)

  switch (campo.confianca) {
    case "alta":
      if (campo.valor === null) throw new FichaApcInvalidaError(`Campo ${nome}: confiança alta exige valor.`)
      if (campo.valorCandidato !== null) throw new FichaApcInvalidaError(`Campo ${nome}: confiança alta não tem candidato.`)
      break
    case "ambigua":
      if (campo.valor !== null) throw new FichaApcInvalidaError(`Campo ${nome}: valor só pode existir com confiança alta.`)
      break
    case "ausente":
      if (campo.valor !== null || campo.valorCandidato !== null) throw new FichaApcInvalidaError(`Campo ${nome}: campo ausente não tem valor.`)
      break
    default:
      throw new FichaApcInvalidaError(`Campo ${nome}: confiança inválida.`)
  }
}

export function assertFichaApcEnvelope(valor: unknown): asserts valor is FichaApcEnvelope {
  if (!ehObjeto(valor)) throw new FichaApcInvalidaError("Envelope da ficha ausente.")
  if (valor.versao !== FICHA_APC_VERSAO) throw new FichaApcInvalidaError("Versão da ficha incompatível.")
  if (typeof valor.sourceHash !== "string" || !/^[0-9a-f]{64}$/.test(valor.sourceHash)) throw new FichaApcInvalidaError("sourceHash inválido.")
  if (typeof valor.extraidoEm !== "string" || Number.isNaN(Date.parse(valor.extraidoEm))) throw new FichaApcInvalidaError("extraidoEm inválido.")
  if (valor.confirmacao !== null && !ehObjeto(valor.confirmacao)) throw new FichaApcInvalidaError("confirmacao inválida.")

  const ficha = valor.ficha
  if (!ehObjeto(ficha)) throw new FichaApcInvalidaError("Ficha ausente.")
  if (!Number.isInteger(ficha.anoVigente)) throw new FichaApcInvalidaError("anoVigente inválido.")
  if (!Number.isInteger(ficha.mesVigente) || (ficha.mesVigente as number) < 1 || (ficha.mesVigente as number) > 12) {
    throw new FichaApcInvalidaError("mesVigente inválido.")
  }
  const empresa = ficha.empresa
  if (!ehObjeto(empresa) || ["nomeFantasia", "razaoSocial", "responsavel", "cidade"].some((chave) => typeof empresa[chave] !== "string")) {
    throw new FichaApcInvalidaError("Dados da empresa inválidos.")
  }
  for (const campo of CAMPOS_FICHA_APC) validarCampo(campo, ficha[campo])
}

export function fichaApcEnvelopeValido(valor: unknown): valor is FichaApcEnvelope {
  try {
    assertFichaApcEnvelope(valor)
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Serviço: criar ou reutilizar a ficha
// ---------------------------------------------------------------------------

export type DependenciasFichaApc = {
  agora?: () => Date
  extrairOrigens?: (pedido: PedidoOrigensApc) => Promise<{ data: unknown; tokensUsed: number | null }>
  salvarFicha?: (submissionId: string, envelope: FichaApcEnvelope) => Promise<void>
}

export type ResultadoFichaApc = {
  envelope: FichaApcEnvelope
  origem: "reutilizada" | "extraida"
  tokensUsed: number | null
  camposPedidosAoLLM: CampoFichaApc[]
  origensRejeitadas: OrigemRejeitada[]
}

const DEPENDENCIAS_PADRAO: Required<DependenciasFichaApc> = {
  agora: () => new Date(),
  extrairOrigens: (pedido) => generateStructuredWithOpenAI(pedido),
  salvarFicha: savePlanoApcFicha,
}

export async function getOrCreateFichaApcDetalhado(
  submission: FormSubmission,
  dependencias: DependenciasFichaApc = {},
): Promise<ResultadoFichaApc> {
  if (!isPlanoApcFormType(submission.form_type)) {
    throw new Error("A ficha APC só existe para formulários APC Serviços ou APC Contabilidade.")
  }

  const sourceHash = calcularSourceHash(submission)
  const persistida = submission.plano_apc_ficha
  if (fichaApcEnvelopeValido(persistida) && persistida.sourceHash === sourceHash) {
    return { envelope: persistida, origem: "reutilizada", tokensUsed: null, camposPedidosAoLLM: [], origensRejeitadas: [] }
  }

  const { agora, extrairOrigens, salvarFicha } = { ...DEPENDENCIAS_PADRAO, ...dependencias }

  const formType = submission.form_type
  const answers = submission.answers ?? []
  const itens = montarItensBriefing(answers)
  const { pendentes } = planejarExtracao(formType, answers)

  let aceitas: OrigemValidada[] = []
  let rejeitadas: OrigemRejeitada[] = []
  let tokensUsed: number | null = null

  // O LLM só é chamado quando há campo do formulário que o catálogo não resolveu.
  if (pendentes.length > 0) {
    const resposta = await extrairOrigens(montarPedidoOrigens(itens, pendentes))
    tokensUsed = resposta.tokensUsed
    ;({ aceitas, rejeitadas } = validarOrigensApc(resposta.data, { camposPermitidos: pendentes, itens }))
  }

  const momento = agora()
  const envelope: FichaApcEnvelope = {
    versao: FICHA_APC_VERSAO,
    sourceHash,
    extraidoEm: momento.toISOString(),
    ficha: montarFichaApc({ formType, companyName: submission.company_name, answers, origensLLM: aceitas, agora: momento }),
    confirmacao: null,
  }

  // Persiste somente depois que o envelope inteiro passou na validação.
  assertFichaApcEnvelope(envelope)
  await salvarFicha(submission.id, envelope)

  return { envelope, origem: "extraida", tokensUsed, camposPedidosAoLLM: [...pendentes], origensRejeitadas: rejeitadas }
}

export async function getOrCreateFichaApc(submission: FormSubmission, dependencias: DependenciasFichaApc = {}): Promise<FichaApcEnvelope> {
  return (await getOrCreateFichaApcDetalhado(submission, dependencias)).envelope
}
