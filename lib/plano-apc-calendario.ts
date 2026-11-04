// Entrega 5: cronograma, responsabilidades e prioridades do Plano de Ação.
// O LLM entrega só os atributos de cada ação num bloco <!--ACOES_APC {json} ACOES_APC-->;
// o código valida, remove o bloco e monta as tabelas. O LLM nunca escreve nome de mês.

export const TIPOS_ACAO_APC = ["Processo", "Tecnologia", "Treinamento", "Prospecção", "Gestão"] as const
export type TipoAcaoApc = (typeof TIPOS_ACAO_APC)[number]

export type AcaoApc = {
  acao: number
  tipo: TipoAcaoApc
  prioridade: 1 | 2 | 3 | 4
  etapaInicio: number
  duracaoEtapas: number
  responsavel: string
}

export const TOTAL_ACOES_APC = 6
export const TOTAL_ETAPAS_APC = 5

export const LEGENDA_PRIORIDADES_APC: Record<AcaoApc["prioridade"], { nome: string; orientacao: string }> = {
  1: { nome: "Melhoria contínua", orientacao: "Não prioritário, executar quando houver folga." },
  2: { nome: "De atenção", orientacao: "Prioridade básica, iniciar acompanhamento e medição." },
  3: { nome: "Crítica", orientacao: "Prioridade preferencial, afeta conversão ou receita no curto prazo." },
  4: { nome: "Não tolerável", orientacao: "Prioridade máxima, ação imediata." },
}

// ---------------------------------------------------------------------------
// Bloco ACOES_APC
// ---------------------------------------------------------------------------

const REGEX_BLOCO = /<!--\s*ACOES_APC\s*([\s\S]*?)\s*ACOES_APC\s*-->/

export class AcoesApcInvalidasError extends Error {}

function inteiroEntre(valor: unknown, minimo: number, maximo: number) {
  return typeof valor === "number" && Number.isInteger(valor) && valor >= minimo && valor <= maximo
}

/** Valida a lista de ações. Etapa final além da 5 é cortada (o cronograma tem 5 colunas). */
export function validarAcoesApc(dados: unknown): AcaoApc[] {
  const lista = Array.isArray(dados) ? dados : (dados as { acoes?: unknown } | null)?.acoes
  if (!Array.isArray(lista)) throw new AcoesApcInvalidasError("O bloco de ações não contém uma lista.")
  if (lista.length !== TOTAL_ACOES_APC) throw new AcoesApcInvalidasError(`O bloco tem ${lista.length} ações; são exigidas ${TOTAL_ACOES_APC}.`)

  const acoes = lista.map((item, indice): AcaoApc => {
    const a = item as Record<string, unknown>
    const onde = `Ação ${indice + 1}`
    if (!inteiroEntre(a.acao, 1, TOTAL_ACOES_APC)) throw new AcoesApcInvalidasError(`${onde}: "acao" deve ser de 1 a ${TOTAL_ACOES_APC}.`)
    if (!TIPOS_ACAO_APC.includes(a.tipo as TipoAcaoApc)) throw new AcoesApcInvalidasError(`${onde}: tipo inválido.`)
    if (!inteiroEntre(a.prioridade, 1, 4)) throw new AcoesApcInvalidasError(`${onde}: prioridade deve ser de 1 a 4.`)
    if (!inteiroEntre(a.etapaInicio, 1, TOTAL_ETAPAS_APC)) throw new AcoesApcInvalidasError(`${onde}: etapaInicio deve ser de 1 a ${TOTAL_ETAPAS_APC}.`)
    if (!inteiroEntre(a.duracaoEtapas, 1, TOTAL_ETAPAS_APC)) throw new AcoesApcInvalidasError(`${onde}: duracaoEtapas deve ser de 1 a ${TOTAL_ETAPAS_APC}.`)
    if (typeof a.responsavel !== "string" || !a.responsavel.trim()) throw new AcoesApcInvalidasError(`${onde}: responsável vazio.`)
    const etapaInicio = a.etapaInicio as number
    return {
      acao: a.acao as number,
      tipo: a.tipo as TipoAcaoApc,
      prioridade: a.prioridade as AcaoApc["prioridade"],
      etapaInicio,
      duracaoEtapas: Math.min(a.duracaoEtapas as number, TOTAL_ETAPAS_APC - etapaInicio + 1),
      responsavel: (a.responsavel as string).trim().replace(/\|/g, "/"),
    }
  })

  const numeros = new Set(acoes.map((a) => a.acao))
  if (numeros.size !== TOTAL_ACOES_APC) throw new AcoesApcInvalidasError("O bloco repete ou omite ações (esperado 1 a 6).")
  return acoes.sort((a, b) => a.acao - b.acao)
}

