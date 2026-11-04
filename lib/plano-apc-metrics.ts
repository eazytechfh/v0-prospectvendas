// Entrega 2: derivados e sanity-checks da ficha APC. Funções puras, sem IO.
// Nenhum cálculo é feito pelo LLM: o prompt de redação recebe estes números prontos.
//
// - Derivados usam SOMENTE insumos com confiança "alta".
// - Sanity-checks usam `valor ?? valorCandidato`, para apontar uma leitura implausível
//   antes que o operador a confirme. A mensagem diz quando a leitura veio do candidato.

import {
  CAMPOS_CRITICOS,
  type Campo,
  type CampoFichaApc,
  type FichaApc,
  type MetaCrescimentoApc,
  type PlanoApcFormType,
} from "./plano-apc-types"

// ---------------------------------------------------------------------------
// Rótulos e formatação (compartilhados com a tela de confirmação)
// ---------------------------------------------------------------------------

export const ROTULOS_CAMPOS_APC: Record<CampoFichaApc, string> = {
  faturamentoMensal: "Faturamento mensal",
  vendasMes: "Vendas por mês (atual)",
  metaVendasMes: "Meta de vendas por mês",
  clientesAtivos: "Clientes ativos",
  colaboradores: "Colaboradores",
  vendedores: "Vendedores",
  conversao: "Taxa de conversão",
  cicloVendasDias: "Ciclo de vendas (dias)",
  metaCrescimento: "Meta de crescimento",
  canaisAquisicao: "Canais de aquisição",
  crm: "CRM",
  icp: "Cliente ideal",
  diferencial: "Diferencial",
  concorrentes: "Concorrentes",
  motivoPerda: "Motivo de perda",
  objecoes: "Objeções",
  tratamentoObjecoes: "Tratamento de objeções",
  estruturaEquipe: "Estrutura da equipe",
  remuneracao: "Remuneração variável",
  treinamento: "Treinamento",
  gargaloPrincipal: "Gargalo principal",
  visaoLongoPrazo: "Visão de longo prazo",
}

// toLocaleString usa espaço não separável (U+00A0) depois de "R$"; a guarda e o PDF
// comparam texto, então o formato canônico usa espaço comum.
export function formatarBRL(valor: number) {
  return valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/ /g, " ")
}

export function formatarNumero(valor: number, casas = 2) {
  return valor.toLocaleString("pt-BR", { maximumFractionDigits: casas }).replace(/ /g, " ")
}

export function formatarPercentual(fracao: number) {
  return `${formatarNumero(fracao * 100, 2)}%`
}

/** Valor de um campo numérico em texto, no formato que vai para tela, prompt e guarda. */
export function formatarValorCampo(campo: CampoFichaApc, valor: unknown): string {
  if (valor === null || valor === undefined) return "—"
  if (campo === "faturamentoMensal" && typeof valor === "number") return formatarBRL(valor)
  if (campo === "conversao" && typeof valor === "number") return formatarPercentual(valor)
  if (campo === "metaCrescimento" && typeof valor === "object") {
    const meta = valor as MetaCrescimentoApc
    return `${formatarNumero(meta.pct)}% (referência ${meta.anoRef})`
  }
  if (typeof valor === "number") return formatarNumero(valor)
  return String(valor)
}

// ---------------------------------------------------------------------------
// Leitura de campos
// ---------------------------------------------------------------------------

type Leitura<T> = { valor: T; doCandidato: boolean; campo: CampoFichaApc; bruto: string } | null

function ler<T>(ficha: FichaApc, campo: CampoFichaApc): Leitura<T> {
  const c = ficha[campo] as Campo<T>
  if (c.valor !== null) return { valor: c.valor, doCandidato: false, campo, bruto: c.bruto }
  if (c.valorCandidato !== null) return { valor: c.valorCandidato, doCandidato: true, campo, bruto: c.bruto }
  return null
}

function alta<T>(ficha: FichaApc, campo: CampoFichaApc): T | null {
  const c = ficha[campo] as Campo<T>
  return c.confianca === "alta" ? c.valor : null
}

function arredondar(valor: number, casas = 2) {
  const fator = 10 ** casas
  return Math.round(valor * fator) / fator
}

// ---------------------------------------------------------------------------
// Derivados
// ---------------------------------------------------------------------------

export type CodigoDerivadoApc =
  | "ticketMedio"
  | "receitaPorColaborador"
  | "receitaPorVendedor"
  | "propostasMes"
  | "vendasFaltantes"
  | "faturamentoProjetado"

export type DerivadoApc = {
  codigo: CodigoDerivadoApc
  rotulo: string
  valor: number | null
  unidade: "BRL" | "quantidade"
  formula: string
  insumos: CampoFichaApc[]
  /** Por que não foi calculado (insumo sem confiança alta, divisor zero...). */
  indisponivel?: string
}

