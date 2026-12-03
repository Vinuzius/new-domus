# Domus Finance

Aplicação web pessoal em **pt-BR** para organização financeira doméstica, com persistência centralizada em **PostgreSQL (Supabase)** via **Drizzle ORM** e acesso protegido por senha compartilhada.

---

## Stack

- **Frontend e Backend:** Next.js (App Router), React e TypeScript
- **Estilização:** Tailwind CSS v4
- **Banco de dados:** PostgreSQL gerenciado no Supabase
- **ORM e Migrações:** Drizzle ORM + Drizzle Kit
- **Driver:** `postgres` (`postgres.js`), executado exclusivamente no servidor com singleton global reutilizado entre requisições
- **Validação:** Zod
- **Testes:** Vitest
- **Gerenciador de pacotes:** `pnpm`

---

## Funcionalidades implementadas (P0 + P1 + P2.1 + P2.2)

- Barreira de acesso por senha compartilhada (`APP_ACCESS_PASSWORD`) com cookie assinado (`HttpOnly`, `SameSite=Lax`/`None` conforme contexto HTTPS, expiração de 7 dias) e limitador de tentativas em memória no servidor.
- Logout e validação obrigatória de sessão no servidor em páginas protegidas (deduplicada por requisição via React `cache`) e Route Handlers (`/api/*`) com verificação de origem.
- **Resumo financeiro por ciclo (`/`):** navegação entre ciclos (`< 04/11/2026 — 03/12/2026 >` ou `< Novembro de 2026 >` quando dia = 1), atalho **Ciclo atual**, total do período, quantidade de lançamentos, média por despesa, maior despesa, distribuição por categoria clicável e lista das despesas recentes.
- **Configuração de ciclo financeiro (`/configuracoes`):** seleção do **Dia de início do ciclo** (1 a 28) persistido no PostgreSQL, permitindo alinhar os períodos ao fechamento do cartão de crédito ou manter meses completos do calendário (padrão: dia `1`).
- **Pesquisa, filtros e exportação CSV (`/despesas`):** pesquisa parcial por descrição (case-insensitive com debounce), seletores de **Data inicial** e **Data final** com calendário em português (`DD/MM/AAAA`), botão **Usar ciclo atual**, filtros combináveis por categoria, responsável e conta bancária, ordenação por data/valor, limpeza de filtros, total dos resultados filtrados e botão **Exportar CSV** (`GET /api/expenses/export`) respeitando os filtros e a ordenação ativos.
- **Despesas parceladas (`/despesas`):** lançamento único, parcelado (2 a 60 parcelas, parcela inicial configurável, valor da parcela ou total da compra com prévia em tempo real e ajuste automático de fim de mês) e exclusão em 3 modos (**Só esta**, **Esta e as seguintes**, **Todas as parcelas do grupo**).
- **Despesas recorrentes (`/recorrentes`):** cadastro de despesas fixas mensais com geração automática e idempotente até o fim do ciclo atual (sem cron), edição para futuras ocorrências, pausa/retomada sem geração retroativa do período pausado e exclusão preservando histórico.
- **Cadastro rápido nos formulários de despesa e recorrência:** criação direta de nova categoria, novo responsável ou nova conta bancária sem sair do formulário nem perder os dados já preenchidos.
- **Registro de exclusões (`deleted_records`):** gravação transacional em tabela de auditoria/lixeira ao excluir despesas (únicas ou em lote de parcelas) e modelos recorrentes, preservando o snapshot completo para recuperação futura.
- CRUD de **Categorias**, com bloqueio de exclusão quando houver despesas ou modelos recorrentes vinculados.
- CRUD de **Pessoas / Responsáveis**, com bloqueio de exclusão quando houver despesas ou modelos recorrentes vinculados e seleção de **responsável padrão** (`is_default`, único no banco via índice único parcial) para pré-seleção automática ao registrar novas despesas.
- CRUD de **Contas Bancárias**, com instituição opcional, saldo inicial informativo em centavos inteiros, opção de **arquivamento / reativação** e seleção opcional de **conta padrão** (`is_default`, única entre contas ativas) para pré-seleção em novas despesas.
- CRUD de **Despesas**, exigindo categoria e responsável, permitindo conta bancária opcional, gravando valores em centavos inteiros (`BRL`) e utilizando entrada no padrão brasileiro **`DD/MM/AAAA`** convertida com validação real de calendário para `DATE` (`YYYY-MM-DD`) sem deslocamento de fuso horário.

---

## Ciclo financeiro e formato de datas

