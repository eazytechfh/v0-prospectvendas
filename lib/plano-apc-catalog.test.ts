import assert from "node:assert/strict"
import test from "node:test"
import { APC_CONTABILIDADE_FIELDS, APC_SERVICOS_FIELDS , APC_SERVICOS_FIELDS_ANTERIORES, APC_CONTABILIDADE_FIELDS_ANTERIORES } from "./apc-form-fields"
import { buildAnswers } from "./form-submissions"
import {
  CATALOGO_APC,
  LIMIAR_SIMILARIDADE,
  MARGEM_EMPATE,
  camposExistentesNoFormulario,
  casarPergunta,
  normalizarPergunta,
  resolverRespostas,
  similaridadePerguntas,
  type EntradaCatalogo,
} from "./plano-apc-catalog"
import { CAMPOS_FICHA_APC, PLANO_APC_FORM_TYPES } from "./plano-apc-types"

test("limiar e margem são explícitos", () => {
  assert.equal(LIMIAR_SIMILARIDADE, 0.85)
  assert.equal(MARGEM_EMPATE, 0.05)
})

test("normaliza caixa, acentos, pontuação, espaços e numeração inicial", () => {
  assert.equal(normalizarPergunta("3.2.  Qual é a sua TAXA de conversão média?"), "qual e a sua taxa de conversao media")
  assert.equal(similaridadePerguntas("Número de Clientes Ativos", "numero   de clientes ativos:"), 1)
})

test("perguntas de slots diferentes ficam abaixo do limiar dentro de cada formulário", () => {
  for (const formType of PLANO_APC_FORM_TYPES) {
    const entradas = CATALOGO_APC[formType]
    for (const a of entradas) {
      for (const b of entradas) {
        if (a === b || a.slot === b.slot) continue
        const score = similaridadePerguntas(a.pergunta, b.pergunta)
        assert.ok(score < LIMIAR_SIMILARIDADE, `${formType}: "${a.pergunta}" x "${b.pergunta}" = ${score}`)
      }
    }
  }
})

test("catálogo apc_servicos casa variações das perguntas atuais", () => {
  const variacoes: [string, string | null][] = [
    ["QUAL E O SEU FATURAMENTO MENSAL ATUAL?", "faturamentoMensal"],
    ["4.2 - Qual a sua taxa de conversão média? De cada 10 propostas que vocês enviam, quantas viram vendas de fato", "conversao"],
    ["Quantos clientes ativos a empresa possui atualmente", "clientesAtivos"],
    ["5.2 Vocês utilizam algum sistema de CRM?", "crm.usa"],
  ]
  for (const [pergunta, slot] of variacoes) {
    const resultado = casarPergunta(pergunta, CATALOGO_APC.apc_servicos)
    assert.equal(resultado.status, "casou", pergunta)
    if (resultado.status === "casou") assert.equal(resultado.entrada.slot, slot, pergunta)
  }
})

test("catálogo apc_contabilidade casa as perguntas do formulário", () => {
  for (const [chave, pergunta] of APC_CONTABILIDADE_FIELDS) {
    const resultado = casarPergunta(pergunta, CATALOGO_APC.apc_contabilidade)
    assert.equal(resultado.status, "casou", pergunta)
    if (resultado.status === "casou") assert.equal(resultado.entrada.chave, chave)
  }
  const resultado = casarPergunta("faturamento mensal medio:", CATALOGO_APC.apc_contabilidade)
  assert.equal(resultado.status === "casou" && resultado.entrada.slot, "faturamentoMensal")
})

test("similaridade abaixo do limiar não associa", () => {
  const resultado = casarPergunta("Qual é a sua cor favorita?", CATALOGO_APC.apc_servicos)
  assert.equal(resultado.status, "abaixo_do_limiar")
})

test("empate entre slots diferentes não associa", () => {
  const entradas: EntradaCatalogo[] = [
    { chave: "a", pergunta: "Quantos clientes ativos possui", slot: "clientesAtivos" },
    { chave: "b", pergunta: "Quantos clientes ativos possuem", slot: "colaboradores" },
  ]
  const resultado = casarPergunta("Quantos clientes ativos possui?", entradas, { limiar: 0.8, margem: 0.1 })
  assert.equal(resultado.status, "empate")

  // Mesmo slot com perguntas parecidas não é empate.
  const mesmoSlot = entradas.map((entrada) => ({ ...entrada, slot: "clientesAtivos" as const }))
  assert.equal(casarPergunta("Quantos clientes ativos possui?", mesmoSlot, { limiar: 0.8, margem: 0.1 }).status, "casou")
})

