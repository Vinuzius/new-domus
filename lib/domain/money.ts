const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const brlInputFormatter = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const MAX_AMOUNT_CENTS = 999_999_999;
export const MIN_INSTALLMENT_COUNT = 2;
export const MAX_INSTALLMENT_COUNT = 60;
export type InstallmentAmountMode = 'installment' | 'total';

export function formatCentsToBRL(cents: number): string {
  if (!Number.isFinite(cents)) {
    return brlFormatter.format(0);
  }
  return brlFormatter.format(Math.trunc(cents) / 100);
}

export function formatCentsToInput(cents: number): string {
  if (!Number.isFinite(cents)) {
    return '0,00';
  }
  return brlInputFormatter.format(Math.trunc(cents) / 100);
}

export function formatExpenseDescription(
  description: string,
  installmentNumber?: number | null,
  installmentCount?: number | null,
  options?: { includeInstallmentSuffix?: boolean }
): string {
  const includeSuffix = options?.includeInstallmentSuffix ?? true;
  if (
    includeSuffix &&
    typeof installmentNumber === 'number' &&
    typeof installmentCount === 'number' &&
    installmentCount >= MIN_INSTALLMENT_COUNT &&
    installmentNumber >= 1 &&
    installmentNumber <= installmentCount
  ) {
    return `${description} (${installmentNumber}/${installmentCount})`;
  }
  return description;
}

export function buildInstallmentAmounts(params: {
  amountCents: number;
  amountMode: InstallmentAmountMode;
  installmentCount: number;
  startInstallment?: number;
}): { ok: true; amounts: number[]; totalCents: number } | { ok: false; error: string } {
  const { amountCents, amountMode, installmentCount, startInstallment = 1 } = params;

  if (
    !Number.isInteger(installmentCount) ||
    installmentCount < MIN_INSTALLMENT_COUNT ||
    installmentCount > MAX_INSTALLMENT_COUNT
  ) {
    return {
      ok: false,
      error: `O número de parcelas deve estar entre ${MIN_INSTALLMENT_COUNT} e ${MAX_INSTALLMENT_COUNT}.`,
    };
  }

  if (
    !Number.isInteger(startInstallment) ||
    startInstallment < 1 ||
    startInstallment > installmentCount
  ) {
    return {
      ok: false,
      error: 'A parcela inicial deve estar entre 1 e o número total de parcelas.',
    };
  }

  if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > MAX_AMOUNT_CENTS) {
    return {
      ok: false,
      error: 'Informe um valor positivo válido dentro do limite permitido.',
    };
  }

  const generatedCount = installmentCount - startInstallment + 1;

  if (amountMode === 'installment') {
    const totalCents = amountCents * generatedCount;
    if (!Number.isSafeInteger(totalCents) || totalCents > MAX_AMOUNT_CENTS) {
      return {
        ok: false,
        error: 'O valor total das parcelas excede o limite máximo permitido.',
      };
    }

    return {
      ok: true,
      amounts: Array.from({ length: generatedCount }, () => amountCents),
      totalCents,
    };
  }

  const base = Math.floor(amountCents / generatedCount);
  if (base < 1) {
    return {
      ok: false,
      error: 'O valor total deve garantir pelo menos R$ 0,01 para cada parcela gerada.',
    };
  }

  const remainder = amountCents - base * generatedCount;
  const amounts = Array.from({ length: generatedCount }, (_, index) =>
    index === 0 ? base + remainder : base
  );

  return {
    ok: true,
    amounts,
    totalCents: amountCents,
  };
}

/**
 * Aplica máscara monetária da direita para a esquerda em dígitos digitados ou colados.
 * Os dois últimos dígitos são sempre os centavos (ex.: "2" -> "0,02", "11822" -> "118,22").
 */
