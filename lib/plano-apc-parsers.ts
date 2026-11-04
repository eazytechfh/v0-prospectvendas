// Parsers determinísticos da ficha APC. Funções puras, sem IO.
// Todo `valor`, `valorCandidato`, `confianca` e `nota` da ficha nasce aqui, nunca no LLM.

import type { Campo, CrmApc, MetaCrescimentoApc } from "./plano-apc-types"

export type RespostaBruta = string | string[] | null | undefined

// ---------------------------------------------------------------------------
// Construtores de Campo
// ---------------------------------------------------------------------------

export function campoAlta<T>(bruto: string, valor: T, nota?: string): Campo<T> {
  return nota ? { bruto, valor, valorCandidato: null, confianca: "alta", nota } : { bruto, valor, valorCandidato: null, confianca: "alta" }
}

export function campoAmbiguo<T>(bruto: string, valorCandidato: NoInfer<T> | null, nota: string): Campo<T> {
  return { bruto, valor: null, valorCandidato, confianca: "ambigua", nota }
}

export function campoAusente<T>(bruto = "", nota?: string): Campo<T> {
  return nota ? { bruto, valor: null, valorCandidato: null, confianca: "ausente", nota } : { bruto, valor: null, valorCandidato: null, confianca: "ausente" }
}

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

/** Minúsculas, sem acentos e com espaços colapsados. Mantém pontuação e dígitos. */
export function semAcentos(texto: string) {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
}

/** Normalização para comparação: sem acentos, sem pontuação, espaços colapsados. */
export function normalizarTexto(texto: string) {
  return semAcentos(texto)
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

export function brutoDaResposta(resposta: RespostaBruta): string {
  if (resposta == null) return ""
  if (Array.isArray(resposta)) return resposta.map((item) => String(item).trim()).filter(Boolean).join("; ")
  return String(resposta)
}

const RESPOSTAS_AUSENTES = new Set([
  "",
  "nao respondido",
  "nao informado",
  "nao informada",
  "sem resposta",
  "n a",
  "na",
  "nao se aplica",
  "nao sei",
  "nao sei dizer",
  "nao sei informar",
  "nao sabemos",
  "prefiro nao informar",
  "teste",
])

export function respostaAusente(texto: string) {
  const normalizado = normalizarTexto(texto)
  return RESPOSTAS_AUSENTES.has(normalizado) || /^x+$/.test(normalizado)
}

function contarPalavras(texto: string) {
  return normalizarTexto(texto).split(" ").filter((palavra) => /[a-z0-9]/.test(palavra)).length
}

// ---------------------------------------------------------------------------
// Números em formato brasileiro
// ---------------------------------------------------------------------------

export type NumeroInterpretado = { valor: number; ambiguo: boolean; nota?: string }

/**
 * Interpreta um token numérico sem usar `Number()` diretamente sobre o formato brasileiro.
 * Ponto é separador de milhar; vírgula é separador decimal.
 */
export function interpretarNumeroBR(token: string): NumeroInterpretado | null {
  const texto = token.trim()
  if (!/^\d/.test(texto)) return null

  if (/^\d+$/.test(texto)) return { valor: parseInt(texto, 10), ambiguo: false }

  if (/^\d{1,3}(\.\d{3})+$/.test(texto)) {
    return { valor: parseInt(texto.replace(/\./g, ""), 10), ambiguo: false }
  }

  if (/^\d{1,3}(\.\d{3})+,\d+$/.test(texto)) {
    const [inteiro, decimal] = texto.split(",")
    return { valor: parseFloat(`${inteiro.replace(/\./g, "")}.${decimal}`), ambiguo: false }
  }

  if (/^\d{1,3},\d{3}$/.test(texto)) {
    const [inteiro, decimal] = texto.split(",")
    return {
      valor: parseFloat(`${inteiro}.${decimal}`),
      ambiguo: true,
      nota: `"${texto}" pode ser decimal (${inteiro},${decimal}) ou milhar no formato americano.`,
    }
  }

  if (/^\d+,\d+$/.test(texto)) {
    const [inteiro, decimal] = texto.split(",")
    return { valor: parseFloat(`${inteiro}.${decimal}`), ambiguo: false }
  }

  if (/^\d+\.\d{1,2}$/.test(texto)) {
    return {
      valor: parseFloat(texto),
      ambiguo: true,
      nota: `"${texto}" usa ponto como separador decimal, fora do padrão brasileiro.`,
    }
  }

  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(texto)) {
    return {
      valor: parseFloat(texto.replace(/,/g, "")),
      ambiguo: true,
      nota: `"${texto}" está no formato numérico americano.`,
    }
  }

  // Formato irregular, ex.: "100.000.00". Último grupo com 1-2 dígitos vira decimal.
  const grupos = texto.split(/[.,]/)
  const ultimo = grupos[grupos.length - 1]
  const decimal = ultimo.length <= 2 && grupos.length > 1
  const inteiro = decimal ? grupos.slice(0, -1).join("") : grupos.join("")
  const valor = decimal ? parseFloat(`${inteiro}.${ultimo}`) : parseInt(inteiro, 10)
  if (!Number.isFinite(valor)) return null
  return { valor, ambiguo: true, nota: `"${texto}" tem separadores fora do padrão.` }
}

