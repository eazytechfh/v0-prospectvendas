import assert from "node:assert/strict"
import test from "node:test"
import { APC_CONTABILIDADE_FIELDS, APC_SERVICOS_FIELDS } from "./apc-form-fields"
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

for (const [formType, fields] of [["apc_servicos", APC_SERVICOS_FIELDS], ["apc_contabilidade", APC_CONTABILIDADE_FIELDS]] as const) {
  test(`${formType}: formulário novo gera todos os números com confiança alta`, () => {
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

test("objeções e gargalo principal exigem 30 caracteres, com texto de ajuda", async () => {
  const { readFile } = await import("node:fs/promises")
  const fonte = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8")
  assert.match(fonte, /const MINIMO_CARACTERES_DIAGNOSTICO = 30\b/)
  for (const id of ["objecoesClientes", "maiorGargalo"]) {
    assert.match(fonte, new RegExp(`<LongField id="${id}" minLength=\\{MINIMO_CARACTERES_DIAGNOSTICO\\}`), id)
  }
  assert.match(fonte, /mínimo de \{minLength\} caracteres/)
})

test("máscara não esconde valor implausível: R$ 120,00 continua bloqueando", () => {
  const ficha = montarFichaApc({
    formType: "apc_servicos", companyName: "X", agora: AGORA, origensLLM: [],
    answers: buildAnswers({ ...PAYLOAD_NOVO, faturamentoMensal: "R$ 120,00" }, APC_SERVICOS_FIELDS),
  })
  assert.equal(ficha.faturamentoMensal.confianca, "ambigua")
  assert.equal(avaliarFichaApc(ficha, { formType: "apc_servicos" }).bloqueado, true)
})