export const CODIGOS_DERIVADOS_APC: readonly CodigoDerivadoApc[] = [
  "ticketMedio",
  "receitaPorColaborador",
  "receitaPorVendedor",
  "propostasMes",
  "vendasFaltantes",
  "faturamentoProjetado",
]

type DefinicaoDerivado = {
  rotulo: string
  unidade: DerivadoApc["unidade"]
  formula: string
  insumos: CampoFichaApc[]
  calcular: (v: Record<string, unknown>) => number | string
}

const DEFINICOES_DERIVADOS: Record<CodigoDerivadoApc, DefinicaoDerivado> = {
  ticketMedio: {
    rotulo: "Ticket médio por venda",
    unidade: "BRL",
    formula: "faturamento mensal ÷ vendas por mês",
    insumos: ["faturamentoMensal", "vendasMes"],
    calcular: (v) => ((v.vendasMes as number) > 0 ? arredondar((v.faturamentoMensal as number) / (v.vendasMes as number)) : "Sem vendas no mês para dividir o faturamento."),
  },
  receitaPorColaborador: {
    rotulo: "Receita por colaborador",
    unidade: "BRL",
    formula: "faturamento mensal ÷ colaboradores",
    insumos: ["faturamentoMensal", "colaboradores"],
    calcular: (v) => ((v.colaboradores as number) > 0 ? arredondar((v.faturamentoMensal as number) / (v.colaboradores as number)) : "Número de colaboradores é zero."),
  },
  receitaPorVendedor: {
    rotulo: "Receita por vendedor",
    unidade: "BRL",
    formula: "faturamento mensal ÷ vendedores",
    insumos: ["faturamentoMensal", "vendedores"],
    calcular: (v) => ((v.vendedores as number) > 0 ? arredondar((v.faturamentoMensal as number) / (v.vendedores as number)) : "Não há vendedores dedicados."),
  },
  propostasMes: {
    rotulo: "Propostas por mês (estimadas)",
    unidade: "quantidade",
    formula: "vendas por mês ÷ taxa de conversão",
    insumos: ["vendasMes", "conversao"],
    calcular: (v) => ((v.conversao as number) > 0 ? Math.round((v.vendasMes as number) / (v.conversao as number)) : "Taxa de conversão é zero."),
  },
  vendasFaltantes: {
    rotulo: "Vendas faltantes para a meta",
    unidade: "quantidade",
    formula: "meta de vendas por mês − vendas por mês",
    insumos: ["metaVendasMes", "vendasMes"],
    calcular: (v) => Math.max(0, (v.metaVendasMes as number) - (v.vendasMes as number)),
  },
  faturamentoProjetado: {
    rotulo: "Faturamento mensal projetado com a meta",
    unidade: "BRL",
    formula: "faturamento mensal × (1 + meta de crescimento)",
    insumos: ["faturamentoMensal", "metaCrescimento"],
    calcular: (v) => arredondar((v.faturamentoMensal as number) * (1 + (v.metaCrescimento as MetaCrescimentoApc).pct / 100)),
  },
}

export function calcularDerivados(ficha: FichaApc): Record<CodigoDerivadoApc, DerivadoApc> {
  const resultado = {} as Record<CodigoDerivadoApc, DerivadoApc>
  for (const codigo of CODIGOS_DERIVADOS_APC) {
    const def = DEFINICOES_DERIVADOS[codigo]
    const base = { codigo, rotulo: def.rotulo, unidade: def.unidade, formula: def.formula, insumos: def.insumos }
    const semAlta = def.insumos.filter((campo) => alta(ficha, campo) === null)
    if (semAlta.length > 0) {
      resultado[codigo] = {
        ...base,
        valor: null,
        indisponivel: `Depende de ${semAlta.map((campo) => ROTULOS_CAMPOS_APC[campo].toLowerCase()).join(" e ")} com confiança alta.`,
      }
      continue
    }
    const valores = Object.fromEntries(def.insumos.map((campo) => [campo, alta(ficha, campo)]))
    const calculado = def.calcular(valores)
    resultado[codigo] = typeof calculado === "number" ? { ...base, valor: calculado } : { ...base, valor: null, indisponivel: calculado }
  }
  return resultado
}

export function formatarDerivado(derivado: DerivadoApc): string {
  if (derivado.valor === null) return "—"
  return derivado.unidade === "BRL" ? formatarBRL(derivado.valor) : formatarNumero(derivado.valor, 0)
}

// ---------------------------------------------------------------------------
// Sanity-checks
// ---------------------------------------------------------------------------

export type AlertaApc = {
  codigo: string
  bloqueante: boolean
  campos: CampoFichaApc[]
  /** Pronta para tela, em português. */
  mensagem: string
  /** Algum número da regra veio de `valorCandidato`. */
  usaCandidato: boolean
}

