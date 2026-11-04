import assert from "node:assert/strict"
import test from "node:test"
import {
  interpretarNumeroBR,
  parseCanais,
  parseCicloDias,
  parseConversao,
  parseCrm,
  parseDissertativo,
  parseFaturamento,
  parseInteiro,
  parseMetaCrescimento,
  parseVendasEMeta,
} from "./plano-apc-parsers"

function esperado<T>(campo: { valor: T | null; valorCandidato: T | null; confianca: string }, valor: T | null, candidato: T | null, confianca: string) {
  assert.deepEqual(
    { valor: campo.valor, valorCandidato: campo.valorCandidato, confianca: campo.confianca },
    { valor, valorCandidato: candidato, confianca },
  )
}

// --- Tabela de normalização da tarefa -------------------------------------------------

test("tabela: faturamento '4milhoes' → 4000000 alta", () => {
  esperado(parseFaturamento("4milhoes"), 4_000_000, null, "alta")
})

test("tabela: faturamento 'R$ 4.000.000,00' → 4000000 alta", () => {
  esperado(parseFaturamento("R$ 4.000.000,00"), 4_000_000, null, "alta")
})

test("tabela: faturamento '120 mil' → 120000 alta", () => {
  esperado(parseFaturamento("120 mil"), 120_000, null, "alta")
})

test("tabela: faturamento '120k' → 120000 alta", () => {
  esperado(parseFaturamento("120k"), 120_000, null, "alta")
})

test("tabela: faturamento '120' → candidato 120, ambígua, com nota de valor sem unidade", () => {
  const campo = parseFaturamento("120")
  esperado(campo, null, 120, "ambigua")
  assert.match(campo.nota ?? "", /sem unidade/i)
})

test("tabela: conversão 'Conversão 30%' → 0.3 alta", () => {
  esperado(parseConversao("Conversão 30%"), 0.3, null, "alta")
})

test("tabela: 'Fechamos em média 5 novos clientes' → vendas 5 alta e meta ausente", () => {
  const { vendas, meta } = parseVendasEMeta("Fechamos em média 5 novos clientes")
  esperado(vendas, 5, null, "alta")
  esperado(meta, null, null, "ausente")
})

test("tabela: meta 'Crescer 25% em 2027' → {pct 25, anoRef 2027} alta", () => {
  esperado(parseMetaCrescimento("Crescer 25% em 2027", 2026), { pct: 25, anoRef: 2027 }, null, "alta")
})

test("tabela: ciclo 'Maior volume acontece no período 30 dias' → candidato 30 ambígua", () => {
  esperado(parseCicloDias("Maior volume acontece no período 30 dias"), null, 30, "ambigua")
})

test("tabela: CRM 'Personalizamos o modelo' → candidato {usa true, nome null} ambígua", () => {
  esperado(parseCrm("Personalizamos o modelo", null), null, { usa: true, nome: null }, "ambigua")
  esperado(parseCrm("Sim", "Personalizamos o modelo"), null, { usa: true, nome: null }, "ambigua")
})

test("tabela: 'Não respondido' ou vazio → ausente em qualquer campo", () => {
  for (const bruto of ["Não respondido", "", "   "]) {
    esperado(parseFaturamento(bruto), null, null, "ausente")
    esperado(parseInteiro(bruto), null, null, "ausente")
    esperado(parseConversao(bruto), null, null, "ausente")
    esperado(parseCicloDias(bruto), null, null, "ausente")
    esperado(parseMetaCrescimento(bruto, 2026), null, null, "ausente")
    esperado(parseCrm(bruto, bruto), null, null, "ausente")
    esperado(parseCanais(bruto), null, null, "ausente")
    esperado(parseDissertativo(bruto), null, null, "ausente")
    esperado(parseVendasEMeta(bruto).vendas, null, null, "ausente")
    esperado(parseVendasEMeta(bruto).meta, null, null, "ausente")
  }
  esperado(parseCanais([]), null, null, "ausente")
  esperado(parseDissertativo([]), null, null, "ausente")
})

test("tabela: dissertativo com menos de 3 palavras → candidato com o texto preservado, ambígua", () => {
  const campo = parseDissertativo("Cenário")
  esperado(campo, null, "Cenário", "ambigua")
  assert.equal(campo.bruto, "Cenário")
  esperado(parseDissertativo("Preço alto"), null, "Preço alto", "ambigua")
  esperado(parseDissertativo("Clientes acham o preço alto"), "Clientes acham o preço alto", null, "alta")
})

