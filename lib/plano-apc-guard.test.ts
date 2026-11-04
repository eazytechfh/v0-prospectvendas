import assert from "node:assert/strict"
import test from "node:test"
import { APC_SERVICOS_FIELDS , APC_SERVICOS_FIELDS_ANTERIORES, APC_CONTABILIDADE_FIELDS_ANTERIORES } from "./apc-form-fields"
import { buildAnswers, type FormSubmission } from "./form-submissions"
import { aplicarEdicaoFicha } from "./plano-apc-confirmacao"
import { montarFichaApc, type FichaApcEnvelope } from "./plano-apc-extract"
import { ACOES_EXEMPLO, textoComAcoes } from "./plano-apc-calendario.fixtures"
import { AcoesIndisponiveisError, gerarPlanoComGuarda } from "./plano-apc-geracao"
import { verificarPlanoApc } from "./plano-apc-guard"
import { avaliarFichaApc } from "./plano-apc-metrics"
import { RESPOSTA_NUMERICA_OCULTA, anosPermitidosPlano, buildPlanoApcPrompt, dataPorExtenso } from "./plano-apc-prompt"

const AGORA = new Date("2026-11-04T15:00:00.000Z")

function submissao(payload: Record<string, unknown>): FormSubmission {
  return {
    id: "x", form_type: "apc_servicos", company_name: String(payload.nomeFantasia), answers: buildAnswers(payload, [...APC_SERVICOS_FIELDS, ...APC_SERVICOS_FIELDS_ANTERIORES]),
    read: true, webhook_delivered: true, created_at: AGORA.toISOString(), plano_apc_markdown: null, plano_apc_generated_at: null,
    plano_apc_downloaded_at: null, drive_folder_id: null, drive_briefing_file_id: null, drive_briefing_url: null, drive_plano_file_id: null,
    drive_plano_url: null, drive_sync_error: null, drive_synced_at: null, plano_apc_ficha: null,
  }
}

// Brutos reais do banco.
const BLUMEN = submissao({
  nomeFantasia: "Blumen indústria de embalagens",
  faturamentoMensal: "4milhões",
  novasVendasMensais: "Fechamos em média 5 novos clientes ",
  clientesAtivos: "250",
  totalColaboradores: "150",
  equipeVendaAtiva: "8",
  taxaConversao: "Conversão 30%",
  cicloVendas: "Maior volume acontece no período 30 dias",
  metaCrescimentoReceita: "Crescer 25% em 2027",
  possuiCRM: "Sim",
  qualCRM: "Personalizamos o modelo",
})

const ARTEVAH = submissao({
  nomeFantasia: "Àrtevah Beleza Transcedental",
  faturamentoMensal: "120,00",
  novasVendasMensais: "FECHAMOS EM 9 POR MESM META CHEGAR A 20 POR MES6",
  clientesAtivos: "600",
  totalColaboradores: "6",
  equipeVendaAtiva: "3",
  taxaConversao: "20%",
  metaCrescimentoReceita: "15%",
})

function contexto(sub: FormSubmission) {
  const ficha = montarFichaApc({ formType: "apc_servicos", companyName: sub.company_name, answers: sub.answers, origensLLM: [], agora: AGORA })
  const envelope: FichaApcEnvelope = { versao: 1, sourceHash: "a".repeat(64), extraidoEm: AGORA.toISOString(), ficha, confirmacao: null }
  return { envelope, avaliacao: avaliarFichaApc(ficha, { formType: "apc_servicos" }) }
}

// --- Prompt ---------------------------------------------------------------------------------

test("prompt: ficha é a fonte de números; candidato e bruto numérico não entram", () => {
  const { envelope, avaliacao } = contexto(ARTEVAH)
  const { user, system, fichaPrompt } = buildPlanoApcPrompt(ARTEVAH, { envelope, avaliacao, agora: AGORA })
  // "120,00" é o bruto (= candidato 120) do faturamento ambíguo.
  assert.doesNotMatch(user, /120,00|R\$ 120,00/)
  assert.ok(fichaPrompt.semCifra.some((c) => c.campo === "faturamentoMensal"))
  assert.ok(fichaPrompt.numeros.some((n) => n.campo === "clientesAtivos" && n.valor === "600"))
  assert.match(user, new RegExp(RESPOSTA_NUMERICA_OCULTA.replace(/[[\]]/g, "\\$&")))
  assert.match(user, /4 de novembro de 2026/)
  assert.doesNotMatch(system, /contagem silenciosa|no mínimo 120 palavras|não economize palavras/)
  assert.match(system, /FONTE DE NÚMEROS/)
  assert.match(system, /Nunca escreva nome de mês/)
})

