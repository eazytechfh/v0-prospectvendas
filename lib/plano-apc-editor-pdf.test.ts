import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import path from "node:path"
import test from "node:test"
import { htmlParaMarkdown } from "./html-para-markdown"
import { CORES_PDF, agruparEtapasPdf, indiceInjetado, markdownTemIndice, parseInline, parseMarkdownToPdfBlocks } from "./markdown-pdf"
import { inserirIndice, montarIndice, prepararPlanoParaEdicao, separarParagrafos } from "./plano-apc-indice"
import { renderPlanoApcPdf } from "./plano-apc-pdf"

// --- Índice dentro do markdown --------------------------------------------------------------

const PLANO = `# Diagnóstico Comercial — Blumen

## 1. Sumário Executivo

Texto.

## 3. Gargalos

### 3.1. Funil sem registro

Texto.

## 8. Execução do Plano

### 8.1. Ações Imediatas`

test("índice: gerado no markdown, logo depois do título, editável como texto", () => {
  const md = inserirIndice(PLANO)
  const linhas = md.split("\n")
  assert.equal(linhas[0], "# Diagnóstico Comercial — Blumen")
  assert.equal(linhas[2], "## Índice")
  assert.match(md, /- \*\*1\. Sumário Executivo\*\*\n- \*\*3\. Gargalos\*\*\n- 3\.1\. Funil sem registro\n- \*\*8\. Execução do Plano\*\*\n- 8\.1\. Ações Imediatas/)
})

