// Escritas do /interno sobre um formulário. O navegador não escreve mais direto no Supabase:
// estas rotas usam a service role no servidor (lib/form-submissions.ts).

import { NextResponse } from "next/server"
import { deleteFormSubmission, getFormSubmissionById, markSubmissionRead, recordActivityLog } from "@/lib/form-submissions"

export const runtime = "nodejs"

type Contexto = { params: Promise<{ id: string }> }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Marca o formulário como lido (notificação visualizada). */
export async function PATCH(request: Request, { params }: Contexto) {
  const { id } = await params
  if (!UUID.test(id)) return NextResponse.json({ error: "Identificador inválido." }, { status: 400 })
  const body = (await request.json().catch(() => null)) as { read?: unknown } | null
  if (body?.read !== true) return NextResponse.json({ error: "Única alteração permitida: read = true." }, { status: 400 })

  try {
    await markSubmissionRead(id)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Falha ao marcar formulário como lido:", error)
    return NextResponse.json({ error: "Não foi possível confirmar a visualização." }, { status: 500 })
  }
}

export async function DELETE(_request: Request, { params }: Contexto) {
  const { id } = await params
  if (!UUID.test(id)) return NextResponse.json({ error: "Identificador inválido." }, { status: 400 })

  try {
    const submission = await getFormSubmissionById(id)
    if (!submission) return NextResponse.json({ error: "Formulário não encontrado." }, { status: 404 })
    if (!(await deleteFormSubmission(id))) return NextResponse.json({ error: "Formulário não encontrado." }, { status: 404 })

    // submission_id fica nulo: a FK de activity_logs aponta para o registro que acabou de sair.
    await recordActivityLog({
      action: "Formulário excluído",
      companyName: submission.company_name,
      formType: submission.form_type,
      details: { submissionIdExcluido: id },
    })
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Falha ao excluir formulário:", error)
    return NextResponse.json({ error: "Não foi possível excluir o formulário." }, { status: 500 })
  }
}
