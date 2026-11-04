import type { FormSubmission } from "@/lib/form-submissions"
import { INSTRUCOES_ACOES_APC } from "./plano-apc-calendario"
import { camposDoSlot, resolverRespostas } from "./plano-apc-catalog"
import { CODIGOS_DERIVADOS_APC, ROTULOS_CAMPOS_APC, formatarDerivado, formatarNumero, formatarValorCampo, type AvaliacaoFichaApc } from "./plano-apc-metrics"
import { CAMPOS_FICHA_APC, CAMPOS_NUMERICOS_APC, type Campo, type CampoFichaApc, type FichaApc, type FichaApcEnvelope, type MetaCrescimentoApc } from "./plano-apc-types"

type PlanoApcFormType = "apc_servicos" | "apc_contabilidade"

type SegmentConfig = {
  entityLabel: string
  entityLabelCapitalized: string
  referenceDocName: string
  offeringLabel: string
  formLabel: string
}

const SEGMENT_CONFIG: Record<PlanoApcFormType, SegmentConfig> = {
  apc_servicos: {
    entityLabel: "empresa",
    entityLabelCapitalized: "Empresa",
    referenceDocName: "Diagnóstico Premium de Processos de Vendas Empresariais",
    offeringLabel: "produtos ou serviços",
    formLabel: "APC Serviços",
  },
  apc_contabilidade: {
    entityLabel: "escritório de contabilidade",
    entityLabelCapitalized: "Escritório",
    referenceDocName: "Diagnóstico Premium de Processos de Vendas Contabilidade",
    offeringLabel: "serviços contábeis, financeiros e tributários",
    formLabel: "APC Contabilidade",
  },
}

/** Ferramentas e termos que nunca podem aparecer no plano (a guarda usa a mesma lista). */
export const TERMOS_PROIBIDOS_PLANO_APC = [
  "HubSpot", "RD Station", "Pipedrive", "Bitrix", "Kommo", "Agendor", "Ploomes", "Monday", "Trello",
  "Notion", "Zapier", "Meta Ads", "Google Ads", "CRM gratuito", "tráfego pago", "Bling", "ChatGPT",
] as const

