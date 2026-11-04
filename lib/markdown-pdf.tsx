import { StyleSheet, Text, View } from "@react-pdf/renderer"
import React from "react"

/** Tokens de cor de todo PDF gerado a partir de markdown (plano e tabelas da Entrega 5). */
export const CORES_PDF = {
  texto: "#334155",
  textoForte: "#0f172a",
  textoPagina: "#1e293b",
  rodape: "#222222",
  azul: "#1e3a8a",
  azulClaro: "#bfdbfe",
  azulFundo: "#eff6ff",
  mostarda: "#d4a017",
  ambar: "#f59e0b",
  ambarEscuro: "#b45309",
  branco: "#ffffff",
  divisor: "#e2e8f0",
} as const

type InlineRun = { text: string; bold: boolean; italic?: boolean }

type TableCell = { runs: InlineRun[] }

export type PdfBlock =
  | { type: "h1" | "h2" | "h3" | "h4"; text: string }
  | { type: "p"; runs: InlineRun[] }
  | { type: "li"; marker: string; runs: InlineRun[] }
  | { type: "table"; header: TableCell[]; rows: TableCell[][] }
  | { type: "hr" }

export function parseInline(text: string): InlineRun[] {
  const runs: InlineRun[] = []
  // **negrito** ou *itálico* (o itálico vem do colar com formatação no editor).
  const regex = /\*\*(.+?)\*\*|(?<![*\w])\*(?!\s)(.+?)(?<!\s)\*(?![*\w])/g
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = regex.exec(text))) {
    if (match.index > lastIndex) {
      runs.push({ text: text.slice(lastIndex, match.index), bold: false })
    }
    runs.push(match[1] !== undefined ? { text: match[1], bold: true } : { text: match[2], bold: false, italic: true })
    lastIndex = regex.lastIndex
  }
  if (lastIndex < text.length) {
    runs.push({ text: text.slice(lastIndex), bold: false })
  }

  return runs.length > 0 ? runs : [{ text, bold: false }]
}

export function parseMarkdownToPdfBlocks(markdown: string): PdfBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n")
  const blocks: PdfBlock[] = []
  let paragraphBuffer: string[] = []

  const flushParagraph = () => {
    if (paragraphBuffer.length === 0) return
    const text = paragraphBuffer.join(" ").trim()
    if (text) blocks.push({ type: "p", runs: parseInline(text) })
    paragraphBuffer = []
  }

  const parseTableRow = (line: string) => {
    const normalized = line.trim().replace(/^\|/, "").replace(/\|$/, "")
    return normalized.split("|").map((cell) => ({ runs: parseInline(cell.trim()) }))
  }

  const isTableSeparator = (line: string) => {
    const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|")
    return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()))
  }

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const rawLine = lines[lineIndex]
    const line = rawLine.trim()

    if (line === "") {
      flushParagraph()
      continue
    }
    if (line === "---" || line === "***") {
      flushParagraph()
      blocks.push({ type: "hr" })
      continue
    }

    const headingMatch = line.match(/^(#{1,4})\s+(.*)$/)
    if (headingMatch) {
      flushParagraph()
      const level = headingMatch[1].length
      const type = (["h1", "h2", "h3", "h4"] as const)[level - 1]
      blocks.push({ type, text: headingMatch[2].trim() })
      continue
    }

    const nextLine = lines[lineIndex + 1]?.trim() ?? ""
    if (line.includes("|") && isTableSeparator(nextLine)) {
      flushParagraph()
      const header = parseTableRow(line)
      const rows: TableCell[][] = []
      lineIndex += 2

      while (lineIndex < lines.length) {
        const tableLine = lines[lineIndex].trim()
        if (!tableLine || !tableLine.includes("|")) {
          lineIndex -= 1
          break
        }
        rows.push(parseTableRow(tableLine))
        lineIndex += 1
      }

      blocks.push({ type: "table", header, rows })
      continue
    }

    const listMatch = line.match(/^[-*]\s+(.*)$/)
    if (listMatch) {
      flushParagraph()
      blocks.push({ type: "li", marker: "•", runs: parseInline(listMatch[1].trim()) })
      continue
    }

    const orderedListMatch = line.match(/^(\d+)\.\s+(.*)$/)
    if (orderedListMatch) {
      flushParagraph()
      blocks.push({ type: "li", marker: `${orderedListMatch[1]}.`, runs: parseInline(orderedListMatch[2].trim()) })
      continue
    }

    paragraphBuffer.push(line)
  }
  flushParagraph()

  return blocks
}