type TokenNumerico = {
  inicio: number
  fim: number
  texto: string
  numero: NumeroInterpretado
  multiplicador: number
  sufixo: string | null
  /** Valor já multiplicado pelo sufixo. */
  valor: number
  /** Precedido de "-" que não é faixa ("-2", e não "2-3"). */
  negativo: boolean
  antes: string
  depois: string
}

const SUFIXO_ESCALA = /^\s*(bilhoes|bilhao|bi|milhoes|milhao|milh|mil|mi|mm|k|m)(?![a-z])/
const UNIDADE_NAO_MONETARIA =
  /^\s*(%|por cento|meses|mes|dias|dia|semanas|semana|anos|ano|horas|hora|clientes|cliente|vendas|venda|pessoas|pessoa|funcionarios|funcionario|colaboradores|colaborador|propostas|proposta|contratos|contrato|vendedores|vendedor|vezes|x(?![a-z]))(?![a-z])/

function escala(sufixo: string | null) {
  switch (sufixo) {
    case "mil":
    case "k":
      return 1_000
    case "milhoes":
    case "milhao":
    case "milh":
    case "mi":
    case "mm":
    case "m":
      return 1_000_000
    case "bilhoes":
    case "bilhao":
    case "bi":
      return 1_000_000_000
    default:
      return 1
  }
}

/** Extrai tokens numéricos de um texto já passado por `semAcentos`. */
function extrairTokens(texto: string): TokenNumerico[] {
  const tokens: TokenNumerico[] = []
  const regex = /\d+(?:[.,]\d+)*/g
  let match: RegExpExecArray | null

  while ((match = regex.exec(texto))) {
    const inicio = match.index
    const fim = inicio + match[0].length
    // Ignora dígitos colados em letras antes (ex.: "Bitrix24", "w3").
    if (inicio > 0 && /[a-z]/.test(texto[inicio - 1])) continue

    const numero = interpretarNumeroBR(match[0])
    if (!numero) continue

    const depois = texto.slice(fim)
    const sufixoMatch = depois.match(SUFIXO_ESCALA)
    const sufixo = sufixoMatch ? sufixoMatch[1] : null
    const multiplicador = escala(sufixo)

    tokens.push({
      inicio,
      fim: sufixoMatch ? fim + sufixoMatch[0].length : fim,
      texto: match[0],
      numero,
      multiplicador,
      sufixo,
      valor: arredondar(numero.valor * multiplicador, 6),
      negativo: /(^|[^\da-z])-\s*$/.test(texto.slice(0, inicio)),
      antes: texto.slice(0, inicio),
      depois: sufixoMatch ? depois.slice(sufixoMatch[0].length) : depois,
    })
  }

  return tokens
}

function arredondar(valor: number, casas: number) {
  const fator = 10 ** casas
  return Math.round(valor * fator) / fator
}

function pareceAno(token: TokenNumerico) {
  return !token.sufixo && /^(19|20)\d{2}$/.test(token.texto) && /(em|de|ate|desde|ano|para|ate o fim de)\s*$/.test(token.antes)
}

function ehPercentual(token: TokenNumerico) {
  return /^\s*(%|por cento)/.test(token.depois)
}

function valoresDistintos(valores: number[]) {
  return valores.filter((valor, indice) => valores.findIndex((outro) => Math.abs(outro - valor) < 1e-9) === indice)
}

function formatarBRL(valor: number) {
  return valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
}

// ---------------------------------------------------------------------------
// Faturamento mensal (BRL)
// ---------------------------------------------------------------------------

type PeriodoNaoMensal = { rotulo: string; fatorMensal: number; regex: RegExp }

/**
 * Períodos explícitos diferentes de mensal. O valor nunca sai com confiança alta, mas o
 * candidato é a média mensal equivalente, para a tela de confirmação propor uma leitura.
 * "Diário" e "semanal" usam mês de 30 dias e 52/12 semanas por mês.
 */
const PERIODOS_NAO_MENSAIS: PeriodoNaoMensal[] = [
  // "anuais"/"semestrais" etc.: o plural troca o "l" por "is", então "anual\w*" não basta.
  { rotulo: "anual", fatorMensal: 1 / 12, regex: /(\/\s*ano\b|\b(?:ao|por|no|pro) ano\b|\banua(?:l|is|lmente)\b|\ba\.?a\.?(?![a-z]))/ },
  { rotulo: "semestral", fatorMensal: 1 / 6, regex: /(\/\s*semestre\b|\b(?:ao|por|no) semestre\b|\bsemestra(?:l|is|lmente)\b)/ },
  { rotulo: "trimestral", fatorMensal: 1 / 3, regex: /(\/\s*trimestre\b|\b(?:ao|por|no) trimestre\b|\btrimestra(?:l|is|lmente)\b)/ },
  { rotulo: "bimestral", fatorMensal: 1 / 2, regex: /(\/\s*bimestre\b|\b(?:ao|por|no) bimestre\b|\bbimestra(?:l|is|lmente)\b)/ },
  { rotulo: "semanal", fatorMensal: 52 / 12, regex: /(\/\s*semana\b|\b(?:por|na) semana\b|\bsemana(?:l|is)\b)/ },
  { rotulo: "diário", fatorMensal: 30, regex: /(\/\s*dia\b|\b(?:ao|por) dia\b|\bdiari[oa]s?\b)/ },
]

