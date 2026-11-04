import assert from "node:assert/strict"
import test from "node:test"
import { formularioLegado } from "./plano-apc-catalog"
import { avaliarFichaApc, calcularDerivados } from "./plano-apc-metrics"
import { campoAlta, campoAmbiguo, campoAusente, parseFaturamento } from "./plano-apc-parsers"
import { CAMPOS_FICHA_APC, type Campo, type CampoFichaApc, type FichaApc } from "./plano-apc-types"

function ficha(campos: Partial<Record<CampoFichaApc, Campo<unknown>>> = {}): FichaApc {
  const base = {
    anoVigente: 2026,
    mesVigente: 11,
    empresa: { nomeFantasia: "Teste", razaoSocial: "", responsavel: "", cidade: "" },
  } as FichaApc
  for (const campo of CAMPOS_FICHA_APC) (base as Record<string, unknown>)[campo] = campos[campo] ?? campoAusente("")
  return base
}

// Briefings reais do dry-run (brutos copiados do banco).
const ARTEVAH = ficha({
  faturamentoMensal: parseFaturamento("120,00"),
  vendasMes: campoAlta("FECHAMOS EM 9 POR MESM META CHEGAR A 20 POR MES6", 9),
  metaVendasMes: campoAlta("FECHAMOS EM 9 POR MESM META CHEGAR A 20 POR MES6", 20),
  clientesAtivos: campoAlta("600", 600),
  colaboradores: campoAlta("6", 6),
  vendedores: campoAlta("3", 3),
  conversao: campoAlta("20%", 0.2),
})

const BLUMEN = ficha({
  faturamentoMensal: parseFaturamento("4milhões"),
  vendasMes: campoAlta("Fechamos em média 5 novos clientes", 5),
  clientesAtivos: campoAlta("250", 250),
  colaboradores: campoAlta("150", 150),
  vendedores: campoAlta("8", 8),
  conversao: campoAlta("Conversão 30%", 0.3),
  metaCrescimento: campoAlta("Crescer 25% em 2027", { pct: 25, anoRef: 2027 }),
  cicloVendasDias: campoAmbiguo("Maior volume acontece no período 30 dias", 30, "nota"),
})

test("Àrtevah: '120,00' bloqueia com a mensagem da leitura do candidato", () => {
  const { alertas, bloqueado, derivados } = avaliarFichaApc(ARTEVAH, { formType: "apc_servicos" })
  assert.equal(bloqueado, true)
  const ticket = alertas.find((a) => a.codigo === "ticket_implausivel")
  assert.ok(ticket?.bloqueante)
  assert.equal(ticket.usaCandidato, true)
  assert.equal(ticket.mensagem, 'Lendo "120,00" como R$ 120,00, o ticket médio seria R$ 13,33 com 600 clientes ativos — confirme a unidade.')
  assert.ok(alertas.some((a) => a.codigo === "faturamento_abaixo_folha" && a.bloqueante))
  assert.ok(alertas.some((a) => a.codigo === "critico_faturamentoMensal" && a.bloqueante))
  // Derivados que dependem do faturamento não existem: ele não é alta.
  assert.equal(derivados.ticketMedio.valor, null)
  assert.equal(derivados.vendasFaltantes.valor, 11)
  assert.equal(derivados.propostasMes.valor, 45)
})

test("Blumen: '4milhões' passa; derivados calculados; ciclo ambíguo não bloqueia", () => {
  const { alertas, bloqueado, derivados } = avaliarFichaApc(BLUMEN, { formType: "apc_servicos" })
  assert.equal(bloqueado, false, JSON.stringify(alertas))
  assert.equal(derivados.ticketMedio.valor, 800_000)
  assert.equal(derivados.receitaPorColaborador.valor, 26_666.67)
  assert.equal(derivados.receitaPorVendedor.valor, 500_000)
  assert.equal(derivados.propostasMes.valor, 17)
  assert.equal(derivados.faturamentoProjetado.valor, 5_000_000)
  assert.equal(derivados.vendasFaltantes.valor, null)
})