// Leave lineHeight at the font default: layout 4.6.1 reapplies numeric line
// heights on each page relayout, multiplying them across a continuous document.
const styles = StyleSheet.create({
  h1: {
    marginBottom: 14,
    fontSize: 20,
    fontWeight: 700,
    color: CORES_PDF.textoForte,
  },
  h2: {
    marginTop: 18,
    marginBottom: 10,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: CORES_PDF.ambar,
    fontSize: 14,
    fontWeight: 700,
    color: CORES_PDF.textoForte,
  },
  h3: {
    marginTop: 12,
    marginBottom: 6,
    fontSize: 11.5,
    fontWeight: 700,
    color: CORES_PDF.ambarEscuro,
  },
  h4: {
    marginTop: 10,
    marginBottom: 5,
    fontSize: 10.5,
    fontWeight: 700,
    color: CORES_PDF.textoForte,
  },
  p: {
    marginBottom: 8,
    fontSize: 9.5,
    color: CORES_PDF.texto,
  },
  li: {
    marginBottom: 5,
    marginLeft: 10,
    fontSize: 9.5,
    color: CORES_PDF.texto,
  },
  // Índice injetado (fallback para planos gerados antes da Entrega 6).
  toc: {
    marginTop: 4,
    marginBottom: 18,
    padding: 12,
    backgroundColor: CORES_PDF.azulFundo,
    borderLeftWidth: 3,
    borderLeftColor: CORES_PDF.ambar,
  },
  tocTitle: {
    marginBottom: 8,
    fontSize: 12,
    fontWeight: 700,
    color: CORES_PDF.textoForte,
  },
  tocItem: {
    marginBottom: 3,
    fontSize: 8.5,
    color: CORES_PDF.texto,
  },
  tocSubItem: {
    marginLeft: 12,
  },
  // Tabelas: padrão azul com detalhes em mostarda (Entrega 5).
  table: {
    marginTop: 6,
    marginBottom: 12,
    borderTopWidth: 2,
    borderTopColor: CORES_PDF.mostarda,
    borderLeftWidth: 1,
    borderLeftColor: CORES_PDF.azulClaro,
  },
  tableRow: {
    flexDirection: "row",
  },
  tableRowZebra: {
    backgroundColor: CORES_PDF.azulFundo,
  },
  tableHeaderCell: {
    minWidth: 0,
    padding: 6,
    backgroundColor: CORES_PDF.azul,
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: CORES_PDF.azul,
    fontSize: 8.5,
    fontWeight: 700,
    color: CORES_PDF.branco,
  },
  tableCell: {
    minWidth: 0,
    padding: 6,
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: CORES_PDF.azulClaro,
    fontSize: 8.2,
    color: CORES_PDF.texto,
  },
  /** Célula "X" do cronograma: etapa ativa. */
  tableCellAtiva: {
    backgroundColor: CORES_PDF.mostarda,
    color: CORES_PDF.azul,
    fontWeight: 700,
    textAlign: "center",
  },
  bold: {
    fontWeight: 700,
    color: CORES_PDF.textoForte,
  },
  italic: {
    fontStyle: "italic",
  },
  hr: {
    marginVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: CORES_PDF.divisor,
  },
})

function Runs({ runs }: { runs: InlineRun[] }) {
  return (
    <>
      {runs.map((run, index) => (
        <Text key={index} style={run.bold ? styles.bold : run.italic ? styles.italic : undefined}>
          {run.text}
        </Text>
      ))}
    </>
  )
}

// Estimates only decide which small blocks may be kept together. React-pdf
// measures their actual height against the remaining page space before placing
// them (wrap=false), and minPresenceAhead protects the start of larger blocks.
// Never make an arbitrarily large AI-generated paragraph/list unbreakable.
function compactHeight(block: PdfBlock): number {
  if (block.type === "p" || block.type === "li") {
    const length = block.runs.reduce((total, run) => total + run.text.length, 0)
    return (Math.ceil(length / 45) + 1) * 14.25 + 8
  }
  if ("text" in block) return (Math.ceil(block.text.length / 35) + 1) * 24 + 34
  return Infinity
}

const COMPACT_HEIGHT = 300