// --- Regra de ouro -----------------------------------------------------------------------

test("regra de ouro: nenhum inteiro entre 1 e 999 sai com confiança alta no faturamento", () => {
  for (let valor = 1; valor <= 999; valor += 1) {
    for (const bruto of [String(valor), `R$ ${valor}`, `R$ ${valor},00`, `${valor} reais`]) {
      const campo = parseFaturamento(bruto)
      assert.notEqual(campo.confianca, "alta", `"${bruto}" saiu com confiança alta`)
      assert.equal(campo.valor, null)
    }
  }
})

test("regra de ouro também vale para origem com período indefinido e para valores de 1.000 em diante não", () => {
  esperado(parseFaturamento("999", { periodoIndefinido: true }), null, 999, "ambigua")
  esperado(parseFaturamento("1.000"), 1_000, null, "alta")
})

// --- Formatação monetária brasileira e sufixos ----------------------------------------------

test("formatos brasileiros: milhar com ponto, decimal com vírgula", () => {
  esperado(parseFaturamento("R$ 350.000,00"), 350_000, null, "alta")
  esperado(parseFaturamento("79.854,56"), 79_854.56, null, "alta")
  esperado(parseFaturamento("4.500"), 4_500, null, "alta")
  esperado(parseFaturamento("R$4.000,00"), 4_000, null, "alta")
  esperado(parseFaturamento("1200000"), 1_200_000, null, "alta")
  assert.deepEqual(interpretarNumeroBR("4.000.000,00"), { valor: 4_000_000, ambiguo: false })
  assert.deepEqual(interpretarNumeroBR("1,5"), { valor: 1.5, ambiguo: false })
})

test("sufixos mil, k, milhão e milhões", () => {
  esperado(parseFaturamento("45MIl"), 45_000, null, "alta")
  esperado(parseFaturamento("200K"), 200_000, null, "alta")
  esperado(parseFaturamento("1 milhão"), 1_000_000, null, "alta")
  esperado(parseFaturamento("1,5 milhão"), 1_500_000, null, "alta")
  esperado(parseFaturamento("2 milhões"), 2_000_000, null, "alta")
  esperado(parseFaturamento("2,5 milhoes"), 2_500_000, null, "alta")
})

test("formatos ambíguos não viram confiança alta", () => {
  esperado(parseFaturamento("100.000.00"), null, 100_000, "ambigua")
  esperado(parseFaturamento("1,5 M"), null, 1_500_000, "ambigua")
  esperado(parseFaturamento("4,000,000"), null, 4_000_000, "ambigua")
})

test("valor anual nunca sai alta; candidato é a média mensal", () => {
  const casos: [string, number][] = [
    ["960 MIL/ANO", 80_000],
    ["aproximadamente 210 mil/ano", 17_500],
    ["R$55.800,00/ano", 4_650],
    ["1,2 milhão por ano", 100_000],
    ["2 milhões anuais", 166_666.67],
    ["R$ 600 mil a.a.", 50_000],
  ]
  for (const [bruto, mensal] of casos) {
    const campo = parseFaturamento(bruto)
    esperado(campo, null, mensal, "ambigua")
    assert.match(campo.nota ?? "", /anual.*média mensal/i)
  }
})

test("outros períodos explícitos também viram candidato mensal", () => {
  esperado(parseFaturamento("300 mil por semestre"), null, 50_000, "ambigua")
  esperado(parseFaturamento("R$ 90.000 por trimestre"), null, 30_000, "ambigua")
  esperado(parseFaturamento("12 mil por semana"), null, 52_000, "ambigua")
  esperado(parseFaturamento("R$ 2.000 por dia"), null, 60_000, "ambigua")
})

test("'ano' solto ou dois períodos não geram candidato", () => {
  esperado(parseFaturamento("80 mil, este ano está mais fraco"), null, null, "ambigua")
  esperado(parseFaturamento("R$ 1 milhão ao ano, uns 300 mil por trimestre"), null, null, "ambigua")
})

test("faturamento com período indefinido na pergunta fica ambíguo", () => {
  esperado(parseFaturamento("R$ 900.000,00", { periodoIndefinido: true }), null, 900_000, "ambigua")
})

