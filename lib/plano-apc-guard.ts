// Entrega 4: guarda determinística sobre o markdown escrito pelo LLM, antes do PDF.
// Roda só sobre o texto do LLM; tabelas e índice montados pelo código entram depois.

import { formatarValorCampo, formatarBRL, formatarNumero, formatarPercentual, type AvaliacaoFichaApc } from "./plano-apc-metrics"
import { CAMPOS_SUMARIO_OBRIGATORIO, TERMOS_PROIBIDOS_PLANO_APC } from "./plano-apc-prompt"
import { CAMPOS_NUMERICOS_APC, type Campo, type CampoFichaApc, type FichaApc, type MetaCrescimentoApc } from "./plano-apc-types"

export type ViolacaoGuarda = {
  tipo:
    | "valor_reais"
    | "ano"
    | "candidato"
    | "repeticao"
    | "termo_proibido"
    | "mes"
    | "investimento"
    | "sumario_sem_numero"
    | "adjetivo_no_lugar_de_numero"
  trecho: string
  mensagem: string
}

/**
 * Violações de estilo: disparam a regeneração, mas se persistirem na última tentativa o plano é
 * publicado e elas vão para o log como aviso. As demais violações impedem a publicação.
 */
export const TIPOS_CORRIGIVEIS: ReadonlySet<ViolacaoGuarda["tipo"]> = new Set(["sumario_sem_numero", "adjetivo_no_lugar_de_numero"])

const ADJETIVO_DE_GRANDEZA = /\b(alt[oa]s?\s+valor|elevad[oa]s?|expressiv[oa]s?|relevantes?|significativ[oa]s?|robust[oa]s?|consider[áa]ve(?:l|is)|vultos[oa]s?|sólid[oa]s?|consolidad[oa]s?)\b/i

/** Assunto com número na ficha → como ele aparece no texto. */
const ASSUNTOS_NUMERICOS: { campo: CampoFichaApc | "ticketMedio"; regex: RegExp }[] = [
  { campo: "faturamentoMensal", regex: /\b(faturamento|receita)\b/gi },
  { campo: "ticketMedio", regex: /\bticket\b/gi },
  { campo: "clientesAtivos", regex: /\b(base\s+(?:\S+\s+){0,2}de\s+clientes|carteira(?:\s+de\s+clientes)?|clientes\s+ativos)\b/gi },
  { campo: "vendedores", regex: /\b(equipe|time|estrutura)\s+(?:\S+\s+){0,2}(?:comercial|de\s+vendas|em\s+vendas)\b/gi },
]