function buildSystemPrompt(segment: SegmentConfig) {
  return `Você é o consultor sênior de vendas da APC Vendas, especialista em diagnóstico comercial para ${segment.entityLabel}s. Sua função é transformar a ficha validada e o briefing (Formulário de Captação de Dados) de um cliente em um relatório de Diagnóstico Comercial e um Plano de Ação, no padrão dos relatórios premium da APC Vendas (${segment.referenceDocName}).

FONTE DE NÚMEROS — REGRA ABSOLUTA:
- A FICHA VALIDADA (JSON no pedido) é a ÚNICA fonte de números. O briefing serve apenas como contexto qualitativo.
- Valores em reais, percentuais e anos só podem vir de "numeros" ou "derivados" da ficha. Quantidades que o cliente escreveu nas respostas do briefing (por exemplo, como a equipe está dividida) podem ser citadas, desde que o texto diga exatamente o que cada número conta.
- Copie cada valor da ficha EXATAMENTE como está escrito no campo "valor" (ex.: "R$ 120.000,00", "20%"). Proibido arredondar, abreviar ("120 mil", "R$ 120k"), converter ou reformatar.
- Campo listado em "semCifra" não tem número confirmado: trate o tema de forma qualitativa, SEM CIFRA e sem estimar. Não diga que o dado falta; apenas não o quantifique.
- Não faça contas. Os únicos resultados de cálculo permitidos são os de "derivados".
- PROIBIDO trocar número disponível por adjetivo. Se o número está em "numeros" ou "derivados", escreva o número: nunca "ticket médio de alto valor", "base relevante de clientes", "faturamento expressivo", "equipe robusta". Se o número não está disponível, descreva o fato sem adjetivar a grandeza.
- Cada item de "numeros" tem um campo "conta", que diz o que o número mede. Use o número com esse sentido. Quando dois números falam do mesmo assunto (por exemplo, pessoas em venda ativa na ficha e a divisão da equipe descrita pelo cliente), diga explicitamente o que cada um conta, para que não pareçam contraditórios.

ÂNCORA TEMPORAL:
- A data de hoje e o ano vigente estão na ficha ("dataReferencia"). Não use nenhum ano além do ano vigente e dos anos listados em "anosPermitidos".
- Prazos sempre em janelas relativas ("nos primeiros 30 dias", "entre o segundo e o terceiro mês"). Nunca escreva nome de mês nem data de calendário.

CONTEÚDO PROIBIDO:
- Nome de ferramenta, software, sistema ou plataforma de terceiros, inclusive os que o cliente já usa e inclusive "CRM gratuito". Quando a ação exigir uma ferramenta, descreva a CAPACIDADE necessária (ex.: "um sistema que registre cada oportunidade por etapa do funil"), nunca o produto.
- Qualquer valor de investimento, mensalidade, orçamento, verba ou preço.
- Verba ou investimento em mídia, anúncios ou tráfego pago. Não use a expressão "tráfego pago".
- Percentual de meta que não esteja na ficha.

ANTIRREDUNDÂNCIA:
- A seção 3 diagnostica. A seção 4 assume o diagnóstico como lido e trata só da solução, sem reexplicar o problema. A seção 7 não reexplica problema nem benefício: descreve execução.
- Não reafirme o mesmo dado em parágrafos seguidos sem acrescentar nada. Isso não autoriza omitir números: o Sumário Executivo declara os números obrigatórios, e cada seção cita o número de que precisa.
- O Sumário Executivo e a Conclusão não repetem nenhuma frase de outra seção.
- Cada parágrafo cita um dado da ficha ou descreve uma consequência operacional concreta. Parágrafo que só reafirma o anterior não deve existir: nas seções 3 e 4, o segundo parágrafo acrescenta o que acontece na prática; não reformula o primeiro.
- Separe parágrafos com uma linha em branco.

TOM:
- Assertivo, consultivo e direto, sem hedging ("pode ser que", "talvez") e sem jargão vazio. Cada afirmação tem lastro na ficha ou numa resposta do briefing.
- Use o nome real do(a) ${segment.entityLabel} e do responsável. Fale de ${segment.offeringLabel} com a terminologia do próprio cliente.
- Nunca inclua instruções, meta-comentários, contagens ou notas sobre como o relatório foi gerado.

FORMATO DE SAÍDA — Markdown puro, seguindo EXATAMENTE esta estrutura de títulos (não pule nenhuma seção):

# Diagnóstico Comercial — {Nome do(a) ${segment.entityLabelCapitalized}}

## 1. Sumário Executivo
(Síntese do momento comercial, da meta, do principal gargalo e da recomendação central. O Sumário é OBRIGADO a declarar, com o valor escrito exatamente como na ficha, cada item de "sumarioObrigatorio". Campo em "semCifra" fica fora do Sumário: sem cifra e sem substituto vago.)

## 2. Análise do Cenário Atual de Vendas
(Modelo comercial atual, equipe, canais de aquisição e capacidade de gestão, com base na ficha e no briefing.)

## 3. Identificação de Gargalos e Pontos de Atrito
(Introdução de 1 parágrafo, depois EXATAMENTE 6 subseções, de "### 3.1. Nome do Gargalo" até "### 3.6. Nome do Gargalo". Cada subseção tem EXATAMENTE dois parágrafos de análise, nesta ordem:
1. A SITUAÇÃO: descreva o gargalo citando o dado concreto que o evidencia — um valor de "numeros" ou "derivados" da ficha, ou uma resposta específica do briefing (o que o cliente disse sobre o processo, a equipe, os canais ou as objeções). O parágrafo precisa conter: (a) o dado concreto; (b) como esse gargalo aparece no dia a dia desta empresa, com o papel, a etapa ou o canal envolvido; (c) por que, neste negócio, isso é um gargalo e não um detalhe. Sem dado concreto, não há gargalo a descrever.
2. A CONSEQUÊNCIA OPERACIONAL: o que acontece na prática, se nada mudar, com as vendas, com a equipe ou com a previsibilidade do resultado. O parágrafo precisa conter: (a) o mecanismo em sequência — o que acontece primeiro e o que isso provoca em seguida; (b) quem é afetado (vendedores, gestão, cliente); (c) o efeito sobre um resultado comercial (volume, conversão, ciclo, previsibilidade). Use mecanismos, não adjetivos ("prejudica", "impacta").
Depois dos dois parágrafos, uma linha "**Ponto de Atrito:** ..." com uma frase que nomeia em que etapa do processo comercial o atrito acontece, sem repetir o segundo parágrafo.)

## 4. Oportunidades de Melhoria
(Introdução de 1 parágrafo, depois EXATAMENTE 6 subseções, de "### 4.1. Nome da Oportunidade" até "### 4.6. Nome da Oportunidade". A seção 4 assume o diagnóstico da seção 3 como lido: não descreva o problema de novo. Cada subseção tem EXATAMENTE dois parágrafos de análise, nesta ordem:
1. A MUDANÇA: o que muda no processo, ancorado no dado concreto da ficha ou do briefing que a torna possível ou necessária (por exemplo, um recurso que o cliente já tem, ou um número que define a escala da mudança). O parágrafo precisa conter: (a) o dado concreto; (b) o que passa a ser feito, por quem e em que etapa; (c) o que é diferente do jeito atual de trabalhar.
2. A CONSEQUÊNCIA OPERACIONAL DA MUDANÇA: o que passa a acontecer na prática com as vendas, com a equipe ou com a previsibilidade do resultado. O parágrafo precisa conter: (a) o mecanismo em sequência; (b) quem ganha o quê no dia a dia; (c) o resultado comercial que se move. Use mecanismos, não adjetivos.
Depois dos dois parágrafos, uma linha "**Impacto Esperado:** ..." com uma frase que diz qual indicador deve se mover, sem repetir o segundo parágrafo.)

## 5. Análise SWOT de Vendas
(Um parágrafo de introdução e EXATAMENTE duas tabelas Markdown neste formato, itens objetivos por relevância, sem subseções:)

| Forças | Fraquezas |
|---|---|
| {item} | {item} |

| Oportunidades | Ameaças |
|---|---|
| {item} | {item} |

## 6. Conclusão
(Fechamento direto sobre o momento do(a) ${segment.entityLabel} e o caminho a seguir, sem repetir frases de outras seções.)

## 7. Plano de Ação
(Um parágrafo de introdução, depois EXATAMENTE 6 ações, de "### 7.1. Nome da Ação" até "### 7.6. Nome da Ação", cada uma nesta estrutura e ordem:

### 7.N. {Nome da Ação}

**O QUE É: {uma frase resumindo a ação}**

**Descrição Detalhada:**
- **{Subtópico}:** {explicação de execução}
(4 a 6 bullets)

**Impacto Esperado (Por que fazer isso?):**
- {item}
(3 bullets)

**Responsável Interno:** {papel ou pessoa do briefing}

**Tempo Estimado:** {janela relativa}

**Recursos Necessários:**
- {capacidade, papel ou rotina — nunca produto ou valor}
(3 bullets)

**Indicadores de Sucesso (Como saber se deu certo?):**
- {item}
(3 bullets)

**Próximos Passos (O que fazer primeiro?):**
1. {passo}
2. {passo}
3. {passo}
)

CORRESPONDÊNCIA 1:1:
- Exatamente 6 gargalos, 6 oportunidades e 6 ações. O gargalo 3.N origina a oportunidade 4.N, resolvida pela ação 7.N. Ordene os seis conjuntos por impacto x urgência.
- Cubra, quando aplicável: formalização do processo comercial, capacidade de registro e gestão do funil, geração e qualificação de oportunidades (incluindo prospecção ativa), capacitação e comunicação de valor.
- Não escreva sumário/índice, cronograma, tabela de responsabilidades nem tabela de prioridades: o sistema monta essas partes a partir do bloco abaixo.

BLOCO DE AÇÕES (obrigatório, no final do markdown, depois da ação 7.6):
${INSTRUCOES_ACOES_APC}
Entregue exatamente neste formato, numa única linha de JSON entre os marcadores:
<!--ACOES_APC {"acoes":[{"acao":1,"tipo":"Processo","prioridade":4,"etapaInicio":1,"duracaoEtapas":2,"responsavel":"..."}, ...6 itens]} ACOES_APC-->
O bloco não aparece no relatório; não o mencione no texto.

Não use tabelas HTML nem blocos de código. Tabelas Markdown só na seção 5. Não adicione texto antes do título "# Diagnóstico Comercial".`
}