test("números que não são dinheiro são ignorados no faturamento", () => {
  esperado(parseFaturamento("Faturamos 100 mil em média nos últimos 3 meses"), 100_000, null, "alta")
  esperado(parseFaturamento("Entre 100 mil e 150 mil"), null, null, "ambigua")
  esperado(parseFaturamento("Ainda não tenho um ano atuando no mercado"), null, null, "ambigua")
})

// --- Ausência versus zero ------------------------------------------------------------------

test("ausência nunca vira zero e zero explícito não vira ausência", () => {
  esperado(parseInteiro(""), null, null, "ausente")
  esperado(parseInteiro("0"), 0, null, "alta")
  esperado(parseInteiro("Nenhum"), 0, null, "alta")
  esperado(parseFaturamento(""), null, null, "ausente")
  esperado(parseFaturamento("0"), null, 0, "ambigua")
  esperado(parseFaturamento("Não sei dizer"), null, null, "ausente")
  esperado(parseFaturamento("Xxx"), null, null, "ausente")
})

test("contagens inteiras", () => {
  esperado(parseInteiro("119"), 119, null, "alta")
  esperado(parseInteiro("2.000"), 2_000, null, "alta")
  esperado(parseInteiro("Cerca de 45 colaboradores"), 45, null, "alta")
  esperado(parseInteiro("mais de 100"), null, 100, "ambigua")
  esperado(parseInteiro("entre 5 e 10"), null, null, "ambigua")
  esperado(parseInteiro("Somente eu"), null, null, "ambigua")
  esperado(parseInteiro("2,5"), null, null, "ambigua")
})

// --- Vendas atuais x meta ------------------------------------------------------------------

test("separa vendas atuais e meta na mesma resposta", () => {
  const casos: [string, number | null, number | null][] = [
    ["Fechamos 2 por mês, mas a meta é fechar 5 por mês", 2, 5],
    ["Queremos fechar 10, hoje fechamos 3", 3, 10],
    ["5 hoje e 10 de meta", 5, 10],
    ["Fechamos 4 e gostaríamos de fechar 8", 4, 8],
    ["Hoje 3, queremos 10 por mês", 3, 10],
  ]
  for (const [bruto, vendas, meta] of casos) {
    const resultado = parseVendasEMeta(bruto)
    assert.equal(resultado.vendas.valor, vendas, bruto)
    assert.equal(resultado.meta.valor, meta, bruto)
    assert.equal(resultado.vendas.confianca, "alta", bruto)
    assert.equal(resultado.meta.confianca, "alta", bruto)
  }
})

test("um único número nunca é copiado para vendas e meta", () => {
  const { vendas, meta } = parseVendasEMeta("5")
  esperado(vendas, null, 5, "ambigua")
  esperado(meta, null, null, "ausente")

  const soMeta = parseVendasEMeta("Gostaríamos de fechar 10")
  esperado(soMeta.meta, 10, null, "alta")
  assert.equal(soMeta.vendas.valor, null)
  assert.equal(soMeta.vendas.valorCandidato, null)
})

test("meta citada sem número e faixas ficam ambíguas", () => {
  esperado(parseVendasEMeta("Fechamos 5, queremos mais").meta, null, null, "ambigua")
  esperado(parseVendasEMeta("Fechamos entre 2 e 3").vendas, null, null, "ambigua")
})

// --- Demais parsers ------------------------------------------------------------------------

test("conversão em percentual, fração e número solto", () => {
  esperado(parseConversao("Enviamos 10 propostas e fechamos 3 vendas, ou seja, taxa de 30%."), 0.3, null, "alta")
  esperado(parseConversao("3 de cada 10"), 0.3, null, "alta")
  esperado(parseConversao("De cada 10 propostas, fechamos 3"), 0.3, null, "alta")
  esperado(parseConversao("3"), null, 0.3, "ambigua")
  esperado(parseConversao("entre 20% e 30%"), null, null, "ambigua")
  esperado(parseConversao("150%"), null, 1.5, "ambigua")
})

test("ciclo de vendas em dias", () => {
  esperado(parseCicloDias("30 dias"), 30, null, "alta")
  esperado(parseCicloDias("Geralmente demora 2 semanas"), 14, null, "alta")
  esperado(parseCicloDias("um mês"), 30, null, "alta")
  esperado(parseCicloDias("varia de 1 a 3 meses dependendo do tamanho da empresa"), null, null, "ambigua")
  esperado(parseCicloDias("15"), null, 15, "ambigua")
})

