## Plano APC: ficha validada, confirmação humana, guarda e contenção de segurança

Esta branch troca a origem dos números do Plano APC. Antes, o LLM lia o briefing bruto e escrevia
cifras. Agora o código extrai uma ficha com os números e a confiança de cada um, o LLM só redige a
partir dela, e uma guarda verifica o texto antes de publicar. Gerar continua sendo um clique.
Também fecha a escrita anônima no Supabase (etapa 1 de segurança).

## ⚠️ Ordem de deploy

São duas migrations, cada uma num momento diferente. **Não aplique as duas juntas.**

| # | Passo | Por quê |
|---|---|---|
| 1 | **Aplicar `20261104120000_add_plano_apc_ficha_to_form_submissions.sql`** em cada ambiente | O painel passa a pedir a coluna `plano_apc_ficha`; sem ela, o `/interno` inteiro não carrega. A migration é aditiva (coluna nula) e segura com o código antigo no ar. |
| 2 | Conferir: `select plano_apc_ficha from form_submissions limit 1` | Hoje a coluna **não existe** no banco usado no desenvolvimento. |
| 3 | Definir **`SUPABASE_SERVICE_ROLE_KEY`** no ambiente do servidor (nunca com prefixo `NEXT_PUBLIC_`) | Toda escrita passa a usar essa chave. Sem ela, as escritas falham com erro explícito. |
| 4 | **Merge e deploy deste PR** | |
| 5 | Conferir no `/interno`: "Notificação visualizada", excluir formulário, gerar um plano | Valida as rotas novas de escrita. |
| 6 | **Só então aplicar `20261104180000_restrict_anon_writes.sql`** | Remove `update` e `delete` da role anon. Aplicada antes do passo 4, os botões do painel param. |

Reverter a migration 6 em emergência: recriar as policies "update/delete para authenticated e
anon" (de `20260805130000` e `20260805180000`) e os grants revogados. Instruções no próprio arquivo.

## O que muda

**Ficha e números**
- Extração da ficha por catálogo pergunta→campo e parsers determinísticos. O LLM só aponta onde
  está o dado, e o trecho é conferido literalmente contra o briefing.
- Derivados (ticket médio, receita por colaborador e por vendedor, propostas, vendas faltantes,
  faturamento projetado) calculados só com números de confiança alta.
- Sanity-checks (ex.: ticket implausível, faturamento abaixo da folha, vendedores acima do total)
  **não bloqueiam**: ficam registrados no log de atividade ("Plano APC: alertas da ficha").
- Campo ambíguo vai para o relatório sem cifra. Campos confirmados que se contradizem também são
  rebaixados para sem cifra. Exemplo real: a Àrtevah respondeu "120,00" de faturamento; o plano é
  gerado normalmente e trata o faturamento sem citar valor.
- Uma tela de confirmação chegou a ser feita e foi retirada do fluxo
  (`app/interno/ficha-confirmacao.tsx` fica no repositório, sem uso).

**Redação e guarda**
- O prompt recebe a ficha como fonte única de números. Respostas numéricas do briefing são
  ocultadas. Sem mínimos de palavras; regras de antirredundância; proibidos nomes de ferramentas,
  valores de investimento e nomes de mês.
- O Sumário Executivo declara os números dos campos obrigatórios com confiança alta, sem
  substituir dados por adjetivos. Distingue vendedores em venda ativa da composição da equipe.
- A guarda verifica R$ contra a ficha, anos permitidos, ausência de leituras não confirmadas
  e uma lista de termos proibidos. Repetição de números gera apenas aviso, sem regenerar.
- A regra de números do Sumário só se aplica quando a seção existe. Violações de números
  ausentes e adjetivos disparam uma regeneração; se apenas essas violações persistirem na última
  tentativa, publica com avisos no log. Violações não corrigíveis impedem a publicação.
- As subseções 3.x e 4.x exigem dois parágrafos de substância: situação e consequência
  operacional no diagnóstico; solução sem repetir o problema na seção 4.
- Seção 8 (Ações Imediatas, Cronograma de 5 meses a partir do mês corrente, Responsabilidades,
  Prioridades, Legenda) montada pelo código a partir de um bloco estruturado. Tabelas azul e
  mostarda no PDF.

**Editor e PDF**
- Índice gerado dentro do markdown (editável). Planos antigos, sem índice, recebem o índice
  injetado no PDF como antes, sem duplicar. Ao abrir o editor, o índice dos planos antigos
  passa a integrar o texto editável; índices já personalizados são preservados.
- Colar do Word ou Google Docs preserva títulos, negrito, itálico, listas e tabelas (HTML
  sanitizado).
