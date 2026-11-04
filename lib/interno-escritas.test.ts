// Segurança, etapa 1: o /interno não escreve mais direto no Supabase pelo navegador, e a
// migration remove update/delete da anon. Estes testes travam as duas metades do contrato.

import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import test, { afterEach, beforeEach } from "node:test"
import { DELETE, PATCH } from "../app/api/interno/submissions/[id]/route"
import { getSupabaseEscritaConfig } from "./form-submissions"

const SUPABASE = "https://supabase.teste.local"
const ID = "11111111-2222-3333-4444-555555555555"
type Chamada = { url: string; metodo: string; corpo: unknown; chave: string | null }
let chamadas: Chamada[] = []
let linhasExcluidas = 1
const fetchOriginal = globalThis.fetch
const envOriginal = { ...process.env }
const raiz = process.cwd()

beforeEach(() => {
  chamadas = []
  linhasExcluidas = 1
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-teste"
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-teste"
  console.error = () => undefined
  globalThis.fetch = (async (entrada: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(entrada)
    const metodo = (init?.method ?? "GET").toUpperCase()
    const corpo = typeof init?.body === "string" ? JSON.parse(init.body) : null
    chamadas.push({ url, metodo, corpo, chave: (init?.headers as Record<string, string>)?.apikey ?? null })
    if (url.includes("/activity_logs")) return new Response(null, { status: 201 })
    if (metodo === "GET") return Response.json([{ id: ID, form_type: "apc_servicos", company_name: "Blumen", answers: [] }])
    if (metodo === "PATCH") return new Response(null, { status: 204 })
    if (metodo === "DELETE") return Response.json(Array.from({ length: linhasExcluidas }, () => ({ id: ID })))
    throw new Error(`fetch inesperado: ${metodo} ${url}`)
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = fetchOriginal
  process.env = { ...envOriginal }
})

const ctx = { params: Promise.resolve({ id: ID }) }
const req = (metodo: string, corpo?: unknown) =>
  new Request(`http://localhost/api/interno/submissions/${ID}`, { method: metodo, body: corpo ? JSON.stringify(corpo) : undefined })

test("marcar como lido: rota de servidor com service role, só read = true", async () => {
  assert.equal((await PATCH(req("PATCH", { read: true }), ctx)).status, 200)
  const patch = chamadas.find((c) => c.metodo === "PATCH")
  assert.deepEqual(patch?.corpo, { read: true })
  assert.equal(patch?.chave, "service-teste")
  assert.equal((await PATCH(req("PATCH", { read: true, plano_apc_markdown: "x" }), ctx)).status, 200, "campos extras são ignorados")
  assert.deepEqual(chamadas.filter((c) => c.metodo === "PATCH").at(-1)?.corpo, { read: true })
  assert.equal((await PATCH(req("PATCH", { read: false }), ctx)).status, 400)
})

test("excluir: rota de servidor com service role; registra no activity_log", async () => {
  assert.equal((await DELETE(req("DELETE"), ctx)).status, 200)
  assert.equal(chamadas.find((c) => c.metodo === "DELETE")?.chave, "service-teste")
  const log = chamadas.find((c) => c.url.includes("/activity_logs"))
  assert.equal((log?.corpo as { action: string }).action, "Formulário excluído")
  assert.equal((log?.corpo as { submission_id: unknown }).submission_id, null, "FK apontaria para registro excluído")
})

test("excluir: id inválido dá 400 e nada sai para o Supabase; 0 linhas dá 404", async () => {
  assert.equal((await DELETE(req("DELETE"), { params: Promise.resolve({ id: "*" }) })).status, 400)
  assert.equal(chamadas.length, 0)
  linhasExcluidas = 0
  assert.equal((await DELETE(req("DELETE"), ctx)).status, 404)
})

test("sem SUPABASE_SERVICE_ROLE_KEY a escrita falha com mensagem clara (não cai para a anon)", async () => {
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
  assert.throws(() => getSupabaseEscritaConfig(), /SUPABASE_SERVICE_ROLE_KEY/)
  assert.equal((await PATCH(req("PATCH", { read: true }), ctx)).status, 500)
  assert.equal(chamadas.length, 0)
})

test("o navegador não escreve no Supabase: nenhum insert/update/upsert/delete em app/interno", () => {
  const pasta = path.join(raiz, "app", "interno")
  for (const arquivo of readdirSync(pasta).filter((nome) => /\.tsx?$/.test(nome))) {
    const fonte = readFileSync(path.join(pasta, arquivo), "utf8")
    assert.doesNotMatch(fonte, /\.(insert|update|upsert|delete)\(/, arquivo)
  }
})

test("service role nunca exposta ao navegador", () => {
  const varrer = (pasta: string): string[] =>
    readdirSync(pasta, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? varrer(path.join(pasta, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [path.join(pasta, e.name)] : [],
    )
  for (const arquivo of [...varrer(path.join(raiz, "app")), ...varrer(path.join(raiz, "components"))]) {
    const fonte = readFileSync(arquivo, "utf8")
    assert.doesNotMatch(fonte, /NEXT_PUBLIC_SUPABASE_SERVICE|SERVICE_ROLE/, arquivo)
    // Componente cliente só pode importar TIPOS de form-submissions (que lê process.env no servidor).
    if (/^"use client"/.test(fonte)) assert.doesNotMatch(fonte, /^import (?!type\b)[^\n]*from "@\/lib\/form-submissions"/m, arquivo)
  }
})

test("migration: remove update/delete da anon, mantém insert/select e avisa a ordem de deploy", () => {
  const sql = readFileSync(path.join(raiz, "supabase", "migrations", "20261104180000_restrict_anon_writes.sql"), "utf8")
  assert.match(sql, /drop policy if exists "update para authenticated e anon" on public\.form_submissions/)
  assert.match(sql, /drop policy if exists "delete para authenticated e anon" on public\.form_submissions/)
  assert.match(sql, /revoke update, delete, truncate on table public\.form_submissions from anon/)
  assert.match(sql, /revoke update, delete, truncate on table public\.activity_logs from anon/)
  const codigo = sql.split("\n").filter((linha) => !linha.trim().startsWith("--")).join("\n")
  assert.doesNotMatch(codigo, /to [^;]*\banon\b/, "nenhuma policy nova para anon")
  assert.doesNotMatch(codigo, /(insert|select)[^;]*anon/i, "insert e select da anon ficam intactos")
  assert.match(sql, /SOMENTE DEPOIS que o \/interno/)
})