export type ContextoAvaliacaoApc = {
  formType: PlanoApcFormType
  /** Briefing de formulário anterior: campo ambíguo vira tratamento qualitativo, não bloqueio. */
  legado?: boolean
}

export type AvaliacaoFichaApc = {
  derivados: Record<CodigoDerivadoApc, DerivadoApc>
  alertas: AlertaApc[]
  bloqueado: boolean
}

/** "Lendo "120,00" como R$ 120,00, " para cada leitura vinda do candidato. */
function prefixoCandidato(leituras: Leitura<unknown>[]) {
  const doCandidato = leituras.filter((l): l is NonNullable<Leitura<unknown>> => !!l && l.doCandidato)
  if (doCandidato.length === 0) return ""
  return `Lendo ${doCandidato.map((l) => `"${l.bruto.trim()}" como ${formatarValorCampo(l.campo, l.valor)}`).join(" e ")}, `
}

function capitalizar(texto: string) {
  return texto.charAt(0).toUpperCase() + texto.slice(1)
}

export function avaliarFichaApc(ficha: FichaApc, contexto: ContextoAvaliacaoApc): AvaliacaoFichaApc {
  const derivados = calcularDerivados(ficha)
  const alertas: AlertaApc[] = []
  const legado = contexto.legado === true

  // Regra de consistência entre números. Em briefing legado, uma inconsistência que depende de
  // leitura não confirmada não bloqueia: aquele número não será usado como cifra.
  const consistencia = (codigo: string, leituras: Leitura<unknown>[], mensagemValor: string, mensagemCandidato: string) => {
    const usaCandidato = leituras.some((l) => l?.doCandidato)
    alertas.push({
      codigo,
      bloqueante: !(legado && usaCandidato),
      campos: leituras.filter((l): l is NonNullable<Leitura<unknown>> => !!l).map((l) => l.campo),
      mensagem: usaCandidato ? capitalizar(`${prefixoCandidato(leituras)}${mensagemCandidato}`) : mensagemValor,
      usaCandidato,
    })
  }

  const fat = ler<number>(ficha, "faturamentoMensal")
  const vendas = ler<number>(ficha, "vendasMes")
  const meta = ler<number>(ficha, "metaVendasMes")
  const clientes = ler<number>(ficha, "clientesAtivos")
  const colab = ler<number>(ficha, "colaboradores")
  const vendedores = ler<number>(ficha, "vendedores")
  const conversao = ler<number>(ficha, "conversao")
  const ciclo = ler<number>(ficha, "cicloVendasDias")
  const crescimento = ler<MetaCrescimentoApc>(ficha, "metaCrescimento")

  if (fat && vendas && clientes && vendas.valor > 0) {
    const ticket = fat.valor / vendas.valor
    if (ticket < 50 && clientes.valor > 50) {
      consistencia(
        "ticket_implausivel",
        [fat, vendas, clientes],
        `Ticket médio de ${formatarBRL(ticket)} (${formatarBRL(fat.valor)} ÷ ${formatarNumero(vendas.valor)} vendas) é baixo demais para ${formatarNumero(clientes.valor)} clientes ativos. Confira o faturamento.`,
        `o ticket médio seria ${formatarBRL(ticket)} com ${formatarNumero(clientes.valor)} clientes ativos — confirme a unidade.`,
      )
    }
  }

  if (fat && colab && fat.valor < colab.valor * 1_500) {
    consistencia(
      "faturamento_abaixo_folha",
      [fat, colab],
      `Faturamento de ${formatarBRL(fat.valor)} é menor que ${formatarBRL(colab.valor * 1_500)} (${formatarNumero(colab.valor)} colaboradores × R$ 1.500,00). Confira o faturamento ou o número de colaboradores.`,
      `o faturamento ficaria abaixo de ${formatarBRL(colab.valor * 1_500)} (${formatarNumero(colab.valor)} colaboradores × R$ 1.500,00) — confirme a unidade.`,
    )
  }

  if (vendedores && colab && vendedores.valor > colab.valor) {
    consistencia(
      "vendedores_acima_total",
      [vendedores, colab],
      `${formatarNumero(vendedores.valor)} vendedores é mais que o total de ${formatarNumero(colab.valor)} colaboradores.`,
      `haveria ${formatarNumero(vendedores.valor)} vendedores para ${formatarNumero(colab.valor)} colaboradores no total — confirme os dois números.`,
    )
  }

  if (conversao && (conversao.valor <= 0 || conversao.valor > 1)) {
    consistencia(
      "conversao_fora_da_faixa",
      [conversao],
      `Taxa de conversão de ${formatarPercentual(conversao.valor)} está fora da faixa válida (acima de 0% e até 100%).`,
      `a taxa ficaria fora da faixa válida (acima de 0% e até 100%) — confirme a taxa.`,
    )
  }

  if (!legado) {
    for (const campo of CAMPOS_CRITICOS[contexto.formType] as CampoFichaApc[]) {
      const c = ficha[campo] as Campo<unknown>
      if (c.confianca === "alta") continue
      const rotulo = ROTULOS_CAMPOS_APC[campo]
      const proposta = c.valorCandidato !== null ? ` Leitura proposta: ${formatarValorCampo(campo, c.valorCandidato)}.` : ""
      const motivo = c.confianca === "ausente" ? "não foi respondido" : "não tem leitura segura"
      alertas.push({
        codigo: `critico_${campo}`,
        bloqueante: true,
        campos: [campo],
        mensagem: `${rotulo} ${motivo}: tratado sem cifra no relatório.${proposta}${c.nota ? ` (${c.nota})` : ""}`,
        usaCandidato: c.valorCandidato !== null,
      })
    }
  }

  if (meta && vendas && meta.valor < vendas.valor) {
    alertas.push({
      codigo: "meta_abaixo_atual",
      bloqueante: false,
      campos: ["metaVendasMes", "vendasMes"],
      mensagem: capitalizar(`${prefixoCandidato([meta, vendas])}a meta de ${formatarNumero(meta.valor)} vendas por mês é menor que as ${formatarNumero(vendas.valor)} vendas atuais.`),
      usaCandidato: meta.doCandidato || vendas.doCandidato,
    })
  }

  if (crescimento && crescimento.valor.anoRef < ficha.anoVigente) {
    alertas.push({
      codigo: "meta_ano_passado",
      bloqueante: false,
      campos: ["metaCrescimento"],
      mensagem: capitalizar(`${prefixoCandidato([crescimento])}a meta de crescimento se refere a ${crescimento.valor.anoRef}, antes do ano vigente (${ficha.anoVigente}).`),
      usaCandidato: crescimento.doCandidato,
    })
  }

  if (ciclo && ciclo.valor > 180) {
    alertas.push({
      codigo: "ciclo_longo",
      bloqueante: false,
      campos: ["cicloVendasDias"],
      mensagem: capitalizar(`${prefixoCandidato([ciclo])}o ciclo de vendas de ${formatarNumero(ciclo.valor, 0)} dias passa de 6 meses.`),
      usaCandidato: ciclo.doCandidato,
    })
  }

  alertas.sort((a, b) => Number(b.bloqueante) - Number(a.bloqueante))
  return { derivados, alertas, bloqueado: alertas.some((alerta) => alerta.bloqueante) }
}

