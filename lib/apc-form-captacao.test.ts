import assert from "node:assert/strict"
import test from "node:test"
import { APC_CONTABILIDADE_FIELDS, APC_SERVICOS_FIELDS, APC_SERVICOS_FIELDS_ANTERIORES } from "./apc-form-fields"
import { buildAnswers } from "./form-submissions"
import { anosMetaCrescimento, formatarMoedaDigitada } from "./moeda-brl"
import { montarFichaApc } from "./plano-apc-extract"
import { avaliarFichaApc } from "./plano-apc-metrics"

const AGORA = new Date("2026-11-04T15:00:00.000Z")

test("máscara BRL: dígitos são centavos; zeros à esquerda e letras somem", () => {
  assert.equal(formatarMoedaDigitada("12000000"), "R$ 120.000,00")
  assert.equal(formatarMoedaDigitada("R$ 1.234,5"), "R$ 123,45")
  assert.equal(formatarMoedaDigitada("00012abc0"), "R$ 1,20")
  assert.equal(formatarMoedaDigitada(""), "")
})

test("seletor de ano: vigente e os 3 seguintes", () => {
  assert.deepEqual(anosMetaCrescimento(AGORA), [2026, 2027, 2028, 2029])
})

// Payload como o formulário novo envia: máscara de moeda, números puros, % e ano separados.
const PAYLOAD_NOVO = {
  faturamentoMensal: "R$ 120.000,00",
  novasVendasMensaisAtual: "9",
  novasVendasMensaisMeta: "20",
  clientesAtivos: "600",
  totalColaboradores: "6",
  equipeVendaAtiva: "3",
  numeroClientesAtivos: "600",
  numeroColaboradores: "6",
  numeroEquipeVendaAtiva: "3",
  taxaConversaoPercentual: "20",
  cicloVendasDias: "14",
  metaCrescimentoPercentual: "15",
  metaCrescimentoAno: "2027",
}

for (const [formType, fields] of [["apc_servicos", [...APC_SERVICOS_FIELDS, ...APC_SERVICOS_FIELDS_ANTERIORES]], ["apc_contabilidade", APC_CONTABILIDADE_FIELDS]] as const) {
  test(`${formType}: formato estruturado já salvo continua legível com confiança alta`, () => {
    const ficha = montarFichaApc({ formType, companyName: "X", answers: buildAnswers(PAYLOAD_NOVO, fields), origensLLM: [], agora: AGORA })
    const leitura = (campo: keyof typeof ficha) => [(ficha[campo] as { confianca: string }).confianca, (ficha[campo] as { valor: unknown }).valor]
    assert.deepEqual(leitura("faturamentoMensal"), ["alta", 120_000])
    assert.deepEqual(leitura("vendasMes"), ["alta", 9])
    assert.deepEqual(leitura("metaVendasMes"), ["alta", 20])
    assert.deepEqual(leitura("clientesAtivos"), ["alta", 600])
    assert.deepEqual(leitura("colaboradores"), ["alta", 6])
    assert.deepEqual(leitura("vendedores"), ["alta", 3])
    assert.deepEqual(leitura("conversao"), ["alta", 0.2])
    assert.deepEqual(leitura("cicloVendasDias"), ["alta", 14])
    assert.deepEqual(leitura("metaCrescimento"), ["alta", { pct: 15, anoRef: 2027 }])
    assert.equal(avaliarFichaApc(ficha, { formType }).bloqueado, false)
  })
}

test("Serviços: perguntas originais mantêm respostas livres sem campos extras", async () => {
  const { readFile } = await import("node:fs/promises")
  const fonte = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8")
  assert.doesNotMatch(fonte, /minLength|MoedaBRLInput|AnoMetaSelect|novasVendasMensaisAtual|novasVendasMensaisMeta|metaCrescimentoPercentual|metaCrescimentoAno|taxaConversaoPercentual|cicloVendasDias/)
  const perguntas = [
    ["novasVendasMensais", "Quantas novas vendas (novos contratos) a empresa fecha, em média, por mês atualmente, e quantas vocês gostariam de fechar?"],
    ["metaCrescimentoReceita", "1.1. Qual é a meta de crescimento de receita para este ano e para os próximos 3 anos?"],
    ["taxaConversao", "3.2. Qual é a sua taxa de conversão média? De cada 10 propostas que vocês enviam, quantas viram vendas de fato?"],
    ["cicloVendas", "3.4. Qual é o tempo médio do seu Ciclo de Vendas (quanto tempo leva entre o primeiro contato com o cliente até a assinatura do contrato/pagamento)?"],
  ]
  for (const [chave, pergunta] of perguntas) {
    assert.ok(fonte.includes(`id="${chave}" label="${pergunta}"`), pergunta)
    assert.ok(APC_SERVICOS_FIELDS.some(([id, label]) => id === chave && label === pergunta))
  }
})

test("Serviços: respostas livres originais alimentam a ficha sem mudar o questionário", () => {
  const ficha = montarFichaApc({
    formType: "apc_servicos", companyName: "X", origensLLM: [], agora: AGORA,
    answers: buildAnswers({
      faturamentoMensal: "120 mil", novasVendasMensais: "Fechamos 9 por mês, mas a meta é fechar 20 por mês",
      clientesAtivos: "600", totalColaboradores: "6", equipeVendaAtiva: "3",
      metaCrescimentoReceita: "Crescer 15% em 2027", taxaConversao: "20%", cicloVendas: "2 semanas",
    }, APC_SERVICOS_FIELDS),
  })
  assert.equal(ficha.faturamentoMensal.valor, 120_000)
  assert.equal(ficha.vendasMes.valor, 9)
  assert.equal(ficha.metaVendasMes.valor, 20)
  assert.equal(ficha.conversao.valor, 0.2)
  assert.equal(ficha.cicloVendasDias.valor, 14)
  assert.deepEqual(ficha.metaCrescimento.valor, { pct: 15, anoRef: 2027 })
})

test("máscara não esconde valor implausível: R$ 120,00 continua bloqueando", () => {
  const ficha = montarFichaApc({
    formType: "apc_servicos", companyName: "X", agora: AGORA, origensLLM: [],
    answers: buildAnswers({ ...PAYLOAD_NOVO, faturamentoMensal: "R$ 120,00" }, APC_SERVICOS_FIELDS),
  })
  assert.equal(ficha.faturamentoMensal.confianca, "ambigua")
  assert.equal(avaliarFichaApc(ficha, { formType: "apc_servicos" }).bloqueado, true)
})
