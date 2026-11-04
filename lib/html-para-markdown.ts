// Entrega 6: colar com formatação no editor do plano. Converte o text/html da área de
// transferência em markdown, aceitando só: p, h2-h4, strong, em, ul, ol, li, table, tr, td,
// th, br. Qualquer outra tag é descartada (o texto dentro dela fica); script/style somem
// com o conteúdo. Função pura, sem DOM, para rodar e ser testada fora do navegador.

const PERMITIDAS = new Set(["p", "h2", "h3", "h4", "strong", "em", "ul", "ol", "li", "table", "tr", "td", "th", "br"])
const DESCARTAR_COM_CONTEUDO = new Set(["script", "style", "head", "title", "template", "noscript"])
const VAZIAS = new Set(["br", "img", "hr", "meta", "link", "input", "col", "wbr"])

type No = { tag: string; filhos: No[] } | { texto: string }

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }

function decodificar(texto: string) {
  return texto.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (inteira, nome: string) => {
    if (nome[0] === "#") {
      const codigo = nome[1].toLowerCase() === "x" ? parseInt(nome.slice(2), 16) : parseInt(nome.slice(1), 10)
      return Number.isFinite(codigo) ? String.fromCodePoint(codigo) : inteira
    }
    return ENTIDADES[nome.toLowerCase()] ?? inteira
  })
}

/** Google Docs marca negrito com <span style="font-weight:700">, não com <strong>. */
function negritoPorEstilo(atributos: string) {
  const peso = atributos.match(/font-weight\s*:\s*(bold|[6-9]00)/i)
  return Boolean(peso)
}

function italicoPorEstilo(atributos: string) {
  return /font-style\s*:\s*italic/i.test(atributos)
}

type Aberto = { tag: string; filhos: No[]; original: string }

