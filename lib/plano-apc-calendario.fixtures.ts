// Dados de exemplo compartilhados pelos testes da Entrega 5.
import type { AcaoApc } from "./plano-apc-calendario"

export const ACOES_EXEMPLO: AcaoApc[] = [
  { acao: 1, tipo: "Processo", prioridade: 4, etapaInicio: 1, duracaoEtapas: 2, responsavel: "Diretor comercial" },
  { acao: 2, tipo: "Tecnologia", prioridade: 3, etapaInicio: 1, duracaoEtapas: 3, responsavel: "Gestor de vendas" },
  { acao: 3, tipo: "Prospecção", prioridade: 4, etapaInicio: 2, duracaoEtapas: 3, responsavel: "SDR" },
  { acao: 4, tipo: "Treinamento", prioridade: 2, etapaInicio: 3, duracaoEtapas: 2, responsavel: "Diretor comercial" },
  { acao: 5, tipo: "Gestão", prioridade: 1, etapaInicio: 4, duracaoEtapas: 2, responsavel: "Sócios" },
  { acao: 6, tipo: "Processo", prioridade: 3, etapaInicio: 5, duracaoEtapas: 1, responsavel: "Gestor de vendas" },
]

export function textoComAcoes(bloco: string | null = `<!--ACOES_APC ${JSON.stringify({ acoes: ACOES_EXEMPLO })} ACOES_APC-->`) {
  const acoes = [1, 2, 3, 4, 5, 6].map((n) => `### 7.${n}. Ação número ${n}\n\n**O QUE É: executar a ação ${n}.**\n\n**Responsável Interno:** Diretor comercial`).join("\n\n")
  return `# Diagnóstico Comercial — Teste\n\n## 1. Sumário Executivo\n\nTexto.\n\n## 7. Plano de Ação\n\nIntrodução.\n\n${acoes}${bloco ? `\n\n${bloco}` : ""}`
}
