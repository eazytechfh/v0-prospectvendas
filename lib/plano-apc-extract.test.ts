import assert from "node:assert/strict"
import test from "node:test"
import { APC_CONTABILIDADE_FIELDS, APC_SERVICOS_FIELDS , APC_SERVICOS_FIELDS_ANTERIORES, APC_CONTABILIDADE_FIELDS_ANTERIORES } from "./apc-form-fields"
import { buildAnswers, type FormAnswer, type FormSubmission } from "./form-submissions"
import {
  CAMPOS_CRITICOS,
  CAMPOS_FICHA_APC,
  ExtracaoOrigensInvalidaError,
  FICHA_APC_VERSAO,
  MAX_TOKENS_EXTRACAO,
  assertFichaApcEnvelope,
  calcularSourceHash,
  dataVigente,
  extrairCidade,
  getOrCreateFichaApc,
  getOrCreateFichaApcDetalhado,
  montarFichaApc,
  montarItensBriefing,
  montarPedidoOrigens,
  planejarExtracao,
  validarOrigensApc,
  type DependenciasFichaApc,
  type FichaApcEnvelope,
  type PedidoOrigensApc,
} from "./plano-apc-extract"
import { buildPlanoApcPrompt } from "./plano-apc-prompt"
import { avaliarFichaApc } from "./plano-apc-metrics"

const AGORA = new Date("2026-11-04T15:00:00.000Z")

function submissao(formType: FormSubmission["form_type"], answers: FormAnswer[], extra: Partial<FormSubmission> = {}): FormSubmission {
  return {
    id: "00000000-0000-0000-0000-0000000000aa",
    form_type: formType,
    company_name: "Empresa Teste",
    answers,
    read: false,
    webhook_delivered: false,
    created_at: "2026-11-01T12:00:00.000Z",
    plano_apc_markdown: null,
    plano_apc_generated_at: null,
    plano_apc_downloaded_at: null,
    drive_folder_id: null,
    drive_briefing_file_id: null,
    drive_briefing_url: null,
    drive_plano_file_id: null,
    drive_plano_url: null,
    drive_sync_error: null,
    drive_synced_at: null,
    plano_apc_ficha: null,
    ...extra,
  }
}

const PAYLOAD_SERVICOS: Record<string, unknown> = {
  nomeResponsavel: "Ana Souza",
  nomeFantasia: "Blumen",
  razaoSocial: "Blumen Serviços Ltda",
  enderecoEmpresa: "Rua das Flores, 123, Centro, Curitiba - PR, 80000-000",
  faturamentoMensal: "4milhoes",
  novasVendasMensais: "Fechamos em média 5 novos clientes",
  clientesAtivos: "600",
  totalColaboradores: "40",
  equipeVendaAtiva: "6",
  metaCrescimentoReceita: "Crescer 25% em 2027",
  visaoLongoPrazo: "Ser referência nacional em paisagismo corporativo",
  clienteIdeal: "Empresas de médio porte com sede própria",
  diferencial: "Atendimento personalizado e entrega rápida",
  principaisConcorrentes: "Floricultura Central e Verde Vivo",
  motivosPerdaVendas: "Preço mais alto que a concorrência local",
  objecoesClientes: "Cenário",
  tratamentoObjecoes: "Mostramos cases de clientes atendidos",
  canaisAquisicao: ["Indicação", "Eventos e Feiras"],
  taxaConversao: "Conversão 30%",
  cicloVendas: "Maior volume acontece no período 30 dias",
  estruturaEquipeComercial: "Dois SDRs e quatro closers",
  remuneracaoVariavel: "Comissão de 5% sobre o contrato",
  treinamentoVendedores: "Acompanhamento com o gestor na primeira semana",
  possuiCRM: "Sim",
  qualCRM: "Personalizamos o modelo",
  maiorGargalo: "Falta de previsibilidade na geração de leads",
}

