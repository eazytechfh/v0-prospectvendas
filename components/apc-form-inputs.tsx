"use client"

// Entradas dos formulários de captação (Entrega 7): moeda com máscara e ano da meta.
// Funcionam controladas (Contabilidade, useState) ou soltas (Serviços, FormData via name).

import { useMemo, useState } from "react"
import { Input } from "@/components/ui/input"
import { anosMetaCrescimento, formatarMoedaDigitada } from "@/lib/moeda-brl"
import { cn } from "@/lib/utils"

export function MoedaBRLInput({
  id,
  value,
  onChange,
  required = true,
  className,
}: {
  id: string
  value?: string
  onChange?: (valor: string) => void
  required?: boolean
  className?: string
}) {
  const [interno, setInterno] = useState("")
  const atual = value ?? interno
  return (
    <Input
      id={id}
      name={id}
      inputMode="numeric"
      autoComplete="off"
      placeholder="R$ 0,00"
      required={required}
      value={atual}
      onChange={(event) => {
        const formatado = formatarMoedaDigitada(event.target.value)
        if (onChange) onChange(formatado)
        else setInterno(formatado)
      }}
      className={className}
    />
  )
}

export function AnoMetaSelect({
  id,
  value,
  onChange,
  className,
}: {
  id: string
  value?: string
  onChange?: (valor: string) => void
  className?: string
}) {
  const anos = useMemo(() => anosMetaCrescimento(new Date()), [])
  const [interno, setInterno] = useState("")
  return (
    <select
      id={id}
      name={id}
      required
      value={value ?? interno}
      onChange={(event) => (onChange ? onChange(event.target.value) : setInterno(event.target.value))}
      className={cn("h-9 w-full rounded-md border px-3 text-sm", className)}
    >
      <option value="">Selecione o ano</option>
      {anos.map((ano) => <option key={ano} value={String(ano)}>{ano}</option>)}
    </select>
  )
}