test("prompt: seções 3 e 4 exigem dois parágrafos de substância, sem contagem de palavras", () => {
  const { envelope, avaliacao } = contexto(BLUMEN)
  const { system } = buildPlanoApcPrompt(BLUMEN, { envelope, avaliacao, agora: AGORA })
  const secao = (n: number) => system.slice(system.indexOf(`## ${n}. `), system.indexOf(`## ${n + 1}. `))
  const s3 = secao(3)
  const s4 = secao(4)
  assert.match(s3, /EXATAMENTE dois parágrafos/)
  assert.match(s3, /A SITUAÇÃO: [^\n]*dado concreto/)
  assert.match(s3, /A CONSEQUÊNCIA OPERACIONAL: [^\n]*se nada mudar[^\n]*vendas[^\n]*equipe[^\n]*previsibilidade/)
  assert.match(s4, /EXATAMENTE dois parágrafos/)
  assert.match(s4, /não descreva o problema de novo/)
  assert.doesNotMatch(s4, /se nada mudar/, "a seção 4 não reexplica o diagnóstico")
  assert.match(system, /segundo parágrafo acrescenta o que acontece na prática; não reformula o primeiro/)
  // A seção 7 continua sem reexplicar problema nem benefício.
  assert.match(system, /A seção 7 não reexplica problema nem benefício/)
  assert.doesNotMatch(system, /\b\d+\s+palavras\b|mínimo de palavras|contagem/i)
})

test("prompt: nome do CRM do cliente não vai na ficha", () => {
  const sub = submissao({ nomeFantasia: "Atlas", possuiCRM: "Sim", qualCRM: "RD Station", faturamentoMensal: "30 mil" })
  const { envelope, avaliacao } = contexto(sub)
  const { fichaPrompt } = buildPlanoApcPrompt(sub, { envelope, avaliacao, agora: AGORA })
  assert.doesNotMatch(JSON.stringify(fichaPrompt), /RD Station/)
})

test("anos permitidos: vigente, meta alta e anos escritos pelo cliente", () => {
  const { envelope } = contexto(BLUMEN)
  assert.deepEqual(anosPermitidosPlano(envelope.ficha, BLUMEN.answers), [2026, 2027])
  assert.equal(dataPorExtenso(AGORA), "4 de novembro de 2026")
})

// --- Guarda ---------------------------------------------------------------------------------

function guardaBlumen(markdown: string) {
  const { envelope, avaliacao } = contexto(BLUMEN)
  return verificarPlanoApc(markdown, { ficha: envelope.ficha, avaliacao, anosPermitidos: anosPermitidosPlano(envelope.ficha, BLUMEN.answers) })
}

const TEXTO_LIMPO = `# Diagnóstico Comercial — Blumen
## 1. Sumário Executivo
A Blumen fatura R$ 4.000.000,00 por mês com 5 vendas, 250 clientes ativos e conversão de 30%. A meta é 25% em 2027.
### 7.3. Ação
Nos primeiros 30 dias, implantar um sistema que registre cada oportunidade por etapa.`

test("guarda: texto que só usa valores da ficha passa", () => {
  assert.deepEqual(guardaBlumen(TEXTO_LIMPO).violacoes, [])
})

test("guarda: Sumário com adjetivo e sem faturamento exige os números", () => {
  const r = guardaBlumen("## 1. Sumário Executivo\nTicket médio de alto valor. São 5 vendas, 250 clientes ativos e meta de 25%.")
  assert.deepEqual(r.violacoes.map((v) => v.tipo).sort(), ["adjetivo_no_lugar_de_numero", "sumario_sem_numero"])
  assert.ok(r.violacoes.some((v) => v.trecho === "R$ 4.000.000,00"))
})

test("guarda: sem seção 1 não cobra os números do Sumário", () => {
  const r = guardaBlumen("Texto curto sobre o processo comercial.")
  assert.equal(r.ok, true)
  assert.deepEqual(r.violacoes, [])
})

test("guarda: faturamento ambíguo não é exigido no Sumário e candidato continua barrado", () => {
  const { envelope, avaliacao } = contexto(ARTEVAH)
  assert.equal(envelope.ficha.faturamentoMensal.confianca, "ambigua")
  const entrada = { ficha: envelope.ficha, avaliacao, anosPermitidos: [2026] }
  const sumario = "## 1. Sumário Executivo\nSão 9 vendas mensais, meta de 20 e 600 clientes ativos. A meta de crescimento precisa de confirmação."
  const limpo = verificarPlanoApc(sumario, entrada)
  assert.equal(limpo.ok, true, JSON.stringify(limpo.violacoes))
  const r = verificarPlanoApc(`${sumario}\nFaturamento de R$ 120,00.`, entrada)
  assert.ok(r.violacoes.some((v) => v.tipo === "candidato" && v.trecho === "R$ 120,00"))
  assert.ok(!r.violacoes.some((v) => v.tipo === "sumario_sem_numero"))
})