test("briefing novo resolve pela chave, mesmo se a pergunta mudar de texto", () => {
  const respostas = buildAnswers({ faturamentoMensal: "120 mil", taxaConversao: "30%" }, [...APC_SERVICOS_FIELDS, ...APC_SERVICOS_FIELDS_ANTERIORES]).map((resposta) =>
    resposta.key === "faturamentoMensal" ? { ...resposta, question: "Texto totalmente novo da pergunta" } : resposta,
  )
  const resolvidas = resolverRespostas("apc_servicos", respostas)
  assert.equal(resolvidas.get("faturamentoMensal")?.via, "chave")
  assert.equal(resolvidas.get("faturamentoMensal")?.resposta.answer, "120 mil")
  assert.equal(resolvidas.get("conversao")?.via, "chave")
})

test("briefing histórico sem key resolve pela pergunta", () => {
  // Briefing histórico tem as perguntas do formulário da época (antes da Entrega 7).
  const novas = new Set(["novasVendasMensaisAtual", "novasVendasMensaisMeta", "metaCrescimentoPercentual", "metaCrescimentoAno", "taxaConversaoPercentual", "cicloVendasDias"])
  const daEpoca = [...APC_SERVICOS_FIELDS.filter(([chave]) => !novas.has(chave)), ...APC_SERVICOS_FIELDS_ANTERIORES]
  const respostas = daEpoca.map(([, question]) => ({ question, answer: "x y z" }))
  const resolvidas = resolverRespostas("apc_servicos", respostas)
  for (const resolvida of resolvidas.values()) assert.equal(resolvida.via, "pergunta")
  assert.ok(resolvidas.has("faturamentoMensal"))
  assert.ok(resolvidas.has("vendasEMeta"))
  assert.ok(!resolvidas.has("vendasMes"), "pergunta antiga não pode cair no campo novo")
  assert.ok(resolvidas.has("conversao"))
  assert.ok(resolvidas.has("crm.nome"))
})

test("perguntas antiga e nova de vendas não se confundem", () => {
  const [, antiga] = APC_SERVICOS_FIELDS_ANTERIORES.find(([chave]) => chave === "novasVendasMensais")!
  const [, nova] = APC_SERVICOS_FIELDS.find(([chave]) => chave === "novasVendasMensaisAtual")!
  assert.deepEqual([...resolverRespostas("apc_servicos", [{ question: antiga, answer: "9" }]).keys()], ["vendasEMeta"])
  assert.deepEqual([...resolverRespostas("apc_servicos", [{ question: nova, answer: "9" }]).keys()], ["vendasMes"])
})

test("briefing legado (CSV) resolve pelos aliases do formulário antigo", () => {
  const resolvidas = resolverRespostas("apc_servicos", [
    { question: "Faturamento", answer: "1,5 M" },
    { question: "Vocês utilizam sistema de CRM?", answer: "Não" },
    { question: "Qual é o maior gargalo ou frustração no processo comercial hoje?", answer: "Falta de processo comercial" },
  ])
  assert.equal(resolvidas.get("faturamentoMensal")?.entrada.periodoIndefinido, true)
  assert.ok(resolvidas.has("crm.usa"))
  assert.ok(resolvidas.has("gargaloPrincipal"))
})

test("buildAnswers persiste a chave do campo", () => {
  const respostas = buildAnswers({ nomeEscritorio: "Contábil X", canaisAquisicao: ["Indicação"] }, APC_CONTABILIDADE_FIELDS)
  assert.deepEqual(respostas[0], { key: "nomeEscritorio", question: "Nome do Escritório", answer: "Contábil X" })
  assert.deepEqual(respostas.find((resposta) => resposta.key === "canaisAquisicao")?.answer, ["Indicação"])
  assert.equal(respostas.length, APC_CONTABILIDADE_FIELDS.length)
})

test("campos existentes por formulário", () => {
  assert.equal(camposExistentesNoFormulario("apc_servicos").size, CAMPOS_FICHA_APC.length)
  const contabilidade = camposExistentesNoFormulario("apc_contabilidade")
  // Entrega 7: conversão, ciclo e meta de crescimento passaram a existir no formulário de Contabilidade.
  for (const campo of ["faturamentoMensal", "vendasMes", "metaVendasMes", "clientesAtivos", "colaboradores", "vendedores", "crm", "conversao", "cicloVendasDias", "metaCrescimento"] as const) {
    assert.ok(contabilidade.has(campo), campo)
  }
  for (const campo of ["objecoes", "motivoPerda", "tratamentoObjecoes"] as const) {
    assert.ok(!contabilidade.has(campo), campo)
  }
})
