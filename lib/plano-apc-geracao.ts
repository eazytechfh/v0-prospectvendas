// Geração do Plano APC com guarda: gera, verifica, regenera UMA vez citando as violações;
// se falhar de novo, devolve as violações e o chamador não publica.
// Entrega 5: o bloco ACOES_APC é extraído e removido; as tabelas da seção 8 são montadas aqui.

import type { FormSubmission } from "./form-submissions"
import {
  extrairBlocoAcoes,
  montarPedidoAcoes,
  montarSecaoExecucao,
  secoesDoPlanoDeAcao,
  titulosDasAcoes,
  validarAcoesApc,
  type AcaoApc,
} from "./plano-apc-calendario"
import { dataVigente } from "./plano-apc-extract"
import { TIPOS_CORRIGIVEIS, verificarPlanoApc, type ViolacaoGuarda } from "./plano-apc-guard"
import { inserirIndice, separarParagrafos } from "./plano-apc-indice"
import type { AvaliacaoFichaApc } from "./plano-apc-metrics"
import { buildPlanoApcPrompt } from "./plano-apc-prompt"
import type { FichaApcEnvelope } from "./plano-apc-types"

export type GerarTexto = (pedido: { system: string; user: string }) => Promise<{ text: string; tokensUsed: number | null }>
export type ExtrairAcoes = (pedido: ReturnType<typeof montarPedidoAcoes>) => Promise<{ data: unknown; tokensUsed: number | null }>

export type ResultadoGeracaoPlano =
  | {
      ok: true
      markdown: string
      tokensUsed: number
      tentativas: number
      violacoesPrimeiraTentativa: ViolacaoGuarda[]
      /** Avisos da guarda (repetição) do texto publicado: só para o activity_log. */
      avisos: ViolacaoGuarda[]
      acoes: AcaoApc[]
      /** O bloco veio ausente/inválido e as ações vieram da chamada curta. */
      acoesRecuperadas: string | null
    }
  | { ok: false; markdown: string; tokensUsed: number; tentativas: number; violacoes: ViolacaoGuarda[]; avisos: ViolacaoGuarda[] }

export const MAX_TENTATIVAS_PLANO = 2

export class AcoesIndisponiveisError extends Error {}

export async function gerarPlanoComGuarda(entrada: {
  submission: FormSubmission
  envelope: FichaApcEnvelope
  avaliacao: AvaliacaoFichaApc
  agora: Date
  gerar: GerarTexto
  extrairAcoes: ExtrairAcoes
}): Promise<ResultadoGeracaoPlano> {
  let tokensUsed = 0
  let violacoesAnteriores: ViolacaoGuarda[] = []
  let primeira: ViolacaoGuarda[] = []
  let avisos: ViolacaoGuarda[] = []
  let texto = ""

  for (let tentativa = 1; tentativa <= MAX_TENTATIVAS_PLANO; tentativa += 1) {
    const prompt = buildPlanoApcPrompt(entrada.submission, {
      envelope: entrada.envelope,
      avaliacao: entrada.avaliacao,
      agora: entrada.agora,
      violacoesAnteriores: violacoesAnteriores.map((v) => v.mensagem),
    })
    const resposta = await entrada.gerar({ system: prompt.system, user: prompt.user })
    tokensUsed += resposta.tokensUsed ?? 0

    // O bloco sai do texto antes da guarda e nunca chega ao PDF.
    const bloco = extrairBlocoAcoes(resposta.text)
    texto = separarParagrafos(bloco.texto)

    const guarda = verificarPlanoApc(texto, { ficha: entrada.envelope.ficha, avaliacao: entrada.avaliacao, anosPermitidos: prompt.anosPermitidos })
    if (tentativa === 1) primeira = guarda.violacoes
    // Avisos (repetição) não reprovam nem regeneram.
    avisos = guarda.avisos
    if (!guarda.ok) {
      // Só violações de estilo na última tentativa: publica e registra como aviso.
      const soCorrigiveis = guarda.violacoes.every((v) => TIPOS_CORRIGIVEIS.has(v.tipo))
      if (!(tentativa === MAX_TENTATIVAS_PLANO && soCorrigiveis)) {
        violacoesAnteriores = guarda.violacoes
        continue
      }
      avisos = [...guarda.avisos, ...guarda.violacoes]
    }

    let acoes = bloco.acoes
    let acoesRecuperadas: string | null = null
    if (!acoes) {
      // Nunca inferir do markdown livre: segunda chamada curta só com as seções 7.1-7.6.
      const secoes = secoesDoPlanoDeAcao(texto)
      if (!secoes) throw new AcoesIndisponiveisError("O texto gerado não tem as seções 7.1 a 7.6.")
      const recuperado = await entrada.extrairAcoes(montarPedidoAcoes(secoes))
      tokensUsed += recuperado.tokensUsed ?? 0
      try {
        acoes = validarAcoesApc(recuperado.data)
      } catch (erro) {
        throw new AcoesIndisponiveisError(`Não foi possível obter os atributos das ações: ${(erro as Error).message}`)
      }
      acoesRecuperadas = bloco.erro
    }

    const { anoVigente, mesVigente } = dataVigente(entrada.agora)
    const secao8 = montarSecaoExecucao(acoes, { titulos: titulosDasAcoes(texto), anoVigente, mesVigente })
    return {
      ok: true,
      // Entrega 6: o índice é gerado aqui, dentro do markdown, e fica editável.
      markdown: `${inserirIndice(`${texto}\n\n${secao8}`)}\n`,
      tokensUsed,
      tentativas: tentativa,
      violacoesPrimeiraTentativa: primeira,
      avisos,
      acoes,
      acoesRecuperadas,
    }
  }

  return { ok: false, markdown: texto, tokensUsed, tentativas: MAX_TENTATIVAS_PLANO, violacoes: violacoesAnteriores, avisos }
}