function analisar(html: string): No[] {
  const raiz: Aberto = { tag: "#raiz", filhos: [], original: "#raiz" }
  const pilha: Aberto[] = [raiz]
  const regex = /<!--[\s\S]*?-->|<\/?([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)/g
  let descartando: string | null = null
  let match: RegExpExecArray | null

  while ((match = regex.exec(html))) {
    const [inteira, nomeBruto, atributos = "", texto] = match
    if (inteira.startsWith("<!--")) continue
    const atual = pilha[pilha.length - 1]

    if (texto !== undefined) {
      if (!descartando) atual.filhos.push({ texto: decodificar(texto) })
      continue
    }

    const nome = nomeBruto.toLowerCase()
    const fechando = inteira.startsWith("</")

    if (descartando) {
      if (fechando && nome === descartando) descartando = null
      continue
    }
    if (DESCARTAR_COM_CONTEUDO.has(nome)) {
      if (!fechando && !inteira.endsWith("/>")) descartando = nome
      continue
    }

    // Normaliza sinônimos e estilos para as tags permitidas.
    let tag = nome === "b" ? "strong" : nome === "i" ? "em" : nome === "h1" ? "h2" : nome === "h5" || nome === "h6" ? "h4" : nome
    if (nome === "b" && /font-weight\s*:\s*normal/i.test(atributos)) tag = "span" // wrapper do Google Docs
    if (nome === "span" && !fechando) tag = negritoPorEstilo(atributos) ? "strong" : italicoPorEstilo(atributos) ? "em" : "span"

    if (fechando) {
      // Fecha pelo nome HTML original: "<span style=bold>" vira strong mas fecha com "</span>".
      for (let i = pilha.length - 1; i > 0; i -= 1) {
        if (pilha[i].original === nome) {
          pilha.length = i
          break
        }
      }
      continue
    }

    if (VAZIAS.has(nome)) {
      if (tag === "br") atual.filhos.push({ tag: "br", filhos: [] })
      continue
    }

    // Tag fora da lista vira "span:<nome>": não gera marcação, só preserva o texto.
    const no: Aberto = { tag: PERMITIDAS.has(tag) ? tag : `span:${tag}`, filhos: [], original: nome }
    atual.filhos.push(no)
    pilha.push(no)
  }
  return raiz.filhos
}

function textoInline(nos: No[]): string {
  let saida = ""
  for (const no of nos) {
    if ("texto" in no) {
      saida += no.texto.replace(/\s+/g, " ")
      continue
    }
    const interno = textoInline(no.filhos)
    if (no.tag === "br") saida += "\n"
    else if (no.tag === "strong") saida += envolver(interno, "**")
    else if (no.tag === "em") saida += envolver(interno, "*")
    else saida += interno
  }
  return saida
}

/** "** texto **" não é negrito em markdown: os espaços ficam fora do marcador. */
function envolver(texto: string, marcador: string) {
  const conteudo = texto.trim()
  if (!conteudo) return texto
  const antes = texto.match(/^\s*/)?.[0] ?? ""
  const depois = texto.match(/\s*$/)?.[0] ?? ""
  return `${antes}${marcador}${conteudo}${marcador}${depois}`
}

function limpar(texto: string) {
  return texto.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim()
}

function celula(no: No) {
  return limpar(textoInline("filhos" in no ? no.filhos : [no])).replace(/\n/g, " ").replace(/\|/g, "/")
}

function linhasDaTabela(tabela: { filhos: No[] }) {
  const linhas: No[][] = []
  const visitar = (nos: No[]) => {
    for (const no of nos) {
      if ("texto" in no) continue
      if (no.tag === "tr") linhas.push(no.filhos.filter((f) => !("texto" in f) && (f.tag === "td" || f.tag === "th")))
      else visitar(no.filhos) // thead/tbody chegam como span:*
    }
  }
  visitar(tabela.filhos)
  return linhas
}

function blocos(nos: No[], saida: string[], lista: { ordenada: boolean } | null = null) {
  let inline: No[] = []
  const descarregar = () => {
    const texto = limpar(textoInline(inline))
    if (texto) saida.push(texto)
    inline = []
  }

  for (const no of nos) {
    if ("texto" in no || ["strong", "em", "br"].includes(no.tag) || (no.tag.startsWith("span:") && !contemBloco(no))) {
      inline.push(no)
      continue
    }
    descarregar()
    switch (no.tag) {
      case "p":
        blocos(no.filhos, saida)
        break
      case "h2":
      case "h3":
      case "h4": {
        const titulo = limpar(textoInline(no.filhos)).replace(/\n/g, " ").replace(/^\*\*(.*)\*\*$/, "$1")
        if (titulo) saida.push(`${"#".repeat(Number(no.tag[1]))} ${titulo}`)
        break
      }
      case "ul":
      case "ol": {
        const itens: string[] = []
        let n = 1
        for (const item of no.filhos) {
          if ("texto" in item || item.tag !== "li") continue
          const texto = limpar(textoInline(item.filhos.filter((f) => "texto" in f || !["ul", "ol"].includes(f.tag)))).replace(/\n/g, " ")
          if (texto) itens.push(`${no.tag === "ol" ? `${n++}.` : "-"} ${texto}`)
        }
        if (itens.length) saida.push(itens.join("\n"))
        break
      }
      case "li": {
        const texto = limpar(textoInline(no.filhos)).replace(/\n/g, " ")
        if (texto) saida.push(`${lista?.ordenada ? "1." : "-"} ${texto}`)
        break
      }
      case "table": {
        const linhas = linhasDaTabela(no).filter((linha) => linha.length > 0)
        if (linhas.length === 0) break
        const colunas = Math.max(...linhas.map((l) => l.length))
        const formatar = (linha: No[]) => `| ${Array.from({ length: colunas }, (_, i) => (linha[i] ? celula(linha[i]) : "")).join(" | ")} |`
        saida.push([formatar(linhas[0]), `|${Array.from({ length: colunas }, () => "---").join("|")}|`, ...linhas.slice(1).map(formatar)].join("\n"))
        break
      }
      default:
        blocos(no.filhos, saida, lista)
    }
  }
  descarregar()
}

function contemBloco(no: No): boolean {
  if ("texto" in no) return false
  return no.filhos.some((f) => !("texto" in f) && (["p", "h2", "h3", "h4", "ul", "ol", "li", "table"].includes(f.tag) || contemBloco(f)))
}

export function htmlParaMarkdown(html: string): string {
  const corpo = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html
  const saida: string[] = []
  blocos(analisar(corpo), saida)
  return saida.join("\n\n").replace(/\n{3,}/g, "\n\n").trim()
}
