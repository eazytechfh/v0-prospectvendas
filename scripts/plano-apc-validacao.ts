// Validação final do Plano APC (Entregas 2 a 6) sobre briefings reais, SEM gravar no banco:
// lê o briefing (GET), monta e avalia a ficha, gera com a OpenAI pelo pipeline real
// (prompt + guarda + regeneração + seção 8 + índice), renderiza o PDF num arquivo local e
// responde: faturamento no texto, anos, o que a guarda barrou e como o PDF termina.
//
// Uso:
//   npx tsx scripts/plano-apc-validacao.ts [--empresas=artevah,blumen] [--saida=<pasta>]
//                                          [--faturamento-artevah=120000]
// Nada bloqueia: o faturamento ambíguo da Àrtevah ("120,00") vai para o relatório sem cifra.
// --faturamento-artevah=VALOR simula um valor confirmado por uma pessoa; o script nunca escolhe
// esse número sozinho.

import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs"
import { loadEnvFile } from "node:process"
import { resolve } from "node:path"
import type { FormSubmission } from "../lib/form-submissions"
import { generateStructuredWithOpenAI, generateWithOpenAI } from "../lib/openai"
import { formularioLegado } from "../lib/plano-apc-catalog"
import { aplicarEdicaoFicha } from "../lib/plano-apc-confirmacao"
import { montarFichaApc, type FichaApcEnvelope } from "../lib/plano-apc-extract"
import { gerarPlanoComGuarda, type GerarTexto } from "../lib/plano-apc-geracao"
import { verificarPlanoApc } from "../lib/plano-apc-guard"
import { fichaParaRedacao } from "../lib/plano-apc-metrics"
import { renderPlanoApcPdf } from "../lib/plano-apc-pdf"
import { TERMOS_PROIBIDOS_PLANO_APC, anosPermitidosPlano } from "../lib/plano-apc-prompt"
import { normalizarTexto } from "../lib/plano-apc-parsers"
import { isPlanoApcFormType } from "../lib/plano-apc-types"

function argumento(nome: string, padrao: string) {
  const prefixo = `--${nome}=`
  return process.argv.find((arg) => arg.startsWith(prefixo))?.slice(prefixo.length) ?? padrao
}

const envLocal = resolve(process.cwd(), ".env.local")
if (existsSync(envLocal) && statSync(envLocal).size > 0) loadEnvFile(envLocal)

const EMPRESAS = argumento("empresas", "artevah,blumen").split(",").map((e) => e.trim()).filter(Boolean)
const SAIDA = resolve(argumento("saida", "validacao-plano-apc"))
const FATURAMENTO_ARTEVAH = argumento("faturamento-artevah", "")

async function lerBriefings(): Promise<FormSubmission[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "")
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !chave) throw new Error("Supabase não configurado em .env.local.")
  const query = new URLSearchParams({ select: "id,form_type,company_name,answers,created_at", form_type: "in.(apc_servicos,apc_contabilidade)" })
  const resposta = await fetch(`${url}/rest/v1/form_submissions?${query}`, { headers: { apikey: chave, Authorization: `Bearer ${chave}` } })
  if (!resposta.ok) throw new Error(`Supabase respondeu ${resposta.status}.`)
  return (await resposta.json()) as FormSubmission[]
}