const PAYLOAD_CONTABILIDADE: Record<string, unknown> = {
  nomeEscritorio: "Contábil Exata",
  nomeContatoprincipal: "Carlos Lima",
  "endereçoDoescritorio": "Av. Paulista, 1000 - Bela Vista, São Paulo/SP",
  faturamentoMensal: "R$ 85.000,00",
  numeroColaboradores: "12",
  numeroColaboradorescomercial: "2",
  numeroClientesAtivos: "140",
  numeroEquipeVendaAtiva: "1",
  novasVendasMensais: "Hoje 3, queremos 10 por mês",
  diferenciacaoMercado: "Consultoria tributária inclusa no honorário",
  segmentoNicho: "Clínicas médicas e odontológicas do Simples Nacional",
  canaisAquisicao: ["Indicação de clientes parceiros"],
  responsavelVenda: "O sócio fundador faz todas as vendas",
  gargalosDesafios: ["Não ter tempo para vender de forma estratégica"],
  concorrentes: "Escritórios online e contadores autônomos",
  visaoFuturo: "Dobrar a carteira de clínicas em três anos",
  utilizaCRM: "Não",
}

const servicosNovo = () => submissao("apc_servicos", buildAnswers(PAYLOAD_SERVICOS, [...APC_SERVICOS_FIELDS, ...APC_SERVICOS_FIELDS_ANTERIORES]), { company_name: "Blumen" })
const contabilidadeNova = () => submissao("apc_contabilidade", buildAnswers(PAYLOAD_CONTABILIDADE, [...APC_CONTABILIDADE_FIELDS, ...APC_CONTABILIDADE_FIELDS_ANTERIORES]), { company_name: "Contábil Exata" })

function dependencias(dataLLM: unknown = { campos: [] }) {
  const pedidos: PedidoOrigensApc[] = []
  const salvos: { id: string; envelope: FichaApcEnvelope }[] = []
  const deps: DependenciasFichaApc = {
    agora: () => AGORA,
    extrairOrigens: async (pedido) => {
      pedidos.push(pedido)
      return { data: dataLLM, tokensUsed: 321 }
    },
    salvarFicha: async (id, envelope) => {
      salvos.push({ id, envelope })
    },
  }
  return { deps, pedidos, salvos }
}

// --- Data vigente -------------------------------------------------------------------------

test("ano e mês vigentes em America/Sao_Paulo, com relógio controlado", () => {
  assert.deepEqual(dataVigente(new Date("2026-11-04T15:00:00Z")), { anoVigente: 2026, mesVigente: 11 })
  // 02:30 UTC de 1º/dez ainda é 30/nov em São Paulo (UTC-3).
  assert.deepEqual(dataVigente(new Date("2026-12-01T02:30:00Z")), { anoVigente: 2026, mesVigente: 11 })
  // Virada de ano: 02:59 UTC de 1º/jan ainda é 31/dez em São Paulo.
  assert.deepEqual(dataVigente(new Date("2027-01-01T02:59:00Z")), { anoVigente: 2026, mesVigente: 12 })
  assert.deepEqual(dataVigente(new Date("2027-01-01T03:00:00Z")), { anoVigente: 2027, mesVigente: 1 })
})

// --- Hash canônico ------------------------------------------------------------------------

test("sourceHash é canônico: ordem das chaves não importa, conteúdo importa", () => {
  const a = submissao("apc_servicos", [{ key: "x", question: "P", answer: "R" }])
  const b = submissao("apc_servicos", [{ answer: "R", question: "P", key: "x" } as FormAnswer])
  assert.equal(calcularSourceHash(a), calcularSourceHash(b))
  assert.match(calcularSourceHash(a), /^[0-9a-f]{64}$/)
  assert.notEqual(calcularSourceHash(a), calcularSourceHash({ ...a, answers: [{ key: "x", question: "P", answer: "R2" }] }))
  assert.notEqual(calcularSourceHash(a), calcularSourceHash({ ...a, company_name: "Outra" }))
  assert.notEqual(calcularSourceHash(a), calcularSourceHash({ ...a, form_type: "apc_contabilidade" }))
})

// --- Validação das origens do LLM ---------------------------------------------------------