test("guarda: Blumen distingue venda ativa da composição da equipe", () => {
  const r = guardaBlumen(TEXTO_LIMPO.replace("### 7.3.", "São 8 vendedores em venda ativa; 5 vendedores na equipe de vendas e 2 em orçamento.\n### 7.3."))
  assert.equal(r.ok, true)
  assert.deepEqual(r.violacoes, [])
})

test("geração: só violações corrigíveis na última tentativa publica com avisos", async () => {
  const { envelope, avaliacao } = contexto(BLUMEN)
  const texto = textoComAcoes().replace("Texto.", "Ticket médio de alto valor.")
  const r = await gerarPlanoComGuarda({
    submission: BLUMEN, envelope, avaliacao, agora: AGORA,
    gerar: async () => ({ text: texto, tokensUsed: 10 }),
    extrairAcoes: async () => assert.fail("bloco válido"),
  })
  assert.ok(r.ok)
  assert.equal(r.tentativas, 2)
  assert.equal(r.tokensUsed, 20)
  assert.deepEqual(r.avisos, r.violacoesPrimeiraTentativa)
  assert.ok(r.avisos.some((v) => v.tipo === "sumario_sem_numero"))
  assert.ok(r.avisos.some((v) => v.tipo === "adjetivo_no_lugar_de_numero"))
})

test("geração: HubSpot na última tentativa impede publicação mesmo com violações corrigíveis", async () => {
  const { envelope, avaliacao } = contexto(BLUMEN)
  const r = await gerarPlanoComGuarda({
    submission: BLUMEN, envelope, avaliacao, agora: AGORA,
    gerar: async () => ({ text: textoComAcoes().replace("Texto.", "Use HubSpot."), tokensUsed: 10 }),
    extrairAcoes: async () => assert.fail("não publica"),
  })
  assert.equal(r.ok, false)
  assert.equal(r.tentativas, 2)
  assert.ok(!r.ok && r.violacoes.some((v) => v.tipo === "termo_proibido" && v.trecho === "HubSpot"))
  assert.ok(!r.ok && r.violacoes.some((v) => v.tipo === "sumario_sem_numero"))
})

test("guarda: R$ fora da ficha ou reformatado", () => {
  const r = guardaBlumen("Invista R$ 5.000,00 por mês. O faturamento é de R$ 4 milhões.")
  assert.deepEqual(r.violacoes.map((v) => v.tipo), ["valor_reais", "valor_reais"])
})

test("guarda: derivado em R$ é permitido", () => {
  assert.equal(guardaBlumen("Ticket médio de R$ 800.000,00.").ok, true)
})

test("guarda: ano fora da lista", () => {
  const r = guardaBlumen("Até 2028 a empresa dobra. Em 2026 começa. Em 2027 a meta.")
  assert.deepEqual(r.violacoes.map((v) => v.trecho), ["2028"])
})

test("guarda: número que não é ano não é confundido", () => {
  const sub = submissao({ nomeFantasia: "Brada", clientesAtivos: "2000" })
  const { envelope, avaliacao } = contexto(sub)
  assert.equal(verificarPlanoApc("A base tem 2000 clientes ativos.", { ficha: envelope.ficha, avaliacao, anosPermitidos: [2026] }).ok, true)
})

test("guarda: valorCandidato no texto", () => {
  const { envelope, avaliacao } = contexto(ARTEVAH)
  const r = verificarPlanoApc("Com faturamento de R$ 120,00 a empresa...", { ficha: envelope.ficha, avaliacao, anosPermitidos: [2026] })
  assert.ok(r.violacoes.some((v) => v.tipo === "candidato" && v.trecho === "R$ 120,00"))
})

test("guarda: repetição de número é AVISO, não reprova (títulos não contam)", () => {
  const r = guardaBlumen("R$ 4.000.000,00. De novo R$ 4.000.000,00. E outra vez R$ 4.000.000,00.\n### 30% no título não conta 30%")
  assert.equal(r.ok, true)
  assert.deepEqual(r.violacoes, [])
  assert.deepEqual(r.avisos.map((v) => [v.tipo, v.trecho]), [["repeticao", "R$ 4.000.000,00"]])
})

