// Geração do Plano APC com guarda: gera, verifica, regenera UMA vez citando as violações;
// se falhar de novo, devolve as violações e o chamador não publica.

import type { FormSubmission } from "./form-submissions"
import { verificarPlanoApc, type ViolacaoGuarda } from "./plano-apc-guard"
import type { AvaliacaoFichaApc } from "./plano-apc-metrics"
import { buildPlanoApcPrompt } from "./plano-apc-prompt"
import type { FichaApcEnvelope } from "./plano-apc-types"

export type GerarTexto = (pedido: { system: string; user: string }) => Promise<{ text: string; tokensUsed: number | null }>

export type ResultadoGeracaoPlano =
  | { ok: true; markdown: string; tokensUsed: number; tentativas: number; violacoesPrimeiraTentativa: ViolacaoGuarda[] }
  | { ok: false; markdown: string; tokensUsed: number; tentativas: number; violacoes: ViolacaoGuarda[] }

export const MAX_TENTATIVAS_PLANO = 2

export async function gerarPlanoComGuarda(entrada: {
  submission: FormSubmission
  envelope: FichaApcEnvelope
  avaliacao: AvaliacaoFichaApc
  agora: Date
  gerar: GerarTexto
}): Promise<ResultadoGeracaoPlano> {
  let tokensUsed = 0
  let violacoesAnteriores: ViolacaoGuarda[] = []
  let primeira: ViolacaoGuarda[] = []
  let markdown = ""

  for (let tentativa = 1; tentativa <= MAX_TENTATIVAS_PLANO; tentativa += 1) {
    const prompt = buildPlanoApcPrompt(entrada.submission, {
      envelope: entrada.envelope,
      avaliacao: entrada.avaliacao,
      agora: entrada.agora,
      violacoesAnteriores: violacoesAnteriores.map((v) => v.mensagem),
    })
    const resposta = await entrada.gerar({ system: prompt.system, user: prompt.user })
    tokensUsed += resposta.tokensUsed ?? 0
    markdown = resposta.text

    const guarda = verificarPlanoApc(markdown, { ficha: entrada.envelope.ficha, avaliacao: entrada.avaliacao, anosPermitidos: prompt.anosPermitidos })
    if (tentativa === 1) primeira = guarda.violacoes
    if (guarda.ok) return { ok: true, markdown, tokensUsed, tentativas: tentativa, violacoesPrimeiraTentativa: primeira }
    violacoesAnteriores = guarda.violacoes
  }

  return { ok: false, markdown, tokensUsed, tentativas: MAX_TENTATIVAS_PLANO, violacoes: violacoesAnteriores }
}