- Seção final alinhada ao modelo solicitado: Metas e Prioridades de Controle, Ações Imediatas,
  Cronograma de Ações (cinco meses), Responsabilidades, Prioridades e Legenda de Prioridade.
  Apenas a estrutura foi aproveitada; nenhum nome, treinamento ou conteúdo do modelo externo.
- Tabelas com colunas proporcionais ao conteúdo e linhas mantidas juntas na paginação,
  preservando azul e mostarda. Texto do editor atualizado para descrever esse padrão.
- Cada etapa numerada (3.x, 4.x, 7.x e 8.x) fica inteira na mesma folha: título, parágrafos,
  impacto, listas e tabelas. A renderização mede a altura real de cada etapa; blocos que
  excedam a área útil de uma folha recebem escala proporcional. O conteúdo não é truncado.
  Conferência local dos PDFs de Blumen e Àrtevah: 22 etapas por empresa com início e fim
  na mesma folha. Basta baixar novamente o PDF salvo; não precisa regerar pela OpenAI.
- Bloqueio ampliado para Bling e ChatGPT, citados no PDF antigo, e para preços e custos
  associados a valores monetários ou percentuais.

**Formulários de captação** (sem migração de dados; briefings antigos continuam legíveis)
- APC Serviços restaurado às perguntas e exemplos originais aprovados nos prints: vendas
  atuais e meta na mesma resposta; crescimento em texto livre; conversão e ciclo em texto
  livre; faturamento sem máscara monetária. Removido o mínimo adicional de 30 caracteres.
- A lista usada pela rota de envio acompanha as chaves originais. O catálogo continua lendo
  também briefings já salvos com os campos estruturados, sem migração ou perda de respostas.
- Contabilidade mantém os campos estruturados; os prints desta revisão são do APC Serviços.

**Segurança, etapa 1**
- O navegador não escreve mais no Supabase. Escritas pelas rotas `app/api/interno/*` com a
  service role.
- Migration remove `update`/`delete` da anon. `insert` (formulários públicos) e `select` (o painel
  ainda lê) continuam.

## Riscos conhecidos

- **A anon ainda lê tudo** (`select`), e as rotas `app/api/interno/*` não exigem login. Esta
  etapa impede alterar ou apagar pela REST API do Supabase, mas alguém que conheça o app ainda
  consegue excluir um formulário chamando a rota. Fechar isso depende da autenticação do
  `/interno` (etapa 2, fora deste PR).
- **Guarda de adjetivos pode gerar falso positivo**: na validação real da Blumen, "aumento
  relevante na eficiência, ticket médio ou volume de vendas" provocou regeneração, embora
  "relevante" qualifique o aumento necessário. A regra foi preservada para revisão do caso.
- **Composição da equipe omitida**: a versão final da Blumen cita os 8 vendedores em venda
  ativa, mas omite a composição qualitativa de 5 em vendas e 2 em orçamento, apesar do prompt.
- **As rotas de geração e edição mudaram de caminho** (`/api/plano-apc/[id]` →
  `/api/interno/plano-apc/[id]`). A rota do PDF não mudou.
- **Sem revisão humana dos números**: um faturamento mal informado não impede o plano; ele só sai
  sem cifra. Os alertas no log são o único sinal de que algo estava errado.

## Testes

- `npm test`: 187 testes passando. `npx tsc --noEmit`: sem erros.
- Amostra `validacao-plano-apc/artevah-layout-atual.pdf`: renderizada localmente a partir do
  markdown já validado, com títulos e tabelas atualizados, sem nova chamada ao modelo nem
  escrita no banco. Não representa uma nova geração de conteúdo pela OpenAI.
- Validação real da Blumen em 04/11/2026, sem escrita no banco: 2 tentativas, 19.577 tokens,
  58,3 s. Sumário com R$ 4.000.000,00, 5 vendas/mês, 250 clientes ativos e meta de 25% até 2027;
  ticket derivado de R$ 800.000,00. Sem ferramenta proibida nem valor de investimento.
  PDF termina em 8.1–8.4 e Legenda; cronograma inicia em Nov 2026.
- Validação real da Àrtevah em 04/11/2026, sem escrita no banco: 2 tentativas, 22.539 tokens,
  73,1 s. Nenhum valor em R$ no texto. A primeira tentativa foi barrada por "sólida base de
  clientes" sem o número próximo. Ações recuperadas pela chamada curta após JSON inválido.
  Sem ferramenta proibida nem valor de investimento; PDF termina em 8.1–8.4 e Legenda,
  cronograma inicia em Nov 2026. O calendário gerado pelo código também contém 2027.
- Dry-run nos 35 briefings do banco (`npm run dry-run:plano-apc`, só leitura): nenhuma leitura
  mudou com os formulários novos.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