function MarkdownTable({ block }: { block: Extract<PdfBlock, { type: "table" }> }) {
  const cabecalhos = block.header.map((cell) => cell.runs.map((run) => run.text).join("").trim())
  // A descrição da ação precisa de mais espaço que os meses, níveis e tipos.
  const pesos = cabecalhos.map((titulo) => {
    if (titulo === "Ação" || titulo === "Orientação") return 4
    if (titulo === "Responsável" || titulo === "Classificação") return 2
    return 1
  })
  const total = pesos.reduce((soma, peso) => soma + peso, 0)
  const largura = (indice: number) => ({ width: `${pesos[indice] / total * 100}%` as `${number}%` })
  return (
    <View style={styles.table}>
      <View style={styles.tableRow} wrap={false} minPresenceAhead={40}>
        {block.header.map((cell, cellIndex) => (
          <View key={cellIndex} style={[styles.tableHeaderCell, largura(cellIndex)]}>
            <Text><Runs runs={cell.runs} /></Text>
          </View>
        ))}
      </View>
      {block.rows.map((row, rowIndex) => (
        <View
          key={rowIndex}
          style={rowIndex % 2 === 1 ? [styles.tableRow, styles.tableRowZebra] : styles.tableRow}
          wrap={false}
        >
          {block.header.map((_, cellIndex) => {
            const runs = row[cellIndex]?.runs ?? [{ text: "", bold: false }]
            const ativa = runs.map((run) => run.text).join("").trim() === "X"
            return (
              <View key={cellIndex} style={[styles.tableCell, largura(cellIndex), ...(ativa ? [styles.tableCellAtiva] : [])]}>
                <Text orphans={3} widows={3}><Runs runs={runs} /></Text>
              </View>
            )
          })}
        </View>
      ))}
    </View>
  )
}

/** O markdown já traz o próprio índice (planos gerados a partir da Entrega 6). */
export function markdownTemIndice(blocks: PdfBlock[]) {
  return blocks.some((block) => block.type === "h2" && /^índice$/i.test(block.text.trim()))
}

/** Títulos do índice a injetar no render, ou null quando o markdown já tem o seu. */
export function indiceInjetado(blocks: PdfBlock[]) {
  if (markdownTemIndice(blocks)) return null
  return blocks.filter((block): block is PdfBlock & { type: "h2" | "h3"; text: string } => block.type === "h2" || block.type === "h3")
}

function TableOfContents({ headings }: { headings: (PdfBlock & { type: "h2" | "h3"; text: string })[] }) {
  return (
    <View style={styles.toc}>
      <Text style={styles.tocTitle} minPresenceAhead={30}>Índice</Text>
      {headings.map((heading, index) => (
        <Text key={index} wrap={false} style={heading.type === "h3" ? [styles.tocItem, styles.tocSubItem] : styles.tocItem}>
          {heading.text}
        </Text>
      ))}
    </View>
  )
}

