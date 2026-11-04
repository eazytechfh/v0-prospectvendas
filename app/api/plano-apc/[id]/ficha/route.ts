import { NextResponse } from "next/server"
import { getFormSubmissionById, recordActivityLog, savePlanoApcFicha, type FormSubmission } from "@/lib/form-submissions"
import {
  EdicaoFichaInvalidaError,
  FichaBloqueadaError,
  aplicarEdicaoFicha,
  campoEditavel,
  confirmarFicha,
} from "@/lib/plano-apc-confirmacao"
import { carregarFichaApc, contextoAvaliacao, equipePlanoApc } from "@/lib/plano-apc-ficha-service"
import { avaliarFichaApc } from "@/lib/plano-apc-metrics"
import { assertFichaApcEnvelope } from "@/lib/plano-apc-extract"
import { isPlanoApcFormType, type AlteracaoConfirmacaoApc } from "@/lib/plano-apc-types"

export const runtime = "nodejs"
export const maxDuration = 120

type Contexto = { params: Promise<{ id: string }> }

async function carregarSubmission(contexto: Contexto) {
  const { id } = await contexto.params
  const submission = await getFormSubmissionById(id)
  if (!submission) return { erro: NextResponse.json({ error: "Formulário não encontrado." }, { status: 404 }) }
  if (!isPlanoApcFormType(submission.form_type)) {
    return { erro: NextResponse.json({ error: "A ficha APC só existe para formulários APC Serviços ou APC Contabilidade." }, { status: 400 }) }
  }
  return { submission }
}

function log(submission: FormSubmission, action: string, details?: Record<string, unknown>, tokensUsed?: number | null) {
  return recordActivityLog({
    action,
    submissionId: submission.id,
    companyName: submission.company_name,
    formType: submission.form_type,
    details,
    tokensUsed,
  })
}

/** Abre a tela de confirmação: ficha, avaliação, se é legado e a lista da equipe. */
export async function GET(_request: Request, contexto: Contexto) {
  const { submission, erro } = await carregarSubmission(contexto)
  if (erro) return erro
  try {
    const ficha = await carregarFichaApc(submission)
    if (ficha.origem === "extraida") {
      await log(submission, ficha.persistida ? "Plano APC: ficha extraída" : "Plano APC: ficha lida só pelo catálogo (IA indisponível)", {
        camposPedidosAoLLM: ficha.camposPedidosAoLLM,
        aviso: ficha.aviso,
      }, ficha.tokensUsed)
    }
    return NextResponse.json({
      envelope: ficha.envelope,
      avaliacao: avaliarFichaApc(ficha.envelope.ficha, contextoAvaliacao(ficha)),
      formType: ficha.formType,
      legado: ficha.legado,
      persistida: ficha.persistida,
      aviso: ficha.aviso,
      equipe: equipePlanoApc(),
    })
  } catch (error) {
    console.error("Falha ao carregar a ficha APC:", error)
    const message = error instanceof Error ? error.message : "Erro desconhecido."
    return NextResponse.json({ error: `Não foi possível carregar a ficha. ${message}` }, { status: 500 })
  }
}

/** Edita um campo numérico: regrava a ficha e desfaz uma confirmação anterior. */
export async function PATCH(request: Request, contexto: Contexto) {
  const { submission, erro } = await carregarSubmission(contexto)
  if (erro) return erro
  try {
    const body = (await request.json().catch(() => null)) as { campo?: unknown; valor?: unknown } | null
    if (!campoEditavel(body?.campo)) return NextResponse.json({ error: "Campo não editável." }, { status: 400 })

    const ficha = await carregarFichaApc(submission)
    const { ficha: editada, alteracao } = aplicarEdicaoFicha(ficha.envelope.ficha, body.campo, body.valor ?? null)
    const envelope = { ...ficha.envelope, ficha: editada, confirmacao: null }
    assertFichaApcEnvelope(envelope)
    await savePlanoApcFicha(submission.id, envelope)
    await log(submission, "Plano APC: campo da ficha editado", {
      ...alteracao,
      confirmacaoDesfeita: ficha.envelope.confirmacao !== null,
    })

    return NextResponse.json({ envelope, alteracao, avaliacao: avaliarFichaApc(editada, contextoAvaliacao(ficha)) })
  } catch (error) {
    if (error instanceof EdicaoFichaInvalidaError) return NextResponse.json({ error: error.message }, { status: 400 })
    console.error("Falha ao editar a ficha APC:", error)
    return NextResponse.json({ error: "Não foi possível salvar o campo." }, { status: 500 })
  }
}

/** Confirma a ficha. Recusa enquanto houver bloqueio aberto. */
export async function POST(request: Request, contexto: Contexto) {
  const { submission, erro } = await carregarSubmission(contexto)
  if (erro) return erro
  try {
    const body = (await request.json().catch(() => null)) as { confirmadoPor?: unknown; alteracoes?: unknown } | null
    const alteracoes = Array.isArray(body?.alteracoes) ? (body.alteracoes as AlteracaoConfirmacaoApc[]) : []
    const ficha = await carregarFichaApc(submission)
    const { envelope, avaliacao } = confirmarFicha(ficha.envelope, {
      confirmadoPor: typeof body?.confirmadoPor === "string" ? body.confirmadoPor : "",
      equipe: equipePlanoApc(),
      alteracoes,
      agora: new Date(),
      contexto: contextoAvaliacao(ficha),
    })
    assertFichaApcEnvelope(envelope)
    await savePlanoApcFicha(submission.id, envelope)
    await log(submission, "Plano APC: ficha confirmada", {
      confirmadoPor: envelope.confirmacao?.confirmadoPor,
      alteracoes: envelope.confirmacao?.alteracoes,
      alertasNaoBloqueantes: avaliacao.alertas.map((alerta) => alerta.codigo),
      legado: ficha.legado,
    })
    return NextResponse.json({ envelope, avaliacao })
  } catch (error) {
    if (error instanceof FichaBloqueadaError) {
      return NextResponse.json({ error: error.message, avaliacao: error.avaliacao }, { status: 409 })
    }
    if (error instanceof EdicaoFichaInvalidaError) return NextResponse.json({ error: error.message }, { status: 400 })
    console.error("Falha ao confirmar a ficha APC:", error)
    return NextResponse.json({ error: "Não foi possível confirmar a ficha." }, { status: 500 })
  }
}
