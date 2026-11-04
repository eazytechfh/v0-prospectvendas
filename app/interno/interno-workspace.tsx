"use client"

import { useEffect, useMemo, useRef, useState, type ClipboardEvent } from "react"
import { createBrowserClient } from "@supabase/ssr"
import {
  ArrowRight,
  Activity,
  Bell,
  Building2,
  CalendarDays,
  CloudUpload,
  ClipboardList,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Pencil,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { ProspectLogo } from "@/components/prospect-logo"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { FormSubmission } from "@/lib/form-submissions"
import { cn } from "@/lib/utils"
import { htmlParaMarkdown } from "@/lib/html-para-markdown"
import { prepararPlanoParaEdicao } from "@/lib/plano-apc-indice"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"

type Block = "servicos" | "contabilidade" | "diretoria" | "equipe_comercial" | "logs"
type FilterableBlock = Exclude<Block, "logs">
type SubmissionFilters = { company: string; dateFrom: string; dateTo: string }
const submissionsPerPage = 5
const activityLogsPerPage = 10
const emptyFilters: SubmissionFilters = { company: "", dateFrom: "", dateTo: "" }

type ActivityLog = {
  id: string
  created_at: string | null
  action: string
  submission_id: string | null
  company_name: string | null
  form_type: string | null
  details: Record<string, unknown> | null
  tokens_used: number | null
  error: string | null
}

type ActivityLogFilters = {
  dateFrom: string
  dateTo: string
  company: string
  formType: "" | "apc_servicos" | "apc_contabilidade"
  onlyErrors: boolean
}

const emptyActivityLogFilters: ActivityLogFilters = {
  dateFrom: "",
  dateTo: "",
  company: "",
  formType: "",
  onlyErrors: false,
}

function startOfSaoPauloDay(date: string) {
  return new Date(`${date}T00:00:00-03:00`).toISOString()
}

function nextDay(date: string) {
  const [year, month, day] = date.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10)
}

const formTypeLabels: Record<FormSubmission["form_type"], string> = {
  apc_servicos: "APC Serviços",
  apc_contabilidade: "APC Contabilidade",
  entrevista_diretoria: "Entrevista Diretoria",
  entrevista_equipe_comercial: "Entrevista Equipe Comercial",
}

const blocks = [
  {
    id: "servicos" as const,
    title: "APC Serviços",
    description: "Diagnósticos comerciais",
    icon: FileText,
  },
  {
    id: "contabilidade" as const,
    title: "APC Contabilidade",
    description: "Diagnósticos contábeis",
    icon: Building2,
  },
  {
    id: "diretoria" as const,
    title: "Entrevista Diretoria",
    description: "Entrevistas com a direção",
    icon: ClipboardList,
  },
  {
    id: "equipe_comercial" as const,
    title: "Entrevista Equipe Comercial",
    description: "Entrevistas por colaborador",
    icon: Users,
  },
  {
    id: "logs" as const,
    title: "Logs de Atividade",
    description: "Histórico de operações",
    icon: Activity,
  },
]

function formatDate(date: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(date))
}

