import { NextResponse } from "next/server"
import {
  buildAnswers,
  findRecentDuplicate,
  getString,
  insertFormSubmission,
  markWebhookDelivered,
} from "@/lib/form-submissions"
import { syncNewBriefingToDrive } from "@/lib/drive-documents"
import { APC_SERVICOS_FIELDS } from "@/lib/apc-form-fields"

const webhookUrl = "https://eazytech-n8n.gsl3ku.easypanel.host/webhook/cc42a81b-dde0-4c76-8147-6545ab18c8e1"

const fields = APC_SERVICOS_FIELDS

export async function POST(request: Request) {
  let payload: Record<string, unknown>

  try {
    payload = (await request.json()) as Record<string, unknown>
    const companyName = getString(payload, "nomeFantasia")

    // Protege contra duplo envio: rejeita submissão da mesma empresa nos últimos 5 min
    const duplicate = await findRecentDuplicate("apc_servicos", companyName)
    if (duplicate) {
      console.log(`[APC Serviços] Submissão duplicada ignorada para "${companyName}" (id: ${duplicate.id})`)
      return NextResponse.json({ success: true })
    }

    const submissionId = await insertFormSubmission({
      formType: "apc_servicos",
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
        console.error(`Webhook APC Serviços respondeu com status ${res.status}`)
      }
    }).catch((err) => {
      console.error("Webhook de APC Serviços falhou:", err)
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Falha ao salvar formulário de APC Serviços:", error)
    return NextResponse.json({ error: "Não foi possível enviar o formulário." }, { status: 500 })
  }
}

