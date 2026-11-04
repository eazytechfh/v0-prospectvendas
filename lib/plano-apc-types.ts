// Contrato da ficha APC (Entrega 1). Este arquivo não importa nada do projeto para
// poder ser usado por form-submissions.ts sem dependência circular.

export type PlanoApcFormType = "apc_servicos" | "apc_contabilidade"

export const PLANO_APC_FORM_TYPES: readonly PlanoApcFormType[] = ["apc_servicos", "apc_contabilidade"]

export function isPlanoApcFormType(value: unknown): value is PlanoApcFormType {
  return value === "apc_servicos" || value === "apc_contabilidade"
}

export type ConfiancaCampoApc = "alta" | "ambigua" | "ausente"

/**
 * - `valor` só é preenchido quando `confianca === "alta"`.
 * - `valorCandidato` é a leitura mais provável de um campo ambíguo. Serve apenas para
 *   sanity-checks e confirmação humana: NUNCA pode entrar no prompt, relatório ou PDF.
 * - Campo ausente: `valor` e `valorCandidato` nulos.
 */
export type Campo<T> = {
  bruto: string
  valor: T | null
  valorCandidato: T | null
  confianca: ConfiancaCampoApc
  nota?: string
}

export type MetaCrescimentoApc = { pct: number; anoRef: number }
export type CrmApc = { usa: boolean; nome: string | null }

export type FichaApc = {
  anoVigente: number
  mesVigente: number
  empresa: {
    nomeFantasia: string
    razaoSocial: string
    responsavel: string
    cidade: string
  }
  faturamentoMensal: Campo<number>
  vendasMes: Campo<number>
  metaVendasMes: Campo<number>
  clientesAtivos: Campo<number>
  colaboradores: Campo<number>
  vendedores: Campo<number>
  conversao: Campo<number>
  cicloVendasDias: Campo<number>
  metaCrescimento: Campo<MetaCrescimentoApc>
  canaisAquisicao: Campo<string[]>
  crm: Campo<CrmApc>
  icp: Campo<string>
  diferencial: Campo<string>
  concorrentes: Campo<string>
  motivoPerda: Campo<string>
  objecoes: Campo<string>
  tratamentoObjecoes: Campo<string>
  estruturaEquipe: Campo<string>
  remuneracao: Campo<string>
  treinamento: Campo<string>
  gargaloPrincipal: Campo<string>
  visaoLongoPrazo: Campo<string>
}

/** Campos da ficha que seguem o contrato `Campo<T>`. */
export type CampoFichaApc = Exclude<keyof FichaApc, "anoVigente" | "mesVigente" | "empresa">

export const CAMPOS_NUMERICOS_APC = [
  "faturamentoMensal",
  "vendasMes",
  "metaVendasMes",
  "clientesAtivos",
  "colaboradores",
  "vendedores",
  "conversao",
  "cicloVendasDias",
] as const satisfies readonly CampoFichaApc[]

export const CAMPOS_DISSERTATIVOS_APC = [
  "icp",
  "diferencial",
  "concorrentes",
  "motivoPerda",
  "objecoes",
  "tratamentoObjecoes",
  "estruturaEquipe",
  "remuneracao",
  "treinamento",
  "gargaloPrincipal",
  "visaoLongoPrazo",
] as const satisfies readonly CampoFichaApc[]

export const CAMPOS_FICHA_APC: readonly CampoFichaApc[] = [
  ...CAMPOS_NUMERICOS_APC,
  "metaCrescimento",
  "canaisAquisicao",
  "crm",
  ...CAMPOS_DISSERTATIVOS_APC,
]

/**
 * Campos que, quando existem no formulário e foram respondidos de forma ambígua,
 * geram alerta bloqueante na avaliação (Entrega 2). A geração não é impedida: o alerta é
 * registrado no activity_log e o campo vai para o relatório sem cifra.
 *
 * apc_contabilidade inclui `clientesAtivos`: a receita de um escritório contábil é
 * recorrente e vem da carteira (honorários mensais), não das vendas novas do mês.
 * Sem a carteira confirmada não existe base para validar o faturamento.
 */
export const CAMPOS_CRITICOS: Record<PlanoApcFormType, (keyof FichaApc)[]> = {
  apc_servicos: ["faturamentoMensal", "vendasMes", "conversao"],
  apc_contabilidade: ["faturamentoMensal", "vendasMes", "clientesAtivos"],
}

export type AlteracaoConfirmacaoApc = {
  campo: string
  de: unknown
  para: unknown
}

export type ConfirmacaoApc = {
  confirmadoEm: string
  confirmadoPor: string
  alteracoes: AlteracaoConfirmacaoApc[]
}

export const FICHA_APC_VERSAO = 1 as const

export type FichaApcEnvelope = {
  versao: typeof FICHA_APC_VERSAO
  sourceHash: string
  extraidoEm: string
  ficha: FichaApc
  confirmacao: ConfirmacaoApc | null
}

/** Origem apontada pelo LLM. Ele não devolve valores, só onde o dado está. */
export type OrigemCampoApc = {
  campo: string
  trechoBruto: string
  perguntaOriginal: string
}

export type ExtracaoOrigensApc = {
  campos: OrigemCampoApc[]
}