- **Dia padrão `1`:** quando `cycle_start_day` é `1` (padrão inicial), cada ciclo corresponde exatamente ao mês do calendário (do dia `01` ao último dia do mês, respeitando anos bissextos).
- **Dia personalizado (`2` a `28`):** quando configurado para outro dia (por exemplo, `4`), cada ciclo vai de `04/MM` até `03/(MM+1)` com **data inicial e data final inclusivas** (ex.: `04/11/2026 — 03/12/2026`). A data original das despesas não é alterada; apenas o agrupamento do resumo e o atalho dos filtros utilizam o intervalo do ciclo.
- **Formato das datas:** a interface exibe e recebe `DD/MM/AAAA` (nos seletores com calendário em `pt-BR` e nos formulários); os estados internos, parâmetros de URL/API e o PostgreSQL (`DATE`) operam com datas civis `YYYY-MM-DD` sem conversão UTC que altere o dia.
- **Fuso horário de referência:** o cálculo da data civil atual ("hoje", ciclo atual e data padrão de novas despesas) utiliza o fuso fixo `America/Sao_Paulo`, garantindo consistência entre o navegador e servidores rodando em UTC.

---

## Variáveis de ambiente

Copie `.env.example` para `.env.local` (não versione segredos):

| Variável | Obrigatória | Descrição |
| --- | --- | --- |
| `DATABASE_URL` | Sim | String de conexão PostgreSQL do Supabase pelo **Session Pooler (porta 5432)**. Não use o Transaction Pooler (6543). Veja "Conexão com o banco" abaixo. |
| `APP_ACCESS_PASSWORD` | Sim | Senha compartilhada para login na aplicação. Validada apenas no servidor. |
| `APP_SESSION_SECRET` | Sim em produção | Segredo usado para assinar o cookie de sessão com HMAC-SHA256 (**obrigatório ter no mínimo 32 caracteres em produção**). |

> Nunca adicione o prefixo `NEXT_PUBLIC_` a nenhuma dessas variáveis.

---

## Conexão com o banco (Supabase)

A aplicação roda em funções serverless na Vercel, e cada instância abre a sua própria conexão com o banco. Por isso a conexão passa pelo pooler do Supabase (Supavisor).

**Use sempre o Session Pooler, na porta `5432`:**

    postgresql://postgres.<project-ref>:<SENHA>@aws-0-sa-east-1.pooler.supabase.com:5432/postgres

**Por que não o Transaction Pooler (porta `6543`)?**
Com esta aplicação e o driver `postgres.js`, o modo transação provocou travamentos intermitentes: páginas ficavam carregando até o timeout de 300 s da Vercel, sem nenhuma consulta ativa no banco. O mesmo código, o mesmo banco e as mesmas consultas funcionam normalmente no modo sessão. O problema foi reproduzido também localmente (`pnpm build && pnpm start`).

**Por que não a conexão direta?**
No plano gratuito o Supabase oferece a conexão direta apenas por IPv6, e a Vercel sai por IPv4.

**Pontos de atenção:**
- No modo sessão, cada conexão ocupa uma vaga no pooler até fechar. Para o uso pessoal atual há folga. Se aparecer erro como "max clients reached", reduza o `idle_timeout` em `db/index.ts` ou ajuste o tamanho do pool em Supabase > Database > Settings > Connection pooling.
- A região da função na Vercel deve ser a mesma do banco (hoje São Paulo, `gru1` / `sa-east-1`).
- Ao trocar a senha do banco, atualize a `DATABASE_URL` na Vercel (ambiente Production) e faça um redeploy.
- Migrations (`pnpm db:migrate`) devem ser aplicadas com a mesma `DATABASE_URL` e sempre **antes** de publicar o código que depende delas.

---

## Segurança do banco (RLS)

O **Row Level Security (RLS)** é um controle nativo do PostgreSQL que restringe leituras e gravações por linha quando há políticas configuradas. No Supabase, as tabelas criadas no schema `public` ficam expostas pela API REST pública (PostgREST) para quem possui a chave `anon` do projeto, a menos que o RLS esteja ativo.

- **Estado atual:** o RLS está ativo (`.enableRLS()` em `db/schema.ts`) em todas as tabelas do schema `public`, **sem nenhuma política criada**. Isso bloqueia completamente qualquer acesso pela API REST pública com a chave `anon` ou `authenticated`.
- **Por que a aplicação não é afetada:** o Domus Finance se conecta ao PostgreSQL exclusivamente no servidor usando a role dona das tabelas (`postgres`), que ignora o RLS por padrão.
- **Regra permanente do projeto:** **Toda tabela nova deve ativar o RLS.** Há um teste automatizado em `tests/rls.test.ts` que inspeciona todas as tabelas exportadas por `db/schema.ts` e falha se alguma não tiver `.enableRLS()` ativado.

### Verificação no Supabase

Após aplicar as migrações, execute no SQL Editor do Supabase para confirmar que todas as tabelas estão protegidas (todas as linhas devem retornar `true` na coluna `rowsecurity`):

```sql
SELECT tablename, rowsecurity FROM pg_tables
WHERE schemaname = 'public' ORDER BY tablename;
```

### Como reverter uma tabela (se necessário)

Caso precise desativar temporariamente o RLS de uma tabela específica:

```sql
ALTER TABLE public.<tabela> DISABLE ROW LEVEL SECURITY;
```

---

## Backup do banco de dados

