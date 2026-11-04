import { NextResponse } from "next/server"
import { getFormSubmissionById, recordActivityLog, savePlanoApc, type FormSubmission } from "@/lib/form-submissions"
import { generateWithOpenAI } from "@/lib/openai"
import { buildPlanoApcPrompt } from "@/lib/plano-apc-prompt"
import { carregarFichaApc, contextoAvaliacao } from "@/lib/plano-apc-ficha-service"
import { avaliarFichaApc } from "@/lib/plano-apc-metrics"
import { PlanoApcValidationError, validatePlanoApcMarkdown } from "@/lib/plano-apc-edit"

export const runtime = "nodejs"
export const maxDuration = 300

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  let submission: FormSubmission | null = null
  let isRegeneration = false

  try {
    const body = (await request.json().catch(() => null)) as { regeneration?: unknown } | null
    isRegeneration = body?.regeneration === true
    submission = await getFormSubmissionById(id)

    if (!submission) {
      return NextResponse.json({ error: "Formulário não encontrado." }, { status: 404 })
    }

    if (submission.form_type !== "apc_servicos" && submission.form_type !== "apc_contabilidade") {
      return NextResponse.json(
        { error: "O Plano APC só pode ser gerado a partir de um formulário do APC Serviços ou do APC Contabilidade." },
        { status: 400 },
      )
    }

    if (isRegeneration) {
      await recordActivityLog({
        action: "Plano APC: regeneração solicitada",
        submissionId: submission.id,
        companyName: submission.company_name,
        formType: submission.form_type,
      })
    }
    await recordActivityLog({
      action: "Plano APC: geração iniciada",
      submissionId: submission.id,
      companyName: submission.company_name,
      formType: submission.form_type,
    })

    // Entrega 3: só gera com a ficha confirmada na tela de confirmação e sem bloqueio aberto.
    const ficha = await carregarFichaApc(submission)
    const avaliacao = avaliarFichaApc(ficha.envelope.ficha, contextoAvaliacao(ficha))
    if (!ficha.persistida || !ficha.envelope.confirmacao) {
      return NextResponse.json({ error: "Confirme a ficha antes de gerar o Plano APC." }, { status: 409 })
    }
    if (avaliacao.bloqueado) {
      return NextResponse.json({ error: "A ficha tem bloqueios abertos. Revise-a antes de gerar.", avaliacao }, { status: 409 })
    }

    const { system, user } = buildPlanoApcPrompt(submission)
    const { text: markdown, tokensUsed } = await generateWithOpenAI({ system, user })

    const generatedAt = await savePlanoApc(id, markdown)
    await recordActivityLog({
      action: "Plano APC: geração concluída",
      submissionId: submission.id,
      companyName: submission.company_name,
      formType: submission.form_type,
      tokensUsed,
    })

    return NextResponse.json({ success: true, generatedAt, markdown, tokensUsed })
  } catch (error) {
    console.error("Falha ao gerar Plano APC:", error)
    const message = error instanceof Error ? error.message : "Erro desconhecido."
    if (submission) {
      await recordActivityLog({
        action: "Plano APC: erro na geração",
        submissionId: submission.id,
        companyName: submission.company_name,
        formType: submission.form_type,
        error: message,
      })
    }
    return NextResponse.json({ error: `Não foi possível gerar o Plano APC. ${message}` }, { status: 500 })
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const submission = await getFormSubmissionById(id)

    if (!submission) {
      return NextResponse.json({ error: "Formulário não encontrado." }, { status: 404 })
    }

    if (submission.form_type !== "apc_servicos" && submission.form_type !== "apc_contabilidade") {
      return NextResponse.json(
        { error: "O Plano APC só pode ser editado em formulários do APC Serviços ou APC Contabilidade." },
        { status: 400 },
      )
    }

    if (!submission.plano_apc_markdown) {
      return NextResponse.json({ error: "O Plano APC ainda não foi gerado." }, { status: 400 })
    }

    const body = (await request.json().catch(() => null)) as { markdown?: unknown } | null
    const markdown = validatePlanoApcMarkdown(body?.markdown)
    const updatedAt = await savePlanoApc(id, markdown)

    return NextResponse.json({ success: true, markdown, updatedAt })
  } catch (error) {
    if (error instanceof PlanoApcValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    console.error("Falha ao editar Plano APC:", error)
    return NextResponse.json({ error: "Não foi possível salvar as alterações do Plano APC." }, { status: 500 })
  }
}
