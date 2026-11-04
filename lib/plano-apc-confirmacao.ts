// Entrega 3: edição e confirmação humana da ficha APC. Funções puras, sem IO,
// importáveis no cliente (a tela recalcula derivados e alertas sem ir ao servidor).

import { avaliarFichaApc, type AvaliacaoFichaApc, type ContextoAvaliacaoApc } from "./plano-apc-metrics"
import { campoAlta, campoAusente } from "./plano-apc-parsers"
import {
  CAMPOS_NUMERICOS_APC,
  type AlteracaoConfirmacaoApc,
  type Campo,
  type CampoFichaApc,
  type FichaApc,
  type FichaApcEnvelope,
  type MetaCrescimentoApc,
} from "./plano-apc-types"

/** Campos que a tela de confirmação mostra e permite editar. */
export const CAMPOS_EDITAVEIS_APC = [...CAMPOS_NUMERICOS_APC, "metaCrescimento"] as const satisfies readonly CampoFichaApc[]
export type CampoEditavelApc = (typeof CAMPOS_EDITAVEIS_APC)[number]

export function campoEditavel(campo: unknown): campo is CampoEditavelApc {
  return typeof campo === "string" && (CAMPOS_EDITAVEIS_APC as readonly string[]).includes(campo)
}

export const NOTA_CONFIRMADO_MANUALMENTE = "Valor confirmado manualmente na tela de confirmação."
export const NOTA_REMOVIDO_MANUALMENTE = "Valor removido manualmente na tela de confirmação."

export class EdicaoFichaInvalidaError extends Error {}

const CONTAGENS = new Set<CampoFichaApc>(["vendasMes", "metaVendasMes", "clientesAtivos", "colaboradores", "vendedores"])

/** Valida e normaliza o valor digitado. `null` remove o valor (campo vira ausente). */
export function validarValorEdicao(campo: CampoEditavelApc, valor: unknown): number | MetaCrescimentoApc | null {
  if (valor === null) return null

  if (campo === "metaCrescimento") {
    const meta = valor as Partial<MetaCrescimentoApc> | null
    if (typeof meta !== "object" || meta === null || typeof meta.pct !== "number" || typeof meta.anoRef !== "number") {
      throw new EdicaoFichaInvalidaError("Informe o percentual e o ano da meta de crescimento.")
    }
    if (!Number.isFinite(meta.pct) || meta.pct < 0 || meta.pct > 10_000) throw new EdicaoFichaInvalidaError("Percentual de crescimento inválido.")
    if (!Number.isInteger(meta.anoRef) || meta.anoRef < 2000 || meta.anoRef > 2100) throw new EdicaoFichaInvalidaError("Ano da meta inválido.")
    return { pct: meta.pct, anoRef: meta.anoRef }
  }

  if (typeof valor !== "number" || !Number.isFinite(valor)) throw new EdicaoFichaInvalidaError("Informe um número válido.")
  if (valor < 0) throw new EdicaoFichaInvalidaError("O valor não pode ser negativo.")
  if (CONTAGENS.has(campo) && !Number.isInteger(valor)) throw new EdicaoFichaInvalidaError("Informe um número inteiro.")
  if (campo === "conversao" && valor > 1) throw new EdicaoFichaInvalidaError("A taxa de conversão vai de 0% a 100%.")
  return Math.round(valor * 100) / 100
}

/** Leitura que a tela mostra para um campo: o valor, ou a proposta quando ambíguo. */
export function leituraAtual(campo: Campo<unknown>): unknown {
  return campo.valor ?? campo.valorCandidato
}

export function aplicarEdicaoFicha(
  ficha: FichaApc,
  campo: CampoEditavelApc,
  valorBruto: unknown,
): { ficha: FichaApc; alteracao: AlteracaoConfirmacaoApc } {
  const valor = validarValorEdicao(campo, valorBruto)
  const atual = ficha[campo] as Campo<unknown>
  const novo: Campo<unknown> = valor === null ? campoAusente(atual.bruto, NOTA_REMOVIDO_MANUALMENTE) : campoAlta(atual.bruto, valor, NOTA_CONFIRMADO_MANUALMENTE)
  return {
    ficha: { ...ficha, [campo]: novo },
    alteracao: { campo, de: leituraAtual(atual), para: valor },
  }
}

/** Junta alterações do mesmo campo numa só (primeiro "de", último "para"). */
export function consolidarAlteracoes(alteracoes: readonly AlteracaoConfirmacaoApc[]): AlteracaoConfirmacaoApc[] {
  const porCampo = new Map<string, AlteracaoConfirmacaoApc>()
  for (const alteracao of alteracoes) {
    const anterior = porCampo.get(alteracao.campo)
    porCampo.set(alteracao.campo, anterior ? { campo: alteracao.campo, de: anterior.de, para: alteracao.para } : alteracao)
  }
  return [...porCampo.values()].filter((a) => JSON.stringify(a.de) !== JSON.stringify(a.para))
}

export class FichaBloqueadaError extends Error {
  constructor(readonly avaliacao: AvaliacaoFichaApc) {
    super(`A ficha tem ${avaliacao.alertas.filter((a) => a.bloqueante).length} bloqueio(s) aberto(s).`)
  }
}

export function confirmarFicha(
  envelope: FichaApcEnvelope,
  entrada: {
    confirmadoPor: string
    equipe: readonly string[]
    alteracoes: readonly AlteracaoConfirmacaoApc[]
    agora: Date
    contexto: ContextoAvaliacaoApc
  },
): { envelope: FichaApcEnvelope; avaliacao: AvaliacaoFichaApc } {
  const confirmadoPor = entrada.confirmadoPor.trim()
  if (!confirmadoPor || !entrada.equipe.includes(confirmadoPor)) {
    throw new EdicaoFichaInvalidaError("Selecione quem está confirmando, entre os nomes da equipe.")
  }
  const avaliacao = avaliarFichaApc(envelope.ficha, entrada.contexto)
  if (avaliacao.bloqueado) throw new FichaBloqueadaError(avaliacao)

  // Só registra alteração que corresponde ao estado atual da ficha.
  const alteracoes = consolidarAlteracoes(entrada.alteracoes).filter((alteracao) => {
    if (!campoEditavel(alteracao.campo)) return false
    const campo = envelope.ficha[alteracao.campo] as Campo<unknown>
    return JSON.stringify(campo.valor) === JSON.stringify(alteracao.para)
  })

  return {
    envelope: { ...envelope, confirmacao: { confirmadoEm: entrada.agora.toISOString(), confirmadoPor, alteracoes } },
    avaliacao,
  }
}

/** Lista "Nome A,Nome B" da variável EQUIPE_PLANO_APC. */
export function lerEquipe(valor: string | undefined): string[] {
  return (valor ?? "")
    .split(",")
    .map((nome) => nome.trim())
    .filter(Boolean)
}
