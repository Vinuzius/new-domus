import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_BACKUP_DIR = './backups';
const DEFAULT_BACKUP_KEEP = 30;
const DUMP_FILE_PATTERN = /^domus-.*\.dump$/;

function parseEnvFile(filePath) {
  const values = new Map();
  if (!fs.existsSync(filePath)) {
    return values;
  }

  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const line = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value
          .replace(/\\n/g, '\n')
          .replace(/\\r/g, '\r')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\');
      }
    } else {
      const commentIndex = value.search(/\s+#/);
      if (commentIndex !== -1) {
        value = value.slice(0, commentIndex).trim();
      }
    }

    if (key) {
      values.set(key, value);
    }
  }

  return values;
}

function getConfigValue(envFileValues, key) {
  const fromProcess = process.env[key];
  if (typeof fromProcess === 'string' && fromProcess.trim() !== '') {
    return fromProcess.trim();
  }
  const fromFile = envFileValues.get(key);
  if (typeof fromFile === 'string' && fromFile.trim() !== '') {
    return fromFile.trim();
  }
  return '';
}

function redactSecrets(text, secrets) {
  if (!text) return '';
  let sanitized = text;
  for (const secret of secrets) {
    if (secret) {
      sanitized = sanitized.split(secret).join('***');
    }
  }
  return sanitized;
}

function resolvePgBinary(toolName, pgBinDir) {
  if (!pgBinDir) {
    return toolName;
  }

  if (!fs.existsSync(pgBinDir) || !fs.statSync(pgBinDir).isDirectory()) {
    throw new Error(
      `A pasta configurada em PG_BIN_DIR não existe ou não é um diretório: ${pgBinDir}`
    );
  }

  if (process.platform === 'win32') {
    const exePath = path.join(pgBinDir, `${toolName}.exe`);
    if (fs.existsSync(exePath)) {
      return exePath;
    }
  }

  const directPath = path.join(pgBinDir, toolName);
  if (fs.existsSync(directPath)) {
    return directPath;
  }

  throw new Error(
    `Não foi possível encontrar ${toolName} dentro da pasta PG_BIN_DIR (${pgBinDir}).`
  );
}

function printPgToolsHelp() {
  console.error('');
  console.error('Como instalar as ferramentas de linha de comando do PostgreSQL:');
  console.error(
    '- Windows 11: baixe o instalador oficial do PostgreSQL, marque apenas "Command Line Tools" ' +
      'e adicione a pasta "bin" (ex.: C:\\Program Files\\PostgreSQL\\17\\bin) ao PATH do sistema, ' +
      'ou defina PG_BIN_DIR no .env.local apontando para essa pasta.'
  );
  console.error(
    '- Linux (Debian/Ubuntu): instale o pacote "postgresql-client" (ex.: sudo apt install postgresql-client).'
  );
  console.error(
    '- Importante: a versão de pg_dump e pg_restore deve ser igual ou maior que a versão do PostgreSQL no Supabase.'
  );
}

function checkPgTool(binaryPath, toolName) {
  const result = spawnSync(binaryPath, ['--version'], {
    encoding: 'utf8',
    shell: false,
  });

  if (result.error || result.status !== 0) {
    console.error(`Erro: ${toolName} não está acessível para execução.`);
    if (result.stderr && result.stderr.trim()) {
      console.error(result.stderr.trim());
    }
    printPgToolsHelp();
    process.exit(1);
  }

  return (result.stdout || '').trim();
}

function formatBackupTimestamp(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  const seconds = pad(date.getSeconds());
  return `${year}-${month}-${day}-${hours}${minutes}${seconds}`;
}

function formatBytes(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1).replace('.', ',')} KB (${bytes} B)`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(2).replace('.', ',')} MB (${bytes} B)`;
}

function removeFileIfExists(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      fs.rmSync(filePath, { force: true });
    }
  } catch {
    // Melhor esforço para remover arquivo incompleto
  }
}

