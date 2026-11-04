// Catálogo pergunta → campo da ficha APC, separado por form_type.
// Briefings novos casam pela chave (FormAnswer.key); briefings antigos, pela pergunta,
// com normalização e similaridade com limiar explícito.

import {
  APC_CONTABILIDADE_FIELDS,
  APC_CONTABILIDADE_FIELDS_ANTERIORES,
  APC_SERVICOS_FIELDS,
  APC_SERVICOS_FIELDS_ANTERIORES,
} from "./apc-form-fields"
import type { FormAnswer } from "./form-submissions"
import { normalizarTexto } from "./plano-apc-parsers"
import { CAMPOS_DISSERTATIVOS_APC, type CampoFichaApc, type PlanoApcFormType } from "./plano-apc-types"

export type SlotCatalogo =
  | "empresa.nomeFantasia"
  | "empresa.razaoSocial"
  | "empresa.responsavel"
  | "empresa.endereco"
  | "faturamentoMensal"
  | "vendasEMeta"
  | "vendasMes"
  | "metaVendasMes"
  | "metaCrescimento.pct"
  | "metaCrescimento.ano"
  | "clientesAtivos"
  | "colaboradores"
  | "vendedores"
  | "conversao"
  | "cicloVendasDias"
  | "metaCrescimento"
  | "canaisAquisicao"
  | "crm.usa"
  | "crm.nome"
  | (typeof CAMPOS_DISSERTATIVOS_APC)[number]

export type EntradaCatalogo = {
  /** Chave do payload. Entradas do formulário legado usam o prefixo "legado:". */
  chave: string
  pergunta: string
  /** null = pergunta conhecida do formulário que não alimenta a ficha. */
  slot: SlotCatalogo | null
  /** A pergunta não diz se o faturamento é mensal ou anual. */
  periodoIndefinido?: boolean
  /** Campo numérico com unidade implícita na pergunta ("em dias", "em percentual"). */
  formato?: "dias" | "percentual"
}

const SLOTS_SERVICOS: Record<string, SlotCatalogo> = {
  nomeResponsavel: "empresa.responsavel",
  nomeFantasia: "empresa.nomeFantasia",
  razaoSocial: "empresa.razaoSocial",
  enderecoEmpresa: "empresa.endereco",
  faturamentoMensal: "faturamentoMensal",
  novasVendasMensais: "vendasEMeta",
  novasVendasMensaisAtual: "vendasMes",
  novasVendasMensaisMeta: "metaVendasMes",
  clientesAtivos: "clientesAtivos",
  totalColaboradores: "colaboradores",
  equipeVendaAtiva: "vendedores",
  metaCrescimentoReceita: "metaCrescimento",
  metaCrescimentoPercentual: "metaCrescimento.pct",
  metaCrescimentoAno: "metaCrescimento.ano",
  visaoLongoPrazo: "visaoLongoPrazo",
  clienteIdeal: "icp",
  diferencial: "diferencial",
  principaisConcorrentes: "concorrentes",
  motivosPerdaVendas: "motivoPerda",
  objecoesClientes: "objecoes",
  tratamentoObjecoes: "tratamentoObjecoes",
  canaisAquisicao: "canaisAquisicao",
  taxaConversao: "conversao",
  taxaConversaoPercentual: "conversao",
  cicloVendas: "cicloVendasDias",
  cicloVendasDias: "cicloVendasDias",
  estruturaEquipeComercial: "estruturaEquipe",
  remuneracaoVariavel: "remuneracao",
  treinamentoVendedores: "treinamento",
  possuiCRM: "crm.usa",
  qualCRM: "crm.nome",
  maiorGargalo: "gargaloPrincipal",
}

const SLOTS_CONTABILIDADE: Record<string, SlotCatalogo> = {
  nomeEscritorio: "empresa.nomeFantasia",
  nomeContatoprincipal: "empresa.responsavel",
  "endereçoDoescritorio": "empresa.endereco",
  faturamentoMensal: "faturamentoMensal",
  numeroColaboradores: "colaboradores",
  numeroClientesAtivos: "clientesAtivos",
  numeroEquipeVendaAtiva: "vendedores",
  novasVendasMensais: "vendasEMeta",
  novasVendasMensaisAtual: "vendasMes",
  novasVendasMensaisMeta: "metaVendasMes",
  taxaConversaoPercentual: "conversao",
  cicloVendasDias: "cicloVendasDias",
  metaCrescimentoPercentual: "metaCrescimento.pct",
  metaCrescimentoAno: "metaCrescimento.ano",
  diferenciacaoMercado: "diferencial",
  segmentoNicho: "icp",
  canaisAquisicao: "canaisAquisicao",
  responsavelVenda: "estruturaEquipe",
  gargalosDesafios: "gargaloPrincipal",
  concorrentes: "concorrentes",
  visaoFuturo: "visaoLongoPrazo",
  utilizaCRM: "crm.usa",
  qualCRM: "crm.nome",
}

