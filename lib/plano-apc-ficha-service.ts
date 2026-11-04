// Carregamento da ficha para a tela de confirmação e para a geração. Servidor apenas.

import { savePlanoApcFicha, type FormSubmission } from "./form-submissions"
import { generateStructuredWithOpenAI } from "./openai"
import { formularioLegado } from "./plano-apc-catalog"
import { lerEquipe } from "./plano-apc-confirmacao"
import { getOrCreateFichaApcDetalhado, type DependenciasFichaApc, type ResultadoFichaApc } from "./plano-apc-extract"
import { isPlanoApcFormType, type FichaApcEnvelope, type PlanoApcFormType } from "./plano-apc-types"

export type FichaCarregada = ResultadoFichaApc & {
  formType: PlanoApcFormType
  legado: boolean
  /** false quando a extração por IA falhou e a ficha veio só do catálogo, sem ser gravada. */
  persistida: boolean
  aviso: string | null
}

/**
 * Cria ou reutiliza a ficha. Se a chamada à OpenAI falhar, a tela de confirmação abre mesmo
 * assim com o que o catálogo leu, SEM gravar: a ficha só é persistida quando o operador edita
 * ou confirma, e aí já passou por revisão humana.
 */
export async function carregarFichaApc(
  submission: FormSubmission,
  dependencias: Pick<DependenciasFichaApc, "extrairOrigens" | "salvarFicha" | "agora"> = {},
): Promise<FichaCarregada> {
  if (!isPlanoApcFormType(submission.form_type)) throw new Error("A ficha APC só existe para formulários APC.")
  const extrair = dependencias.extrairOrigens ?? ((pedido) => generateStructuredWithOpenAI(pedido))
  const salvar = dependencias.salvarFicha ?? savePlanoApcFicha
  let falha: string | null = null

  // `agora: undefined` sobrescreveria o padrão no spread de getOrCreateFichaApcDetalhado.
  const resultado = await getOrCreateFichaApcDetalhado(submission, {
    ...(dependencias.agora ? { agora: dependencias.agora } : {}),
    extrairOrigens: async (pedido) => {
      try {
        return await extrair(pedido)
      } catch (erro) {
        falha = erro instanceof Error ? erro.message : String(erro)
        return { data: { campos: [] }, tokensUsed: null }
      }
    },
    salvarFicha: async (id, envelope) => {
      if (!falha) await salvar(id, envelope)
    },
  })

  return {
    ...resultado,
    formType: submission.form_type,
    legado: formularioLegado(submission.form_type, submission.answers ?? []),
    persistida: !falha,
    aviso: falha
      ? `A leitura por IA falhou (${falha}). A ficha mostra só o que o catálogo identificou e será gravada quando você editar ou confirmar.`
      : null,
  }
}

export function equipePlanoApc() {
  return lerEquipe(process.env.EQUIPE_PLANO_APC)
}

export function contextoAvaliacao(ficha: Pick<FichaCarregada, "formType" | "legado">) {
  return { formType: ficha.formType, legado: ficha.legado }
}

export type { FichaApcEnvelope }