const ITENS = montarItensBriefing([
  { question: "Faturamento", answer: "Uns 300 mil por mês" },
  { question: "Comentários", answer: "Fechamos 4 contratos por mês e queremos 10" },
])

test("JSON ausente, inválido ou incompleto lança erro", () => {
  const contexto = { camposPermitidos: ["faturamentoMensal", "vendasMes"] as const, itens: ITENS }
  for (const data of [undefined, null, "texto", [], {}, { campos: "x" }, { campos: [], extra: 1 }]) {
    assert.throws(() => validarOrigensApc(data, contexto), ExtracaoOrigensInvalidaError, JSON.stringify(data))
  }
  assert.throws(() => validarOrigensApc({ campos: [{ campo: "vendasMes", trechoBruto: "4" }] }, contexto), /incompleto/)
  assert.throws(() => validarOrigensApc({ campos: [{ campo: "vendasMes", trechoBruto: 4, perguntaOriginal: "Comentários" }] }, contexto), /tipos inválidos/)
  assert.throws(
    () => validarOrigensApc({ campos: [{ campo: "vendasMes", trechoBruto: "4", perguntaOriginal: "Comentários", valor: 4 }] }, contexto),
    /propriedades extras/,
  )
})

test("rejeita campo desconhecido ou duplicado", () => {
  const { aceitas, rejeitadas } = validarOrigensApc(
    {
      campos: [
        { campo: "inventado", trechoBruto: "300 mil", perguntaOriginal: "Faturamento" },
        { campo: "vendasMes", trechoBruto: "Fechamos 4 contratos", perguntaOriginal: "Comentários" },
        { campo: "vendasMes", trechoBruto: "queremos 10", perguntaOriginal: "Comentários" },
        { campo: "faturamentoMensal", trechoBruto: "Uns 300 mil por mês", perguntaOriginal: "Faturamento" },
      ],
    },
    { camposPermitidos: ["faturamentoMensal", "vendasMes"], itens: ITENS },
  )
  assert.deepEqual(aceitas.map((origem) => origem.campo), ["faturamentoMensal"])
  assert.deepEqual(rejeitadas.map((r) => r.motivo), ["campo_desconhecido", "campo_duplicado", "campo_duplicado"])
})

test("rejeita trecho ou pergunta que não existem literalmente no briefing", () => {
  const { aceitas, rejeitadas } = validarOrigensApc(
    {
      campos: [
        { campo: "faturamentoMensal", trechoBruto: "R$ 300.000,00", perguntaOriginal: "Faturamento" },
        { campo: "vendasMes", trechoBruto: "Fechamos 4 contratos", perguntaOriginal: "Qual o volume de vendas?" },
      ],
    },
    { camposPermitidos: ["faturamentoMensal", "vendasMes"], itens: ITENS },
  )
  assert.equal(aceitas.length, 0)
  assert.deepEqual(rejeitadas.map((r) => r.motivo), ["trecho_inexistente", "pergunta_inexistente"])
})

test("trecho de uma pergunta não vale para outra", () => {
  const { aceitas, rejeitadas } = validarOrigensApc(
    { campos: [{ campo: "faturamentoMensal", trechoBruto: "Fechamos 4 contratos", perguntaOriginal: "Faturamento" }] },
    { camposPermitidos: ["faturamentoMensal"], itens: ITENS },
  )
  assert.equal(aceitas.length, 0)
  assert.equal(rejeitadas[0].motivo, "trecho_inexistente")
})

// --- Pedido enviado ao LLM ----------------------------------------------------------------

test("o pedido ao LLM tem schema estrito, campos restritos e limite baixo de tokens", () => {
  const pedido = montarPedidoOrigens(ITENS, ["faturamentoMensal", "vendasMes"])
  const schema = pedido.schema as any
  assert.equal(schema.additionalProperties, false)
  assert.deepEqual(schema.required, ["campos"])
  const item = schema.properties.campos.items
  assert.equal(item.additionalProperties, false)
  assert.deepEqual(item.required, ["campo", "trechoBruto", "perguntaOriginal"])
  assert.deepEqual(item.properties.campo.enum, ["faturamentoMensal", "vendasMes"])
  assert.equal(pedido.maxTokens, MAX_TOKENS_EXTRACAO)
  assert.ok(pedido.maxTokens <= 4_000)
  assert.match(pedido.user, /P: Faturamento\nR: Uns 300 mil por mês/)
})

