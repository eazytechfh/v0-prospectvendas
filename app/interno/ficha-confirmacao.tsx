"use client"

// Entrega 3: passo obrigatório entre abrir o registro e gerar o Plano APC.
// Mostra os campos numéricos (editáveis) com o bruto do briefing, os derivados e os alertas.
// Derivados e alertas são recalculados no navegador a cada edição; a ficha é regravada no servidor.

import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, CheckCircle2, Loader2, OctagonX, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  CAMPOS_EDITAVEIS_APC,
  aplicarEdicaoFicha,
  consolidarAlteracoes,
  leituraAtual,
  type CampoEditavelApc,
} from "@/lib/plano-apc-confirmacao"
import {
  CODIGOS_DERIVADOS_APC,
  ROTULOS_CAMPOS_APC,
  avaliarFichaApc,
  formatarDerivado,
  formatarValorCampo,
} from "@/lib/plano-apc-metrics"
import type { AlteracaoConfirmacaoApc, Campo, FichaApcEnvelope, MetaCrescimentoApc, PlanoApcFormType } from "@/lib/plano-apc-types"
import { cn } from "@/lib/utils"

type RespostaFicha = {
  envelope: FichaApcEnvelope
  formType: PlanoApcFormType
  legado: boolean
  persistida: boolean
  aviso: string | null
  equipe: string[]
}

const ROTULO_CONFIANCA = { alta: "Confirmado", ambigua: "Ambíguo", ausente: "Ausente" } as const

/** Valor exibido no input: conversão em %, o resto como número puro. */
function paraInput(campo: CampoEditavelApc, valor: unknown): string {
  if (valor === null || valor === undefined) return ""
  if (campo === "conversao") return String(Math.round((valor as number) * 10_000) / 100)
  return String(valor)
}

function deInput(campo: CampoEditavelApc, texto: string): number | null {
  const limpo = texto.trim().replace(/\./g, "").replace(",", ".")
  if (!limpo) return null
  const numero = Number(limpo)
  if (!Number.isFinite(numero)) return Number.NaN
  return campo === "conversao" ? numero / 100 : numero
}