test("derivados só usam insumos com confiança alta", () => {
  const d = calcularDerivados(ficha({ faturamentoMensal: campoAmbiguo("100 mil?", 100_000, "x"), colaboradores: campoAlta("10", 10) }))
  assert.equal(d.receitaPorColaborador.valor, null)
  assert.match(d.receitaPorColaborador.indisponivel ?? "", /faturamento mensal/)
})

test("divisor zero não quebra o derivado", () => {
  const d = calcularDerivados(ficha({ faturamentoMensal: campoAlta("10 mil", 10_000), vendedores: campoAlta("0", 0) }))
  assert.equal(d.receitaPorVendedor.valor, null)
})

test("vendedores > colaboradores e conversão fora da faixa bloqueiam", () => {
  const { alertas } = avaliarFichaApc(
    ficha({ vendedores: campoAlta("12", 12), colaboradores: campoAlta("10", 10), conversao: campoAmbiguo("150", 1.5, "x") }),
    { formType: "apc_servicos" },
  )
  assert.ok(alertas.some((a) => a.codigo === "vendedores_acima_total" && a.bloqueante && !a.usaCandidato))
  const conv = alertas.find((a) => a.codigo === "conversao_fora_da_faixa")
  assert.ok(conv?.bloqueante && conv.usaCandidato)
  assert.match(conv.mensagem, /^Lendo "150" como 150%/)
})

test("crítico de contabilidade inclui clientes ativos", () => {
  const { alertas } = avaliarFichaApc(ficha({ faturamentoMensal: campoAlta("50 mil", 50_000), vendasMes: campoAlta("3", 3) }), { formType: "apc_contabilidade" })
  assert.deepEqual(alertas.filter((a) => a.bloqueante).map((a) => a.codigo), ["critico_clientesAtivos"])
})

test("alertas não bloqueantes: meta abaixo do atual, ano passado, ciclo > 180", () => {
  const avaliacao = avaliarFichaApc(
    ficha({
      faturamentoMensal: campoAlta("50 mil", 50_000),
      vendasMes: campoAlta("10", 10),
      metaVendasMes: campoAlta("8", 8),
      conversao: campoAlta("20%", 0.2),
      metaCrescimento: campoAlta("20% em 2025", { pct: 20, anoRef: 2025 }),
      cicloVendasDias: campoAlta("7 meses", 210),
    }),
    { formType: "apc_servicos" },
  )
  assert.equal(avaliacao.bloqueado, false)
  assert.deepEqual(avaliacao.alertas.map((a) => a.codigo).sort(), ["ciclo_longo", "meta_abaixo_atual", "meta_ano_passado"])
})

test("legado: crítico ambíguo não bloqueia e inconsistência por candidato vira alerta", () => {
  const legado = ficha({ faturamentoMensal: parseFaturamento("300"), colaboradores: campoAlta("5", 5) })
  const { alertas, bloqueado } = avaliarFichaApc(legado, { formType: "apc_servicos", legado: true })
  assert.equal(bloqueado, false)
  assert.ok(alertas.some((a) => a.codigo === "faturamento_abaixo_folha" && !a.bloqueante))
  assert.ok(!alertas.some((a) => a.codigo.startsWith("critico_")))
})

test("legado: inconsistência entre valores confirmados ainda bloqueia", () => {
  const { bloqueado } = avaliarFichaApc(ficha({ vendedores: campoAlta("12", 12), colaboradores: campoAlta("10", 10) }), { formType: "apc_servicos", legado: true })
  assert.equal(bloqueado, true)
})

test("formularioLegado: com key é atual; perguntas do formulário antigo são legado", () => {
  assert.equal(formularioLegado("apc_servicos", [{ key: "faturamentoMensal", question: "x", answer: "1" }]), false)
  assert.equal(formularioLegado("apc_servicos", [{ question: "Faturamento", answer: "1" }, { question: "Clientes", answer: "2" }]), true)
})