// Perguntas do formulário APC Serviços anterior (importação legada via CSV, sem `key`).
// Só entram com slot as perguntas cujo sentido corresponde ao campo da ficha.
const LEGADO_SERVICOS: [pergunta: string, slot: SlotCatalogo | null, extra?: Partial<EntradaCatalogo>][] = [
  ["Observação", null],
  ["Nome do Contato principal (Cliente)", "empresa.responsavel"],
  ["Nome Contato", null],
  ["Telefone", null],
  ["Website", null],
  ["Redes Sociais", null],
  ["Segmento", null],
  ["Faturamento", "faturamentoMensal", { periodoIndefinido: true }],
  ["Atendentes", null],
  ["Funcionários Comercial", null],
  ["Clientes", null],
  ["Endereço da Empresa", "empresa.endereco"],
  ["Quais os principais marcos que moldaram a história da sua empresa? Quais desafios ou conquistas foram mais marcantes?", null],
  ["Além do lucro, qual é o verdadeiro propósito desta empresa? O que mais te movimenta como gestor(a)?", null],
  ["Quais são os principais objetivos comerciais para os próximos 6-12 meses?", null],
  ["Se pudesse sonhar alto, onde gostaria de ver a empresa em 2-3 anos?", "visaoLongoPrazo"],
  ["Considerando esses objetivos para os próximos 6-12 meses e sua visão para 2-3 anos, qual você identifica como o principal desafio ou obstáculo que a empresa precisa superar para alcançá-los?", null],
  ["Descreva o Perfil de Cliente Ideal (ICP). Qual tipo de empresa traz mais resultado e é melhor para trabalhar?", "icp"],
  ["Quem são seus principais concorrentes (diretos e indiretos)?", "concorrentes"],
  ["O que, na prática, faz um cliente escolher vocês em vez da concorrência? Qual é o seu real diferencial?", "diferencial"],
  ["Quais tendências do seu mercado você avalia como uma grande ameaça ou uma grande oportunidade?", null],
  ["Como seus clientes ideais (ICP) tipicamente buscam e descobrem soluções como a sua? Quais canais ou fontes de informação eles mais utilizam para pesquisar e tomar decisões?", null],
  ["De onde vêm os clientes hoje? Quais são os canais de aquisição mais potentes?", "canaisAquisicao"],
  ["Descreva a jornada do cliente, do primeiro contato ao pós-venda. Quais são as etapas-chave do processo comercial?", null],
  ["O comercial segue algum processo estruturado (playbook, script, metodologia)? Como é a integração com Marketing e Operações?", null],
  ["Como vocês monitoram a satisfação do cliente e coletam feedbacks?", null],
  ["Ao longo dessa jornada do cliente, em qual etapa você percebe que a empresa perde mais oportunidades ou que o processo se torna mais lento? Se possível, qual é a taxa de conversão aproximada entre as principais etapas?", null],
  ["Como é composta sua equipe comercial hoje?", "estruturaEquipe"],
  ["Quais números-chave (KPIs) vocês usam para medir o sucesso comercial da equipe?", null],
  ["Quais tipos de incentivos ou programas de motivação (comissão, bônus) vocês praticam?", "remuneracao"],
  ["Considerando que a venda é muitas vezes conduzida por você ou por uma pessoa chave, e que o processo pode ser mais intuitivo, como vocês buscam aprimorar a forma de vender e apresentar o produto/serviço? Há alguma prática ou recurso que utilizam para aprender e evoluir nesse aspecto?", "treinamento"],
  ["Vocês utilizam sistema de CRM?", "crm.usa"],
  ["Se sim, Qual CRM?", "crm.nome"],
  ["Quais outras ferramentas e tecnologias são essenciais para a gestão e o comercial?", null],
  ["Quais funcionalidades ou ferramentas vocês sentem falta para otimizar a gestão comercial, ou quais integrações entre as ferramentas atuais seriam importantes para a empresa?", null],
  ["Qual é o maior gargalo ou frustração no processo comercial hoje?", "gargaloPrincipal"],
  ["O que já foi testado para solucionar esses gargalos? Deu algum resultado?", null],
  ["Qual o impacto direto ou indireto desses gargalos e frustrações nos resultados da empresa?", null],
]