// --- Origem do LLM nunca produz número diretamente ---------------------------------------

test("valores de origem apontada pelo LLM vêm dos parsers e números ficam ambíguos", () => {
  const answers: FormAnswer[] = [
    { question: "Observação", answer: "Dados migrados" },
    { question: "Atendentes", answer: "20" },
    { question: "Comentário livre", answer: "Hoje fechamos 4 contratos por mês" },
  ]
  const itens = montarItensBriefing(answers)
  const { aceitas } = validarOrigensApc(
    {
      campos: [
        { campo: "colaboradores", trechoBruto: "20", perguntaOriginal: "Atendentes" },
        { campo: "vendasMes", trechoBruto: "Hoje fechamos 4 contratos por mês", perguntaOriginal: "Comentário livre" },
        // O LLM tenta usar o mesmo número como meta: o parser não encontra meta no trecho.
        { campo: "metaVendasMes", trechoBruto: "Hoje fechamos 4 contratos por mês", perguntaOriginal: "Comentário livre" },
      ],
    },
    { camposPermitidos: ["colaboradores", "vendasMes", "metaVendasMes"], itens },
  )
  const ficha = montarFichaApc({ formType: "apc_servicos", companyName: "Legada", answers, origensLLM: aceitas, agora: AGORA })
  assert.deepEqual([ficha.colaboradores.valor, ficha.colaboradores.valorCandidato, ficha.colaboradores.confianca], [null, 20, "ambigua"])
  assert.deepEqual([ficha.vendasMes.valor, ficha.vendasMes.valorCandidato, ficha.vendasMes.confianca], [null, 4, "ambigua"])
  assert.match(ficha.vendasMes.nota ?? "", /IA/)
  assert.deepEqual([ficha.metaVendasMes.valor, ficha.metaVendasMes.valorCandidato, ficha.metaVendasMes.confianca], [null, null, "ausente"])
})

test("o catálogo vence o LLM: origem do LLM para campo já resolvido é ignorada", () => {
  const answers = buildAnswers({ faturamentoMensal: "4milhoes" }, [...APC_SERVICOS_FIELDS, ...APC_SERVICOS_FIELDS_ANTERIORES])
  const itens = montarItensBriefing(answers)
  const { aceitas } = validarOrigensApc(
    { campos: [{ campo: "faturamentoMensal", trechoBruto: "4", perguntaOriginal: APC_SERVICOS_FIELDS[9][1] }] },
    { camposPermitidos: ["faturamentoMensal"], itens },
  )
  const ficha = montarFichaApc({ formType: "apc_servicos", companyName: "X", answers, origensLLM: aceitas, agora: AGORA })
  assert.equal(ficha.faturamentoMensal.valor, 4_000_000)
})

// --- Fichas completas dos dois form_type ---------------------------------------------------