/** "ano" solto no texto, sem dizer que o valor é anual (ex.: "este ano", "ano passado"). */
const MENCAO_ANO = /\bano\b/

export function parseFaturamento(resposta: RespostaBruta, opcoes: { periodoIndefinido?: boolean } = {}): Campo<number> {
  const bruto = brutoDaResposta(resposta)
  if (respostaAusente(bruto)) return campoAusente(bruto)

  const texto = semAcentos(bruto)
  const tokens = extrairTokens(texto).filter((token) => {
    if (pareceAno(token)) return false
    // Sufixo de escala vence a checagem de unidade ("4milhoes" não é "4 m(eses)").
    if (token.sufixo) return true
    return !UNIDADE_NAO_MONETARIA.test(token.depois)
  })

  if (tokens.length === 0) {
    return campoAmbiguo(bruto, null, "Não foi possível identificar um valor monetário na resposta.")
  }

  const distintos = valoresDistintos(tokens.map((token) => token.valor))
  if (distintos.length > 1) {
    return campoAmbiguo(bruto, null, `A resposta contém mais de um valor (${distintos.map(formatarBRL).join(", ")}).`)
  }

  const token = tokens[0]
  const valor = arredondar(token.valor, 2)

  if (token.negativo) {
    return campoAmbiguo(bruto, null, `"-${token.texto}" é negativo; faturamento não pode ser negativo.`)
  }

  // Em reais, centavos têm 2 dígitos: "650,000" é quase certamente 650 mil, não R$ 650,00.
  if (!token.sufixo && /^\d{1,3},\d{3}$/.test(token.texto)) {
    const milhar = arredondar(parseInt(token.texto.replace(",", ""), 10), 2)
    return campoAmbiguo(bruto, milhar, `"${token.texto}" usa vírgula como separador de milhar; lido como ${formatarBRL(milhar)}.`)
  }

  const periodos = PERIODOS_NAO_MENSAIS.filter((periodo) => periodo.regex.test(texto))
  if (periodos.length > 1) {
    return campoAmbiguo(bruto, null, `A resposta cita mais de um período (${periodos.map((p) => p.rotulo).join(", ")}).`)
  }
  if (periodos.length === 1) {
    const [periodo] = periodos
    const mensal = arredondar(valor * periodo.fatorMensal, 2)
    return campoAmbiguo(
      bruto,
      mensal,
      `Valor informado como ${periodo.rotulo} (${formatarBRL(valor)}); candidato é a média mensal (${formatarBRL(mensal)}).`,
    )
  }
  if (MENCAO_ANO.test(texto)) {
    return campoAmbiguo(bruto, null, `A resposta menciona "ano" sem deixar claro se ${formatarBRL(valor)} é mensal ou anual.`)
  }

  if (token.numero.ambiguo) {
    return campoAmbiguo(bruto, valor, token.numero.nota ?? "Formato numérico ambíguo.")
  }

  if (token.sufixo === "m") {
    return campoAmbiguo(bruto, valor, `Sufixo "M" interpretado como milhão (${formatarBRL(valor)}).`)
  }

  if (valor === 0) {
    return campoAmbiguo(bruto, 0, "Faturamento informado como zero.")
  }

  // Regra de ouro: um valor abaixo de 1.000 (inclui todo inteiro entre 1 e 999)
  // nunca sai com confiança alta em campo de faturamento.
  if (valor < 1_000) {
    return campoAmbiguo(
      bruto,
      valor,
      `Valor sem unidade: "${token.texto}" pode significar ${formatarBRL(valor)}, ${formatarBRL(valor * 1_000)} ou outra escala.`,
    )
  }

  if (opcoes.periodoIndefinido) {
    return campoAmbiguo(bruto, valor, "A pergunta original não especifica se o faturamento é mensal ou anual.")
  }

  return campoAlta(bruto, valor)
}

// ---------------------------------------------------------------------------
// Contagens inteiras (clientes, colaboradores, vendedores)
// ---------------------------------------------------------------------------

const MARCADOR_LIMITE = /(?:^|[^a-z])(mais de|acima de|menos de|abaixo de|ate|no maximo|no minimo|pelo menos|quase|\+)\s*$/
const ZERO_POR_EXTENSO = new Set(["zero", "nenhum", "nenhuma", "ninguem", "nao temos", "nao possuimos", "nao tem"])