const FORMATOS: Record<string, EntradaCatalogo["formato"]> = {
  taxaConversaoPercentual: "percentual",
  cicloVendasDias: "dias",
}

function entradasDoFormulario(
  fields: ReadonlyArray<readonly [string, string]>,
  slots: Record<string, SlotCatalogo>,
): EntradaCatalogo[] {
  return fields.map(([chave, pergunta]) => {
    const formato = FORMATOS[chave]
    return formato ? { chave, pergunta, slot: slots[chave] ?? null, formato } : { chave, pergunta, slot: slots[chave] ?? null }
  })
}

export const CATALOGO_APC: Record<PlanoApcFormType, readonly EntradaCatalogo[]> = {
  apc_servicos: [
    ...entradasDoFormulario(APC_SERVICOS_FIELDS, SLOTS_SERVICOS),
    ...entradasDoFormulario(APC_SERVICOS_FIELDS_ANTERIORES, SLOTS_SERVICOS),
    ...LEGADO_SERVICOS.map(([pergunta, slot, extra]) => ({ chave: `legado:${pergunta}`, pergunta, slot, ...extra })),
  ],
  apc_contabilidade: [
    ...entradasDoFormulario(APC_CONTABILIDADE_FIELDS, SLOTS_CONTABILIDADE),
    ...entradasDoFormulario(APC_CONTABILIDADE_FIELDS_ANTERIORES, SLOTS_CONTABILIDADE),
  ],
}

/** Campos da ficha alimentados por cada slot. */
export function camposDoSlot(slot: SlotCatalogo): CampoFichaApc[] {
  if (slot === "vendasEMeta") return ["vendasMes", "metaVendasMes"]
  if (slot === "crm.usa" || slot === "crm.nome") return ["crm"]
  if (slot === "metaCrescimento.pct" || slot === "metaCrescimento.ano") return ["metaCrescimento"]
  if (slot.startsWith("empresa.")) return []
  return [slot as CampoFichaApc]
}

/** Campos da ficha para os quais o formulário tem alguma pergunta. */
export function camposExistentesNoFormulario(formType: PlanoApcFormType): Set<CampoFichaApc> {
  const campos = new Set<CampoFichaApc>()
  for (const entrada of CATALOGO_APC[formType]) {
    if (entrada.slot) for (const campo of camposDoSlot(entrada.slot)) campos.add(campo)
  }
  return campos
}

// ---------------------------------------------------------------------------
// Similaridade entre perguntas
// ---------------------------------------------------------------------------

/** Score mínimo (0..1) para aceitar que duas perguntas são a mesma. */
export const LIMIAR_SIMILARIDADE = 0.85
/** Diferença mínima entre o melhor candidato e o melhor candidato de outro slot. */
export const MARGEM_EMPATE = 0.05

/** Normaliza caixa, acentos, pontuação, espaços e a numeração inicial ("1.1."). */
export function normalizarPergunta(pergunta: string) {
  return normalizarTexto(pergunta).replace(/^(\d+\s+)+/, "")
}

function semParenteses(pergunta: string) {
  return pergunta.replace(/\([^)]*\)/g, " ")
}

function bigramas(texto: string) {
  const contagem = new Map<string, number>()
  const base = ` ${texto} `
  for (let i = 0; i < base.length - 1; i += 1) {
    const bigrama = base.slice(i, i + 2)
    contagem.set(bigrama, (contagem.get(bigrama) ?? 0) + 1)
  }
  return contagem
}

function dice(a: string, b: string) {
  if (!a && !b) return 1
  if (!a || !b) return 0
  if (a === b) return 1
  const bigA = bigramas(a)
  const bigB = bigramas(b)
  let intersecao = 0
  let totalA = 0
  let totalB = 0
  for (const quantidade of bigA.values()) totalA += quantidade
  for (const quantidade of bigB.values()) totalB += quantidade
  for (const [bigrama, quantidade] of bigA) intersecao += Math.min(quantidade, bigB.get(bigrama) ?? 0)
  return (2 * intersecao) / (totalA + totalB)
}