export function parseMaskCurrencyInput(
  raw: string,
  previousCents: number | null = null
): { cents: number | null; formatted: string } {
  if (typeof raw !== 'string') {
    return previousCents !== null
      ? { cents: previousCents, formatted: formatCentsToInput(previousCents) }
      : { cents: null, formatted: '' };
  }

  const digits = raw.replace(/\D/g, '');
  if (digits.length === 0) {
    return { cents: null, formatted: '' };
  }

  if (previousCents === 0 && digits === '00' && raw.trim().length < 4) {
    return { cents: null, formatted: '' };
  }

  const parsed = Number.parseInt(digits, 10);
  if (!Number.isSafeInteger(parsed)) {
    if (previousCents !== null) {
      return { cents: previousCents, formatted: formatCentsToInput(previousCents) };
    }
    return { cents: null, formatted: '' };
  }

  if (parsed > MAX_AMOUNT_CENTS) {
    if (previousCents !== null) {
      return { cents: previousCents, formatted: formatCentsToInput(previousCents) };
    }

    let truncated = digits;
    while (truncated.length > 0 && Number.parseInt(truncated, 10) > MAX_AMOUNT_CENTS) {
      truncated = truncated.slice(0, -1);
    }
    if (!truncated) {
      return { cents: null, formatted: '' };
    }
    const clampedCents = Number.parseInt(truncated, 10);
    return { cents: clampedCents, formatted: formatCentsToInput(clampedCents) };
  }

  return { cents: parsed, formatted: formatCentsToInput(parsed) };
}

/**
 * Converte texto monetário em BRL (ex.: "1.234,56", "R$ 49,90", "100.5", "-25,00")
 * para centavos inteiros usando manipulação de string, sem aritmética de ponto flutuante.
 */
export function parseBRLInputToCents(raw: string): number | null {
  if (typeof raw !== 'string') {
    return null;
  }

  let normalized = raw.trim();
  if (!normalized) {
    return null;
  }

  normalized = normalized.replace(/^R\$\s*/i, '').replace(/\s+/g, '');

  let isNegative = false;
  if (normalized.startsWith('-')) {
    isNegative = true;
    normalized = normalized.slice(1);
  } else if (normalized.startsWith('+')) {
    normalized = normalized.slice(1);
  }

  if (!normalized) {
    return null;
  }

  // Rejeita caracteres fora de dígitos, ponto e vírgula
  if (!/^[0-9.,]+$/.test(normalized)) {
    return null;
  }

  const commaCount = (normalized.match(/,/g) ?? []).length;
  const dotCount = (normalized.match(/\./g) ?? []).length;

  let integerPart = '';
  let decimalPart = '';

  if (commaCount > 1) {
    return null;
  }

  if (commaCount === 1) {
    // Formato pt-BR: pontos são separadores de milhar, vírgula é separador decimal
    const [intRaw, decRaw] = normalized.split(',');
    if (dotCount > 0 && !/^\d{1,3}(\.\d{3})*$/.test(intRaw)) {
      return null;
    }
    integerPart = intRaw.replace(/\./g, '');
    decimalPart = decRaw;
  } else if (dotCount === 1) {
    // Formato com um ponto: pode ser milhar ("1.000") ou decimal ("49.90" / "49.5")
    const [left, right] = normalized.split('.');
    if (right.length === 3 && left.length >= 1 && left.length <= 3 && left !== '0') {
      integerPart = left + right;
      decimalPart = '';
    } else if (right.length >= 1 && right.length <= 2) {
      integerPart = left;
      decimalPart = right;
    } else {
      return null;
    }
  } else if (dotCount > 1) {
    // Vários pontos só são válidos como separadores de milhar ("1.234.567")
    if (!/^\d{1,3}(\.\d{3})+$/.test(normalized)) {
      return null;
    }
    integerPart = normalized.replace(/\./g, '');
    decimalPart = '';
  } else {
    integerPart = normalized;
    decimalPart = '';
  }

  if (!/^\d+$/.test(integerPart)) {
    return null;
  }
  if (decimalPart.length > 2 || (decimalPart.length > 0 && !/^\d+$/.test(decimalPart))) {
    return null;
  }

  const paddedDecimal = decimalPart.padEnd(2, '0');
  const reais = Number.parseInt(integerPart, 10);
  const centavos = Number.parseInt(paddedDecimal, 10);

  if (!Number.isSafeInteger(reais) || !Number.isSafeInteger(centavos)) {
    return null;
  }

  const total = reais * 100 + centavos;
  if (!Number.isSafeInteger(total) || total > MAX_AMOUNT_CENTS) {
    return null;
  }

  if (total === 0) {
    return 0;
  }

  return isNegative ? -total : total;
}