test("apc_servicos gera ficha completa a partir de briefing novo", () => {
  const sub = servicosNovo()
  const ficha = montarFichaApc({ formType: "apc_servicos", companyName: sub.company_name, answers: sub.answers, origensLLM: [], agora: AGORA })

  assert.equal(ficha.anoVigente, 2026)
  assert.equal(ficha.mesVigente, 11)
  assert.deepEqual(ficha.empresa, { nomeFantasia: "Blumen", razaoSocial: "Blumen Serviços Ltda", responsavel: "Ana Souza", cidade: "Curitiba/PR" })
  for (const campo of CAMPOS_FICHA_APC) assert.ok(ficha[campo], campo)

  assert.deepEqual([ficha.faturamentoMensal.valor, ficha.faturamentoMensal.confianca], [4_000_000, "alta"])
  assert.deepEqual([ficha.vendasMes.valor, ficha.vendasMes.confianca], [5, "alta"])
  assert.deepEqual([ficha.metaVendasMes.valor, ficha.metaVendasMes.confianca], [null, "ausente"])
  assert.deepEqual([ficha.conversao.valor, ficha.conversao.confianca], [0.3, "alta"])
  assert.deepEqual([ficha.cicloVendasDias.valorCandidato, ficha.cicloVendasDias.confianca], [30, "ambigua"])
  assert.deepEqual(ficha.metaCrescimento.valor, { pct: 25, anoRef: 2027 })
  assert.deepEqual(ficha.canaisAquisicao.valor, ["Indicação", "Eventos e Feiras"])
  assert.deepEqual([ficha.crm.valorCandidato, ficha.crm.confianca], [{ usa: true, nome: null }, "ambigua"])
  assert.deepEqual([ficha.objecoes.valorCandidato, ficha.objecoes.confianca], ["Cenário", "ambigua"])
  assert.equal(ficha.objecoes.bruto, "Cenário")
  assert.equal(ficha.clientesAtivos.valor, 600)
  assert.equal(ficha.colaboradores.valor, 40)
  assert.equal(ficha.vendedores.valor, 6)
  assert.equal(planejarExtracao("apc_servicos", sub.answers).pendentes.length, 0)
})

test("caso Àrtevah: faturamento '120' fica ambíguo com candidato, vendas e clientes ficam altos", () => {
  const answers = buildAnswers({ ...PAYLOAD_SERVICOS, faturamentoMensal: "120", novasVendasMensais: "9 por mês hoje", clientesAtivos: "600" }, [...APC_SERVICOS_FIELDS, ...APC_SERVICOS_FIELDS_ANTERIORES])
  const ficha = montarFichaApc({ formType: "apc_servicos", companyName: "Àrtevah", answers, origensLLM: [], agora: AGORA })
  assert.deepEqual([ficha.faturamentoMensal.valor, ficha.faturamentoMensal.valorCandidato, ficha.faturamentoMensal.confianca], [null, 120, "ambigua"])
  assert.equal(ficha.vendasMes.valor, 9)
  assert.equal(ficha.clientesAtivos.valor, 600)
})

test("apc_contabilidade gera ficha completa com ausências explícitas", () => {
  const sub = contabilidadeNova()
  const ficha = montarFichaApc({ formType: "apc_contabilidade", companyName: sub.company_name, answers: sub.answers, origensLLM: [], agora: AGORA })

  assert.deepEqual(ficha.empresa, { nomeFantasia: "Contábil Exata", razaoSocial: "", responsavel: "Carlos Lima", cidade: "São Paulo/SP" })
  for (const campo of CAMPOS_FICHA_APC) assert.ok(ficha[campo], campo)

  assert.deepEqual([ficha.faturamentoMensal.valor, ficha.faturamentoMensal.confianca], [85_000, "alta"])
  assert.deepEqual([ficha.vendasMes.valor, ficha.metaVendasMes.valor], [3, 10])
  assert.equal(ficha.clientesAtivos.valor, 140)
  assert.equal(ficha.colaboradores.valor, 12)
  assert.equal(ficha.vendedores.valor, 1)
  assert.deepEqual(ficha.crm.valor, { usa: false, nome: null })
  assert.equal(ficha.gargaloPrincipal.valor, "Não ter tempo para vender de forma estratégica")

  // Entrega 7: o formulário tem essas perguntas agora; neste briefing (formato antigo) estão vazias.
  for (const campo of ["conversao", "cicloVendasDias", "metaCrescimento"] as const) {
    assert.equal(ficha[campo].confianca, "ausente", campo)
    assert.equal(ficha[campo].valorCandidato, null, campo)
  }
  for (const campo of ["motivoPerda", "objecoes", "tratamentoObjecoes", "remuneracao", "treinamento"] as const) {
    assert.equal(ficha[campo].confianca, "ausente", campo)
    assert.equal(ficha[campo].valor, null, campo)
    assert.equal(ficha[campo].valorCandidato, null, campo)
    assert.match(ficha[campo].nota ?? "", /não tem pergunta/, campo)
  }
  assert.equal(planejarExtracao("apc_contabilidade", sub.answers).pendentes.length, 0)
})