export function parseInteiro(resposta: RespostaBruta): Campo<number> {
  const bruto = brutoDaResposta(resposta)
  if (respostaAusente(bruto)) return campoAusente(bruto)

  const texto = semAcentos(bruto)
  if (ZERO_POR_EXTENSO.has(normalizarTexto(bruto))) return campoAlta(bruto, 0)

  const tokens = extrairTokens(texto).filter((token) => !pareceAno(token) && !ehPercentual(token))

  if (tokens.length === 0) {
    return campoAmbiguo(bruto, null, "Nenhum número identificado na resposta.")
  }

  const distintos = valoresDistintos(tokens.map((token) => token.valor))
  if (distintos.length > 1) {
    return campoAmbiguo(bruto, null, `A resposta contém mais de um número (${distintos.join(", ")}).`)
  }

  const token = tokens[0]
  return classificarContagem(bruto, token, texto)
}

function classificarContagem(bruto: string, token: TokenNumerico, texto: string): Campo<number> {
  if (token.negativo) {
    return campoAmbiguo(bruto, null, `"-${token.texto}" é negativo; uma contagem não pode ser negativa.`)
  }
  if (!Number.isInteger(token.valor)) {
    return campoAmbiguo(bruto, null, `"${token.texto}" não é um número inteiro.`)
  }
  if (token.numero.ambiguo) {
    return campoAmbiguo(bruto, token.valor, token.numero.nota ?? "Formato numérico ambíguo.")
  }
  if (MARCADOR_LIMITE.test(texto.slice(Math.max(0, token.inicio - 16), token.inicio))) {
    return campoAmbiguo(bruto, token.valor, "A resposta informa um limite, não um número exato.")
  }
  return campoAlta(bruto, token.valor)
}

// ---------------------------------------------------------------------------
// Vendas atuais x meta de vendas (mesma pergunta)
// ---------------------------------------------------------------------------

const PISTA_META =
  /\b(gostari\w*|queremos|queria\w*|quero|quer|meta|metas|objetivo\w*|pretend\w*|almej\w*|desej\w*|ideal|alcancar|chegar|planej\w*|esperamos|sonh\w*|ambicion\w*|aumentar|dobrar|seria)\b/g
const PISTA_ATUAL =
  /\b(hoje|atualmente|atual|fechamos|fecha|fechando|fazemos|vendemos|temos|conseguimos|realizamos|media|normalmente|geralmente|costumamos)\b/g
const SEPARADOR_ORACAO = /[,;!?\n]|\.(?!\d)|\s(?:mas|porem|e|so que|entretanto|contudo|enquanto)\s/g

type ClasseVenda = "atual" | "meta" | null

type ItemVenda = {
  inicio: number
  fim: number
  valor: number | null
  token: TokenNumerico | null
  faixa: boolean
  classe: ClasseVenda
}

function posicoes(regex: RegExp, texto: string) {
  const resultado: { inicio: number; fim: number }[] = []
  regex.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = regex.exec(texto))) {
    resultado.push({ inicio: match.index, fim: match.index + match[0].length })
    if (match[0].length === 0) regex.lastIndex += 1
  }
  return resultado
}

