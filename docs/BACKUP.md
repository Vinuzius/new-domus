# Backup e Restauração do Banco de Dados — Domus Finance

O comando de backup (`corepack pnpm backup`) gera uma cópia **completa** do banco PostgreSQL (schemas `public` e `drizzle`, incluindo todas as tabelas, restrições, índices e histórico de migrações) em formato binário compacto do PostgreSQL (`.dump`).

> **Diferença para a exportação CSV:** o botão **Exportar CSV** em `/despesas` gera apenas uma planilha de leitura das despesas filtradas; ele não salva categorias, pessoas, contas bancárias, recorrências, configurações nem a lixeira (`deleted_records`). Para proteção completa dos dados, use sempre o backup do banco.

---

## 1. Instalação das ferramentas do PostgreSQL (`pg_dump` e `pg_restore`)

O script `scripts/backup.mjs` usa os utilitários oficiais `pg_dump` e `pg_restore`. A versão instalada deve ser **igual ou maior** que a versão do PostgreSQL em uso no Supabase.

### Windows 11

1. Baixe o instalador oficial do PostgreSQL em `https://www.postgresql.org/download/windows/` (EDB).
2. Durante a instalação, na tela **Select Components**, desmarque tudo e deixe marcado **apenas `Command Line Tools`** (não é necessário instalar o servidor PostgreSQL nem o pgAdmin).
3. Após concluir, adicione a pasta `bin` ao `PATH` do sistema (por exemplo, `C:\Program Files\PostgreSQL\17\bin`) **ou** defina `PG_BIN_DIR` no `.env.local`:

   ```env
   PG_BIN_DIR="C:\Program Files\PostgreSQL\17\bin"
   ```

4. Abra um novo terminal e confirme que `pg_dump --version` e `pg_restore --version` respondem normalmente.

### Linux (Debian / Ubuntu)

Instale o pacote cliente:

```bash
sudo apt update && sudo apt install -y postgresql-client
```

Se a versão padrão da distribuição for inferior à do Supabase, utilize o repositório oficial PGDG (`apt.postgresql.org`) para instalar a versão compatível.

---

## 2. Configuração para sincronização automática no Google Drive (Windows 11)

O uso recomendado no Windows 11 é apontar `BACKUP_DIR` para uma pasta sincronizada pelo **Google Drive para computador**:

1. Instale e autentique o **Google Drive para computador** no Windows 11.
2. Crie uma pasta **privada** dentro do seu Drive, por exemplo:
   `G:\Meu Drive\DomusBackups`
3. No `.env.local` do projeto (nunca no `.env.example`), configure:

   ```env
   DATABASE_URL="postgresql://postgres.<project-ref>:<SENHA>@aws-0-sa-east-1.pooler.supabase.com:5432/postgres"
   BACKUP_DIR="G:\Meu Drive\DomusBackups"
   BACKUP_KEEP="30"
   ```

> **Importante:**
> - `DATABASE_URL` deve usar obrigatoriamente o **Session Pooler (porta `5432`)**. O script recusa a porta `6543` (Transaction Pooler).
> - O script grava o arquivo `.dump` localmente nessa pasta; o envio para a nuvem acontece quando o aplicativo **Google Drive para computador** conclui a sincronização em segundo plano.

---

## 3. Como executar o backup manualmente

Na raiz do projeto:

```bash
corepack pnpm backup
```

O script:
1. Verifica `pg_dump` e `pg_restore` (usando `PG_BIN_DIR`, se configurado, ou `PATH`).
2. Valida que `DATABASE_URL` não usa a porta `6543`.
3. Executa `pg_dump` (`-Fc --no-owner --no-privileges --schema=public --schema=drizzle`) gerando `domus-AAAA-MM-DD-HHMMSS.dump` em `BACKUP_DIR` (padrão `./backups`).
4. Valida o arquivo gerado com `pg_restore --list` e apaga o arquivo se estiver vazio ou inválido.
5. Aplica retenção mantendo os `BACKUP_KEEP` arquivos `domus-*.dump` mais recentes (padrão `30`) e removendo os mais antigos.

---

## 4. Como agendar backup semanal automático (exemplos)

### Windows 11 — Agendador de Tarefas (Task Scheduler)

1. Abra o **Agendador de Tarefas** (`taskschd.msc`) e clique em **Criar Tarefa Básica**.
2. Nome: `Domus Finance - Backup Semanal`.
3. Disparador: **Semanalmente** (ex.: todo domingo às 20h00).
4. Ação: **Iniciar um programa**:
   - **Programa/script:** `corepack` (ou caminho completo de `node.exe` executando `scripts/backup.mjs`)
   - **Argumentos:** `pnpm backup` (ou `scripts\backup.mjs` se chamar `node.exe`)
   - **Iniciar em:** caminho completo da pasta do repositório (ex.: `C:\Projetos\domus-finance`)
5. Marque **Executar estando o usuário conectado ou não** (ou configure conforme sua preferência de energia) e teste com **Executar** manualmente após criar.

### Linux — `cron`

Edite o crontab (`crontab -e`) adicionando uma linha (exemplo: todo domingo às 20h00):

```cron
0 20 * * 0 cd /caminho/para/domus-finance && corepack pnpm backup >> /var/log/domus-backup.log 2>&1
```

---

## 5. Guia de restauração (`pg_restore`)

Para restaurar um dump em um **banco PostgreSQL vazio novo** (por exemplo, um novo projeto Supabase ou um banco local de teste):

1. Obtenha a URL de conexão **Session Pooler (porta 5432)** ou conexão direta com permissão de escrita no banco de destino.
2. Execute:

   ```bash
   pg_restore --no-owner --no-privileges --clean --if-exists --dbname="postgresql://postgres.<project-ref>:<SENHA>@aws-0-sa-east-1.pooler.supabase.com:5432/postgres" "G:\Meu Drive\DomusBackups\domus-2026-11-29-200000.dump"
   ```

   > Em um banco completamente vazio, `--clean --if-exists` pode emitir avisos informando que objetos anteriores não existiam; isso é esperado. Confira se não houve erros críticos ao final e execute a consulta de verificação de RLS descrita no `README.md`.

3. **Recomendação prática:** teste a restauração **pelo menos uma vez** em um banco descartável antes de confiar no fluxo em uma emergência real.

---

## 6. Segurança e privacidade dos backups

- Os arquivos `.dump` contêm **todos os dados financeiros em texto estruturado** (descrições, valores, datas, categorias, pessoas e contas).
- A pasta do Google Drive utilizada em `BACKUP_DIR` **deve ser privada** (nunca compartilhada publicamente nem por link).
- A pasta `backups/` está listada no `.gitignore`: **nunca envie arquivos `.dump` para o GitHub** nem exponha `DATABASE_URL` em logs ou documentação.