test("campos críticos por formulário", () => {
  assert.deepEqual(CAMPOS_CRITICOS.apc_servicos, ["faturamentoMensal", "vendasMes", "conversao"])
  assert.deepEqual(CAMPOS_CRITICOS.apc_contabilidade, ["faturamentoMensal", "vendasMes", "clientesAtivos"])
})

test("extrairCidade só devolve padrão inequívoco Cidade/UF", () => {
  assert.equal(extrairCidade("Rua X, 10 - Centro, Belo Horizonte - MG"), "Belo Horizonte/MG")
  assert.equal(extrairCidade("Rua sem cidade, 10"), "")
})

// --- Serviço: criação, persistência e reutilização ---------------------------------------

test("cria e persiste o envelope com versão, hash, data e confirmação nula", async () => {
  const sub = servicosNovo()
  const { deps, pedidos, salvos } = dependencias()
  const resultado = await getOrCreateFichaApcDetalhado(sub, deps)

  assert.equal(resultado.origem, "extraida")
  assert.equal(pedidos.length, 0, "briefing novo resolvido pelo catálogo não precisa do LLM")
  assert.equal(salvos.length, 1)
  assert.equal(salvos[0].id, sub.id)
  const envelope = salvos[0].envelope
  assert.equal(envelope.versao, FICHA_APC_VERSAO)
  assert.equal(envelope.sourceHash, calcularSourceHash(sub))
  assert.equal(envelope.extraidoEm, AGORA.toISOString())
  assert.equal(envelope.confirmacao, null)
  assert.deepEqual(resultado.envelope, envelope)
  assert.doesNotThrow(() => assertFichaApcEnvelope(envelope))
})

test("briefing legado chama o LLM só para os campos pendentes e confere as origens", async () => {
  const answers: FormAnswer[] = [
    { question: "Observação", answer: "⚠️ Dados migrados do formulário antigo" },
    { question: "Faturamento", answer: "960 MIL/ANO" },
    { question: "Atendentes", answer: "11" },
    { question: "Clientes", answer: "2000" },
    { question: "Vocês utilizam sistema de CRM?", answer: "Não" },
  ]
  const sub = submissao("apc_servicos", answers)
  const { deps, pedidos, salvos } = dependencias({
    campos: [
      { campo: "clientesAtivos", trechoBruto: "2000", perguntaOriginal: "Clientes" },
      { campo: "faturamentoMensal", trechoBruto: "960 MIL", perguntaOriginal: "Faturamento" },
      { campo: "colaboradores", trechoBruto: "12", perguntaOriginal: "Atendentes" },
    ],
  })
  const resultado = await getOrCreateFichaApcDetalhado(sub, deps)

  assert.equal(pedidos.length, 1)
  const enumCampos = (pedidos[0].schema as any).properties.campos.items.properties.campo.enum as string[]
  assert.ok(!enumCampos.includes("faturamentoMensal"), "faturamento já resolvido pelo alias legado")
  assert.ok(!enumCampos.includes("crm"))
  assert.ok(enumCampos.includes("clientesAtivos"))

  const { ficha } = salvos[0].envelope
  assert.deepEqual([ficha.faturamentoMensal.valor, ficha.faturamentoMensal.confianca], [null, "ambigua"])
  assert.deepEqual([ficha.clientesAtivos.valor, ficha.clientesAtivos.valorCandidato, ficha.clientesAtivos.confianca], [null, 2000, "ambigua"])
  assert.equal(ficha.colaboradores.confianca, "ausente", "trecho '12' não existe no briefing")
  assert.deepEqual(ficha.crm.valor, { usa: false, nome: null })
  assert.deepEqual(
    resultado.origensRejeitadas.map((r) => [r.origem.campo, r.motivo]),
    [["faturamentoMensal", "campo_desconhecido"], ["colaboradores", "trecho_inexistente"]],
  )
})