export function parseVendasEMeta(resposta: RespostaBruta): { vendas: Campo<number>; meta: Campo<number> } {
  const bruto = brutoDaResposta(resposta)
  if (respostaAusente(bruto)) return { vendas: campoAusente(bruto), meta: campoAusente(bruto) }

  // O verbo "é" vira "eh" antes de remover acentos, para não ser lido como o conectivo " e ".
  const texto = semAcentos(bruto.replace(/(^|[^A-Za-zÀ-ÿ])[éÉ](?=$|[^A-Za-zÀ-ÿ])/g, "$1eh"))
  const tokens = extrairTokens(texto).filter(
    (token) => !pareceAno(token) && !ehPercentual(token) && !/^\s*(meses|mes|dias|dia|semanas|semana|anos|ano)(?![a-z])/.test(token.depois),
  )

  // Faixas ("entre 2 e 3", "2 a 3", "2-3") viram um item só, sem valor.
  const itens: ItemVenda[] = []
  for (let i = 0; i < tokens.length; i += 1) {
    const atual = tokens[i]
    const proximo = tokens[i + 1]
    if (proximo) {
      const meio = texto.slice(atual.fim, proximo.inicio)
      const ehFaixa =
        /^\s*(a|ate|ou|-|–)\s*$/.test(meio) || (/^\s*e\s*$/.test(meio) && /entre\s*$/.test(texto.slice(0, atual.inicio)))
      if (ehFaixa) {
        itens.push({ inicio: atual.inicio, fim: proximo.fim, valor: null, token: null, faixa: true, classe: null })
        i += 1
        continue
      }
    }
    itens.push({ inicio: atual.inicio, fim: atual.fim, valor: atual.valor, token: atual, faixa: false, classe: null })
  }

  const dentroDeItem = (posicao: number) => itens.some((item) => posicao >= item.inicio && posicao < item.fim)
  const fronteiras = posicoes(SEPARADOR_ORACAO, texto).filter((sep) => !dentroDeItem(sep.inicio))
  const oracaoDe = (posicao: number) => fronteiras.filter((sep) => sep.inicio < posicao).length
  const pistasMeta = posicoes(PISTA_META, texto)
  const pistasAtual = posicoes(PISTA_ATUAL, texto)

  for (const item of itens) {
    const oracao = oracaoDe(item.inicio)
    const naOracao = (pista: { inicio: number }) => oracaoDe(pista.inicio) === oracao
    const metaAntes = pistasMeta.filter((pista) => naOracao(pista) && pista.inicio < item.inicio)
    const atualAntes = pistasAtual.filter((pista) => naOracao(pista) && pista.inicio < item.inicio)

    if (metaAntes.length > 0) item.classe = "meta"
    else if (atualAntes.length > 0) item.classe = "atual"
    else {
      const metaDepois = pistasMeta.filter((pista) => naOracao(pista) && pista.inicio >= item.fim)
      const atualDepois = pistasAtual.filter((pista) => naOracao(pista) && pista.inicio >= item.fim)
      const proximaMeta = metaDepois[0]?.inicio ?? Infinity
      const proximaAtual = atualDepois[0]?.inicio ?? Infinity
      if (proximaMeta < proximaAtual) item.classe = "meta"
      else if (proximaAtual < proximaMeta) item.classe = "atual"
    }
  }

  const atuais = itens.filter((item) => item.classe === "atual")
  const metas = itens.filter((item) => item.classe === "meta")
  const semClasse = itens.filter((item) => item.classe === null)

  if (atuais.length === 0 && metas.length === 0) {
    if (semClasse.length === 0) {
      return {
        vendas: campoAmbiguo(bruto, null, "Nenhum número de vendas identificado na resposta."),
        meta: pistasMeta.length > 0 ? campoAmbiguo(bruto, null, "Meta mencionada sem número.") : campoAusente(bruto, "A resposta não informa meta de vendas."),
      }
    }
    if (semClasse.length === 1) {
      return {
        vendas: campoAmbiguo(bruto, semClasse[0].valor, "A resposta não indica se o número é das vendas atuais ou da meta."),
        meta: campoAusente(bruto, "A resposta não informa meta de vendas."),
      }
    }
    if (semClasse.length === 2) {
      return {
        vendas: campoAmbiguo(bruto, semClasse[0].valor, "Ordem presumida: primeiro número como vendas atuais."),
        meta: campoAmbiguo(bruto, semClasse[1].valor, "Ordem presumida: segundo número como meta."),
      }
    }
    return {
      vendas: campoAmbiguo(bruto, null, "A resposta contém vários números sem indicar qual é o atual."),
      meta: campoAmbiguo(bruto, null, "A resposta contém vários números sem indicar qual é a meta."),
    }
  }

  const resolver = (grupo: ItemVenda[], rotulo: "vendas atuais" | "meta de vendas"): Campo<number> => {
    if (grupo.length > 1) return campoAmbiguo(bruto, null, `Mais de um número para ${rotulo}.`)
    const [item] = grupo
    if (item.faixa || !item.token) return campoAmbiguo(bruto, null, `A resposta informa uma faixa de valores para ${rotulo}.`)
    const campo = classificarContagem(bruto, item.token, texto)
    if (campo.confianca === "alta" && semClasse.length > 0) {
      return campoAmbiguo(bruto, campo.valor, "A resposta contém outros números sem contexto claro.")
    }
    return campo
  }

  // "2 mas o ideal seria pelo menos 4": o único número sem contexto antes da meta é
  // a leitura mais provável das vendas atuais. Fica como candidato, nunca como alta.
  const atualPresumido =
    atuais.length === 0 && metas.length > 0 && semClasse.length === 1 && !semClasse[0].faixa && semClasse[0].inicio < metas[0].inicio
      ? semClasse[0].valor
      : null
  const vendas =
    atuais.length > 0
      ? resolver(atuais, "vendas atuais")
      : atualPresumido !== null
        ? campoAmbiguo<number>(bruto, atualPresumido, "Número sem indicação de período antes da meta; presumido como vendas atuais.")
        : campoAmbiguo<number>(bruto, null, "A resposta não informa as vendas atuais.")
  const meta =
    metas.length > 0
      ? resolver(metas, "meta de vendas")
      : pistasMeta.length > 0
        ? campoAmbiguo<number>(bruto, null, "Meta mencionada sem número.")
        : campoAusente<number>(bruto, "A resposta não informa meta de vendas.")

  return { vendas, meta }
}

// ---------------------------------------------------------------------------
// Taxa de conversão (0..1)
// ---------------------------------------------------------------------------

function numeroSimples(texto: string) {
  const numero = interpretarNumeroBR(texto)
  return numero ? numero.valor : NaN
}

/** O respondente diz que está chutando ("não sei", "imagino", "acho que"). */
const MARCADOR_ESTIMATIVA = /\b(nao sei|imagino|acho que|acredit\w*|chut\w*|talvez|suponho|nao tenho certeza|nao medimos|nao temos controle)\b/

