// Máscara de moeda dos formulários de captação (Entrega 7). Os dígitos digitados são
// centavos: "12000000" → "R$ 120.000,00". Saída no formato que parseFaturamento lê como alta.

export function formatarMoedaDigitada(texto: string): string {
  const digitos = texto.replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, 13)
  if (!digitos) return ""
  const centavos = Number(digitos)
  return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/ /g, " ")
}

/** Anos oferecidos no seletor da meta de crescimento: o vigente e os 3 seguintes. */
export function anosMetaCrescimento(agora: Date): number[] {
  const ano = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(agora))
  return [ano, ano + 1, ano + 2, ano + 3]
}