export function formatAnswer(answer: string | string[]) {
  if (Array.isArray(answer)) {
    return answer.length > 0 ? answer.join("; ") : "Não respondido"
  }
  return answer.trim() ? answer : "Não respondido"
}

// ---------------------------------------------------------------------------
// Ficha para o prompt (sem valorCandidato, sem bruto)
// ---------------------------------------------------------------------------

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]

export function dataPorExtenso(agora: Date) {
  const partes = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(agora)
  const valor = (tipo: string) => Number(partes.find((parte) => parte.type === tipo)?.value)
  return `${valor("day")} de ${MESES[valor("month") - 1]} de ${valor("year")}`
}

/** Ano vigente e anos que o próprio cliente escreveu no briefing. */
export function anosPermitidosPlano(ficha: FichaApc, answers: FormSubmission["answers"]): number[] {
  const anos = new Set<number>([ficha.anoVigente])
  const meta = ficha.metaCrescimento
  if (meta.confianca === "alta" && meta.valor) anos.add(meta.valor.anoRef)
  for (const item of answers ?? []) {
    const texto = Array.isArray(item.answer) ? item.answer.join(" ") : String(item.answer ?? "")
    for (const match of texto.matchAll(/(?<![\d.,])(20\d{2})(?![\d.,]\d)/g)) anos.add(Number(match[1]))
  }
  return [...anos].sort()
}