// ---------------------------------------------------------------------------
// Ficha para redação (sem tela de confirmação)
// ---------------------------------------------------------------------------

export const NOTA_INCONSISTENCIA = "Inconsistente com outro campo da ficha; tratado sem cifra no relatório."

export type FichaParaRedacao = {
  /** Ficha usada no prompt e na guarda. */
  ficha: FichaApc
  /** Avaliação da ficha original, para o activity_log. */
  avaliacaoOriginal: AvaliacaoFichaApc
  /** Avaliação da ficha de redação: derivados só com o que sobrou confirmado. */
  avaliacao: AvaliacaoFichaApc
  /** Campos com confiança alta rebaixados para ambíguo por um alerta bloqueante. */
  rebaixados: CampoFichaApc[]
}

/**
 * Nada bloqueia a geração. Um campo ambíguo já vai sem cifra. Um alerta bloqueante entre valores
 * confirmados (ex.: vendedores > colaboradores, os dois "alta") rebaixa esses campos para ambíguo,
 * para também saírem sem cifra. Alerta causado por leitura proposta (usaCandidato) não rebaixa os
 * outros campos: o suspeito é o campo ambíguo, que já está fora das cifras.
 */
export function fichaParaRedacao(ficha: FichaApc, contexto: ContextoAvaliacaoApc): FichaParaRedacao {
  const avaliacaoOriginal = avaliarFichaApc(ficha, contexto)
  const rebaixados = new Set<CampoFichaApc>()
  for (const alerta of avaliacaoOriginal.alertas) {
    if (!alerta.bloqueante || alerta.usaCandidato) continue
    for (const campo of alerta.campos) if ((ficha[campo] as Campo<unknown>).confianca === "alta") rebaixados.add(campo)
  }

  let redacao = ficha
  for (const campo of rebaixados) {
    const c = ficha[campo] as Campo<unknown>
    redacao = { ...redacao, [campo]: { bruto: c.bruto, valor: null, valorCandidato: c.valor, confianca: "ambigua", nota: NOTA_INCONSISTENCIA } }
  }

  return { ficha: redacao, avaliacaoOriginal, avaliacao: avaliarFichaApc(redacao, contexto), rebaixados: [...rebaixados] }
}
