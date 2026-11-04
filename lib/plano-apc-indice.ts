// Entrega 6: o índice vai DENTRO do markdown no momento da geração (antes era injetado
// na renderização do PDF e ficava travado no editor). Agora é texto editável como o resto.

export const TITULO_INDICE = "## Índice"

/** Lista "## N." em negrito e "### N.M." abaixo, a partir dos títulos do próprio markdown. */
export function montarIndice(markdown: string): string {
  const itens: string[] = []
  for (const linha of markdown.split("\n")) {
    const h2 = linha.match(/^##\s+(?!#)(.+)$/)
    const h3 = linha.match(/^###\s+(?!#)(.+)$/)
    if (h2 && h2[1].trim() !== "Índice") itens.push(`- **${h2[1].trim()}**`)
    else if (h3) itens.push(`- ${h3[1].trim()}`)
  }
  return `${TITULO_INDICE}\n\n${itens.join("\n")}`
}

/** Remove um índice anterior (até o próximo "## ") e insere o novo logo depois do título "# ". */
export function inserirIndice(markdown: string): string {
  const semIndice = markdown.replace(/^## Índice\n[\s\S]*?(?=^##\s+(?!#))/m, "")
  const indice = montarIndice(semIndice)
  const linhas = semIndice.split("\n")
  const titulo = linhas.findIndex((linha) => /^#\s+/.test(linha))
  if (titulo < 0) return `${indice}\n\n${semIndice}`
  return [...linhas.slice(0, titulo + 1), "", indice, "", ...linhas.slice(titulo + 1)].join("\n").replace(/\n{3,}/g, "\n\n")
}
