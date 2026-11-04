import { Document, Image, Link, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer"
import { readFile } from "node:fs/promises"
import path from "node:path"
import React from "react"
import { CORES_PDF, BlocosMarkdownPdf, MarkdownPdfBlocks, agruparEtapasPdf, parseMarkdownToPdfBlocks, type MedidasEtapasPdf } from "@/lib/markdown-pdf"

// A4: 841,89 pontos, descontando cabeçalho e rodapé. A folga evita arredondamentos na quebra.
const ALTURA_UTIL_ETAPA = 841.89 - 94 - 82 - 4

type NoLayoutPdf = { props?: { id?: string }; box?: { height?: number }; children?: NoLayoutPdf[] }

/** A versão instalada do react-pdf entrega as medidas reais no callback onRender. */
function coletarAlturas(info: unknown, alturas: MedidasEtapasPdf) {
  const raiz = (info as { _INTERNAL__LAYOUT__DATA_?: NoLayoutPdf })._INTERNAL__LAYOUT__DATA_
  const visitar = (no: NoLayoutPdf) => {
    const indice = no.props?.id?.match(/^apc-etapa-(\d+)$/)?.[1]
    if (indice !== undefined && typeof no.box?.height === "number") alturas[Number(indice)] = no.box.height
    no.children?.forEach(visitar)
  }
  if (!raiz) throw new Error("Não foi possível medir as etapas para paginar o PDF.")
  visitar(raiz)
}

const styles = StyleSheet.create({
  page: {
    paddingTop: 94,
    paddingRight: 42,
    paddingBottom: 82,
    paddingLeft: 42,
    fontFamily: "Helvetica",
    fontSize: 9.5,
    color: CORES_PDF.textoPagina,
  },
  logo: {
    position: "absolute",
    top: 26,
    right: 42,
    width: 142,
    height: 47,
    objectFit: "contain",
  },
  footer: {
    position: "absolute",
    right: 42,
    bottom: 30,
    left: 42,
    color: CORES_PDF.rodape,
    fontSize: 6.8,
    textAlign: "left",
  },
  footerLink: {
    color: CORES_PDF.rodape,
    textDecoration: "underline",
  },
  pageNumber: {
    position: "absolute",
    right: 42,
    bottom: 16,
    fontSize: 7,
    color: CORES_PDF.rodape,
    textAlign: "right",
  },
})

export async function renderPlanoApcPdf(markdown: string, companyName: string | null) {
  const blocks = parseMarkdownToPdfBlocks(markdown)
  const logo = await readFile(path.join(process.cwd(), "public", "logo-prospect-vendas-preto.png"))
  const alturas: MedidasEtapasPdf = {}
  const etapas = agruparEtapasPdf(blocks).filter((grupo) => grupo.etapa)
  if (etapas.length) {
    // Mede cada etapa sem quebra, com a mesma largura e fonte do PDF final.
    await renderToBuffer(
      <Document onRender={(info) => coletarAlturas(info, alturas)}>
        {etapas.map((grupo) => <Page key={grupo.inicio} size={[595.28, 14400]} style={styles.page} wrap={false}>
          <View id={`apc-etapa-${grupo.inicio}`}>
            <BlocosMarkdownPdf blocks={grupo.blocks} indiceDoDocumento={null} />
          </View>
        </Page>)}
      </Document>,
    )
  }

  return renderToBuffer(
    <Document title={`Plano APC - ${companyName || "Empresa"}`}>
      <Page size="A4" style={styles.page} wrap>
        <Image style={styles.logo} src={{ data: logo, format: "png" }} fixed />

        <MarkdownPdfBlocks blocks={blocks} alturas={alturas} alturaUtil={ALTURA_UTIL_ETAPA} />

        <View style={styles.footer} fixed>
          <Text>Prospect Vendas | Mentoria, Sistemas e Treinamentos</Text>
          <Text>R. Dalcídio Jurandir, 255 sala 146 – Barra da Tijuca - Rio de Janeiro – RJ – CEP: 22.631-250</Text>
          <Text>
            <Link src="https://www.prospectvendas.com.br" style={styles.footerLink}>www.prospectvendas.com.br</Link>
            {" - "}
            <Link src="mailto:comercial@prospectvendas.com.br" style={styles.footerLink}>comercial@prospectvendas.com.br</Link>
            {" - 21- 96436-9577"}
          </Text>
        </View>

        <Text
          style={styles.pageNumber}
          fixed
          render={({ pageNumber, totalPages }) => `Página ${pageNumber} de ${totalPages}`}
        />
      </Page>
    </Document>,
  )
}
