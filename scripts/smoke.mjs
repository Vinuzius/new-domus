import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TOTAL_TIMEOUT_MS = 120_000;
const DEFAULT_BASE_URL = 'http://localhost:3000';
const DEFAULT_MAX_MS = 4000;

const PROTECTED_ROUTES = [
  { path: '/', heading: 'Resumo financeiro' },
  { path: '/despesas', heading: 'Despesas' },
  { path: '/recorrentes', heading: 'Despesas recorrentes' },
  { path: '/categorias', heading: 'Categorias' },
  { path: '/pessoas', heading: 'Pessoas e responsáveis' },
  { path: '/contas', heading: 'Contas bancárias' },
  { path: '/configuracoes', heading: 'Configurações' },
];

const ERROR_TEXT_MARKERS = [
  'Application error',
  'Internal Server Error',
  'Não foi possível consultar o banco de dados',
  'Não foi possível concluir a atualização da página',
  'A conexão foi interrompida',
  'Configuração do servidor pendente',
];

function parseEnvFile(filePath) {
  const values = new Map();
  if (!fs.existsSync(filePath)) {
    return values;
  }

  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const line = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;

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

function formatTable(rows) {
  const headers = ['Passo', 'Tempo', 'Status', 'Detalhes'];
  const colWidths = [
    Math.max(headers[0].length, ...rows.map((r) => r.step.length)),
    Math.max(headers[1].length, ...rows.map((r) => r.time.length)),
    Math.max(headers[2].length, ...rows.map((r) => r.status.length)),
    Math.max(headers[3].length, ...rows.map((r) => r.details.length)),
  ];

  const padRow = (cols) =>
    `| ${cols.map((c, idx) => c.padEnd(colWidths[idx], ' ')).join(' | ')} |`;
  const separator = `+-${colWidths.map((w) => '-'.repeat(w)).join('-+-')}-+`;

  console.log(separator);
  console.log(padRow(headers));
  console.log(separator);
  for (const row of rows) {
    console.log(padRow([row.step, row.time, row.status, row.details]));
  }
  console.log(separator);
}

async function verifyProtectedPage(
  page,
  expectedPath,
  expectedHeading,
  timeoutMs,
  { allowLoginRedirect = true } = {}
) {
  try {
    await page.waitForURL(
      (url) => {
        try {
          const pathname = new URL(url).pathname;
          if (pathname === expectedPath) return true;
          return allowLoginRedirect && pathname === '/login';
        } catch {
          return false;
        }
      },
      { timeout: timeoutMs }
    );
  } catch (error) {
    if (!allowLoginRedirect) {
      throw new Error('Login não redirecionou para /');
    }
    throw error;
  }

  const currentPath = new URL(page.url()).pathname;
  if (currentPath === '/login') {
    throw new Error('Redirecionado para /login (sessão ausente ou expirada)');
  }
  if (currentPath !== expectedPath) {
    throw new Error(`Rota inesperada: ${currentPath}`);
  }

  const headingLocator = page.locator('main h1').first();
  await headingLocator.waitFor({ state: 'visible', timeout: timeoutMs });

  await page.waitForFunction(
    (expected) => {
      const h1 = document.querySelector('main h1');
      if (!h1) return false;
      return (h1.textContent || '').includes(expected);
    },
    expectedHeading,
    { timeout: timeoutMs }
  );

  const bodyText = await page.locator('body').innerText({ timeout: timeoutMs });
  for (const marker of ERROR_TEXT_MARKERS) {
    if (bodyText.includes(marker)) {
      throw new Error(`Mensagem de erro detectada na página: "${marker}"`);
    }
  }
}

async function runStep(results, stepErrors, stepName, maxMs, fn) {
  stepErrors.length = 0;
  const startedAt = performance.now();

  try {
    const details = await fn();
    const elapsedMs = Math.round(performance.now() - startedAt);

    if (stepErrors.length > 0) {
      results.push({
        step: stepName,
        time: `${elapsedMs} ms`,
        status: 'FALHA',
        details: `Erro(s) no console JS: ${stepErrors[0]}`,
      });
      return false;
    }

    if (elapsedMs > maxMs) {
      results.push({
        step: stepName,
        time: `${elapsedMs} ms`,
        status: 'FALHA',
        details: `Tempo excedeu o limite de ${maxMs} ms`,
      });
      return false;
    }

    results.push({
      step: stepName,
      time: `${elapsedMs} ms`,
      status: 'OK',
      details: details || '-',
    });
    return true;
  } catch (error) {
    const elapsedMs = Math.round(performance.now() - startedAt);
    const message =
      error instanceof Error ? error.message.split('\n')[0] : 'Erro inesperado';
    results.push({
      step: stepName,
      time: `${elapsedMs} ms`,
      status: 'FALHA',
      details: message,
    });
    return false;
  }
}

async function main() {
  const scriptStartedAt = performance.now();
  const envFileValues = parseEnvFile(path.resolve(process.cwd(), '.env.local'));

  const rawBaseUrl = getConfigValue(envFileValues, 'SMOKE_BASE_URL') || DEFAULT_BASE_URL;
  let baseUrl;
  try {
    const parsed = new URL(rawBaseUrl);
    baseUrl = parsed.toString().replace(/\/+$/, '');
  } catch {
    console.error(`Erro: SMOKE_BASE_URL inválida: ${rawBaseUrl}`);
    process.exit(1);
  }

  const rawMaxMs = getConfigValue(envFileValues, 'SMOKE_MAX_MS');
  const maxMs = rawMaxMs ? Number(rawMaxMs) : DEFAULT_MAX_MS;
  if (!Number.isInteger(maxMs) || maxMs < 100) {
    console.error('Erro: SMOKE_MAX_MS deve ser um número inteiro >= 100.');
    process.exit(1);
  }

  const accessPassword = getConfigValue(envFileValues, 'APP_ACCESS_PASSWORD');
  if (!accessPassword) {
    console.error(
      'Erro: APP_ACCESS_PASSWORD não está definida no ambiente nem no .env.local.'
    );
    process.exit(1);
  }

  console.log(`Domus Finance — Teste de fumaça (somente leitura)`);
  console.log(`Alvo: ${baseUrl} | Limite por passo: ${maxMs} ms | Timeout total: ${TOTAL_TIMEOUT_MS / 1000} s`);
  console.log('');

  let browser = null;
  let watchdog = null;
  const results = [];
  const stepErrors = [];

  try {
    const timeoutPromise = new Promise((_, reject) => {
      watchdog = setTimeout(() => {
        reject(new Error('Timeout total de 2 minutos atingido pelo teste de fumaça.'));
      }, TOTAL_TIMEOUT_MS);
    });

    const executeSmoke = async () => {
      try {
        browser = await chromium.launch({ headless: true });
      } catch (launchError) {
        const msg =
          launchError instanceof Error ? launchError.message : String(launchError);
        if (msg.includes('Executable') || msg.includes('playwright')) {
          throw new Error(
            'Chromium do Playwright não encontrado. Execute: corepack pnpm exec playwright install chromium'
          );
        }
        throw launchError;
      }

      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
      });
      const page = await context.newPage();

      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          stepErrors.push(msg.text());
        }
      });
      page.on('pageerror', (err) => {
        stepErrors.push(err.message);
      });

      const loginPageOk = await runStep(results, stepErrors, 'GET /login', maxMs, async () => {
        await page.goto(`${baseUrl}/login`, {
          waitUntil: 'domcontentloaded',
          timeout: maxMs,
        });
        await page.locator('#access-password').waitFor({ state: 'visible', timeout: maxMs });
        return 'Formulário visível';
      });

      if (!loginPageOk) {
        return;
      }

      const loginSubmitOk = await runStep(
        results,
        stepErrors,
        'Login (POST /api/auth/login)',
        maxMs,
        async () => {
          await page.locator('#access-password').fill(accessPassword);
          await page.locator('button[type="submit"]').click();
          await verifyProtectedPage(page, '/', 'Resumo financeiro', maxMs, {
            allowLoginRedirect: false,
          });
          return 'Sessão autenticada';
        }
      );

      if (!loginSubmitOk) {
        return;
      }

      for (const route of PROTECTED_ROUTES) {
        await runStep(results, stepErrors, `Página ${route.path}`, maxMs, async () => {
          await page.goto(`${baseUrl}${route.path}`, {
            waitUntil: 'domcontentloaded',
            timeout: maxMs,
          });
          await verifyProtectedPage(page, route.path, route.heading, maxMs);
          return route.heading;
        });
      }

      for (let round = 1; round <= 3; round += 1) {
        for (const route of PROTECTED_ROUTES) {
          await runStep(
            results,
            stepErrors,
            `Nav rápida R${round} ${route.path}`,
            maxMs,
            async () => {
              const navLink = page
                .locator(`nav[aria-label="Navegação principal"] a[href="${route.path}"]`)
                .first();
              await navLink.waitFor({ state: 'visible', timeout: maxMs });
              await navLink.click({ timeout: maxMs });
              await verifyProtectedPage(page, route.path, route.heading, maxMs);
              return route.heading;
            }
          );
        }
      }

      await runStep(results, stepErrors, 'GET /api/health', maxMs, async () => {
        const response = await context.request.get(`${baseUrl}/api/health`, {
          timeout: maxMs,
        });
        if (response.status() !== 200) {
          throw new Error(`Status HTTP inesperado: ${response.status()}`);
        }
        const payload = await response.json().catch(() => null);
        if (!payload || payload.ok !== true) {
          throw new Error('Resposta JSON inválida em /api/health');
        }
        return 'HTTP 200 (ok: true)';
      });

      await runStep(
        results,
        stepErrors,
        'GET /api/expenses/export',
        maxMs,
        async () => {
          const response = await context.request.get(`${baseUrl}/api/expenses/export`, {
            timeout: maxMs,
          });
          if (response.status() !== 200) {
            throw new Error(`Status HTTP inesperado: ${response.status()}`);
          }
          const contentType = (response.headers()['content-type'] || '').toLowerCase();
          if (!contentType.includes('text/csv')) {
            throw new Error(`Content-Type inesperado: ${contentType || '(vazio)'}`);
          }
          return 'HTTP 200 (text/csv)';
        }
      );
    };

    await Promise.race([executeSmoke(), timeoutPromise]);
  } catch (fatalError) {
    const message =
      fatalError instanceof Error ? fatalError.message : 'Erro fatal no teste de fumaça.';
    results.push({
      step: 'Execução geral',
      time: `${Math.round(performance.now() - scriptStartedAt)} ms`,
      status: 'FALHA',
      details: message,
    });
  } finally {
    if (watchdog) {
      clearTimeout(watchdog);
    }
    if (browser) {
      await browser.close().catch(() => {});
    }
  }

  if (results.length > 0) {
    formatTable(results);
  }

  const totalSteps = results.length;
  const passedCount = results.filter((r) => r.status === 'OK').length;
  const failedCount = totalSteps - passedCount;
  const totalElapsedMs = Math.round(performance.now() - scriptStartedAt);

  console.log('');
  console.log(
    `Resumo: ${passedCount}/${totalSteps} passo(s) OK, ${failedCount} falha(s) | Tempo total: ${totalElapsedMs} ms`
  );

  process.exit(failedCount === 0 && totalSteps > 0 ? 0 : 1);
}

main();