test("reutiliza a ficha com o mesmo hash sem chamar a OpenAI de novo", async () => {
  const primeira = dependencias()
  const legado = submissao("apc_servicos", [{ question: "Clientes", answer: "119" }])
  const envelope = await getOrCreateFichaApc(legado, primeira.deps)
  assert.equal(primeira.pedidos.length, 1)

  const segunda = dependencias()
  const resultado = await getOrCreateFichaApcDetalhado({ ...legado, plano_apc_ficha: envelope }, segunda.deps)
  assert.equal(resultado.origem, "reutilizada")
  assert.equal(segunda.pedidos.length, 0)
  assert.equal(segunda.salvos.length, 0)
  assert.equal(resultado.envelope, envelope)
})

test("nova extração quando o hash ou a versão mudam", async () => {
  const legado = submissao("apc_servicos", [{ question: "Clientes", answer: "119" }])
  const envelope = await getOrCreateFichaApc(legado, dependencias().deps)

  const briefingAlterado = dependencias()
  await getOrCreateFichaApc({ ...legado, answers: [{ question: "Clientes", answer: "120" }], plano_apc_ficha: envelope }, briefingAlterado.deps)
  assert.equal(briefingAlterado.pedidos.length, 1)
  assert.equal(briefingAlterado.salvos.length, 1)

  const versaoAntiga = dependencias()
  const envelopeV0 = { ...envelope, versao: 0 } as unknown as FichaApcEnvelope
  await getOrCreateFichaApc({ ...legado, plano_apc_ficha: envelopeV0 }, versaoAntiga.deps)
  assert.equal(versaoAntiga.pedidos.length, 1)
  assert.equal(versaoAntiga.salvos.length, 1)
})

test("nada é persistido quando a resposta do LLM é inválida", async () => {
  const { deps, salvos } = dependencias({ resultado: "sem campos" })
  const legado = submissao("apc_servicos", [{ question: "Clientes", answer: "119" }])
  await assert.rejects(getOrCreateFichaApc(legado, deps), ExtracaoOrigensInvalidaError)
  assert.equal(salvos.length, 0)
})

test("rejeita form_type que não é APC", async () => {
  const { deps } = dependencias()
  await assert.rejects(getOrCreateFichaApc(submissao("entrevista_diretoria", []), deps), /APC/)
})

test("o envelope rejeita campo com valor fora do contrato", () => {
  const sub = servicosNovo()
  const ficha = montarFichaApc({ formType: "apc_servicos", companyName: "X", answers: sub.answers, origensLLM: [], agora: AGORA })
  const base = { versao: 1, sourceHash: "a".repeat(64), extraidoEm: AGORA.toISOString(), ficha, confirmacao: null }
  assert.doesNotThrow(() => assertFichaApcEnvelope(base))
  const ambiguaComValor = { ...base, ficha: { ...ficha, faturamentoMensal: { bruto: "120", valor: 120, valorCandidato: null, confianca: "ambigua" } } }
  assert.throws(() => assertFichaApcEnvelope(ambiguaComValor), /valor só pode existir/)
  const semCampo = { ...base, ficha: { ...ficha, crm: undefined } }
  assert.throws(() => assertFichaApcEnvelope(semCampo), /crm/)
})

test("o prompt de redação recebe a ficha sem candidato, nota nem bruto (Entrega 4)", () => {
  const sub = servicosNovo()
  const ficha = montarFichaApc({ formType: "apc_servicos", companyName: "X", answers: sub.answers, origensLLM: [], agora: AGORA })
  const envelope = { versao: 1, sourceHash: "a".repeat(64), extraidoEm: AGORA.toISOString(), ficha, confirmacao: null } as FichaApcEnvelope
  const { user } = buildPlanoApcPrompt(sub, { envelope, avaliacao: avaliarFichaApc(ficha, { formType: "apc_servicos" }), agora: AGORA })
  assert.doesNotMatch(user, /valorCandidato|confianca|"nota"|"bruto"/)
})