function CampoNumerico({
  campo,
  dados,
  salvando,
  onSalvar,
}: {
  campo: CampoEditavelApc
  dados: Campo<unknown>
  salvando: boolean
  onSalvar: (valor: unknown) => void
}) {
  const leitura = leituraAtual(dados)
  const meta = campo === "metaCrescimento" ? (leitura as MetaCrescimentoApc | null) : null
  const [texto, setTexto] = useState(campo === "metaCrescimento" ? String(meta?.pct ?? "") : paraInput(campo, leitura))
  const [ano, setAno] = useState(String(meta?.anoRef ?? ""))

  useEffect(() => {
    const atual = leituraAtual(dados)
    if (campo === "metaCrescimento") {
      setTexto(String((atual as MetaCrescimentoApc | null)?.pct ?? ""))
      setAno(String((atual as MetaCrescimentoApc | null)?.anoRef ?? ""))
    } else {
      setTexto(paraInput(campo, atual))
    }
  }, [campo, dados])

  const salvar = () => {
    if (campo === "metaCrescimento") {
      if (!texto.trim() && !ano.trim()) return onSalvar(null)
      // Só grava com os dois preenchidos: sair do % para digitar o ano não é erro.
      if (!texto.trim() || !ano.trim()) return
      return onSalvar({ pct: Number(texto.replace(",", ".")), anoRef: Number(ano) })
    }
    onSalvar(deInput(campo, texto))
  }

  const sufixo = campo === "conversao" ? "%" : campo === "faturamentoMensal" ? "R$" : campo === "cicloVendasDias" ? "dias" : ""

  return (
    <div className="grid gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-4 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold text-white">{ROTULOS_CAMPOS_APC[campo]}</p>
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-[11px] font-semibold",
              dados.confianca === "alta" && "bg-emerald-400/15 text-emerald-300",
              dados.confianca === "ambigua" && "bg-amber-400/15 text-amber-300",
              dados.confianca === "ausente" && "bg-slate-700 text-slate-300",
            )}
          >
            {ROTULO_CONFIANCA[dados.confianca]}
          </span>
        </div>
        <p className="mt-2 text-xs uppercase tracking-wide text-slate-500">Resposta no briefing</p>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-300">{dados.bruto.trim() || <em className="text-slate-500">sem resposta</em>}</p>
        {dados.nota && <p className="mt-2 text-xs leading-5 text-slate-400">{dados.nota}</p>}
      </div>
      <div className="flex flex-col justify-center gap-2">
        <div className="flex items-center gap-2">
          {sufixo === "R$" && <span className="text-sm text-slate-400">R$</span>}
          <Input
            aria-label={ROTULOS_CAMPOS_APC[campo]}
            inputMode="decimal"
            value={texto}
            onChange={(event) => setTexto(event.target.value)}
            onBlur={salvar}
            onKeyDown={(event) => event.key === "Enter" && salvar()}
            disabled={salvando}
            placeholder={campo === "metaCrescimento" ? "%" : "—"}
            className="border-slate-600 bg-slate-900 text-white"
          />
          {campo === "metaCrescimento" ? (
            <Input
              aria-label="Ano de referência da meta"
              inputMode="numeric"
              value={ano}
              onChange={(event) => setAno(event.target.value)}
              onBlur={salvar}
              onKeyDown={(event) => event.key === "Enter" && salvar()}
              disabled={salvando}
              placeholder="ano"
              className="w-24 border-slate-600 bg-slate-900 text-white"
            />
          ) : (
            sufixo && sufixo !== "R$" && <span className="text-sm text-slate-400">{sufixo}</span>
          )}
          {salvando && <Loader2 className="h-4 w-4 animate-spin text-cyan-300" />}
        </div>
        {dados.confianca === "ambigua" && dados.valorCandidato !== null && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={salvando}
            onClick={() => onSalvar(dados.valorCandidato)}
            className="self-start border-amber-400/50 bg-transparent text-amber-200 hover:bg-amber-400/10 hover:text-amber-100"
          >
            Confirmar leitura proposta: {formatarValorCampo(campo, dados.valorCandidato)}
          </Button>
        )}
      </div>
    </div>
  )
}

