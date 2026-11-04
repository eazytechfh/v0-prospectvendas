import { NextResponse } from "next/server"
import {
  buildAnswers,
  findRecentDuplicate,
  getString,
  insertFormSubmission,
  markWebhookDelivered,
} from "@/lib/form-submissions"
import { syncNewBriefingToDrive } from "@/lib/drive-documents"
import { APC_CONTABILIDADE_FIELDS } from "@/lib/apc-form-fields"

const webhookUrl = "https://eazytech-n8n.gsl3ku.easypanel.host/webhook/contabilidade"

const fields = APC_CONTABILIDADE_FIELDS

export async function POST(request: Request) {
  let payload: Record<string, unknown>

  try {
    payload = (await request.json()) as Record<string, unknown>
    const companyName = getString(payload, "nomeEscritorio")

    // Protege contra duplo envio: rejeita submissão da mesma empresa nos últimos 5 min
    const duplicate = await findRecentDuplicate("apc_contabilidade", companyName)
    if (duplicate) {
      console.log(`[APC Contabilidade] Submissão duplicada ignorada para "${companyName}" (id: ${duplicate.id})`)
      return NextResponse.json({ success: true })
    }

    const submissionId = await insertFormSubmission({
      formType: "apc_contabilidade",
      companyName,
      answers: buildAnswers(payload, fields),
    })

    await syncNewBriefingToDrive(submissionId)

    // Dispara o webhook em background — não bloqueia a resposta ao usuário
    fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then(async (res) => {
      if (res.ok) {
        await markWebhookDelivered(submissionId)
      } else {
        console.error(`Webhook APC Contabilidade respondeu com status ${res.status}`)
      }
    }).catch((err) => {
      console.error("Webhook de APC Contabilidade falhou:", err)
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Falha ao salvar formulário de APC Contabilidade:", error)
    return NextResponse.json({ error: "Não foi possível enviar o formulário." }, { status: 500 })
  }
}
