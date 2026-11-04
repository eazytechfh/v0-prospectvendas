import assert from "node:assert/strict"
import test from "node:test"
import {
  AcoesApcInvalidasError,
  extrairBlocoAcoes,
  montarPedidoAcoes,
  montarSecaoExecucao,
  rotulosEtapas,
  secoesDoPlanoDeAcao,
  titulosDasAcoes,
  validarAcoesApc,
  type AcaoApc,
} from "./plano-apc-calendario"
import { parseMarkdownToPdfBlocks } from "./markdown-pdf"
import { ACOES_EXEMPLO, textoComAcoes } from "./plano-apc-calendario.fixtures"

test("rótulos: 5 meses corridos a partir do mês vigente, virando o ano", () => {
  assert.deepEqual(rotulosEtapas(2026, 11), ["Nov 2026", "Dez 2026", "Jan 2027", "Fev 2027", "Mar 2027"])
  assert.deepEqual(rotulosEtapas(2026, 1), ["Jan 2026", "Fev 2026", "Mar 2026", "Abr 2026", "Mai 2026"])
})

test("bloco válido é extraído e REMOVIDO do texto", () => {
  const { texto, acoes, erro } = extrairBlocoAcoes(textoComAcoes())
  assert.equal(erro, null)
  assert.deepEqual(acoes, ACOES_EXEMPLO)
  assert.doesNotMatch(texto, /ACOES_APC|<!--/)
  assert.match(texto, /### 7\.6\. Ação número 6\n[\s\S]*Diretor comercial$/)
})

test("bloco ausente ou inválido: texto limpo e erro explicado", () => {
  assert.equal(extrairBlocoAcoes(textoComAcoes(null)).erro, "Bloco ACOES_APC ausente.")
  const quebrado = extrairBlocoAcoes(textoComAcoes("<!--ACOES_APC {nao é json ACOES_APC-->"))
  assert.equal(quebrado.erro, "Bloco ACOES_APC com JSON inválido.")
  assert.doesNotMatch(quebrado.texto, /ACOES_APC/)
  const cinco = extrairBlocoAcoes(textoComAcoes(`<!--ACOES_APC ${JSON.stringify(ACOES_EXEMPLO.slice(0, 5))} ACOES_APC-->`))
  assert.match(cinco.erro ?? "", /5 ações/)
})

test("validação: tipo, prioridade, repetição; duração além da etapa 5 é cortada", () => {
  const mudar = (i: number, extra: Partial<AcaoApc> | Record<string, unknown>) => ACOES_EXEMPLO.map((a, j) => (j === i ? { ...a, ...extra } : a))
  assert.throws(() => validarAcoesApc(mudar(0, { tipo: "Marketing" })), AcoesApcInvalidasError)
  assert.throws(() => validarAcoesApc(mudar(0, { prioridade: 5 })), AcoesApcInvalidasError)
  assert.throws(() => validarAcoesApc(mudar(1, { acao: 1 })), AcoesApcInvalidasError)
  assert.throws(() => validarAcoesApc(mudar(0, { responsavel: " " })), AcoesApcInvalidasError)
  assert.equal(validarAcoesApc(mudar(4, { etapaInicio: 4, duracaoEtapas: 5 }))[4].duracaoEtapas, 2)
})

test("seções 7.1-7.6 e títulos para a chamada curta", () => {
  const texto = extrairBlocoAcoes(textoComAcoes()).texto
  const secoes = secoesDoPlanoDeAcao(texto)
  assert.match(secoes, /^### 7\.1\./)
  assert.doesNotMatch(secoes, /Sumário/)
  assert.equal(titulosDasAcoes(texto).get(3), "Ação número 3")
  const pedido = montarPedidoAcoes(secoes)
  assert.equal(pedido.user, secoes)
  assert.equal(pedido.schemaName, "acoes_plano_apc")
})

test("seção 8: 8.1 só prioridade 4, cronograma com X, 8.4 decrescente, legenda", () => {
  const secao = montarSecaoExecucao(ACOES_EXEMPLO, { titulos: titulosDasAcoes(textoComAcoes()), anoVigente: 2026, mesVigente: 11 })
  const ordem = ["## 8. Metas e Prioridades de Controle", "### 8.1. Ações Imediatas", "### 8.2. Cronograma de Ações", "### 8.3. Responsabilidades", "### 8.4. Prioridades", "### Legenda de Prioridade"]
  let ultimo = -1
  for (const titulo of ordem) {
    const posicao = secao.indexOf(titulo)
    assert.ok(posicao > ultimo, titulo)
    ultimo = posicao
  }

  const blocos = parseMarkdownToPdfBlocks(secao).filter((b) => b.type === "table")
  assert.equal(blocos.length, 5, "cinco tabelas reais")
  const [imediatas, cronograma, , prioridades, legenda] = blocos as Extract<(typeof blocos)[number], { type: "table" }>[]
  const texto = (cell: { runs: { text: string }[] }) => cell.runs.map((r) => r.text).join("")

  assert.deepEqual(imediatas.rows.map((r) => texto(r[0])), ["7.1. Ação número 1", "7.3. Ação número 3"])
  assert.deepEqual(cronograma.header.map(texto), ["Ação", "Nov 2026", "Dez 2026", "Jan 2027", "Fev 2027", "Mar 2027"])
  assert.deepEqual(cronograma.rows[2].map(texto), ["7.3. Ação número 3", "", "X", "X", "X", ""])
  assert.deepEqual(prioridades.rows.map((r) => texto(r[0]).charAt(0)), ["4", "4", "3", "3", "2", "1"])
  assert.equal(texto(legenda.rows[3][2]), "Prioridade máxima, ação imediata.")
})

test("sem ação prioridade 4: 8.1 diz isso em vez de tabela vazia", () => {
  const semImediata = ACOES_EXEMPLO.map((a) => ({ ...a, prioridade: 2 as const }))
  assert.match(montarSecaoExecucao(semImediata, { titulos: new Map(), anoVigente: 2026, mesVigente: 11 }), /Nenhuma ação foi classificada com prioridade 4/)
})