function main() {
  const envFilePath = path.resolve(process.cwd(), '.env.local');
  const envFileValues = parseEnvFile(envFilePath);

  const rawKeep = getConfigValue(envFileValues, 'BACKUP_KEEP');
  const keepCount = rawKeep ? Number(rawKeep) : DEFAULT_BACKUP_KEEP;
  if (!Number.isInteger(keepCount) || keepCount < 1) {
    console.error(
      'Erro: BACKUP_KEEP deve ser um número inteiro maior ou igual a 1.'
    );
    process.exit(1);
  }

  const databaseUrl = getConfigValue(envFileValues, 'DATABASE_URL');
  if (!databaseUrl) {
    console.error(
      'Erro: DATABASE_URL não está definida no ambiente nem no arquivo .env.local.'
    );
    console.error(
      'Configure DATABASE_URL com a string de conexão do Session Pooler (porta 5432).'
    );
    process.exit(1);
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(databaseUrl);
  } catch {
    console.error(
      'Erro: DATABASE_URL possui formato inválido. Verifique o arquivo .env.local sem expor credenciais.'
    );
    process.exit(1);
  }

  if (parsedUrl.protocol !== 'postgres:' && parsedUrl.protocol !== 'postgresql:') {
    console.error(
      'Erro: DATABASE_URL deve utilizar o protocolo postgresql:// ou postgres://.'
    );
    process.exit(1);
  }

  const port = parsedUrl.port || '5432';
  if (port === '6543') {
    console.error(
      'Erro: DATABASE_URL está apontando para a porta 6543 (Transaction Pooler).'
    );
    console.error(
      'O backup com pg_dump exige conexão pelo Session Pooler na porta 5432.'
    );
    process.exit(1);
  }

  const password = parsedUrl.password ? decodeURIComponent(parsedUrl.password) : '';
  const secrets = [databaseUrl, parsedUrl.password, password, encodeURIComponent(password)];

  const sanitizedUrl = new URL(parsedUrl.toString());
  sanitizedUrl.password = '';

  const pgBinDir = getConfigValue(envFileValues, 'PG_BIN_DIR');
  let pgDumpBin;
  let pgRestoreBin;
  try {
    pgDumpBin = resolvePgBinary('pg_dump', pgBinDir);
    pgRestoreBin = resolvePgBinary('pg_restore', pgBinDir);
  } catch (error) {
    console.error(
      `Erro: ${error instanceof Error ? error.message : 'Falha ao localizar ferramentas do PostgreSQL.'}`
    );
    printPgToolsHelp();
    process.exit(1);
  }

  const pgDumpVersion = checkPgTool(pgDumpBin, 'pg_dump');
  const pgRestoreVersion = checkPgTool(pgRestoreBin, 'pg_restore');
  console.log(`Ferramentas detectadas: ${pgDumpVersion} | ${pgRestoreVersion}`);

  const configuredDir = getConfigValue(envFileValues, 'BACKUP_DIR') || DEFAULT_BACKUP_DIR;
  const backupDir = path.resolve(process.cwd(), configuredDir);
  fs.mkdirSync(backupDir, { recursive: true });

  const now = new Date();
  const fileName = `domus-${formatBackupTimestamp(now)}.dump`;
  const dumpFilePath = path.join(backupDir, fileName);

  const childEnv = { ...process.env };
  if (password) {
    childEnv.PGPASSWORD = password;
  }

  console.log(`Gerando backup em: ${dumpFilePath}`);

  const dumpArgs = [
    '-Fc',
    '--no-owner',
    '--no-privileges',
    '--schema=public',
    '--schema=drizzle',
    '-f',
    dumpFilePath,
    '--dbname',
    sanitizedUrl.toString(),
  ];

  const dumpResult = spawnSync(pgDumpBin, dumpArgs, {
    encoding: 'utf8',
    env: childEnv,
    shell: false,
  });

  if (dumpResult.error || dumpResult.status !== 0) {
    removeFileIfExists(dumpFilePath);
    console.error('Erro ao executar pg_dump.');
    if (dumpResult.error) {
      console.error(redactSecrets(dumpResult.error.message, secrets));
    }
    if (dumpResult.stderr && dumpResult.stderr.trim()) {
      console.error(redactSecrets(dumpResult.stderr.trim(), secrets));
    }
    process.exit(1);
  }

  if (!fs.existsSync(dumpFilePath)) {
    console.error('Erro: o arquivo de backup não foi criado.');
    process.exit(1);
  }

  const stats = fs.statSync(dumpFilePath);
  if (stats.size <= 0) {
    removeFileIfExists(dumpFilePath);
    console.error('Erro: o arquivo de backup foi gerado vazio (0 bytes) e foi removido.');
    process.exit(1);
  }

  const verifyResult = spawnSync(pgRestoreBin, ['--list', dumpFilePath], {
    encoding: 'utf8',
    shell: false,
  });

  if (
    verifyResult.error ||
    verifyResult.status !== 0 ||
    !(verifyResult.stdout || '').trim()
  ) {
    removeFileIfExists(dumpFilePath);
    console.error(
      'Erro: a validação com pg_restore --list falhou. O arquivo incompleto foi removido.'
    );
    if (verifyResult.stderr && verifyResult.stderr.trim()) {
      console.error(redactSecrets(verifyResult.stderr.trim(), secrets));
    }
    process.exit(1);
  }

  const existingBackups = fs
    .readdirSync(backupDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && DUMP_FILE_PATTERN.test(entry.name))
    .map((entry) => {
      const fullPath = path.join(backupDir, entry.name);
      const entryStat = fs.statSync(fullPath);
      return {
        name: entry.name,
        fullPath,
        mtimeMs: entryStat.mtimeMs,
      };
    })
    .sort((a, b) => {
      if (b.mtimeMs !== a.mtimeMs) {
        return b.mtimeMs - a.mtimeMs;
      }
      return b.name.localeCompare(a.name);
    });

  const filesToDelete = existingBackups.slice(keepCount);
  for (const oldFile of filesToDelete) {
    fs.rmSync(oldFile.fullPath, { force: true });
  }

  const keptCount = Math.min(existingBackups.length, keepCount);
  const formattedDateTime = now.toLocaleString('pt-BR');

  console.log('');
  console.log('Backup concluído e validado com sucesso:');
  console.log(`- Arquivo: ${dumpFilePath}`);
  console.log(`- Tamanho: ${formatBytes(stats.size)}`);
  console.log(`- Data/hora: ${formattedDateTime}`);
  console.log(
    `- Retenção: ${keptCount} arquivo(s) mantido(s) (limite ${keepCount}; ${filesToDelete.length} antigo(s) removido(s)).`
  );
}

main();