/** Coeficiente de Dice sobre bigramas de caracteres, com e sem o conteúdo entre parênteses. */
export function similaridadePerguntas(a: string, b: string) {
  const completa = dice(normalizarPergunta(a), normalizarPergunta(b))
  const reduzida = dice(normalizarPergunta(semParenteses(a)), normalizarPergunta(semParenteses(b)))
  return Math.max(completa, reduzida)
}

export type CasamentoPergunta =
  | { status: "casou"; entrada: EntradaCatalogo; score: number }
  | { status: "abaixo_do_limiar"; score: number }
  | { status: "empate"; score: number; candidatos: EntradaCatalogo[] }

export function casarPergunta(
  pergunta: string,
  entradas: readonly EntradaCatalogo[],
  opcoes: { limiar?: number; margem?: number } = {},
): CasamentoPergunta {
  const limiar = opcoes.limiar ?? LIMIAR_SIMILARIDADE
  const margem = opcoes.margem ?? MARGEM_EMPATE
  const pontuadas = entradas
    .map((entrada) => ({ entrada, score: similaridadePerguntas(pergunta, entrada.pergunta) }))
    .sort((a, b) => b.score - a.score)

  const melhor = pontuadas[0]
  if (!melhor || melhor.score < limiar) return { status: "abaixo_do_limiar", score: melhor?.score ?? 0 }

  const rival = pontuadas.find((item) => item.entrada.slot !== melhor.entrada.slot)
  if (rival && rival.score >= limiar && melhor.score - rival.score < margem) {
    return { status: "empate", score: melhor.score, candidatos: [melhor.entrada, rival.entrada] }
  }

  return { status: "casou", entrada: melhor.entrada, score: melhor.score }
}

/** Mínimo de perguntas do formulário atual reconhecidas para o briefing não ser legado. */
export const MINIMO_PERGUNTAS_FORMULARIO_ATUAL = 5

/**
 * Briefing de um formulário anterior ao atual (importação legada, ou estrutura antiga gravada
 * sob outro form_type). Nele, campo ambíguo é tratado qualitativamente em vez de bloquear.
 */
export function formularioLegado(formType: PlanoApcFormType, respostas: readonly FormAnswer[]): boolean {
  if (respostas.some((resposta) => typeof resposta.key === "string" && resposta.key.length > 0)) return false
  const atuais = CATALOGO_APC[formType].filter((entrada) => !entrada.chave.startsWith("legado:"))
  const reconhecidas = respostas.filter((resposta) => {
    const casamento = casarPergunta(resposta.question ?? "", atuais)
    return casamento.status === "casou"
  }).length
  return reconhecidas < MINIMO_PERGUNTAS_FORMULARIO_ATUAL
}

// ---------------------------------------------------------------------------
// Resolução das respostas de um briefing
// ---------------------------------------------------------------------------

export type RespostaResolvida = {
  resposta: FormAnswer
  entrada: EntradaCatalogo
  via: "chave" | "pergunta"
  score: number
}

function respostaVazia(resposta: FormAnswer) {
  return Array.isArray(resposta.answer) ? resposta.answer.length === 0 : !String(resposta.answer ?? "").trim()
}

export function resolverRespostas(
  formType: PlanoApcFormType,
  respostas: readonly FormAnswer[],
): Map<SlotCatalogo, RespostaResolvida> {
  const catalogo = CATALOGO_APC[formType]
  const resolvidas = new Map<SlotCatalogo, RespostaResolvida>()

  for (const resposta of respostas) {
    let candidata: RespostaResolvida | null = null
    const porChave = resposta.key ? catalogo.find((entrada) => entrada.chave === resposta.key) : undefined

    if (porChave) {
      candidata = { resposta, entrada: porChave, via: "chave", score: 1 }
    } else {
      const casamento = casarPergunta(resposta.question ?? "", catalogo)
      if (casamento.status === "casou") candidata = { resposta, entrada: casamento.entrada, via: "pergunta", score: casamento.score }
    }

    const slot = candidata?.entrada.slot
    if (!candidata || !slot) continue

    const atual = resolvidas.get(slot)
    if (atual && !respostaVazia(atual.resposta) && respostaVazia(resposta)) continue
    const substitui =
      !atual
      || (respostaVazia(atual.resposta) && !respostaVazia(resposta))
      || (atual.via === "pergunta" && candidata.via === "chave")
      || (atual.via === candidata.via && candidata.score > atual.score)
    if (substitui) resolvidas.set(slot, candidata)
  }

  return resolvidas
}