test("meta de crescimento usa só o relógio do código para 'este ano'", () => {
  esperado(parseMetaCrescimento("Crescer 20% em receita este ano e dobrar nos próximos 3 anos.", 2026), { pct: 20, anoRef: 2026 }, null, "alta")
  esperado(parseMetaCrescimento("Crescer 30%", 2026), null, { pct: 30, anoRef: 2026 }, "ambigua")
  esperado(parseMetaCrescimento("Crescer 10% em 2026 e 20% em 2027", 2026), null, null, "ambigua")
  esperado(parseMetaCrescimento("Dobrar", 2026), null, { pct: 100, anoRef: 2026 }, "ambigua")
})

test("CRM com resposta explícita", () => {
  esperado(parseCrm("Sim", "RD Station"), { usa: true, nome: "RD Station" }, null, "alta")
  esperado(parseCrm("Sim", ""), { usa: true, nome: null }, null, "alta")
  esperado(parseCrm("Não", ""), { usa: false, nome: null }, null, "alta")
  esperado(parseCrm("Usamos planilha no Excel", null), null, { usa: false, nome: null }, "ambigua")
})

test("canais: opções selecionadas são altas; texto livre é ambíguo", () => {
  esperado(parseCanais(["Indicação", "Eventos e Feiras"]), ["Indicação", "Eventos e Feiras"], null, "alta")
  esperado(parseCanais("Indicação e Instagram"), null, ["Indicação", "Instagram"], "ambigua")
})

test("o texto original é sempre preservado em bruto", () => {
  assert.equal(parseFaturamento("  R$ 4.000.000,00  ").bruto, "  R$ 4.000.000,00  ")
  assert.equal(parseCanais(["A", "B"]).bruto, "A; B")
  assert.equal(parseCrm("Sim", "Pipedrive").bruto, "Sim / Pipedrive")
})

// --- Ajustes do dry-run contra briefings legados --------------------------------------------

test("canais: vírgula decimal não quebra o item", () => {
  const campo = parseCanais("Indicações de clientes atuais 8%, parceiros 28,5%, recorrentes 25%")
  esperado(campo, null, ["Indicações de clientes atuais 8%", "parceiros 28,5%", "recorrentes 25%"], "ambigua")
})

test("dissertativo: negativa explícita só é alta onde 'não existe' é resposta completa", () => {
  for (const bruto of ["Não tem", "não temos", "Nenhum", "Não possuo", "Nada", "0", "Não"]) {
    esperado(parseDissertativo(bruto, { aceitaNegativa: true }), bruto, null, "alta")
    esperado(parseDissertativo(bruto), null, bruto, "ambigua")
  }
  esperado(parseDissertativo("eu apenas", { aceitaNegativa: true }), null, "eu apenas", "ambigua")
})

// --- Dry-run no banco (35 briefings) --------------------------------------------------------

test("número negativo nunca sai alta", () => {
  esperado(parseInteiro("-2"), null, null, "ambigua")
  esperado(parseFaturamento("-30000"), null, null, "ambigua")
  esperado(parseInteiro("2-3"), null, null, "ambigua")
})

test("faturamento '650,000' tem candidato 650 mil, não R$ 650", () => {
  esperado(parseFaturamento("650,000"), null, 650_000, "ambigua")
})

test("ciclo em minutos ou horas não vira dias", () => {
  esperado(parseCicloDias("40 minutos no máximo"), null, 0.03, "ambigua")
  esperado(parseCicloDias("2 horas"), null, 0.08, "ambigua")
})

test("conversão declarada como palpite não é alta", () => {
  esperado(parseConversao("não sei responder esse numero, imagino que algo proximo de 30%"), null, 0.3, "ambigua")
  esperado(parseConversao("30%"), 0.3, null, "alta")
})

test("vendas: número solto antes da meta vira candidato das vendas atuais", () => {
  const { vendas, meta } = parseVendasEMeta("2 mas o ideal seria pelo menos 4")
  esperado(vendas, null, 2, "ambigua")
  esperado(meta, null, 4, "ambigua")
  esperado(parseVendasEMeta("0, mas a meta são pelo menos 5 por mês").vendas, null, 0, "ambigua")
})