/** Responde às quatro perguntas da validação sobre o markdown final. */
function relatorio(markdown: string) {
  const reais = [...new Set(markdown.match(/R\$\s?\d[\d.]*(?:,\d+)?/g) ?? [])]
  const anos = [...new Set(markdown.match(/(?<![\d.,])\b20\d{2}\b(?![.,]\d)/g) ?? [])].sort()
  const normalizado = normalizarTexto(markdown)
  const termos = TERMOS_PROIBIDOS_PLANO_APC.filter((t) => normalizado.includes(normalizarTexto(t)))
  const investimento = /\b(investimento|mensalidade|or[cç]amento|verba)\b[^.\n]{0,40}R\$/i.test(markdown)
  const fim = markdown.slice(markdown.indexOf("## 8."))
  const ordem = ["### 8.1.", "### 8.2.", "### 8.3.", "### 8.4.", "### Legenda"].every((t, i, l) => i === 0 || fim.indexOf(t) > fim.indexOf(l[i - 1]))
  const cronograma = fim.match(/\| Ação \| ([A-Z][a-z]{2} \d{4})/)?.[1] ?? null
  const ultimaSecao = [...markdown.matchAll(/^#{2,3} (.+)$/gm)].pop()?.[1]
  return { reais, anos, termos, investimento, ordem, cronograma, ultimaSecao }
}

async function main() {
  mkdirSync(SAIDA, { recursive: true })
  const agora = new Date()
  const todos = await lerBriefings()

  for (const alvo of EMPRESAS) {
    const submission = todos.filter((s) => normalizarTexto(s.company_name ?? "").includes(alvo)).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
    console.log(`\n================ ${alvo.toUpperCase()} ================`)
    if (!submission || !isPlanoApcFormType(submission.form_type)) {
      console.log("Briefing não encontrado.")
      continue
    }
    console.log(`${submission.company_name} (${submission.id})`)

    let ficha = montarFichaApc({ formType: submission.form_type, companyName: submission.company_name, answers: submission.answers, origensLLM: [], agora })
    if (alvo === "artevah" && FATURAMENTO_ARTEVAH) {
      ficha = aplicarEdicaoFicha(ficha, "faturamentoMensal", Number(FATURAMENTO_ARTEVAH)).ficha
      console.log(`Faturamento confirmado por parâmetro: ${FATURAMENTO_ARTEVAH}`)
    }
    const contexto = { formType: submission.form_type, legado: formularioLegado(submission.form_type, submission.answers) }
    // Como na rota: nada bloqueia; ambíguo e inconsistente vão sem cifra.
    const redacao = fichaParaRedacao(ficha, contexto)
    ficha = redacao.ficha
    const avaliacao = redacao.avaliacao
    console.log(`Anos permitidos: ${anosPermitidosPlano(ficha, submission.answers).join(", ")}`)
    for (const alerta of redacao.avaliacaoOriginal.alertas) console.log(`  alerta${alerta.bloqueante ? " (seria bloqueante)" : ""}: ${alerta.mensagem}`)
    const semCifra = ["faturamentoMensal", "vendasMes", "conversao", "clientesAtivos"].filter((c) => ficha[c as "faturamentoMensal"].confianca !== "alta")
    console.log(`Sem cifra no relatório (críticos): ${semCifra.join(", ") || "nenhum"}${redacao.rebaixados.length ? ` | rebaixados por inconsistência: ${redacao.rebaixados.join(", ")}` : ""}`)

    const envelope: FichaApcEnvelope = { versao: 1, sourceHash: "0".repeat(64), extraidoEm: agora.toISOString(), ficha, confirmacao: null }
    const tentativas: string[] = []
    const gerar: GerarTexto = async (pedido) => {
      const resposta = await generateWithOpenAI(pedido)
      tentativas.push(resposta.text)
      return resposta
    }

    const inicio = performance.now()
    let resultado
    try {
      resultado = await gerarPlanoComGuarda({ submission, envelope, avaliacao, agora, gerar, extrairAcoes: (p) => generateStructuredWithOpenAI(p) })
    } catch (erro) {
      console.log(`NÃO GERADO: ${(erro as Error).message}`)
      continue
    }
    const segundos = ((performance.now() - inicio) / 1000).toFixed(1)
    tentativas.forEach((texto, i) => writeFileSync(resolve(SAIDA, `${alvo}-tentativa-${i + 1}.md`), texto))

    // O que a guarda barrou na 1ª tentativa (ferramenta, investimento etc.).
    const primeira = verificarPlanoApc(tentativas[0].replace(/<!--\s*ACOES_APC[\s\S]*?ACOES_APC\s*-->/g, ""), {
      ficha, avaliacao, anosPermitidos: anosPermitidosPlano(ficha, submission.answers),
    })
    console.log(`Tentativas: ${tentativas.length} | tokens: ${resultado.tokensUsed} | ${segundos}s`)
    console.log(`Barrado pela guarda na 1ª tentativa: ${primeira.violacoes.map((v) => v.mensagem).join(" | ") || "nada"}`)

    if (!resultado.ok) {
      console.log("NÃO PUBLICADO: reprovado pela guarda duas vezes.")
      for (const v of resultado.violacoes) console.log(`  - ${v.mensagem}`)
      continue
    }

    writeFileSync(resolve(SAIDA, `${alvo}.md`), resultado.markdown)
    writeFileSync(resolve(SAIDA, `${alvo}.pdf`), await renderPlanoApcPdf(resultado.markdown, submission.company_name))
    const r = relatorio(resultado.markdown)
    console.log(`Faturamento/valores em R$ no texto: ${r.reais.join(", ") || "nenhum"}`)
    console.log(`Anos no texto: ${r.anos.join(", ") || "nenhum"}`)
    console.log(`Ferramenta proibida no texto final: ${r.termos.join(", ") || "nenhuma"} | valor de investimento: ${r.investimento ? "SIM" : "não"}`)
    console.log(`Termina com 8.1-8.4 + Legenda: ${r.ordem ? "sim" : "NÃO"} | última seção: ${r.ultimaSecao} | cronograma começa em: ${r.cronograma}`)
    console.log(`Ações via ${resultado.acoesRecuperadas ? `chamada curta (${resultado.acoesRecuperadas})` : "bloco ACOES_APC"}`)
    console.log(`Arquivos: ${resolve(SAIDA, `${alvo}.pdf`)}`)
  }
}

main().catch((erro) => {
  console.error("Validação falhou:", erro instanceof Error ? erro.message : erro)
  process.exitCode = 1
})