export function parseConversao(resposta: RespostaBruta): Campo<number> {
  const bruto = brutoDaResposta(resposta)
  if (respostaAusente(bruto)) return campoAusente(bruto)

  const texto = semAcentos(bruto)
  const taxas: number[] = []

  for (const match of texto.matchAll(/(\d+(?:[.,]\d+)?)\s*(%|por cento)/g)) {
    taxas.push(numeroSimples(match[1]) / 100)
  }

  const fracoes: [RegExp, (m: RegExpMatchArray) => [number, number]][] = [
    [/(\d+(?:,\d+)?)\s*(?:de|em|a)\s*cada\s*(\d+)/g, (m) => [numeroSimples(m[1]), numeroSimples(m[2])]],
    [/(?:de|em|a)\s*cada\s*(\d+)(?!\d)[^\d%]{1,60}?(\d+(?:,\d+)?)(?!\s*%|[\d,])/g, (m) => [numeroSimples(m[2]), numeroSimples(m[1])]],
    [/(\d+)\s*propostas?[^\d%]{0,60}?(\d+)\s*(?:vendas?|contratos?|clientes?|fecha\w*|viram|convert\w*)/g, (m) => [numeroSimples(m[2]), numeroSimples(m[1])]],
    [/(\d+)\s*(?:de|em)\s*(\d+)(?!\s*%|[.,]?\d)/g, (m) => [numeroSimples(m[1]), numeroSimples(m[2])]],
  ]
  for (const [regex, extrair] of fracoes) {
    for (const match of texto.matchAll(regex)) {
      const [numerador, denominador] = extrair(match)
      if (Number.isFinite(numerador) && Number.isFinite(denominador) && denominador > 0 && numerador <= denominador) {
        taxas.push(numerador / denominador)
      }
    }
  }

  const distintas = valoresDistintos(taxas.map((taxa) => arredondar(taxa, 6)))

  if (distintas.length > 1) {
    return campoAmbiguo(bruto, null, `A resposta contém mais de uma taxa (${distintas.map((t) => `${arredondar(t * 100, 2)}%`).join(", ")}).`)
  }

  if (distintas.length === 1) {
    const [taxa] = distintas
    if (taxa < 0 || taxa > 1) return campoAmbiguo(bruto, taxa, "Taxa de conversão fora da faixa de 0% a 100%.")
    if (MARCADOR_ESTIMATIVA.test(texto)) {
      return campoAmbiguo(bruto, taxa, "A própria resposta diz que a taxa é um palpite, não um número medido.")
    }
    return campoAlta(bruto, taxa)
  }

  const tokens = extrairTokens(texto).filter((token) => !pareceAno(token))
  if (tokens.length === 1 && !tokens[0].sufixo) {
    const valor = tokens[0].valor
    if (valor >= 0 && valor <= 10) {
      return campoAmbiguo(bruto, arredondar(valor / 10, 6), `Número sem "%"; lido como ${valor} de cada 10 propostas.`)
    }
    if (valor > 10 && valor <= 100) {
      return campoAmbiguo(bruto, arredondar(valor / 100, 6), `Número sem "%"; lido como ${valor}%.`)
    }
  }

  return campoAmbiguo(bruto, null, "Não foi possível identificar a taxa de conversão.")
}

// ---------------------------------------------------------------------------
// Ciclo de vendas (dias)
// ---------------------------------------------------------------------------

const NUMEROS_POR_EXTENSO: Record<string, number> = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, quinze: 15, trinta: 30,
}
const DIAS_POR_UNIDADE: [RegExp, number][] = [
  [/^dias?$|^d$/, 1],
  [/^semanas?$/, 7],
  [/^mes$|^meses$/, 30],
  [/^anos?$/, 365],
  [/^horas?$|^h$/, 1 / 24],
  [/^minutos?$|^min$/, 1 / 1440],
]
const MARCADOR_CICLO_AMBIGUO = /\b(volume|periodo|varia\w*|depende\w*|sazonal\w*|pico|epoca|temporada)\b/
const PISTA_CICLO = /\b(demora\w*|leva|levam|levamos|dura|ciclo|fechamento|fechar|assinatura|primeiro contato|em media|media|geralmente|normalmente|aproximadamente|cerca|em torno|costuma)\b/

function diasPorUnidade(unidade: string) {
  for (const [regex, dias] of DIAS_POR_UNIDADE) if (regex.test(unidade)) return dias
  return null
}

function numeroOuExtenso(texto: string) {
  return texto in NUMEROS_POR_EXTENSO ? NUMEROS_POR_EXTENSO[texto] : numeroSimples(texto)
}

