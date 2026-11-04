import { NextResponse } from "next/server"
import { getFormSubmissionById, recordActivityLog, savePlanoApc, type FormSubmission } from "@/lib/form-submissions"
import { generateStructuredWithOpenAI, generateWithOpenAI } from "@/lib/openai"
import { gerarPlanoComGuarda } from "@/lib/plano-apc-geracao"
import { carregarFichaApc, contextoAvaliacao } from "@/lib/plano-apc-ficha-service"
import { fichaParaRedacao } from "@/lib/plano-apc-metrics"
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

    const logBase = { submissionId: submission.id, companyName: submission.company_name, formType: submission.form_type }
    if (isRegeneration) await recordActivityLog({ ...logBase, action: "Plano APC: regeneração solicitada" })
    await recordActivityLog({ ...logBase, action: "Plano APC: geração iniciada" })

    // Um clique: sem tela de confirmação e sem bloqueio. Campo ambíguo ou envolvido num
    // alerta bloqueante vai para o relatório sem cifra (fichaParaRedacao).
    const ficha = await carregarFichaApc(submission)
    if (ficha.origem === "extraida") {
      await recordActivityLog({
        ...logBase,
        action: ficha.persistida ? "Plano APC: ficha extraída" : "Plano APC: ficha lida só pelo catálogo (IA indisponível)",
        details: { camposPedidosAoLLM: ficha.camposPedidosAoLLM, aviso: ficha.aviso },
        tokensUsed: ficha.tokensUsed,
      })
    }
    const redacao = fichaParaRedacao(ficha.envelope.ficha, contextoAvaliacao(ficha))
    // Entrega 2: os alertas continuam calculados e registrados; só não bloqueiam.
    await recordActivityLog({
      ...logBase,
      action: "Plano APC: alertas da ficha",
      details: {
        legado: ficha.legado,
        alertas: redacao.avaliacaoOriginal.alertas.map(({ codigo, bloqueante, campos, mensagem, usaCandidato }) => ({ codigo, bloqueante, campos, mensagem, usaCandidato })),
        camposSemCifraPorInconsistencia: redacao.rebaixados,
      },
    })

    // Entrega 4: a ficha é a fonte única de números; a guarda verifica o texto.
    const resultado = await gerarPlanoComGuarda({
      submission,
      envelope: { ...ficha.envelope, ficha: redacao.ficha },
      avaliacao: redacao.avaliacao,
      agora: new Date(),
      gerar: generateWithOpenAI,
      extrairAcoes: (pedido) => generateStructuredWithOpenAI(pedido),
    })

    if (!resultado.ok) {
      const violacoes = resultado.violacoes.map((v) => v.mensagem)
      await recordActivityLog({
        ...logBase,
        action: "Plano APC: reprovado pela guarda (não publicado)",
        details: { tentativas: resultado.tentativas, violacoes },
        tokensUsed: resultado.tokensUsed,
        error: violacoes.slice(0, 10).join(" | "),
      })
      return NextResponse.json(
        { error: `O plano gerado não passou na revisão automática e não foi publicado. ${violacoes.slice(0, 5).join(" ")}`, violacoes },
        { status: 422 },
      )
    }

    const markdown = resultado.markdown
    const tokensUsed = resultado.tokensUsed
    const generatedAt = await savePlanoApc(id, markdown)
    await recordActivityLog({
      ...logBase,
      action: "Plano APC: geração concluída",
      details: {
        tentativas: resultado.tentativas,
        violacoesPrimeiraTentativa: resultado.violacoesPrimeiraTentativa.map((v) => v.mensagem),
        // Avisos da guarda (repetição de número): registrados, não bloqueiam.
        avisosGuarda: resultado.avisos.map((v) => v.mensagem),
        acoes: resultado.acoes,
        acoesRecuperadas: resultado.acoesRecuperadas,
      },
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