test("índice: regenerar não duplica e acompanha títulos editados", () => {
  const editado = inserirIndice(PLANO).replace("### 3.1. Funil sem registro", "### 3.1. Funil desorganizado")
  const de_novo = inserirIndice(editado)
  assert.equal(de_novo.match(/## Índice/g)?.length, 1)
  assert.match(de_novo, /- 3\.1\. Funil desorganizado/)
  assert.doesNotMatch(de_novo, /Funil sem registro/)
  assert.doesNotMatch(montarIndice(de_novo), /Índice\*\*/)
})

// Plano gerado antes da Entrega 6: sem "## Índice" no markdown.
const PLANO_ANTIGO = PLANO

test("editor: plano antigo ganha índice editável e índice personalizado é preservado", () => {
  const editavel = prepararPlanoParaEdicao(PLANO_ANTIGO)
  assert.match(editavel, /## Índice\n/)
  assert.equal(indiceInjetado(parseMarkdownToPdfBlocks(editavel)), null)
  const personalizado = editavel.replace("- **1. Sumário Executivo**", "- **Resumo editado pela equipe**")
  assert.equal(prepararPlanoParaEdicao(personalizado), personalizado)
  assert.equal(prepararPlanoParaEdicao(personalizado.replace("## Índice", "## ÍNDICE")), personalizado.replace("## Índice", "## ÍNDICE"))
})

test("PDF, plano antigo sem índice: o índice é injetado no render (fallback)", async () => {
  const blocos = parseMarkdownToPdfBlocks(PLANO_ANTIGO)
  assert.equal(markdownTemIndice(blocos), false)
  assert.deepEqual(indiceInjetado(blocos)?.map((b) => b.text), [
    "1. Sumário Executivo",
    "3. Gargalos",
    "3.1. Funil sem registro",
    "8. Execução do Plano",
    "8.1. Ações Imediatas",
  ])
  const pdf = await renderPlanoApcPdf(PLANO_ANTIGO, "Plano antigo")
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF")
})

test("PDF, plano novo com índice no markdown: nada é injetado (sem duplicar)", async () => {
  const novo = inserirIndice(PLANO)
  const blocos = parseMarkdownToPdfBlocks(novo)
  assert.equal(markdownTemIndice(blocos), true)
  assert.equal(indiceInjetado(blocos), null)
  assert.equal(blocos.filter((b) => b.type === "h2" && b.text === "Índice").length, 1)
  const pdf = await renderPlanoApcPdf(novo, "Plano novo")
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF")
})

test("PDF: título 'Índice' é reconhecido sem diferenciar caixa", () => {
  assert.equal(markdownTemIndice(parseMarkdownToPdfBlocks("# T\n\n## ÍNDICE\n\n- a")), true)
  assert.equal(markdownTemIndice(parseMarkdownToPdfBlocks("# T\n\n### Índice\n\n- a")), false, "só h2 conta")
})

// --- Parágrafos separados por quebra simples (saída real do LLM) ----------------------------

test("parágrafos: quebra simples vira parágrafo; Ponto de Atrito não cola no texto (caso real Blumen)", () => {
  const real = `### 3.1. Baixo Volume de Novas Vendas por Mês

O volume atual de vendas mensais está em 5, o que indica uma conversão aquém do potencial.
Na prática, as oportunidades acabam sendo escassas.
**Ponto de Atrito:** Captação inicial de oportunidades para alimentação do funil.`
  const antes = parseMarkdownToPdfBlocks(real).filter((b) => b.type === "p")
  assert.equal(antes.length, 1, "sem normalizar, o PDF junta tudo num parágrafo")
  const depois = parseMarkdownToPdfBlocks(separarParagrafos(real)).filter((b) => b.type === "p")
  assert.equal(depois.length, 3)
  assert.deepEqual(depois[2].type === "p" && depois[2].runs[0], { text: "Ponto de Atrito:", bold: true })
})

test("parágrafos: listas, tabelas, títulos e linhas em branco ficam como estão", () => {
  const md = "**Descrição Detalhada:**\n- item um\n- item dois\n\n1. passo\n2. passo\n\n| A | B |\n|---|---|\n| 1 | 2 |\n### Título\nTexto  \n"
  assert.equal(separarParagrafos(md), "**Descrição Detalhada:**\n- item um\n- item dois\n\n1. passo\n2. passo\n\n| A | B |\n|---|---|\n| 1 | 2 |\n### Título\nTexto\n")
})

// --- Colar com formatação -------------------------------------------------------------------

test("colar: títulos, negrito, itálico, listas e parágrafos", () => {
  const html = `<meta charset="utf-8"><h2>Plano</h2><p>Texto <strong>forte</strong> e <em>leve</em>.</p>
    <ul><li>um</li><li><b>dois</b></li></ul><ol><li>primeiro</li><li>segundo</li></ol><h3>Seção</h3><p>Fim&nbsp;&amp; ok</p>`
  assert.equal(
    htmlParaMarkdown(html),
    "## Plano\n\nTexto **forte** e *leve*.\n\n- um\n- **dois**\n\n1. primeiro\n2. segundo\n\n### Seção\n\nFim & ok",
  )
})

test("colar: tabela vira tabela markdown que o PDF reconhece", () => {
  const html = "<table><thead><tr><th>Ação</th><th>Responsável</th></tr></thead><tbody><tr><td>7.1</td><td>Diretor | sócio</td></tr></tbody></table>"
  const md = htmlParaMarkdown(html)
  assert.equal(md, "| Ação | Responsável |\n|---|---|\n| 7.1 | Diretor / sócio |")
  const [tabela] = parseMarkdownToPdfBlocks(md)
  assert.equal(tabela.type, "table")
})

test("colar: sanitiza script, style, atributos e tags fora da lista", () => {
  const html = `<style>p{color:red}</style><script>alert(1)</script><p onclick="x()">Oi <a href="javascript:x">link</a> <img src=x onerror=y> <span>span</span></p>`
  const md = htmlParaMarkdown(html)
  assert.equal(md, "Oi link span")
  assert.doesNotMatch(md, /alert|color|onclick|javascript|<|>/)
})

test("colar: negrito do Google Docs (span font-weight:700) e wrapper <b> normal", () => {
  const html = `<b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:700">Meta</span><span style="font-weight:400"> do trimestre</span></p></b>`
  assert.equal(htmlParaMarkdown(html), "**Meta** do trimestre")
})

test("colar: br dentro do parágrafo", () => {
  assert.equal(htmlParaMarkdown("<p>linha 1<br>linha 2</p>"), "linha 1\nlinha 2")
})

// --- PDF ------------------------------------------------------------------------------------

test("paginação: mantém título, dois parágrafos e impacto na mesma etapa", () => {
  const blocos = parseMarkdownToPdfBlocks(`## 4. Oportunidades

Introdução.

### 4.1. Estruturar Prospecção Focada no ICP

Situação e mudança proposta.

Consequência operacional da mudança.

**Impacto Esperado:** Mais propostas qualificadas.

### 4.2. Implementar Processo Comercial

Outra etapa.

## 5. SWOT

Texto da próxima seção.`)
  const grupos = agruparEtapasPdf(blocos)
  const etapas = grupos.filter((g) => g.etapa)
  assert.equal(etapas.length, 2)
  assert.deepEqual(etapas[0].blocks.map((b) => b.type), ["h3", "p", "p", "p"])
  assert.deepEqual(etapas[1].blocks.map((b) => b.type), ["h3", "p"])
  assert.deepEqual(grupos.flatMap((g) => g.blocks), blocos, "nenhum conteúdo é perdido ou reordenado")
})

test("paginação: etapa maior que uma folha é redimensionada em vez de repartida", async () => {
  const markdown = `## Índice\n\n### 7.1. Ação extensa\n\n${Array.from({ length: 45 }, (_, i) => `Parágrafo ${i + 1}. ${"Executar e acompanhar a ação comercial com a equipe. ".repeat(5)}`).join("\n\n")}`
  const pdf = await renderPlanoApcPdf(markdown, "Teste de paginação")
  const paginas = pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []
  assert.equal(paginas.length, 2, "índice na primeira folha e etapa completa na segunda")
})

test("itálico no PDF: *texto* vira run itálico; ** continua negrito", () => {
  assert.deepEqual(parseInline("a **b** *c* 5 * 3"), [
    { text: "a ", bold: false },
    { text: "b", bold: true },
    { text: " ", bold: false },
    { text: "c", bold: false, italic: true },
    { text: " 5 * 3", bold: false },
  ])
})

test("cores: constante única, sem hex solto nos estilos", async () => {
  assert.equal(CORES_PDF.azul, "#1e3a8a")
  assert.equal(CORES_PDF.mostarda, "#d4a017")
  for (const arquivo of ["markdown-pdf.tsx", "plano-apc-pdf.tsx"]) {
    const fonte = await readFile(path.join(process.cwd(), "lib", arquivo), "utf8")
    const estilos = fonte.slice(fonte.indexOf("StyleSheet.create("))
    assert.doesNotMatch(estilos, /"#[0-9a-f]{3,6}"/i, arquivo)
  }
})

test("PDF renderiza plano com índice, itálico e tabelas da seção 8", async () => {
  const md = inserirIndice(`${PLANO}\n\nTexto *itálico*.\n\n| Ação | Nov 2026 |\n|---|---|\n| 7.1 | X |`)
  const pdf = await renderPlanoApcPdf(md, "Blumen")
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF")
})

test("form-submissions não imprime mais [DEBUG]", async () => {
  const fonte = await readFile(path.join(process.cwd(), "lib", "form-submissions.ts"), "utf8")
  assert.doesNotMatch(fonte, /\[DEBUG\]/)
})