/** Separa o bloco do markdown. O bloco sempre sai do texto, válido ou não. */
export function extrairBlocoAcoes(markdown: string): { texto: string; acoes: AcaoApc[] | null; erro: string | null } {
  const match = markdown.match(REGEX_BLOCO)
  const texto = markdown.replace(new RegExp(REGEX_BLOCO.source, "g"), "").replace(/\n{3,}/g, "\n\n").trim()
  if (!match) return { texto, acoes: null, erro: "Bloco ACOES_APC ausente." }
  try {
    return { texto, acoes: validarAcoesApc(JSON.parse(match[1])), erro: null }
  } catch (erro) {
    return { texto, acoes: null, erro: erro instanceof SyntaxError ? "Bloco ACOES_APC com JSON inválido." : (erro as Error).message }
  }
}

/** Seções 7.1 a 7.6 do texto, para a chamada curta de recuperação. */
export function secoesDoPlanoDeAcao(markdown: string): string {
  const inicio = markdown.search(/^###\s+7\.1\b/m)
  if (inicio < 0) return ""
  const resto = markdown.slice(inicio)
  const fim = resto.search(/^##\s+(?!#)/m)
  return (fim < 0 ? resto : resto.slice(0, fim)).trim()
}

/** Títulos "### 7.N. Nome" escritos no texto. */
export function titulosDasAcoes(markdown: string): Map<number, string> {
  const titulos = new Map<number, string>()
  for (const match of markdown.matchAll(/^###\s+7\.([1-6])\.?\s+(.+)$/gm)) titulos.set(Number(match[1]), match[2].trim().replace(/\|/g, "/"))
  return titulos
}

// ---------------------------------------------------------------------------
// Chamada curta de recuperação (json_schema)
// ---------------------------------------------------------------------------

export const NOME_SCHEMA_ACOES = "acoes_plano_apc"

export function schemaAcoesApc() {
  return {
    type: "object",
    additionalProperties: false,
    required: ["acoes"],
    properties: {
      acoes: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["acao", "tipo", "prioridade", "etapaInicio", "duracaoEtapas", "responsavel"],
          properties: {
            acao: { type: "integer", enum: [1, 2, 3, 4, 5, 6] },
            tipo: { type: "string", enum: [...TIPOS_ACAO_APC] },
            prioridade: { type: "integer", enum: [1, 2, 3, 4] },
            etapaInicio: { type: "integer", enum: [1, 2, 3, 4, 5] },
            duracaoEtapas: { type: "integer", enum: [1, 2, 3, 4, 5] },
            responsavel: { type: "string" },
          },
        },
      },
    },
  }
}

export const INSTRUCOES_ACOES_APC = `Para cada uma das 6 ações do Plano de Ação, defina:
- acao: o número N da ação 7.N (1 a 6).
- tipo: um de ${TIPOS_ACAO_APC.join(", ")}.
- prioridade: 4 = Não tolerável (ação imediata), 3 = Crítica (afeta conversão ou receita no curto prazo), 2 = De atenção (iniciar acompanhamento e medição), 1 = Melhoria contínua (executar quando houver folga).
- etapaInicio: em qual das 5 etapas mensais do plano a ação começa (1 a 5).
- duracaoEtapas: quantas etapas mensais a ação dura (1 a 5).
- responsavel: o papel ou a pessoa responsável, como escrito em "Responsável Interno".`

export function montarPedidoAcoes(secoes: string) {
  return {
    system: `Você classifica as ações de um Plano de Ação comercial. Use somente o texto fornecido.\n\n${INSTRUCOES_ACOES_APC}`,
    user: secoes,
    schemaName: NOME_SCHEMA_ACOES,
    schema: schemaAcoesApc(),
    maxTokens: 1_000,
  }
}

// ---------------------------------------------------------------------------
// Tabelas (markdown montado pelo código)
// ---------------------------------------------------------------------------

const MESES_CURTOS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"]

/** Rótulos das 5 etapas: meses corridos a partir do mês vigente (America/Sao_Paulo). */
export function rotulosEtapas(anoVigente: number, mesVigente: number): string[] {
  return Array.from({ length: TOTAL_ETAPAS_APC }, (_, i) => {
    const indice = mesVigente - 1 + i
    return `${MESES_CURTOS[indice % 12]} ${anoVigente + Math.floor(indice / 12)}`
  })
}

function tabela(cabecalho: string[], linhas: string[][]) {
  return [`| ${cabecalho.join(" | ")} |`, `|${cabecalho.map(() => "---").join("|")}|`, ...linhas.map((linha) => `| ${linha.join(" | ")} |`)].join("\n")
}

export function montarSecaoExecucao(acoes: readonly AcaoApc[], contexto: { titulos: Map<number, string>; anoVigente: number; mesVigente: number }): string {
  const nome = (a: AcaoApc) => `7.${a.acao}. ${contexto.titulos.get(a.acao) ?? `Ação ${a.acao}`}`
  const etapas = rotulosEtapas(contexto.anoVigente, contexto.mesVigente)
  const ordenadas = [...acoes].sort((a, b) => a.acao - b.acao)
  const imediatas = ordenadas.filter((a) => a.prioridade === 4)
  const porPrioridade = [...acoes].sort((a, b) => b.prioridade - a.prioridade || a.acao - b.acao)

  const partes = [
    "## 8. Metas e Prioridades de Controle",
    "### 8.1. Ações Imediatas",
    imediatas.length > 0
      ? tabela(["Ação", "Tipo", "Responsável", "Início"], imediatas.map((a) => [nome(a), a.tipo, a.responsavel, etapas[a.etapaInicio - 1]]))
      : "Nenhuma ação foi classificada com prioridade 4 (Não tolerável).",
    "### 8.2. Cronograma de Ações",
    tabela(
      ["Ação", ...etapas],
      ordenadas.map((a) => [nome(a), ...etapas.map((_, i) => (i + 1 >= a.etapaInicio && i + 1 < a.etapaInicio + a.duracaoEtapas ? "X" : ""))]),
    ),
    "### 8.3. Responsabilidades",
    tabela(["Ação", "Responsável", "Tipo"], ordenadas.map((a) => [nome(a), a.responsavel, a.tipo])),
    "### 8.4. Prioridades",
    tabela(["Prioridade", "Ação", "Tipo", "Responsável"], porPrioridade.map((a) => [`${a.prioridade} — ${LEGENDA_PRIORIDADES_APC[a.prioridade].nome}`, nome(a), a.tipo, a.responsavel])),
    "### Legenda de Prioridade",
    tabela(
      ["Nível", "Classificação", "Orientação"],
      ([1, 2, 3, 4] as const).map((nivel) => [String(nivel), LEGENDA_PRIORIDADES_APC[nivel].nome, LEGENDA_PRIORIDADES_APC[nivel].orientacao]),
    ),
  ]
  return partes.join("\n\n")
}