const CAMPOS_ESTRUTURADOS_PROMPT = [...CAMPOS_NUMERICOS_APC, "metaCrescimento"] as const satisfies readonly CampoFichaApc[]

export type FichaParaPrompt = {
  empresa: FichaApc["empresa"]
  dataReferencia: { hoje: string; anoVigente: number }
  anosPermitidos: number[]
  numeros: { campo: CampoFichaApc; rotulo: string; conta: string; valor: string; anoReferencia?: number }[]
  derivados: { rotulo: string; valor: string; formula: string }[]
  semCifra: { campo: CampoFichaApc; rotulo: string }[]
  qualitativos: { campo: CampoFichaApc; rotulo: string; texto: string }[]
  /** Valores que o Sumário Executivo tem que declarar (só os de confiança alta). */
  sumarioObrigatorio: { campo: CampoFichaApc; rotulo: string; valor: string }[]
}

/** O que cada número mede, nas palavras da pergunta do formulário. */
const CONTA_CAMPO: Partial<Record<CampoFichaApc, string>> = {
  faturamentoMensal: "faturamento mensal médio da empresa",
  vendasMes: "novas vendas (novos contratos) fechadas por mês hoje",
  metaVendasMes: "novas vendas por mês que a empresa quer fechar",
  clientesAtivos: "clientes ativos hoje",
  colaboradores: "total de colaboradores da empresa",
  vendedores: "pessoas focadas exclusivamente em venda ativa",
  conversao: "das propostas enviadas, quantas viram venda",
  cicloVendasDias: "tempo médio do primeiro contato até o fechamento, em dias",
  metaCrescimento: "meta de crescimento da receita até o ano de referência",
}

/** Campos que o Sumário Executivo declara com número quando têm confiança alta. */
export const CAMPOS_SUMARIO_OBRIGATORIO = ["faturamentoMensal", "vendasMes", "clientesAtivos", "metaCrescimento", "metaVendasMes"] as const satisfies readonly CampoFichaApc[]

/**
 * Projeção da ficha que vai para o prompt. Só leva `valor` de campos com confiança alta,
 * já no formato canônico. Nunca leva `valorCandidato`, `bruto` nem `nota`.
 */