export function parseCicloDias(resposta: RespostaBruta): Campo<number> {
  const bruto = brutoDaResposta(resposta)
  if (respostaAusente(bruto)) return campoAusente(bruto)

  const texto = semAcentos(bruto)
  const quantidade = "(\\d+(?:,\\d+)?|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|quinze|trinta)"
  const unidade = "(dias|dia|d|semanas|semana|meses|mes|anos|ano|horas|hora|h|minutos|minuto|min)(?![a-z])"

  if (new RegExp(`${quantidade}\\s*(?:a|ate|-|–|ou|e)\\s*${quantidade}\\s*${unidade}`).test(texto)) {
    return campoAmbiguo(bruto, null, "A resposta informa uma faixa de duração, não um ciclo médio.")
  }

  const duracoes: number[] = []
  for (const match of texto.matchAll(new RegExp(`(?:^|[^a-z0-9])${quantidade}\\s*${unidade}`, "g"))) {
    const valor = numeroOuExtenso(match[1])
    const dias = diasPorUnidade(match[2])
    if (Number.isFinite(valor) && dias) duracoes.push(arredondar(valor * dias, 2))
  }

  const distintas = valoresDistintos(duracoes)
  if (distintas.length > 1) {
    return campoAmbiguo(bruto, null, `A resposta contém mais de uma duração (${distintas.join(", ")} dias).`)
  }

  if (distintas.length === 0) {
    const tokens = extrairTokens(texto).filter((token) => !pareceAno(token) && !ehPercentual(token))
    if (tokens.length === 1) {
      return campoAmbiguo(bruto, tokens[0].valor, "Número sem unidade; presumido em dias.")
    }
    return campoAmbiguo(bruto, null, "Nenhuma duração identificada na resposta.")
  }

  const [dias] = distintas
  if (dias < 1) {
    return campoAmbiguo(bruto, dias, "Ciclo informado em horas ou minutos: a venda fecha no mesmo dia.")
  }
  if (MARCADOR_CICLO_AMBIGUO.test(texto)) {
    return campoAmbiguo(bruto, dias, "A resposta não descreve claramente o tempo do ciclo de vendas.")
  }
  if (!PISTA_CICLO.test(texto) && contarPalavras(bruto) > 4) {
    return campoAmbiguo(bruto, dias, "A duração citada não está associada claramente ao ciclo de vendas.")
  }
  return campoAlta(bruto, dias)
}

// ---------------------------------------------------------------------------
// Meta de crescimento
// ---------------------------------------------------------------------------

export function parseMetaCrescimento(resposta: RespostaBruta, anoVigente: number): Campo<MetaCrescimentoApc> {
  const bruto = brutoDaResposta(resposta)
  if (respostaAusente(bruto)) return campoAusente(bruto)

  const texto = semAcentos(bruto)
  const percentuais = valoresDistintos(
    Array.from(texto.matchAll(/(\d+(?:[.,]\d+)?)\s*(%|por cento)/g), (match) => numeroSimples(match[1])),
  )

  const anos: number[] = Array.from(texto.matchAll(/(?:^|[^\d])(20\d{2})(?!\d)/g), (match) => parseInt(match[1], 10))
  if (/\b(este|neste|esse|nesse|deste|desse)\s+ano\b/.test(texto)) anos.push(anoVigente)
  if (/\b(proximo ano|ano que vem)\b/.test(texto)) anos.push(anoVigente + 1)
  const anosDistintos = valoresDistintos(anos)

  if (percentuais.length > 1) {
    return campoAmbiguo(bruto, null, `A resposta contém mais de uma meta percentual (${percentuais.map((p) => `${p}%`).join(", ")}).`)
  }

  if (percentuais.length === 1) {
    const [pct] = percentuais
    if (anosDistintos.length === 1) return campoAlta(bruto, { pct, anoRef: anosDistintos[0] })
    if (anosDistintos.length === 0) {
      return campoAmbiguo(bruto, { pct, anoRef: anoVigente }, "Ano de referência não informado; presumido o ano vigente.")
    }
    return campoAmbiguo(bruto, { pct, anoRef: anos[0] }, `A resposta cita mais de um ano (${anosDistintos.join(", ")}).`)
  }

  const multiplicador = /\btriplic\w*\b/.test(texto) ? 200 : /\b(dobr\w*|duplic\w*)\b/.test(texto) ? 100 : null
  if (multiplicador !== null) {
    return campoAmbiguo(
      bruto,
      { pct: multiplicador, anoRef: anosDistintos.length === 1 ? anosDistintos[0] : anoVigente },
      "Meta expressa em palavras, sem percentual explícito.",
    )
  }

  return campoAmbiguo(bruto, null, "Nenhum percentual de crescimento identificado.")
}

// ---------------------------------------------------------------------------
// Canais de aquisição
// ---------------------------------------------------------------------------

export function parseCanais(resposta: RespostaBruta): Campo<string[]> {
  const bruto = brutoDaResposta(resposta)

  if (Array.isArray(resposta)) {
    const itens = resposta.map((item) => String(item).trim()).filter(Boolean)
    return itens.length > 0 ? campoAlta(bruto, itens) : campoAusente(bruto)
  }

  if (respostaAusente(bruto)) return campoAusente(bruto)

  // Vírgula entre dígitos é decimal ("28,5%"), não separador de canais.
  const itens = bruto
    .split(/[;\n]|,(?!\d)|(?<!\d),|\s+e\s+/)
    .map((item) => item.trim())
    .filter(Boolean)
  return campoAmbiguo(bruto, itens, "Resposta em texto livre; os canais não foram selecionados entre as opções do formulário.")
}