test("guarda: valor de investimento ou verba reprova", () => {
  for (const texto of [
    "Recomenda-se destinar 10% do faturamento como verba para a ação.",
    "Prever investimento de 5% da receita em capacitação.",
    "Ampliar a verba de mídia nos primeiros 30 dias.",
    "Definir um orçamento de marketing para a prospecção.",
  ]) {
    const r = guardaBlumen(texto)
    assert.equal(r.ok, false, texto)
    assert.ok(r.violacoes.some((v) => v.tipo === "investimento"), texto)
  }
})

test("guarda: 'orçamento' como proposta ao cliente não é investimento (caso real da Blumen)", () => {
  for (const texto of [
    "A Blumen conta com 2 profissionais na área de orçamento e converte 30% dos orçamentos enviados.",
    "Investir tempo na qualificação antes de enviar a proposta.",
    // Caso real da Blumen: 25% é a meta da ficha, longe de "investir".
    "O caminho para atingir a meta de 25% de crescimento até 2027 envolve ampliar o volume e qualidade das oportunidades, padronizar o acompanhamento do funil, diversificar as estratégias de prospecção e investir de forma contínua no desenvolvimento comercial.",
    "Investir na conversão de 30% das propostas.",
  ]) {
    assert.ok(!guardaBlumen(texto).violacoes.some((v) => v.tipo === "investimento"), texto)
  }
})

test("guarda: blacklist, sem acento e sem diferenciar caixa", () => {
  const r = guardaBlumen("Use o Pipedrive ou um crm gratuito, e invista em trafego pago no Meta Ads.")
  assert.deepEqual(r.violacoes.map((v) => v.trecho).sort(), ["CRM gratuito", "Meta Ads", "Pipedrive", "tráfego pago"])
})

test("guarda: ferramentas citadas no PDF antigo e preços percentuais são barrados", () => {
  const ferramentas = guardaBlumen("Use Bling e ChatGPT no processo comercial.")
  assert.deepEqual(ferramentas.violacoes.map((v) => v.trecho).sort(), ["Bling", "ChatGPT"])
  for (const texto of ["O preço da implantação será 10% da receita.", "O sistema custa R$ 990,00.", "O custo mensal será de 5 mil."]) {
    assert.ok(guardaBlumen(texto).violacoes.some((v) => v.tipo === "investimento" || v.tipo === "valor_reais"), texto)
  }
})

// --- Regeneração ------------------------------------------------------------------------------

test("geração: falha na 1ª, regenera citando as violações e passa na 2ª", async () => {
  const { envelope, avaliacao } = contexto(BLUMEN)
  const pedidos: string[] = []
  const respostas = ["Contrate o HubSpot por R$ 990,00.", textoComAcoes()]
  const r = await gerarPlanoComGuarda({
    submission: BLUMEN, envelope, avaliacao, agora: AGORA,
    gerar: async ({ user }) => {
      pedidos.push(user)
      return { text: respostas[pedidos.length - 1], tokensUsed: 100 }
    },
    extrairAcoes: async () => assert.fail("bloco válido não precisa da chamada curta"),
  })
  assert.equal(r.ok, true)
  assert.equal(r.tentativas, 2)
  assert.equal(r.tokensUsed, 200)
  assert.doesNotMatch(pedidos[0], /REJEITADA/)
  assert.match(pedidos[1], /REJEITADA/)
  assert.match(pedidos[1], /HubSpot/)
  assert.match(pedidos[1], /R\$ 990,00/)
})

test("geração: falha nas duas tentativas não publica", async () => {
  const { envelope, avaliacao } = contexto(BLUMEN)
  let chamadas = 0
  const r = await gerarPlanoComGuarda({
    submission: BLUMEN, envelope, avaliacao, agora: AGORA,
    gerar: async () => {
      chamadas += 1
      return { text: "Verba de tráfego pago: R$ 3.000,00 a partir de janeiro.", tokensUsed: 50 }
    },
    extrairAcoes: async () => assert.fail("não chega à extração de ações"),
  })
  assert.equal(chamadas, 2)
  assert.equal(r.ok, false)
  assert.deepEqual(!r.ok && r.violacoes.map((v) => v.tipo).sort(), ["investimento", "mes", "termo_proibido", "valor_reais"])
})