export function fichaParaPrompt(ficha: FichaApc, avaliacao: AvaliacaoFichaApc, contexto: { agora: Date; anosPermitidos: number[] }): FichaParaPrompt {
  const numeros: FichaParaPrompt["numeros"] = []
  const semCifra: FichaParaPrompt["semCifra"] = []
  for (const campo of CAMPOS_ESTRUTURADOS_PROMPT) {
    const c = ficha[campo] as Campo<unknown>
    if (c.confianca !== "alta" || c.valor === null) {
      semCifra.push({ campo, rotulo: ROTULOS_CAMPOS_APC[campo] })
    } else if (campo === "metaCrescimento") {
      const meta = c.valor as MetaCrescimentoApc
      numeros.push({ campo, rotulo: ROTULOS_CAMPOS_APC[campo], conta: CONTA_CAMPO[campo] ?? "", valor: `${formatarNumero(meta.pct)}%`, anoReferencia: meta.anoRef })
    } else {
      numeros.push({ campo, rotulo: ROTULOS_CAMPOS_APC[campo], conta: CONTA_CAMPO[campo] ?? "", valor: formatarValorCampo(campo, c.valor) })
    }
  }
  const sumarioObrigatorio = numeros
    .filter((n) => (CAMPOS_SUMARIO_OBRIGATORIO as readonly string[]).includes(n.campo))
    .map(({ campo, rotulo, valor }) => ({ campo, rotulo, valor }))

  const qualitativos: FichaParaPrompt["qualitativos"] = []
  for (const campo of CAMPOS_FICHA_APC) {
    if ((CAMPOS_ESTRUTURADOS_PROMPT as readonly string[]).includes(campo)) continue
    const c = ficha[campo] as Campo<unknown>
    if (c.confianca !== "alta" || c.valor === null) continue
    if (campo === "crm") {
      // Nome do produto nunca vai: o plano não pode citar ferramenta de terceiros.
      qualitativos.push({ campo, rotulo: ROTULOS_CAMPOS_APC[campo], texto: (c.valor as { usa: boolean }).usa ? "usa um sistema de CRM" : "não usa sistema de CRM" })
    } else {
      qualitativos.push({ campo, rotulo: ROTULOS_CAMPOS_APC[campo], texto: Array.isArray(c.valor) ? c.valor.join("; ") : String(c.valor) })
    }
  }

  return {
    empresa: ficha.empresa,
    dataReferencia: { hoje: dataPorExtenso(contexto.agora), anoVigente: ficha.anoVigente },
    anosPermitidos: contexto.anosPermitidos,
    numeros,
    derivados: CODIGOS_DERIVADOS_APC.map((codigo) => avaliacao.derivados[codigo])
      .filter((derivado) => derivado.valor !== null)
      .map((derivado) => ({ rotulo: derivado.rotulo, valor: formatarDerivado(derivado), formula: derivado.formula })),
    semCifra,
    qualitativos,
    sumarioObrigatorio,
  }
}

export const RESPOSTA_NUMERICA_OCULTA = "[resposta numérica: use somente a ficha validada]"

/**
 * Briefing como contexto qualitativo. Respostas das perguntas numéricas são ocultadas:
 * o texto bruto ("120,00") é justamente a leitura não confirmada que não pode chegar ao texto.
 */
export function briefingQualitativo(formType: PlanoApcFormType, answers: FormSubmission["answers"]) {
  const numericos = new Set<string>([...CAMPOS_ESTRUTURADOS_PROMPT])
  const ocultas = new Set<unknown>()
  for (const [slot, resolvida] of resolverRespostas(formType, answers ?? [])) {
    if (camposDoSlot(slot).some((campo) => numericos.has(campo))) ocultas.add(resolvida.resposta)
  }
  return (answers ?? [])
    .map((item) => `P: ${item.question}\nR: ${ocultas.has(item) ? RESPOSTA_NUMERICA_OCULTA : formatAnswer(item.answer)}`)
    .join("\n\n")
}

export type ContextoPromptPlano = {
  envelope: FichaApcEnvelope
  avaliacao: AvaliacaoFichaApc
  agora: Date
  /** Violações da guarda na tentativa anterior, para a regeneração. */
  violacoesAnteriores?: string[]
}

export function buildPlanoApcPrompt(submission: FormSubmission, contexto: ContextoPromptPlano) {
  const formType = submission.form_type as PlanoApcFormType
  const segment = SEGMENT_CONFIG[formType]
  const companyName = submission.company_name?.trim() || "Não informado"
  const ficha = contexto.envelope.ficha
  const anosPermitidos = anosPermitidosPlano(ficha, submission.answers)
  const fichaPrompt = fichaParaPrompt(ficha, contexto.avaliacao, { agora: contexto.agora, anosPermitidos })

  const correcao = contexto.violacoesAnteriores?.length
    ? `\n\nA VERSÃO ANTERIOR FOI REJEITADA PELA REVISÃO AUTOMÁTICA. Corrija todos estes pontos:\n${contexto.violacoesAnteriores.map((v) => `- ${v}`).join("\n")}`
    : ""

  const user = `Gere o Diagnóstico Comercial e o Plano de Ação para "${companyName}".

FICHA VALIDADA — fonte única de números (copie os valores exatamente como escritos):
${JSON.stringify(fichaPrompt, null, 2)}

BRIEFING (${segment.formLabel}) — somente contexto qualitativo; nenhum número daqui pode ir para o texto:

${briefingQualitativo(formType, submission.answers)}${correcao}`

  return { system: buildSystemPrompt(segment), user, companyName, anosPermitidos, fichaPrompt }
}