// Seção ausente não é seção sem números; a estrutura é validada em secoesDoPlanoDeAcao.
function secaoSumario(markdown: string): string | null {
  const inicio = markdown.search(/^##\s+1\.\s/m)
  if (inicio < 0) return null
  const resto = markdown.slice(inicio).replace(/^[^\n]*\n/, "")
  const fim = resto.search(/^##\s+(?!#)/m)
  return fim < 0 ? resto : resto.slice(0, fim)
}

/**
 * `violacoes` reprovam a publicação e disparam a regeneração. `avisos` (repetição de número)
 * só vão para o activity_log: repetir o número central 3 a 5 vezes num relatório longo é normal.
 */
export type ResultadoGuarda = { ok: boolean; violacoes: ViolacaoGuarda[]; avisos: ViolacaoGuarda[] }

/**
 * Termos de dinheiro gasto: bloqueiam quando vêm com cifra ou percentual na mesma frase.
 * "Orçamento" fica de fora: em vendas é a proposta enviada ao cliente ("30% dos orçamentos
 * viram venda", "área de orçamento" na Blumen). "Orçamento de R$ X" já cai na regra do R$.
 */
const TERMO_INVESTIMENTO = /\b(investimentos?|investir|aportes?|mensalidades?|verbas?|pre[çc]os?|custos?|custar)\b/i
/** Verba ou orçamento de mídia/anúncios bloqueia mesmo sem número. */
const VERBA_MIDIA = /\b(?:verbas?|or[çc]amentos?)\s+(?:de|para|em|com)\s+(?:m[íi]dia|an[úu]ncios?|tr[áa]fego|publicidade|marketing|impulsionamento)/i
const NUMERO_DE_DINHEIRO = /R\$\s?\d|\b\d+(?:[.,]\d+)?\s*(?:%|por cento|mil\b|milh)/i

function semAcento(texto: string) {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
}

function escapar(texto: string) {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/** Ocorrências de um número formatado sem fazer parte de um número maior. */
function contarOcorrencias(texto: string, alvo: string) {
  const regex = new RegExp(`(?<![\\d.,])${escapar(alvo)}(?![\\d]|[.,]\\d)`, "g")
  return [...texto.matchAll(regex)].length
}

type ValoresCanonicos = {
  reais: Set<string>
  /** Números distintivos (R$, %, inteiros >= 10) para a regra de repetição. */
  distintivos: string[]
  inteiros: Set<number>
  candidatos: { campo: CampoFichaApc; texto: string }[]
}

function valoresCanonicos(ficha: FichaApc, avaliacao: AvaliacaoFichaApc): ValoresCanonicos {
  const reais = new Set<string>()
  const distintivos = new Set<string>()
  const inteiros = new Set<number>()
  const candidatos: ValoresCanonicos["candidatos"] = []

  const registrar = (campo: CampoFichaApc, valor: unknown) => {
    if (campo === "faturamentoMensal" && typeof valor === "number") {
      reais.add(formatarBRL(valor))
      distintivos.add(formatarBRL(valor))
    } else if (campo === "conversao" && typeof valor === "number") {
      distintivos.add(formatarPercentual(valor))
    } else if (campo === "metaCrescimento") {
      distintivos.add(`${formatarNumero((valor as MetaCrescimentoApc).pct)}%`)
    } else if (typeof valor === "number") {
      inteiros.add(valor)
      if (valor >= 10) distintivos.add(formatarNumero(valor))
    }
  }

  for (const campo of [...CAMPOS_NUMERICOS_APC, "metaCrescimento"] as CampoFichaApc[]) {
    const c = ficha[campo] as Campo<unknown>
    if (c.confianca === "alta" && c.valor !== null) registrar(campo, c.valor)
  }
  for (const derivado of Object.values(avaliacao.derivados)) {
    if (derivado.valor === null) continue
    if (derivado.unidade === "BRL") {
      reais.add(formatarBRL(derivado.valor))
      distintivos.add(formatarBRL(derivado.valor))
    } else {
      inteiros.add(derivado.valor)
      if (derivado.valor >= 10) distintivos.add(formatarNumero(derivado.valor, 0))
    }
  }

  for (const campo of [...CAMPOS_NUMERICOS_APC, "metaCrescimento"] as CampoFichaApc[]) {
    const c = ficha[campo] as Campo<unknown>
    if (c.confianca === "alta" || c.valorCandidato === null) continue
    // Ciclo não é vigiado: o prompt exige janelas relativas ("nos primeiros 30 dias"), e um
    // candidato de 30 dias seria indistinguível delas.
    if (campo === "cicloVendasDias") continue
    // Inteiro pequeno ("2") aparece no texto por outros motivos; só vigia valores distintivos.
    if (typeof c.valorCandidato === "number" && campo !== "faturamentoMensal" && campo !== "conversao" && c.valorCandidato < 10) continue
    if (typeof c.valorCandidato === "number" && inteiros.has(c.valorCandidato)) continue
    const texto = campo === "metaCrescimento" ? `${formatarNumero((c.valorCandidato as MetaCrescimentoApc).pct)}%` : formatarValorCampo(campo, c.valorCandidato)
    candidatos.push({ campo, texto })
  }
  // Candidato com o mesmo texto de um valor confirmado (ex.: 30% de conversão) não é violação.
  const filtrados = candidatos.filter((candidato) => !distintivos.has(candidato.texto))
  candidatos.length = 0
  candidatos.push(...filtrados)

  return { reais, distintivos: [...distintivos], inteiros, candidatos }
}

const REGEX_REAIS = /R\$\s?\d[\d.]*(?:,\d+)?(?:\s*(?:mil|milh(?:ão|ões|ao|oes)|mi|bi|k)\b)?/gi

export function verificarPlanoApc(
  markdown: string,
  contexto: { ficha: FichaApc; avaliacao: AvaliacaoFichaApc; anosPermitidos: readonly number[] },
): ResultadoGuarda {
  const violacoes: ViolacaoGuarda[] = []
  const canonicos = valoresCanonicos(contexto.ficha, contexto.avaliacao)
  const permitidos = new Set(contexto.anosPermitidos)
  // Títulos não contam para repetição ("7.3." etc.).
  const corpo = markdown.split("\n").filter((linha) => !/^#{1,6}\s/.test(linha)).join("\n")

  for (const match of markdown.matchAll(REGEX_REAIS)) {
    const trecho = match[0].replace(/ /g, " ").trim()
    if (!canonicos.reais.has(trecho)) {
      violacoes.push({ tipo: "valor_reais", trecho, mensagem: `"${trecho}" não é um valor da ficha nem dos derivados (ou foi reformatado).` })
    }
  }

  for (const match of markdown.matchAll(/(?<![\d.,R$])\b(20\d{2})\b(?![.,]\d)/g)) {
    const ano = Number(match[1])
    const depois = markdown.slice((match.index ?? 0) + match[0].length, (match.index ?? 0) + match[0].length + 15)
    if (permitidos.has(ano) || canonicos.inteiros.has(ano) || /^\s*(clientes|vendas|pessoas|reais|propostas|contratos)/i.test(depois)) continue
    violacoes.push({ tipo: "ano", trecho: match[1], mensagem: `Ano ${ano} fora da lista permitida (${[...permitidos].join(", ")}).` })
  }

  for (const candidato of canonicos.candidatos) {
    if (contarOcorrencias(markdown, candidato.texto) > 0) {
      violacoes.push({ tipo: "candidato", trecho: candidato.texto, mensagem: `"${candidato.texto}" é uma leitura não confirmada de ${candidato.campo} e não pode aparecer.` })
    }
  }

  // Aviso, não bloqueio: não reprova, não regenera; só registra.
  const avisos: ViolacaoGuarda[] = []
  for (const valor of canonicos.distintivos) {
    const vezes = contarOcorrencias(corpo, valor)
    if (vezes > 2) avisos.push({ tipo: "repeticao", trecho: valor, mensagem: `"${valor}" aparece ${vezes} vezes.` })
  }

  // Valor de investimento ou verba: a frase fala de dinheiro gasto e tem cifra/percentual,
  // ou fala de verba de mídia/anúncios com ou sem número.
  // O número precisa estar perto do termo e não ser um valor da ficha: "meta de 25% ... investir
  // de forma contínua" (caso real da Blumen) não é investimento.
  const numeroDeInvestimento = (frase: string) => {
    for (const termo of frase.matchAll(new RegExp(TERMO_INVESTIMENTO.source, "gi"))) {
      const inicio = termo.index ?? 0
      const janela = frase.slice(Math.max(0, inicio - 30), inicio + termo[0].length + 60)
      for (const numero of janela.matchAll(new RegExp(NUMERO_DE_DINHEIRO.source, "gi"))) {
        const completo = janela.slice(numero.index ?? 0).match(/^R\$\s?[\d.,]+|^[\d.,]+\s*%/)?.[0]?.replace(/\s+%/, "%").trim()
        if (!completo || !canonicos.distintivos.includes(completo)) return true
      }
    }
    return false
  }
  for (const frase of corpo.split(/(?<=[.!?;])\s+|\n+/)) {
    const midia = frase.match(VERBA_MIDIA)
    if (midia || numeroDeInvestimento(frase)) {
      const trecho = frase.trim().slice(0, 160)
      violacoes.push({ tipo: "investimento", trecho, mensagem: `Valor de investimento ou verba no texto: "${trecho}".` })
    }
  }

  // Sumário Executivo declara com número cada campo obrigatório de confiança alta.
  const sumario = secaoSumario(markdown)
  if (sumario !== null) {
    for (const campo of CAMPOS_SUMARIO_OBRIGATORIO) {
      const c = contexto.ficha[campo] as Campo<unknown>
      if (c.confianca !== "alta" || c.valor === null) continue
      const valor = campo === "metaCrescimento" ? `${formatarNumero((c.valor as MetaCrescimentoApc).pct)}%` : formatarValorCampo(campo, c.valor)
      if (contarOcorrencias(sumario, valor) === 0) {
        violacoes.push({ tipo: "sumario_sem_numero", trecho: valor, mensagem: `O Sumário Executivo precisa declarar ${campo} com o valor "${valor}".` })
      }
    }
  }

  // Adjetivo no lugar de número disponível ("ticket médio de alto valor" com o ticket na ficha).
  const disponivel = (campo: CampoFichaApc | "ticketMedio") =>
    campo === "ticketMedio" ? contexto.avaliacao.derivados.ticketMedio.valor !== null : (contexto.ficha[campo] as Campo<unknown>).confianca === "alta"
  for (const assunto of ASSUNTOS_NUMERICOS) {
    if (!disponivel(assunto.campo)) continue
    for (const match of corpo.matchAll(assunto.regex)) {
      const inicio = match.index ?? 0
      const janela = corpo.slice(Math.max(0, inicio - 25), inicio + match[0].length + 35).split(/[.;\n]/).find((parte) => parte.includes(match[0])) ?? ""
      const adjetivo = janela.match(ADJETIVO_DE_GRANDEZA)
      // Se a janela já traz um número, o adjetivo acompanha o dado e não o substitui.
      if (adjetivo && !/\d/.test(janela)) {
        violacoes.push({ tipo: "adjetivo_no_lugar_de_numero", trecho: janela.trim(), mensagem: `"${janela.trim()}": use o número de ${assunto.campo} em vez de "${adjetivo[0]}".` })
      }
    }
  }

  // O LLM nunca escreve nome de mês: o calendário é rotulado pelo código. Com acento,
  // porque "marco" (sem acento) é palavra comum.
  for (const match of markdown.matchAll(/\b(janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b/giu)) {
    violacoes.push({ tipo: "mes", trecho: match[1], mensagem: `Nome de mês ("${match[1]}"): use janelas relativas ("nos primeiros 30 dias").` })
  }

  const normalizado = semAcento(markdown)
  for (const termo of TERMOS_PROIBIDOS_PLANO_APC) {
    const regex = new RegExp(`\\b${escapar(semAcento(termo))}\\b`, "g")
    if (regex.test(normalizado)) violacoes.push({ tipo: "termo_proibido", trecho: termo, mensagem: `Termo proibido: "${termo}".` })
  }

  return { ok: violacoes.length === 0, violacoes, avisos }
}