export function FichaConfirmacaoDialog({
  submissionId,
  companyName,
  open,
  substituiPlanoExistente,
  gerando,
  onClose,
  onConfirmada,
}: {
  submissionId: string
  companyName: string
  open: boolean
  substituiPlanoExistente: boolean
  gerando: boolean
  onClose: () => void
  onConfirmada: () => Promise<void>
}) {
  const [dados, setDados] = useState<RespostaFicha | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState("")
  const [salvandoCampo, setSalvandoCampo] = useState<CampoEditavelApc | null>(null)
  const [alteracoes, setAlteracoes] = useState<AlteracaoConfirmacaoApc[]>([])
  const [confirmadoPor, setConfirmadoPor] = useState("")
  const [confirmando, setConfirmando] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelado = false
    setCarregando(true)
    setErro("")
    setDados(null)
    setAlteracoes([])
    fetch(`/api/plano-apc/${submissionId}/ficha`)
      .then(async (response) => {
        const corpo = (await response.json().catch(() => ({}))) as RespostaFicha & { error?: string }
        if (!response.ok) throw new Error(corpo.error || "Não foi possível carregar a ficha.")
        if (!cancelado) setDados(corpo)
      })
      .catch((error: unknown) => !cancelado && setErro(error instanceof Error ? error.message : "Não foi possível carregar a ficha."))
      .finally(() => !cancelado && setCarregando(false))
    return () => {
      cancelado = true
    }
  }, [open, submissionId])

  const avaliacao = useMemo(
    () => (dados ? avaliarFichaApc(dados.envelope.ficha, { formType: dados.formType, legado: dados.legado }) : null),
    [dados],
  )

  const salvarCampo = async (campo: CampoEditavelApc, valor: unknown) => {
    if (!dados) return
    const atual = dados.envelope.ficha[campo] as Campo<unknown>
    if (Number.isNaN(valor)) return setErro(`${ROTULOS_CAMPOS_APC[campo]}: informe um número válido.`)
    if (atual.confianca === "alta" && JSON.stringify(atual.valor) === JSON.stringify(valor)) return

    // Recalcula na hora, antes da resposta do servidor.
    let local
    try {
      local = aplicarEdicaoFicha(dados.envelope.ficha, campo, valor)
    } catch (error) {
      return setErro(error instanceof Error ? error.message : "Valor inválido.")
    }
    const anterior = dados
    setErro("")
    setDados({ ...dados, envelope: { ...dados.envelope, ficha: local.ficha, confirmacao: null } })
    setSalvandoCampo(campo)
    try {
      const response = await fetch(`/api/plano-apc/${submissionId}/ficha`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campo, valor }),
      })
      const corpo = (await response.json().catch(() => ({}))) as { envelope?: FichaApcEnvelope; alteracao?: AlteracaoConfirmacaoApc; error?: string }
      if (!response.ok || !corpo.envelope || !corpo.alteracao) throw new Error(corpo.error || "Não foi possível salvar o campo.")
      setDados((atualDados) => (atualDados ? { ...atualDados, envelope: corpo.envelope!, persistida: true } : atualDados))
      setAlteracoes((lista) => consolidarAlteracoes([...lista, corpo.alteracao!]))
    } catch (error) {
      setDados(anterior)
      setErro(error instanceof Error ? error.message : "Não foi possível salvar o campo.")
    } finally {
      setSalvandoCampo(null)
    }
  }

  const confirmarEGerar = async () => {
    if (!dados || !avaliacao || avaliacao.bloqueado || !confirmadoPor) return
    setConfirmando(true)
    setErro("")
    try {
      const response = await fetch(`/api/plano-apc/${submissionId}/ficha`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmadoPor, alteracoes }),
      })
      const corpo = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) throw new Error(corpo.error || "Não foi possível confirmar a ficha.")
      await onConfirmada()
    } catch (error) {
      setErro(error instanceof Error ? error.message : "Não foi possível confirmar a ficha.")
    } finally {
      setConfirmando(false)
    }
  }

  const bloqueios = avaliacao?.alertas.filter((alerta) => alerta.bloqueante) ?? []
  const avisos = avaliacao?.alertas.filter((alerta) => !alerta.bloqueante) ?? []
  const ocupado = confirmando || gerando || salvandoCampo !== null
  const semEquipe = dados !== null && dados.equipe.length === 0

  return (
    <Dialog open={open} onOpenChange={(aberto) => !aberto && !ocupado && onClose()}>
      <DialogContent className="flex max-h-[94vh] w-[96vw] max-w-none flex-col overflow-hidden border-slate-700 bg-slate-900 p-0 text-slate-100 sm:max-w-6xl">
        <DialogHeader className="border-b border-slate-800 px-6 py-5">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-400">Confirmação da ficha</p>
          <DialogTitle className="text-xl text-white">{companyName}</DialogTitle>
          <DialogDescription className="leading-6 text-slate-300">
            Estes números são a única fonte de cifras do Plano APC. Confira cada um contra a resposta do briefing.
            Campo que não estiver confirmado será tratado no texto sem cifra.
            {substituiPlanoExistente && " Confirmar vai substituir o Plano APC atual e consumir créditos da OpenAI."}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {carregando && (
            <p className="flex items-center gap-2 text-sm text-slate-300">
              <Loader2 className="h-4 w-4 animate-spin" /> Lendo o briefing...
            </p>
          )}
          {dados?.aviso && <p className="mb-4 rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-amber-200">{dados.aviso}</p>}
          {dados?.legado && (
            <p className="mb-4 rounded-lg border border-slate-700 bg-slate-800/60 p-3 text-sm text-slate-300">
              Briefing do formulário antigo: campos ambíguos não bloqueiam e serão tratados de forma qualitativa, sem cifra.
            </p>
          )}

          {dados && avaliacao && (
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
              <section className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">Campos numéricos</p>
                {CAMPOS_EDITAVEIS_APC.map((campo) => (
                  <CampoNumerico
                    key={campo}
                    campo={campo}
                    dados={dados.envelope.ficha[campo] as Campo<unknown>}
                    salvando={salvandoCampo === campo}
                    onSalvar={(valor) => void salvarCampo(campo, valor)}
                  />
                ))}
              </section>

              <aside className="space-y-5">
                <section>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">
                    Bloqueios {bloqueios.length > 0 && `(${bloqueios.length})`}
                  </p>
                  {bloqueios.length === 0 ? (
                    <p className="flex items-center gap-2 rounded-lg border border-emerald-400/30 bg-emerald-400/10 p-3 text-sm text-emerald-200">
                      <CheckCircle2 className="h-4 w-4 shrink-0" /> Nenhum bloqueio aberto.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {bloqueios.map((alerta) => (
                        <li key={alerta.codigo} className="flex gap-2 rounded-lg border border-red-500/60 bg-red-500/15 p-3 text-sm font-medium text-red-100">
                          <OctagonX className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />
                          <span>{alerta.mensagem}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {avisos.length > 0 && (
                  <section>
                    <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">Alertas</p>
                    <ul className="space-y-2">
                      {avisos.map((alerta) => (
                        <li key={alerta.codigo} className="flex gap-2 rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-amber-100">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                          <span>{alerta.mensagem}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                <section>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">Derivados</p>
                  <dl className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/70">
                    {CODIGOS_DERIVADOS_APC.map((codigo) => {
                      const derivado = avaliacao.derivados[codigo]
                      return (
                        <div key={codigo} className="px-3 py-2.5">
                          <div className="flex items-baseline justify-between gap-3">
                            <dt className="text-sm text-slate-300">{derivado.rotulo}</dt>
                            <dd className={cn("text-sm font-semibold", derivado.valor === null ? "text-slate-500" : "text-white")}>{formatarDerivado(derivado)}</dd>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500">{derivado.valor === null ? derivado.indisponivel : derivado.formula}</p>
                        </div>
                      )
                    })}
                  </dl>
                </section>
              </aside>
            </div>
          )}
        </div>

        <DialogFooter className="flex-col gap-3 border-t border-slate-800 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-1">
            <label htmlFor="confirmado-por" className="text-xs font-medium uppercase tracking-wide text-slate-400">Confirmado por (obrigatório)</label>
            <select
              id="confirmado-por"
              value={confirmadoPor}
              onChange={(event) => setConfirmadoPor(event.target.value)}
              disabled={!dados || semEquipe || ocupado}
              className="h-9 min-w-56 rounded-md border border-slate-700 bg-slate-950 px-3 text-sm text-white"
            >
              <option value="">Selecione</option>
              {dados?.equipe.map((nome) => <option key={nome} value={nome}>{nome}</option>)}
            </select>
            {semEquipe && <p className="text-xs text-amber-300">Nenhum nome configurado. Defina EQUIPE_PLANO_APC no ambiente (nomes separados por vírgula).</p>}
          </div>
          <div className="flex flex-col items-end gap-2">
            {erro && <p role="alert" className="max-w-xl text-right text-sm text-red-400">{erro}</p>}
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onClose} disabled={ocupado} className="border-slate-500 bg-slate-800 text-white hover:bg-slate-700 hover:text-white">
                Cancelar
              </Button>
              <Button
                type="button"
                onClick={() => void confirmarEGerar()}
                disabled={!avaliacao || avaliacao.bloqueado || !confirmadoPor || ocupado}
                className="gap-2 bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
              >
                {confirmando || gerando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {gerando ? "Gerando o Plano APC..." : "Confirmar e gerar"}
              </Button>
            </div>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