O script `scripts/backup.mjs` (`corepack pnpm backup`) gera um dump completo dos schemas `public` e `drizzle` em formato custom (`.dump`) usando `pg_dump` e valida o arquivo gerado com `pg_restore --list`, mantendo uma política de retenção configurável (padrão: 30 arquivos `domus-*.dump`).

Consulte o guia completo de instalação, sincronização automática com o Google Drive no Windows 11, agendamento e restauração em [`docs/BACKUP.md`](docs/BACKUP.md).

---

## Teste de fumaça automatizado (Playwright)

O script `scripts/smoke.mjs` (`corepack pnpm smoke`) abre o app em um navegador Chromium real e executa uma checagem **somente leitura** (nenhum dado é criado, editado ou excluído):

- Faz login em `/login` com `APP_ACCESS_PASSWORD` (lida do ambiente ou de `.env.local`, nunca impressa);
- Acessa todas as páginas privadas (`/`, `/despesas`, `/recorrentes`, `/categorias`, `/pessoas`, `/contas`, `/configuracoes`) verificando limite de tempo (`SMOKE_MAX_MS`, padrão `4000` ms), ausência de redirecionamento para `/login`, ausência de telas de erro e ausência de erros no console JS;
- Executa **3 rodadas de navegação rápida** pelos links da barra principal para detectar travamentos de pooler/conexão;
- Valida `GET /api/health` (`200`) e `GET /api/expenses/export` autenticado (`200` com `text/csv`).

### Instalação manual do navegador (apenas local)

O download do Chromium **não** ocorre no `postinstall` nem durante o build da Vercel. Para rodar o teste de fumaça localmente pela primeira vez, instale o Chromium manualmente:

```bash
corepack pnpm exec playwright install chromium
```

### Como executar

- **Contra o servidor local** (em dois terminais, após configurar `.env.local`):

  ```bash
  pnpm build && pnpm start
  ```

  Em outro terminal:

  ```bash
  pnpm smoke
  ```

- **Contra a produção** (seguro por ser **somente leitura**):

  ```bash
  SMOKE_BASE_URL=https://new-domus-rose.vercel.app pnpm smoke
  ```

Variáveis opcionais: `SMOKE_BASE_URL` (padrão `http://localhost:3000`) e `SMOKE_MAX_MS` (padrão `4000`).

---

## Configuração e execução local

1. **Instalar dependências com `pnpm`:**

   ```bash
   pnpm install
   ```

2. **Configurar `.env.local`:**

   Preencha `DATABASE_URL`, `APP_ACCESS_PASSWORD` e `APP_SESSION_SECRET` (mínimo 32 caracteres). Os comandos Drizzle carregam `DATABASE_URL` de `.env.local` (ou `.env`).

3. **Aplicar migrações no PostgreSQL:**

   As migrações versionadas ficam em `drizzle/` (incluindo `0002_salty_gunslinger.sql`, que cria `financial_settings` com valor padrão `1`). Para aplicá-las no banco configurado em `DATABASE_URL` sem perda de dados:

   ```bash
   pnpm db:migrate
   ```

   Caso altere `db/schema.ts` futuramente, gere uma nova migração antes de aplicar:

   ```bash
   pnpm db:generate
   pnpm db:migrate
   ```

4. **Executar em desenvolvimento:**

   ```bash
   pnpm dev
   ```

   Acesse `http://localhost:3000`.

5. **Executar lint, build e testes:**

   ```bash
   pnpm lint
   pnpm test
   pnpm build
   ```

---

## Deploy inicial (Vercel + Supabase)

1. Crie um projeto PostgreSQL no **Supabase** e copie a string de conexão do **Session Pooler** (porta `5432`) para `DATABASE_URL`. O cliente `postgres.js` em `db/index.ts` já utiliza `prepare: false` e singleton global em produção e desenvolvimento.
2. Execute `DATABASE_URL="..." pnpm db:migrate` localmente ou em etapa de release para aplicar todas as migrações em `drizzle/` no Supabase (preservando os registros existentes).
3. Conecte o repositório na **Vercel**, configure as variáveis de ambiente (`DATABASE_URL`, `APP_ACCESS_PASSWORD`, `APP_SESSION_SECRET` com >= 32 caracteres) e habilite `pnpm` como gerenciador de build.
4. Após o deploy, acesse a URL publicada em dois dispositivos (ex.: computador e celular), faça login com a senha compartilhada e valide a persistência dos cadastros e do responsável padrão após recarregar a página.

---

## Limitações conhecidas da v0

- **Senha compartilhada única:** qualquer pessoa que conheça `APP_ACCESS_PASSWORD` acessa exatamente os mesmos dados. Não há perfis individuais, login Google ou controle por papéis nesta versão.
- **Saldo inicial informativo:** o campo `initialBalanceCents` das contas bancárias não é recalculado automaticamente ao registrar ou excluir despesas.
- **Rate limiting em memória:** o limitador de tentativas de login protege cada instância em execução; em ambiente serverless multi-instância, atua por instância ativa.