test("geração: repetição não regenera; publica na 1ª e devolve os avisos", async () => {
  const { envelope, avaliacao } = contexto(BLUMEN)
  let chamadas = 0
  const repetido = textoComAcoes().replace("Texto.", "Fatura R$ 4.000.000,00, com 5 vendas mensais, 250 clientes ativos e meta de 25%. Repito: R$ 4.000.000,00. E R$ 4.000.000,00.")
  const r = await gerarPlanoComGuarda({
    submission: BLUMEN, envelope, avaliacao, agora: AGORA,
    gerar: async () => {
      chamadas += 1
      return { text: repetido, tokensUsed: 10 }
    },
    extrairAcoes: async () => assert.fail("bloco válido"),
  })
  assert.equal(chamadas, 1)
  assert.ok(r.ok)
  assert.equal(r.tentativas, 1)
  assert.deepEqual(r.avisos.map((v) => v.trecho), ["R$ 4.000.000,00"])
})

test("geração: bloco vira seção 8, sai do texto, e o cronograma começa em Nov 2026", async () => {
  const { envelope, avaliacao } = contexto(BLUMEN)
  const r = await gerarPlanoComGuarda({
    submission: BLUMEN, envelope, avaliacao, agora: AGORA,
    gerar: async () => ({ text: textoComAcoes(), tokensUsed: 10 }),
    extrairAcoes: async () => assert.fail("bloco válido"),
  })
  assert.ok(r.ok)
  assert.doesNotMatch(r.markdown, /ACOES_APC/)
  assert.match(r.markdown, /\| Ação \| Nov 2026 \| Dez 2026 \| Jan 2027 \| Fev 2027 \| Mar 2027 \|/)
  assert.match(r.markdown, /### Legenda de Prioridade\n\n\| Nível[\s\S]*Prioridade máxima, ação imediata\. \|\n$/)
  assert.equal(r.acoesRecuperadas, null)
})

test("geração: bloco ausente → chamada curta só com 7.1-7.6", async () => {
  const { envelope, avaliacao } = contexto(BLUMEN)
  let pedidoCurto = ""
  const r = await gerarPlanoComGuarda({
    submission: BLUMEN, envelope, avaliacao, agora: AGORA,
    gerar: async () => ({ text: textoComAcoes(null).replace("Texto.", "Fatura R$ 4.000.000,00, com 5 vendas mensais, 250 clientes ativos e meta de 25%."), tokensUsed: 10 }),
    extrairAcoes: async (pedido) => {
      pedidoCurto = pedido.user
      return { data: { acoes: ACOES_EXEMPLO }, tokensUsed: 5 }
    },
  })
  assert.ok(r.ok)
  assert.equal(r.tokensUsed, 15)
  assert.equal(r.acoesRecuperadas, "Bloco ACOES_APC ausente.")
  assert.match(pedidoCurto, /^### 7\.1\./)
  assert.doesNotMatch(pedidoCurto, /Sumário Executivo/)
})

test("geração: chamada curta também inválida → erro, sem inferir do texto", async () => {
  const { envelope, avaliacao } = contexto(BLUMEN)
  await assert.rejects(
    gerarPlanoComGuarda({
      submission: BLUMEN, envelope, avaliacao, agora: AGORA,
      gerar: async () => ({ text: textoComAcoes(null), tokensUsed: 10 }),
      extrairAcoes: async () => ({ data: { acoes: [] }, tokensUsed: 5 }),
    }),
    AcoesIndisponiveisError,
  )
})

test("guarda: nome de mês é violação; 'marco' (sem acento) não", () => {
  assert.deepEqual(guardaBlumen("Em março começa. Um marco do projeto.").violacoes.map((v) => v.trecho), ["março"])
})

test("Àrtevah confirmada com 120 mil: valor editado vira número canônico", () => {
  const { envelope } = contexto(ARTEVAH)
  const { ficha } = aplicarEdicaoFicha(envelope.ficha, "faturamentoMensal", 120_000)
  const avaliacao = avaliarFichaApc(ficha, { formType: "apc_servicos" })
  const { fichaPrompt } = buildPlanoApcPrompt(ARTEVAH, { envelope: { ...envelope, ficha }, avaliacao, agora: AGORA })
  assert.deepEqual(fichaPrompt.numeros.find((n) => n.campo === "faturamentoMensal"), { campo: "faturamentoMensal", rotulo: "Faturamento mensal", conta: "faturamento mensal médio da empresa", valor: "R$ 120.000,00" })
  assert.ok(fichaPrompt.derivados.some((d) => d.valor === "R$ 13.333,33"))
  assert.equal(verificarPlanoApc("Fatura R$ 120.000,00 e tem ticket de R$ 13.333,33.", { ficha, avaliacao, anosPermitidos: [2026] }).ok, true)
})