// Entrega 6: planos novos trazem o índice no markdown (editável). Planos antigos não têm;
// para eles o índice é injetado no render, como antes. Nunca os dois: evita índice duplicado.
export function BlocosMarkdownPdf({ blocks, indiceDoDocumento }: {
  blocks: PdfBlock[]; indiceDoDocumento?: ReturnType<typeof indiceInjetado>
}) {
  const indice = indiceDoDocumento === undefined ? indiceInjetado(blocks) : indiceDoDocumento
  const firstTitleIndex = blocks.findIndex((block) => block.type === "h1")
  const presenceAhead = (index: number) => {
    const next = blocks[index + 1]
    const height = next ? compactHeight(next) : 0
    return height <= COMPACT_HEIGHT ? height : 60
  }
  const renderBlock = (block: PdfBlock, index: number) => {
    switch (block.type) {
      case "h1":
        return (
          <View key={index}>
            <Text style={styles.h1} minPresenceAhead={50}>{block.text}</Text>
            {indice && index === firstTitleIndex && <TableOfContents headings={indice} />}
          </View>
        )
      case "h2":
        return (
          <Text key={index} style={styles.h2} wrap={false} minPresenceAhead={presenceAhead(index)}>
            {block.text}
          </Text>
        )
      case "h3":
        return (
          <Text key={index} style={styles.h3} wrap={false} minPresenceAhead={presenceAhead(index)}>
            {block.text}
          </Text>
        )
      case "h4":
        return (
          <Text key={index} style={styles.h4} wrap={false} minPresenceAhead={presenceAhead(index)}>
            {block.text}
          </Text>
        )
      case "hr":
        return <View key={index} style={styles.hr} />
      case "li":
        return (
          <Text key={index} style={styles.li} wrap={compactHeight(block) > COMPACT_HEIGHT} orphans={3} widows={3}
            minPresenceAhead={blocks[index - 1]?.type !== "li" && blocks[index + 1]?.type === "li" ? 40 : 0}>
            {`${block.marker}  `}
            <Runs runs={block.runs} />
          </Text>
        )
      case "table":
        return <MarkdownTable key={index} block={block} />
      case "p":
      default:
        return (
          <Text key={index} style={styles.p} wrap={compactHeight(block) > COMPACT_HEIGHT} orphans={3} widows={3}>
            <Runs runs={block.runs} />
          </Text>
        )
    }
  }

  const groups: { blocks: PdfBlock[]; start: number; height: number }[] = []
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]
    const group = { blocks: [block], start: index, height: compactHeight(block) }
    if (block.type === "li") {
      // Keep short lists whole; longer lists flow at item boundaries instead of
      // pushing an entire section onto a fresh page and wasting the current one.
      let end = index + 1
      let height = group.height
      while (blocks[end]?.type === "li" && height <= COMPACT_HEIGHT) height += compactHeight(blocks[end++])
      if (height <= COMPACT_HEIGHT) {
        group.height = height
        group.blocks = blocks.slice(index, end)
        index = end - 1
      }
    }
    const previous = groups[groups.length - 1]
    const previousEndsWithHeading = previous && /^(h2|h3|h4)$/.test(previous.blocks[previous.blocks.length - 1].type)
    if (previousEndsWithHeading && previous.height + group.height <= 420) {
      previous.blocks.push(...group.blocks)
      previous.height += group.height
    } else {
      groups.push(group)
    }
  }

  return <>{groups.map((group) => group.blocks.length > 1 ? (
    <View key={group.start} wrap={false}
      minPresenceAhead={/^(h2|h3|h4)$/.test(group.blocks[group.blocks.length - 1].type)
        ? presenceAhead(group.start + group.blocks.length - 1) : 0}>
      {group.blocks.map((block, offset) => renderBlock(block, group.start + offset))}
    </View>
  ) : renderBlock(group.blocks[0], group.start))}</>
}

/** Uma etapa vai do título numerado (3.1, 4.1, 7.1, 8.1...) até o próximo título de seção. */
export function agruparEtapasPdf(blocks: PdfBlock[]) {
  const grupos: { inicio: number; etapa: boolean; blocks: PdfBlock[] }[] = []
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]
    const etapa = block.type === "h3" && /^\d+\.\d+\b/.test(block.text)
    if (etapa) {
      let fim = i + 1
      while (fim < blocks.length && !["h1", "h2", "h3"].includes(blocks[fim].type)) fim += 1
      grupos.push({ inicio: i, etapa: true, blocks: blocks.slice(i, fim) })
      i = fim - 1
    } else {
      const anterior = grupos[grupos.length - 1]
      if (anterior && !anterior.etapa) anterior.blocks.push(block)
      else grupos.push({ inicio: i, etapa: false, blocks: [block] })
    }
  }
  return grupos
}

export type MedidasEtapasPdf = Record<number, number>

/** Mantém a etapa inteira; se exceder uma página vazia, reduz sua escala sem cortar texto. */
export function MarkdownPdfBlocks({ blocks, alturas = {}, alturaUtil = Infinity }: {
  blocks: PdfBlock[]; alturas?: MedidasEtapasPdf; alturaUtil?: number
}) {
  // O índice é decidido sobre o documento inteiro, não sobre cada etapa isolada.
  const indice = indiceInjetado(blocks)
  return <>{agruparEtapasPdf(blocks).map((grupo) => {
    if (!grupo.etapa) return <BlocosMarkdownPdf key={grupo.inicio} blocks={grupo.blocks} indiceDoDocumento={indice} />
    const altura = alturas[grupo.inicio]
    const escala = altura && altura > alturaUtil ? alturaUtil / altura : 1
    const conteudo = <BlocosMarkdownPdf blocks={grupo.blocks} indiceDoDocumento={indice} />
    return <View key={grupo.inicio} id={`apc-etapa-${grupo.inicio}`} wrap={false}
      style={escala < 1 ? { height: altura * escala } : undefined}>
      <View style={escala < 1 ? {
        position: "absolute", top: 0, left: 0, width: "100%",
        transform: `scale(${escala})`, transformOrigin: "top left",
      } : undefined}>
        {conteudo}
      </View>
    </View>
  })}</>
}