function dateInSaoPaulo(date: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(date))
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${value.year}-${value.month}-${value.day}`
}

function companyName(submission: FormSubmission) {
  return submission.company_name?.trim() || "Empresa não informada"
}

function submissionListName(submission: FormSubmission) {
  if (submission.form_type !== "entrevista_equipe_comercial") return companyName(submission)

  const memberAnswer = submission.answers.find((answer) => answer.question === "Nome do Membro")?.answer
  const memberName = typeof memberAnswer === "string" ? memberAnswer.trim() : ""
  return memberName ? `${memberName} · ${companyName(submission)}` : companyName(submission)
}

function SubmissionDetail({
  submission,
  onClose,
  onDelete,
  onPlanoApcGenerated,
}: {
  submission: FormSubmission | null
  onClose: () => void
  onDelete: (id: string) => Promise<void>
  onPlanoApcGenerated: (id: string, generatedAt: string, markdown?: string) => void
}) {
  const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState("")
  const [isGeneratingPlano, setIsGeneratingPlano] = useState(false)
  const [showRegenerateConfirmation, setShowRegenerateConfirmation] = useState(false)
  const [planoError, setPlanoError] = useState("")
  const [showPlanoEditor, setShowPlanoEditor] = useState(false)
  const [planoDraft, setPlanoDraft] = useState("")
  const [isSavingPlano, setIsSavingPlano] = useState(false)
  const [planoEditError, setPlanoEditError] = useState("")
  const [planoPreviewUrl, setPlanoPreviewUrl] = useState("")
  const [isLoadingPlanoPreview, setIsLoadingPlanoPreview] = useState(false)
  const [planoPreviewError, setPlanoPreviewError] = useState("")
  const planoPreviewUrlRef = useRef<string | null>(null)
  const [driveSavingType, setDriveSavingType] = useState<"briefing" | "plano" | null>(null)
  const [driveError, setDriveError] = useState("")
  const [driveLinks, setDriveLinks] = useState<{ briefing?: string; plano?: string }>({})

  useEffect(() => {
    setPlanoError("")
    setIsGeneratingPlano(false)
    setShowRegenerateConfirmation(false)
    setShowPlanoEditor(false)
    setPlanoDraft("")
    setIsSavingPlano(false)
    setPlanoEditError("")
    setDriveSavingType(null)
    setDriveError("")
    setDriveLinks({
      briefing: submission?.drive_briefing_url || undefined,
      plano: submission?.drive_plano_url || undefined,
    })
  }, [submission?.id])

  useEffect(() => {
    if (!showPlanoEditor || !submission || !planoDraft.trim() || planoDraft.length > 100_000) {
      if (planoPreviewUrlRef.current) {
        URL.revokeObjectURL(planoPreviewUrlRef.current)
        planoPreviewUrlRef.current = null
      }
      setPlanoPreviewUrl("")
      setIsLoadingPlanoPreview(false)
      return
    }

    const controller = new AbortController()
    const timeout = window.setTimeout(async () => {
      setIsLoadingPlanoPreview(true)
      setPlanoPreviewError("")

      try {
        const response = await fetch(`/api/plano-apc/${submission.id}/pdf`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ markdown: planoDraft }),
          signal: controller.signal,
        })

        if (!response.ok) {
          const data = (await response.json().catch(() => ({}))) as { error?: string }
          throw new Error(data.error || "Não foi possível atualizar a prévia.")
        }

        const previewUrl = URL.createObjectURL(await response.blob())
        if (planoPreviewUrlRef.current) URL.revokeObjectURL(planoPreviewUrlRef.current)
        planoPreviewUrlRef.current = previewUrl
        setPlanoPreviewUrl(previewUrl)
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return
        console.error("Falha ao carregar prévia do Plano APC:", error)
        setPlanoPreviewError(error instanceof Error ? error.message : "Não foi possível atualizar a prévia.")
      } finally {
        if (!controller.signal.aborted) setIsLoadingPlanoPreview(false)
      }
    }, 700)

    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [planoDraft, showPlanoEditor, submission])

  useEffect(() => () => {
    if (planoPreviewUrlRef.current) URL.revokeObjectURL(planoPreviewUrlRef.current)
  }, [])

  const downloadPlanoApc = (submissionId: string) => {
    const link = document.createElement("a")
    link.href = `/api/plano-apc/${submissionId}/pdf`
    link.download = ""
    document.body.appendChild(link)
    link.click()
    link.remove()
  }

  const generatePlanoApc = async (downloadAfterGeneration = false, regeneration = false) => {
    if (!submission || isGeneratingPlano) return

    setIsGeneratingPlano(true)
    setPlanoError("")

    try {
      const response = await fetch(`/api/interno/plano-apc/${submission.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ regeneration }),
      })
      const data = (await response.json().catch(() => ({}))) as {
        error?: string
        generatedAt?: string
        markdown?: string
      }

      if (!response.ok) {
        throw new Error(data.error || "Não foi possível gerar o Plano APC.")
      }

      onPlanoApcGenerated(submission.id, data.generatedAt ?? new Date().toISOString(), data.markdown)
      if (downloadAfterGeneration) downloadPlanoApc(submission.id)
      setShowRegenerateConfirmation(false)
    } catch (error) {
      console.error("Falha ao gerar Plano APC:", error)
      setPlanoError(error instanceof Error ? error.message : "Não foi possível gerar o Plano APC.")
    } finally {
      setIsGeneratingPlano(false)
    }
  }

  // Entrega 6: colar preservando formatação. Com text/html, sanitiza e converte para
  // markdown; sem text/html, o colar padrão do navegador segue igual.
  const colarComFormatacao = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const html = event.clipboardData.getData("text/html")
    if (!html) return
    const markdown = htmlParaMarkdown(html)
    if (!markdown) return
    event.preventDefault()
    const campo = event.currentTarget
    const inicio = campo.selectionStart
    const fim = campo.selectionEnd
    const novo = `${planoDraft.slice(0, inicio)}${markdown}${planoDraft.slice(fim)}`
    setPlanoDraft(novo)
    requestAnimationFrame(() => {
      campo.selectionStart = campo.selectionEnd = inicio + markdown.length
    })
  }

  const openPlanoEditor = () => {
    if (!submission?.plano_apc_markdown) return
    setPlanoDraft(prepararPlanoParaEdicao(submission.plano_apc_markdown))
    setPlanoEditError("")
    setShowPlanoEditor(true)
  }

  const savePlanoApcEdition = async (downloadAfterSaving = false) => {
    if (!submission || isSavingPlano || !planoDraft.trim()) return

    setIsSavingPlano(true)
    setPlanoEditError("")

    try {
      const response = await fetch(`/api/interno/plano-apc/${submission.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markdown: planoDraft }),
      })
      const data = (await response.json().catch(() => ({}))) as {
        error?: string
        markdown?: string
        updatedAt?: string
      }

      if (!response.ok || !data.markdown) {
        throw new Error(data.error || "Não foi possível salvar as alterações do Plano APC.")
      }

      onPlanoApcGenerated(submission.id, data.updatedAt ?? new Date().toISOString(), data.markdown)
      setPlanoDraft(data.markdown)
      setShowPlanoEditor(false)

      if (downloadAfterSaving) downloadPlanoApc(submission.id)
    } catch (error) {
      console.error("Falha ao editar Plano APC:", error)
      setPlanoEditError(error instanceof Error ? error.message : "Não foi possível salvar as alterações do Plano APC.")
    } finally {
      setIsSavingPlano(false)
    }
  }

  const saveDocumentToDrive = async (documentType: "briefing" | "plano") => {
    if (!submission || driveSavingType) return
    setDriveSavingType(documentType)
    setDriveError("")

    try {
      const response = await fetch(`/api/google-drive/${submission.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentType }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string; webViewLink?: string }
      if (!response.ok || !data.webViewLink) {
        throw new Error(data.error || "Não foi possível salvar o documento no Google Drive.")
      }
      setDriveLinks((current) => ({ ...current, [documentType]: data.webViewLink }))
    } catch (error) {
      console.error("Falha ao salvar documento no Drive:", error)
      setDriveError(error instanceof Error ? error.message : "Não foi possível salvar o documento no Google Drive.")
    } finally {
      setDriveSavingType(null)
    }
  }

  const closeDeleteConfirmation = () => {
    if (isDeleting) return
    setShowDeleteConfirmation(false)
    setDeleteError("")
  }

  const deleteSubmission = async () => {
    if (!submission || isDeleting) return

    setIsDeleting(true)
    setDeleteError("")

    try {
      await onDelete(submission.id)
      setShowDeleteConfirmation(false)
      onClose()
    } catch (error) {
      console.error("Falha ao excluir formulário:", error)
      setDeleteError("Não foi possível excluir o formulário. Tente novamente.")
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <>
      <Dialog open={Boolean(submission)} onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="max-h-[92vh] w-[94vw] max-w-none overflow-hidden border-slate-700 bg-slate-900 p-0 text-slate-100 sm:max-w-6xl">
          {submission && (
            <>
            <DialogHeader className="border-b border-slate-800 px-6 py-5 pr-14">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-400">
                    {formTypeLabels[submission.form_type]}
                  </p>
                  <DialogTitle className="mt-2 text-2xl text-white">{companyName(submission)}</DialogTitle>
                  <p className="mt-2 flex items-center gap-2 text-sm text-slate-400">
                    <CalendarDays className="h-4 w-4" />
                    {formatDate(submission.created_at)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button asChild className="gap-2 bg-amber-500 text-slate-950 hover:bg-amber-400">
                    <a href={`/api/pdf/${submission.id}`} download>
                      <Download className="h-4 w-4" />
                      Baixar briefing preenchido
                    </a>
                  </Button>
                  {(submission.form_type === "apc_servicos" || submission.form_type === "apc_contabilidade") && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void saveDocumentToDrive("briefing")}
                      disabled={Boolean(driveSavingType)}
                      className="gap-2 border-blue-400/60 bg-blue-500/10 text-blue-200 hover:bg-blue-500/20 hover:text-white"
                    >
                      {driveSavingType === "briefing" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />}
                      Salvar briefing no Drive
                    </Button>
                  )}
                  {(submission.form_type === "apc_servicos" || submission.form_type === "apc_contabilidade") && (
                    submission.plano_apc_markdown ? (
                      <>
                        <Button asChild className="gap-2 bg-emerald-500 text-slate-950 hover:bg-emerald-400">
                          <a href={`/api/plano-apc/${submission.id}/pdf`} download>
                            <Sparkles className="h-4 w-4" />
                            Baixar diagnóstico e plano de ação
                          </a>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => void saveDocumentToDrive("plano")}
                          disabled={Boolean(driveSavingType)}
                          className="gap-2 border-blue-400/60 bg-blue-500/10 text-blue-200 hover:bg-blue-500/20 hover:text-white"
                        >
                          {driveSavingType === "plano" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />}
                          Salvar plano no Drive
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={openPlanoEditor}
                          className="gap-2 border-cyan-500/50 bg-transparent text-cyan-300 hover:bg-cyan-500/10 hover:text-cyan-200"
                        >
                          <Pencil className="h-4 w-4" />
                          Editar Plano
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setShowRegenerateConfirmation(true)}
                          disabled={isGeneratingPlano}
                          className="gap-2 border-amber-500/50 bg-transparent text-amber-300 hover:bg-amber-500/10 hover:text-amber-200 disabled:opacity-70"
                        >
                          {isGeneratingPlano ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <RotateCcw className="h-4 w-4" />
                          )}
                          {isGeneratingPlano ? "Gerando novamente..." : "Gerar novamente"}
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        onClick={() => void generatePlanoApc(true)}
                        disabled={isGeneratingPlano}
                        className="gap-2 bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-70"
                      >
                        {isGeneratingPlano ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Gerando Plano APC...
                          </>
                        ) : (
                          <>
                            <Sparkles className="h-4 w-4" />
                            Gerar diagnóstico e plano de ação
                          </>
                        )}
                      </Button>
                    )
                  )}
                  <Button
                    type="button"
                    variant="destructive"
                    size="icon"
                    aria-label="Excluir formulário"
                    onClick={() => setShowDeleteConfirmation(true)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              {(submission.form_type === "apc_servicos" || submission.form_type === "apc_contabilidade") && (
                <p className="mt-3 text-sm text-slate-300">
                  O briefing contém as respostas do formulário. O diagnóstico e plano de ação incluem a análise,
                  as ações recomendadas, o cronograma de 5 meses, as responsabilidades e as prioridades.
                </p>
              )}
              {isGeneratingPlano && (
                <p className="mt-3 text-sm text-emerald-400">
                  Gerando o Plano APC com a OpenAI. Isso pode levar alguns minutos, não feche esta janela.
                </p>
              )}
              {planoError && (
                <p role="alert" className="mt-3 text-sm text-red-400">
                  {planoError}
                </p>
              )}
              {driveError && <p role="alert" className="mt-3 text-sm text-red-400">{driveError}</p>}
              {(driveLinks.briefing || driveLinks.plano) && (
                <div className="mt-3 flex flex-wrap gap-3 text-sm">
                  {driveLinks.briefing && (
                    <a href={driveLinks.briefing} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-blue-300 underline-offset-4 hover:underline">
                      <ExternalLink className="h-3.5 w-3.5" /> Abrir briefing no Drive
                    </a>
                  )}
                  {driveLinks.plano && (
                    <a href={driveLinks.plano} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-blue-300 underline-offset-4 hover:underline">
                      <ExternalLink className="h-3.5 w-3.5" /> Abrir plano no Drive
                    </a>
                  )}
                </div>
              )}
            </DialogHeader>

            <div className="max-h-[calc(92vh-150px)] overflow-y-auto px-6 py-6">
              <div className="space-y-4">
                {submission.answers.map((item, index) => (
                  <article key={`${index}-${item.question}`} className="rounded-xl border border-slate-800 bg-slate-950/70 p-5">
                    <p className="text-sm font-medium leading-6 text-slate-300">{item.question}</p>
                    {Array.isArray(item.answer) ? (
                      item.answer.length > 0 ? (
                        <ul className="mt-3 space-y-2 text-sm text-white">
                          {item.answer.map((answer) => (
                            <li key={answer} className="flex gap-2">
                              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                              <span>{answer}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-2 text-sm italic text-slate-500">Não respondido</p>
                      )
                    ) : (
                      <p className={cn("mt-2 whitespace-pre-wrap text-sm leading-6", item.answer ? "text-white" : "italic text-slate-500")}>
                        {item.answer || "Não respondido"}
                      </p>
                    )}
                  </article>
                ))}
              </div>
            </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={showPlanoEditor} onOpenChange={(open) => !isSavingPlano && setShowPlanoEditor(open)}>
        <DialogContent className="flex h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] max-w-none flex-col overflow-hidden border-slate-700 bg-slate-900 text-slate-100 sm:max-w-[calc(100vw-2rem)]">
          <DialogHeader>
            <DialogTitle className="text-white">Editar Plano da IA</DialogTitle>
            <DialogDescription className="leading-6 text-slate-300">
              Edite o índice, o sumário e todos os blocos do relatório de {submission ? companyName(submission) : "esta empresa"}.
              Ao colar do Word ou Google Docs, títulos, listas, tabelas, negrito e itálico são convertidos para o formato do plano.
              Confira o resultado na prévia do PDF, no padrão azul e dourado.
            </DialogDescription>
          </DialogHeader>

          <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:overflow-hidden">
            <section className="flex min-h-[58vh] min-w-0 flex-col lg:min-h-0">
              <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-slate-300">Texto do plano</p>
              <Textarea
                value={planoDraft}
                onChange={(event) => setPlanoDraft(event.target.value)}
                onPaste={colarComFormatacao}
                disabled={isSavingPlano}
                aria-label="Conteúdo do Plano da IA"
                className="min-h-0 flex-1 resize-none border-slate-600 bg-slate-950 font-mono text-sm leading-6 text-white placeholder:text-slate-500 focus-visible:border-cyan-400 focus-visible:ring-cyan-400/30"
              />
            </section>

            <section className="flex min-h-[58vh] min-w-0 flex-col lg:min-h-0">
              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-300">Prévia do PDF</p>
                {isLoadingPlanoPreview && (
                  <span className="flex items-center gap-1.5 text-xs text-cyan-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Atualizando...
                  </span>
                )}
              </div>
              <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border border-slate-600 bg-slate-800">
                {planoPreviewUrl ? (
                  <iframe
                    title="Prévia do PDF do Plano da IA"
                    src={`${planoPreviewUrl}#toolbar=0&navpanes=0`}
                    className="h-full min-h-[58vh] w-full bg-white lg:min-h-0"
                  />
                ) : (
                  <div className="flex h-full min-h-[58vh] items-center justify-center px-8 text-center text-sm text-slate-300 lg:min-h-0">
                    {planoPreviewError || (isLoadingPlanoPreview ? "Gerando a prévia do PDF..." : "A prévia aparecerá aqui.")}
                  </div>
                )}
                {isLoadingPlanoPreview && planoPreviewUrl && (
                  <div className="absolute inset-x-0 top-0 h-1 overflow-hidden bg-slate-700">
                    <div className="h-full w-1/2 animate-pulse bg-cyan-400" />
                  </div>
                )}
              </div>
            </section>
          </div>

          <div className="flex items-center justify-between gap-4 text-xs text-slate-400">
            <span>As alterações serão salvas antes de gerar o PDF.</span>
            <span>{planoDraft.length.toLocaleString("pt-BR")} / 100.000 caracteres</span>
          </div>

          {planoEditError && <p role="alert" className="text-sm text-red-400">{planoEditError}</p>}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowPlanoEditor(false)}
              disabled={isSavingPlano}
              className="border-slate-500 bg-slate-800 text-white hover:bg-slate-700 hover:text-white disabled:bg-slate-800 disabled:text-slate-400"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void savePlanoApcEdition()}
              disabled={isSavingPlano || !planoDraft.trim() || planoDraft.length > 100_000}
              className="border-amber-400 bg-amber-500 text-slate-950 hover:bg-amber-400 hover:text-slate-950 disabled:border-slate-600 disabled:bg-slate-800 disabled:text-slate-400"
            >
              {isSavingPlano ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Salvar alterações
            </Button>
            <Button
              type="button"
              onClick={() => void savePlanoApcEdition(true)}
              disabled={isSavingPlano || !planoDraft.trim() || planoDraft.length > 100_000}
              className="gap-2 bg-emerald-500 text-slate-950 hover:bg-emerald-400"
            >
              {isSavingPlano ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Salvar e baixar PDF
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={showRegenerateConfirmation} onOpenChange={setShowRegenerateConfirmation}>
        <AlertDialogContent className="border-slate-700 bg-slate-900 text-slate-100">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-white">Gerar o Plano APC novamente?</AlertDialogTitle>
            <AlertDialogDescription className="leading-6 text-slate-300">
              Isso vai substituir o Plano APC atual de {submission ? companyName(submission) : "esta empresa"} e consumir créditos da OpenAI. A geração pode levar de 30 segundos a alguns minutos. Deseja continuar?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isGeneratingPlano}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault()
                void generatePlanoApc(true, true)
              }}
              disabled={isGeneratingPlano}
              className="bg-amber-500 text-slate-950 hover:bg-amber-400"
            >
              {isGeneratingPlano ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Gerando novamente...
                </>
              ) : (
                "Sim, gerar novamente"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={showDeleteConfirmation} onOpenChange={(open) => !open && closeDeleteConfirmation()}>
        <DialogContent className="border-slate-700 bg-slate-900 text-slate-100 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-white">Excluir formulário?</DialogTitle>
            <DialogDescription className="pt-2 leading-6 text-slate-300">
              Tem certeza que deseja excluir o formulário de {submission ? companyName(submission) : "esta empresa"}? Essa ação não pode ser desfeita.
            </DialogDescription>
          </DialogHeader>
          {deleteError && <p role="alert" className="text-sm text-red-400">{deleteError}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeDeleteConfirmation} disabled={isDeleting}>
              Cancelar
            </Button>
            <Button type="button" variant="destructive" onClick={deleteSubmission} disabled={isDeleting}>
              {isDeleting ? "Excluindo..." : "Excluir"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function SubmissionList({
  submissions,
  onSelect,
  emptyMessage = "Nenhum formulário recebido",
}: {
  submissions: FormSubmission[]
  onSelect: (submission: FormSubmission) => void
  emptyMessage?: string
}) {
  if (submissions.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/40 px-6 py-16 text-center">
        <FileText className="mx-auto h-9 w-9 text-slate-600" />
        <p className="mt-4 font-medium text-slate-300">{emptyMessage}</p>
        {emptyMessage === "Nenhum formulário recebido" && <p className="mt-1 text-sm text-slate-500">Os novos envios aparecerão aqui.</p>}
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70">
      {submissions.map((submission) => {
        const planoRealizado = Boolean(
          submission.plano_apc_generated_at || submission.plano_apc_markdown || submission.plano_apc_downloaded_at,
        )

        return (
          <button
            key={submission.id}
            type="button"
            onClick={() => onSelect(submission)}
            className="group flex w-full items-center gap-4 border-b border-slate-800 px-5 py-4 text-left transition-colors last:border-b-0 hover:bg-slate-800/80"
          >
            <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", submission.read ? "bg-slate-600" : "bg-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.5)]")} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-white group-hover:text-amber-300">{submissionListName(submission)}</span>
              <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                <span>{formatDate(submission.created_at)}</span>
                <span className={submission.read ? "text-slate-500" : "font-medium text-amber-400"}>
                  {submission.read ? "Lido" : "Não lido"}
                </span>
              </span>
            </span>
            {(submission.form_type === "apc_servicos" || submission.form_type === "apc_contabilidade") && (
              <span
                className={cn(
                  "shrink-0 rounded-full border px-3 py-1 text-xs font-semibold",
                  planoRealizado
                    ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
                    : "border-slate-700 bg-slate-800/70 text-slate-400",
                )}
              >
                {planoRealizado ? "Plano realizado" : "Plano pendente"}
              </span>
            )}
            <span className="text-xl text-slate-600 transition-transform group-hover:translate-x-1 group-hover:text-amber-400">→</span>
          </button>
        )
      })}
    </div>
  )
}

export function InternoWorkspace({
  servicosSubmissions,
  contabilidadeSubmissions,
  diretoriaSubmissions,
  equipeComercialSubmissions,
}: {
  servicosSubmissions: FormSubmission[]
  contabilidadeSubmissions: FormSubmission[]
  diretoriaSubmissions: FormSubmission[]
  equipeComercialSubmissions: FormSubmission[]
}) {
  const [activeBlock, setActiveBlock] = useState<Block>("servicos")
  const [selectedSubmission, setSelectedSubmission] = useState<FormSubmission | null>(null)
  const [servicos, setServicos] = useState(servicosSubmissions)
  const [contabilidade, setContabilidade] = useState(contabilidadeSubmissions)
  const [diretoria, setDiretoria] = useState(diretoriaSubmissions)
  const [equipeComercial, setEquipeComercial] = useState(equipeComercialSubmissions)
  const [servicosPage, setServicosPage] = useState(1)
  const [contabilidadePage, setContabilidadePage] = useState(1)
  const [diretoriaPage, setDiretoriaPage] = useState(1)
  const [equipeComercialPage, setEquipeComercialPage] = useState(1)
  const [activityLogsPage, setActivityLogsPage] = useState(1)
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([])
  const [activityLogsCount, setActivityLogsCount] = useState(0)
  const [isLoadingActivityLogs, setIsLoadingActivityLogs] = useState(false)
  const [activityLogsError, setActivityLogsError] = useState("")
  const [activityLogFilters, setActivityLogFilters] = useState<ActivityLogFilters>({ ...emptyActivityLogFilters })
  const [filters, setFilters] = useState<Record<FilterableBlock, SubmissionFilters>>({
    servicos: { ...emptyFilters },
    contabilidade: { ...emptyFilters },
    diretoria: { ...emptyFilters },
    equipe_comercial: { ...emptyFilters },
  })
  const [notificationQueue, setNotificationQueue] = useState<FormSubmission[]>(() =>
    [...servicosSubmissions, ...contabilidadeSubmissions, ...diretoriaSubmissions, ...equipeComercialSubmissions]
      .filter((submission) => !submission.read)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
  )
  const [queueIndex, setQueueIndex] = useState(0)
  const [isAcknowledging, setIsAcknowledging] = useState(false)
  const [acknowledgeError, setAcknowledgeError] = useState("")
  const supabase = useMemo(
    () => createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    ),
    [],
  )

  useEffect(() => {
    const lastPage = Math.max(1, Math.ceil(servicos.length / submissionsPerPage))
    setServicosPage((current) => Math.min(current, lastPage))
  }, [servicos.length])

  useEffect(() => {
    const lastPage = Math.max(1, Math.ceil(contabilidade.length / submissionsPerPage))
    setContabilidadePage((current) => Math.min(current, lastPage))
  }, [contabilidade.length])

  useEffect(() => {
    const lastPage = Math.max(1, Math.ceil(diretoria.length / submissionsPerPage))
    setDiretoriaPage((current) => Math.min(current, lastPage))
  }, [diretoria.length])

  useEffect(() => {
    const lastPage = Math.max(1, Math.ceil(equipeComercial.length / submissionsPerPage))
    setEquipeComercialPage((current) => Math.min(current, lastPage))
  }, [equipeComercial.length])

  useEffect(() => {
    if (activeBlock !== "logs") return

    let cancelled = false
    const loadActivityLogs = async () => {
      setIsLoadingActivityLogs(true)
      setActivityLogsError("")
      const start = (activityLogsPage - 1) * activityLogsPerPage
      let query = supabase
        .from("activity_logs")
        .select("id,created_at,action,submission_id,company_name,form_type,details,tokens_used,error", { count: "exact" })
        .order("created_at", { ascending: false })

      if (activityLogFilters.dateFrom) {
        query = query.gte("created_at", startOfSaoPauloDay(activityLogFilters.dateFrom))
      }
      if (activityLogFilters.dateTo) {
        query = query.lt("created_at", startOfSaoPauloDay(nextDay(activityLogFilters.dateTo)))
      }
      if (activityLogFilters.company.trim()) {
        query = query.ilike("company_name", `%${activityLogFilters.company.trim()}%`)
      }
      if (activityLogFilters.formType) {
        query = query.eq("form_type", activityLogFilters.formType)
      }
      if (activityLogFilters.onlyErrors) {
        query = query.not("error", "is", null)
      }

      const { data, error, count } = await query.range(start, start + activityLogsPerPage - 1)

      if (cancelled) return
      if (error) {
        setActivityLogsError("Não foi possível carregar os logs de atividade.")
      } else {
        setActivityLogs(data as ActivityLog[])
        setActivityLogsCount(count ?? 0)
      }
      setIsLoadingActivityLogs(false)
    }

    void loadActivityLogs()
    return () => {
      cancelled = true
    }
  }, [activeBlock, activityLogFilters, activityLogsPage, supabase])

  useEffect(() => {
    const channel = supabase
      .channel("interno-form-submissions")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "form_submissions" },
        (payload) => {
          const submission = payload.new as FormSubmission

          if (submission.form_type === "apc_servicos") {
            setServicos((current) => [submission, ...current.filter((item) => item.id !== submission.id)])
          } else if (submission.form_type === "apc_contabilidade") {
            setContabilidade((current) => [submission, ...current.filter((item) => item.id !== submission.id)])
          } else if (submission.form_type === "entrevista_diretoria") {
            setDiretoria((current) => [submission, ...current.filter((item) => item.id !== submission.id)])
          } else if (submission.form_type === "entrevista_equipe_comercial") {
            setEquipeComercial((current) => [submission, ...current.filter((item) => item.id !== submission.id)])
          }
          if (!submission.read) {
            setNotificationQueue((current) => current.some((item) => item.id === submission.id)
              ? current
              : [...current, submission])
          }
        },
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [supabase])

  const allSubmissions = useMemo(
    () => [...servicos, ...contabilidade, ...diretoria, ...equipeComercial].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    ),
    [contabilidade, diretoria, equipeComercial, servicos],
  )
  const unreadCount = allSubmissions.filter((submission) => !submission.read).length
  const latestNotifications = allSubmissions.slice(0, 10)
  const currentNotification = notificationQueue[queueIndex] ?? null

  const acknowledgeNotification = async () => {
    if (!currentNotification || isAcknowledging) return

    setIsAcknowledging(true)
    setAcknowledgeError("")
    // Escrita pelo servidor (service role): a anon key do navegador não tem mais update.
    const response = await fetch(`/api/interno/submissions/${currentNotification.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ read: true }),
    }).catch(() => null)

    if (!response?.ok) {
      console.error("Falha ao marcar notificação como visualizada:", response?.status)
      setAcknowledgeError("Não foi possível confirmar a visualização. Tente novamente.")
      setIsAcknowledging(false)
      return
    }

    const markAsRead = (items: FormSubmission[]) => items.map((item) =>
      item.id === currentNotification.id ? { ...item, read: true } : item,
    )
    setServicos(markAsRead)
    setContabilidade(markAsRead)
    setDiretoria(markAsRead)
    setEquipeComercial(markAsRead)

    if (queueIndex < notificationQueue.length - 1) {
      setQueueIndex((current) => current + 1)
    } else {
      setNotificationQueue([])
      setQueueIndex(0)
    }
    setIsAcknowledging(false)
  }

  const deleteSubmission = async (submissionId: string) => {
    // Escrita pelo servidor (service role): a anon key do navegador não tem mais delete.
    const response = await fetch(`/api/interno/submissions/${submissionId}`, { method: "DELETE" })
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      throw new Error(data.error || "Não foi possível excluir o formulário.")
    }

    const removeSubmission = (items: FormSubmission[]) => items.filter((item) => item.id !== submissionId)
    setServicos(removeSubmission)
    setContabilidade(removeSubmission)
    setDiretoria(removeSubmission)
    setEquipeComercial(removeSubmission)
    setNotificationQueue(removeSubmission)
  }

  const handlePlanoApcGenerated = (submissionId: string, generatedAt: string, markdown?: string) => {
    const markPlanoApcGenerated = (items: FormSubmission[]) => items.map((item) =>
      item.id === submissionId
        ? { ...item, plano_apc_markdown: markdown ?? item.plano_apc_markdown ?? "generated", plano_apc_generated_at: generatedAt }
        : item,
    )
    setServicos(markPlanoApcGenerated)
    setContabilidade(markPlanoApcGenerated)
    setSelectedSubmission((current) =>
      current && current.id === submissionId
        ? { ...current, plano_apc_markdown: markdown ?? current.plano_apc_markdown ?? "generated", plano_apc_generated_at: generatedAt }
        : current,
    )
  }

  const blockSubmissions = activeBlock === "servicos" ? servicos
      : activeBlock === "contabilidade" ? contabilidade
        : activeBlock === "diretoria" ? diretoria
          : activeBlock === "equipe_comercial" ? equipeComercial
            : []
  const filterBlock: FilterableBlock | null = activeBlock === "logs" ? null : activeBlock
  const activeFilters = filterBlock ? filters[filterBlock] : emptyFilters
  const hasActiveFilters = Boolean(activeFilters.company || activeFilters.dateFrom || activeFilters.dateTo)
  const filteredSubmissions = blockSubmissions.filter((submission) => {
    const companyMatches = companyName(submission)
      .toLocaleLowerCase("pt-BR")
      .includes(activeFilters.company.trim().toLocaleLowerCase("pt-BR"))
    const submissionDate = dateInSaoPaulo(submission.created_at)
    const afterStart = !activeFilters.dateFrom || submissionDate >= activeFilters.dateFrom
    const beforeEnd = !activeFilters.dateTo || submissionDate <= activeFilters.dateTo
    return companyMatches && afterStart && beforeEnd
  })
  const currentPage = activeBlock === "servicos" ? servicosPage
    : activeBlock === "contabilidade" ? contabilidadePage
      : activeBlock === "diretoria" ? diretoriaPage
        : equipeComercialPage
  const totalPages = Math.max(1, Math.ceil(filteredSubmissions.length / submissionsPerPage))
  const visibleSubmissions = filteredSubmissions.slice(
    (currentPage - 1) * submissionsPerPage,
    currentPage * submissionsPerPage,
  )
  const setCurrentPage = activeBlock === "servicos" ? setServicosPage
    : activeBlock === "contabilidade" ? setContabilidadePage
      : activeBlock === "diretoria" ? setDiretoriaPage
        : setEquipeComercialPage

  const resetBlockPage = (block: FilterableBlock) => {
    if (block === "servicos") setServicosPage(1)
    else if (block === "contabilidade") setContabilidadePage(1)
    else if (block === "diretoria") setDiretoriaPage(1)
    else setEquipeComercialPage(1)
  }

  const updateFilter = (block: FilterableBlock, field: keyof SubmissionFilters, value: string) => {
    setFilters((current) => ({
      ...current,
      [block]: { ...current[block], [field]: value },
    }))
    resetBlockPage(block)
  }

  const clearFilters = (block: FilterableBlock) => {
    setFilters((current) => ({ ...current, [block]: { ...emptyFilters } }))
    resetBlockPage(block)
  }

  useEffect(() => {
    setCurrentPage((page) => Math.min(page, totalPages))
  }, [activeBlock, filteredSubmissions.length, setCurrentPage, totalPages])

  const activeConfig = blocks.find((block) => block.id === activeBlock) ?? blocks[0]
  const activityLogsTotalPages = Math.max(1, Math.ceil(activityLogsCount / activityLogsPerPage))
  const hasActivityLogFilters = Boolean(
    activityLogFilters.dateFrom || activityLogFilters.dateTo || activityLogFilters.company.trim()
    || activityLogFilters.formType || activityLogFilters.onlyErrors,
  )

  const updateActivityLogFilter = <Key extends keyof ActivityLogFilters>(
    key: Key,
    value: ActivityLogFilters[Key],
  ) => {
    setActivityLogFilters((current) => ({ ...current, [key]: value }))
    setActivityLogsPage(1)
  }

  const clearActivityLogFilters = () => {
    setActivityLogFilters({ ...emptyActivityLogFilters })
    setActivityLogsPage(1)
  }

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <div className="border-b border-slate-800 bg-slate-950/95">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-5 py-5 lg:px-8">
          <ProspectLogo />

          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label={`${unreadCount} notificações não lidas`}
                className="relative rounded-xl border border-slate-800 bg-slate-900 p-2.5 text-slate-300 transition-colors hover:border-slate-700 hover:text-amber-300"
              >
                <Bell className="h-5 w-5" />
                {unreadCount > 0 && (
                  <span className="absolute -right-2 -top-2 flex min-h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white ring-2 ring-slate-950">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </span>
                )}
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" sideOffset={10} className="w-[min(380px,calc(100vw-2rem))] border-slate-700 bg-slate-900 p-0 text-slate-100">
              <div className="border-b border-slate-800 px-4 py-3">
                <p className="font-semibold text-white">Notificações</p>
                <p className="mt-0.5 text-xs text-slate-500">Últimos 10 formulários recebidos</p>
              </div>
              <div className="max-h-96 overflow-y-auto">
                {latestNotifications.length === 0 ? (
                  <p className="px-4 py-8 text-center text-sm text-slate-500">Nenhuma notificação.</p>
                ) : latestNotifications.map((submission) => (
                  <button
                    key={submission.id}
                    type="button"
                    onClick={() => setSelectedSubmission(submission)}
                    className="flex w-full gap-3 border-b border-slate-800 px-4 py-3 text-left last:border-0 hover:bg-slate-800/70"
                  >
                    <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", submission.read ? "bg-slate-600" : "bg-amber-400")} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-white">{companyName(submission)}</span>
                      <span className="mt-1 block text-xs text-slate-400">{formTypeLabels[submission.form_type]} · {formatDate(submission.created_at)}</span>
                    </span>
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      <div className="mx-auto grid max-w-7xl gap-8 px-5 py-8 lg:grid-cols-[300px_minmax(0,1fr)] lg:px-8 lg:py-10">
        <aside>
          <p className="mb-3 px-1 text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Blocos</p>
          <nav className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1">
            {blocks.map((block) => {
              const Icon = block.icon
              const active = block.id === activeBlock

              return (
                <button
                  key={block.id}
                  type="button"
                  onClick={() => setActiveBlock(block.id)}
                  className={cn(
                    "flex items-start gap-3 rounded-2xl border p-4 text-left transition-all",
                    active
                      ? "border-amber-400/60 bg-amber-400/10 shadow-[0_12px_35px_rgba(0,0,0,0.2)]"
                      : "border-slate-800 bg-slate-900/70 hover:border-slate-700 hover:bg-slate-900",
                  )}
                >
                  <span className={cn("rounded-xl p-2", active ? "bg-amber-400 text-slate-950" : "bg-slate-800 text-slate-400")}>
                    <Icon className="h-5 w-5" />
                  </span>
                  <span>
                    <span className={cn("block text-sm font-semibold", active ? "text-amber-300" : "text-white")}>{block.title}</span>
                    <span className="mt-1 block text-xs leading-5 text-slate-500">{block.description}</span>
                  </span>
                </button>
              )
            })}
          </nav>
        </aside>

        <section className="min-w-0">
          <div className="mb-6 flex flex-col gap-2 border-b border-slate-800 pb-5 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-medium text-amber-400">{activeBlock === "logs" ? "Histórico do sistema" : "Arquivo de formulários"}</p>
              <h1 className="mt-1 text-3xl font-semibold tracking-tight text-white">{activeConfig.title}</h1>
            </div>
            <p className="text-sm text-slate-500">
              {activeBlock === "logs" ? activityLogsCount : filteredSubmissions.length} {activeBlock === "logs"
                ? activityLogsCount === 1 ? "registro" : "registros"
                : filteredSubmissions.length === 1 ? "registro" : "registros"}
            </p>
          </div>

          {filterBlock && (
            <div className="mb-5 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_180px_180px_auto] lg:items-end">
                <div className="space-y-2">
                  <label htmlFor={`company-filter-${filterBlock}`} className="text-xs font-medium uppercase tracking-wide text-slate-400">
                    Buscar por empresa
                  </label>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                    <Input
                      id={`company-filter-${filterBlock}`}
                      type="text"
                      value={activeFilters.company}
                      onChange={(event) => updateFilter(filterBlock, "company", event.target.value)}
                      className="border-slate-700 bg-slate-950 pl-9 text-white"
                      aria-label="Buscar por nome da empresa"
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <label htmlFor={`date-from-${filterBlock}`} className="text-xs font-medium uppercase tracking-wide text-slate-400">De</label>
                  <Input
                    id={`date-from-${filterBlock}`}
                    type="date"
                    value={activeFilters.dateFrom}
                    max={activeFilters.dateTo || undefined}
                    onChange={(event) => updateFilter(filterBlock, "dateFrom", event.target.value)}
                    className="border-slate-700 bg-slate-950 text-white [color-scheme:dark]"
                  />
                </div>
                <div className="space-y-2">
                  <label htmlFor={`date-to-${filterBlock}`} className="text-xs font-medium uppercase tracking-wide text-slate-400">Até</label>
                  <Input
                    id={`date-to-${filterBlock}`}
                    type="date"
                    value={activeFilters.dateTo}
                    min={activeFilters.dateFrom || undefined}
                    onChange={(event) => updateFilter(filterBlock, "dateTo", event.target.value)}
                    className="border-slate-700 bg-slate-950 text-white [color-scheme:dark]"
                  />
                </div>
                {hasActiveFilters && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => clearFilters(filterBlock)}
                    className="border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 hover:text-white"
                  >
                    Limpar filtros
                  </Button>
                )}
              </div>
            </div>
          )}

          {activeBlock === "logs" ? (
            <>
              <div className="mb-5 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[minmax(150px,1fr)_minmax(150px,1fr)_minmax(200px,1.4fr)_minmax(190px,1fr)_auto] xl:items-end">
                  <div className="space-y-2">
                    <label htmlFor="activity-log-date-from" className="text-xs font-medium uppercase tracking-wide text-slate-400">Data inicial</label>
                    <Input
                      id="activity-log-date-from"
                      type="date"
                      value={activityLogFilters.dateFrom}
                      max={activityLogFilters.dateTo || undefined}
                      onChange={(event) => updateActivityLogFilter("dateFrom", event.target.value)}
                      className="border-slate-700 bg-slate-950 text-white [color-scheme:dark]"
                    />
                  </div>
                  <div className="space-y-2">
                    <label htmlFor="activity-log-date-to" className="text-xs font-medium uppercase tracking-wide text-slate-400">Data final</label>
                    <Input
                      id="activity-log-date-to"
                      type="date"
                      value={activityLogFilters.dateTo}
                      min={activityLogFilters.dateFrom || undefined}
                      onChange={(event) => updateActivityLogFilter("dateTo", event.target.value)}
                      className="border-slate-700 bg-slate-950 text-white [color-scheme:dark]"
                    />
                  </div>
                  <div className="space-y-2">
                    <label htmlFor="activity-log-company" className="text-xs font-medium uppercase tracking-wide text-slate-400">Empresa</label>
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                      <Input
                        id="activity-log-company"
                        type="text"
                        value={activityLogFilters.company}
                        onChange={(event) => updateActivityLogFilter("company", event.target.value)}
                        placeholder="Buscar empresa"
                        className="border-slate-700 bg-slate-950 pl-9 text-white"
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <label htmlFor="activity-log-form-type" className="text-xs font-medium uppercase tracking-wide text-slate-400">Formulário</label>
                    <select
                      id="activity-log-form-type"
                      value={activityLogFilters.formType}
                      onChange={(event) => updateActivityLogFilter("formType", event.target.value as ActivityLogFilters["formType"])}
                      className="h-9 w-full rounded-md border border-slate-700 bg-slate-950 px-3 text-sm text-white outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50"
                    >
                      <option value="">Todos</option>
                      <option value="apc_servicos">APC Serviços</option>
                      <option value="apc_contabilidade">APC Contabilidade</option>
                    </select>
                  </div>
                  <div className="flex min-h-9 items-center gap-2">
                    <input
                      id="activity-log-errors-only"
                      type="checkbox"
                      checked={activityLogFilters.onlyErrors}
                      onChange={(event) => updateActivityLogFilter("onlyErrors", event.target.checked)}
                      className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-amber-400"
                    />
                    <label htmlFor="activity-log-errors-only" className="text-sm text-slate-300">Apenas erros</label>
                  </div>
                  {hasActivityLogFilters && (
                    <div className="sm:col-span-2 xl:col-span-5">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={clearActivityLogFilters}
                        className="border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 hover:text-white"
                      >
                        Limpar filtros
                      </Button>
                    </div>
                  )}
                </div>
              </div>
              <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
                {isLoadingActivityLogs ? (
                  <p className="px-5 py-12 text-center text-sm text-slate-400">Carregando logs...</p>
                ) : activityLogsError ? (
                  <p role="alert" className="px-5 py-12 text-center text-sm text-red-400">{activityLogsError}</p>
                ) : activityLogs.length === 0 ? (
                  <p className="px-5 py-12 text-center text-sm text-slate-400">Nenhuma atividade registrada.</p>
                ) : (
                  <table className="w-full min-w-[900px] text-left text-sm">
                    <thead className="border-b border-slate-800 bg-slate-950/70 text-xs uppercase text-slate-400">
                      <tr>
                        <th className="px-4 py-3 font-medium">Data/hora</th>
                        <th className="px-4 py-3 font-medium">Empresa</th>
                        <th className="px-4 py-3 font-medium">Formulário</th>
                        <th className="px-4 py-3 font-medium">Ação</th>
                        <th className="px-4 py-3 font-medium">Tokens</th>
                        <th className="px-4 py-3 font-medium">Erro</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {activityLogs.map((log) => (
                        <tr key={log.id} className="align-top text-slate-300">
                          <td className="whitespace-nowrap px-4 py-3">{log.created_at ? formatDate(log.created_at) : "—"}</td>
                          <td className="max-w-48 truncate px-4 py-3" title={log.company_name ?? undefined}>{log.company_name || "—"}</td>
                          <td className="px-4 py-3">{log.form_type && log.form_type in formTypeLabels
                            ? formTypeLabels[log.form_type as FormSubmission["form_type"]]
                            : log.form_type || "—"}</td>
                          <td className="px-4 py-3">{log.action}</td>
                          <td className="whitespace-nowrap px-4 py-3">{log.tokens_used?.toLocaleString("pt-BR") ?? "—"}</td>
                          <td className={cn("max-w-72 whitespace-pre-wrap px-4 py-3", log.error ? "text-red-400" : "text-slate-500")}>{log.error || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              {activityLogsCount > 0 && (
                <div className="mt-5 flex flex-col items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-3 sm:flex-row">
                  <p className="text-sm text-slate-400">Página {activityLogsPage} de {activityLogsTotalPages}</p>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={activityLogsPage === 1 || isLoadingActivityLogs}
                      onClick={() => setActivityLogsPage((page) => page - 1)}
                      className="border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 hover:text-white"
                    >
                      Anterior
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={activityLogsPage === activityLogsTotalPages || isLoadingActivityLogs}
                      onClick={() => setActivityLogsPage((page) => page + 1)}
                      className="border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 hover:text-white"
                    >
                      Próxima
                    </Button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <SubmissionList
                submissions={visibleSubmissions}
                onSelect={setSelectedSubmission}
                emptyMessage={hasActiveFilters ? "Nenhum formulário encontrado com esses filtros." : undefined}
              />

              {filteredSubmissions.length > 0 && (
                <div className="mt-5 flex flex-col items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-3 sm:flex-row">
                  <p className="text-sm text-slate-400">Página {currentPage} de {totalPages}</p>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={currentPage === 1}
                      onClick={() => setCurrentPage((page) => page - 1)}
                      className="border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 hover:text-white"
                    >
                      Anterior
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={currentPage === totalPages}
                      onClick={() => setCurrentPage((page) => page + 1)}
                      className="border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 hover:text-white"
                    >
                      Próxima
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <SubmissionDetail
        submission={selectedSubmission}
        onClose={() => setSelectedSubmission(null)}
        onDelete={deleteSubmission}
        onPlanoApcGenerated={handlePlanoApcGenerated}
      />

      <Dialog open={Boolean(currentNotification)} onOpenChange={() => undefined}>
        <DialogContent
          showCloseButton={false}
          onEscapeKeyDown={(event) => event.preventDefault()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          className="border-amber-400/40 bg-slate-900 text-slate-100 sm:max-w-md"
        >
          {currentNotification && (
            <>
              <DialogHeader>
                <div className="mb-2 flex items-center justify-between gap-4">
                  <span className="rounded-full bg-amber-400/15 px-3 py-1 text-xs font-semibold text-amber-300">
                    {queueIndex + 1} de {notificationQueue.length}
                  </span>
                  <Bell className="h-5 w-5 text-amber-400" />
                </div>
                <DialogTitle className="text-xl text-white">Novo formulário preenchido</DialogTitle>
                <DialogDescription className="pt-2 leading-6 text-slate-300">
                  A empresa <strong className="font-semibold text-white">{companyName(currentNotification)}</strong> concluiu o preenchimento do formulário <strong className="font-semibold text-white">{formTypeLabels[currentNotification.form_type]}</strong>.
                </DialogDescription>
              </DialogHeader>
              {acknowledgeError && <p role="alert" className="text-sm text-red-400">{acknowledgeError}</p>}
              <Button
                type="button"
                onClick={acknowledgeNotification}
                disabled={isAcknowledging}
                className="mt-2 w-full gap-2 bg-amber-400 font-semibold text-slate-950 hover:bg-amber-300"
              >
                {isAcknowledging ? "Confirmando..." : "Notificação visualizada"}
                {!isAcknowledging && notificationQueue.length > queueIndex + 1 && <ArrowRight className="h-4 w-4" />}
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </main>
  )
}