// ---------------------------------------------------------------------------
// CRM
// ---------------------------------------------------------------------------

const PALAVRAS_DESCRITIVAS = new Set([
  "o", "a", "os", "as", "de", "do", "da", "dos", "das", "um", "uma", "uns", "umas", "nosso", "nossa", "nossos", "nossas",
  "que", "com", "para", "pra", "por", "em", "no", "na", "nos", "e", "ou", "mas", "se", "eu", "ele", "ela", "isso", "esse",
  "essa", "este", "esta", "proprio", "propria", "interno", "interna", "planilha", "planilhas", "excel", "caderno", "papel",
  "modelo", "sistema", "ainda", "nao", "sim", "ja", "so", "apenas", "tambem", "whatsapp",
])
const NEGATIVA_CRM = /\b(nao|nenhum|nenhuma|planilha\w*|excel|caderno\w*|papel|whatsapp|agenda)\b/

export function pareceNomeDeProduto(texto: string) {
  const limpo = texto.trim()
  if (!limpo || limpo.length > 40) return false
  const palavras = normalizarTexto(limpo).split(" ").filter(Boolean)
  if (palavras.length === 0 || palavras.length > 4) return false
  return palavras.every((palavra) => !PALAVRAS_DESCRITIVAS.has(palavra) && !/(amos|emos|imos|ando|endo|indo)$/.test(palavra))
}

export function parseCrm(respostaUsa: RespostaBruta, respostaNome: RespostaBruta): Campo<CrmApc> {
  const usaBruto = brutoDaResposta(respostaUsa)
  const nomeBruto = brutoDaResposta(respostaNome)
  const usaPresente = !respostaAusente(usaBruto)
  const nomePresente = !respostaAusente(nomeBruto)
  const bruto = [usaBruto, nomeBruto].map((parte) => parte.trim()).filter(Boolean).join(" / ")

  if (!usaPresente && !nomePresente) return campoAusente(bruto)

  const usaNormalizado = normalizarTexto(usaBruto)
  const usaExplicito = /^sim\b/.test(usaNormalizado) ? true : /^nao\b/.test(usaNormalizado) ? false : null

  if (usaExplicito === false) return campoAlta(bruto, { usa: false, nome: null })

  if (usaExplicito === true) {
    if (!nomePresente) return campoAlta(bruto, { usa: true, nome: null }, "Nome do CRM não informado.")
    if (pareceNomeDeProduto(nomeBruto)) return campoAlta(bruto, { usa: true, nome: nomeBruto.trim() })
    return campoAmbiguo(bruto, { usa: true, nome: null }, "A resposta sobre o CRM não identifica um produto.")
  }

  // Sem "Sim"/"Não" explícito: interpreta o texto livre disponível.
  const descricao = usaPresente ? usaBruto : nomeBruto
  if (pareceNomeDeProduto(descricao)) return campoAlta(bruto, { usa: true, nome: descricao.trim() })
  const usa = !NEGATIVA_CRM.test(semAcentos(descricao))
  return campoAmbiguo(
    bruto,
    { usa, nome: null },
    usa ? "A resposta sugere uso de CRM, mas não identifica um produto." : "A resposta sugere que não há CRM, sem dizer isso explicitamente.",
  )
}

// ---------------------------------------------------------------------------
// Campos dissertativos
// ---------------------------------------------------------------------------

export const MINIMO_PALAVRAS_DISSERTATIVO = 3

/** Respostas que dizem explicitamente "não existe" (ex.: "Não tem" para comissão). */
const NEGATIVAS_EXPLICITAS = new Set([
  "nao", "nao tem", "nao temos", "nao ha", "nao existe", "nao possui", "nao possuo", "nao possuimos",
  "nenhum", "nenhuma", "nada", "0", "ainda nao", "nao fazemos", "nao usamos",
])

/**
 * `aceitaNegativa`: para campos em que "não existe" é uma resposta completa
 * (remuneração variável, treinamento, estrutura da equipe), uma negativa explícita
 * curta sai com confiança alta em vez de "curta demais".
 */
export function parseDissertativo(resposta: RespostaBruta, opcoes: { aceitaNegativa?: boolean } = {}): Campo<string> {
  const bruto = brutoDaResposta(resposta)

  if (Array.isArray(resposta)) {
    // Opções de múltipla escolha: texto definido pelo próprio formulário.
    return bruto ? campoAlta(bruto, bruto) : campoAusente(bruto)
  }

  if (respostaAusente(bruto)) return campoAusente(bruto)

  const texto = bruto.trim()
  if (opcoes.aceitaNegativa && NEGATIVAS_EXPLICITAS.has(normalizarTexto(texto))) {
    return campoAlta(bruto, texto, "Resposta negativa explícita: não existe na empresa.")
  }
  if (contarPalavras(texto) < MINIMO_PALAVRAS_DISSERTATIVO) {
    return campoAmbiguo(bruto, texto, `Resposta curta demais (menos de ${MINIMO_PALAVRAS_DISSERTATIVO} palavras) para servir de base à análise.`)
  }
  return campoAlta(bruto, texto)
}
