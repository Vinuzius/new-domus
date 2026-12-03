import { z } from 'zod';
import { getTodayCivilDate, isValidCivilDate } from './dates';

export const PAYMENT_STATUS_VALUES = ['paid', 'pending', 'overdue'] as const;

export type PaymentStatus = (typeof PAYMENT_STATUS_VALUES)[number];

export const DEFAULT_PAYMENT_STATUS: PaymentStatus = 'pending';

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  paid: 'Pago',
  pending: 'Pendente',
  overdue: 'Atrasado',
};

export const PAYMENT_STATUS_FILTER_SLUGS = ['pago', 'pendente', 'atrasado'] as const;

export type PaymentStatusFilterSlug = (typeof PAYMENT_STATUS_FILTER_SLUGS)[number];

export const PAYMENT_STATUS_SLUG_TO_STATUS: Record<
  PaymentStatusFilterSlug,
  PaymentStatus
> = {
  pago: 'paid',
  pendente: 'pending',
  atrasado: 'overdue',
};

export const PAYMENT_STATUS_TO_SLUG: Record<
  PaymentStatus,
  PaymentStatusFilterSlug
> = {
  paid: 'pago',
  pending: 'pendente',
  overdue: 'atrasado',
};

export const PAYMENT_STATUS_FILTER_OPTIONS: ReadonlyArray<{
  slug: PaymentStatusFilterSlug;
  status: PaymentStatus;
  label: string;
}> = [
  { slug: 'pago', status: 'paid', label: 'Pagas' },
  { slug: 'pendente', status: 'pending', label: 'Pendentes' },
  { slug: 'atrasado', status: 'overdue', label: 'Atrasadas' },
];

export const MAX_PAYMENT_STATUS_BATCH_SIZE = 200;

const uuidRegex =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const paymentStatusSchema = z.enum(PAYMENT_STATUS_VALUES, {
  error: 'Situação de pagamento inválida.',
});

export const optionalPaidDateSchema = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((val, ctx) => {
    if (val === undefined) {
      return undefined;
    }
    if (val === null || val.length === 0) {
      return null;
    }
    if (!isValidCivilDate(val)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Informe uma data de pagamento válida (AAAA-MM-DD).',
      });
      return z.NEVER;
    }
    return val;
  });

export const batchExpensePaymentStatusSchema = z
  .object({
    ids: z
      .array(
        z.string().trim().regex(uuidRegex, 'Identificador de despesa inválido.'),
        { error: 'Informe as despesas para atualizar.' }
      )
      .min(1, 'Selecione pelo menos uma despesa.')
      .max(
        MAX_PAYMENT_STATUS_BATCH_SIZE,
        `Selecione no máximo ${MAX_PAYMENT_STATUS_BATCH_SIZE} despesas por vez.`
      ),
    status: paymentStatusSchema,
    paidDate: optionalPaidDateSchema,
  })
  .superRefine((data, ctx) => {
    if (data.status !== 'paid' && data.paidDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['paidDate'],
        message:
          'A data de pagamento só pode ser informada quando a situação for Pago.',
      });
    }
  });

export type BatchExpensePaymentStatusInput = z.infer<
  typeof batchExpensePaymentStatusSchema
>;

export function isPaymentStatus(value: unknown): value is PaymentStatus {
  return (
    typeof value === 'string' &&
    (PAYMENT_STATUS_VALUES as readonly string[]).includes(value)
  );
}

export function parsePaymentStatusFilterValue(
  raw: unknown
): PaymentStatus | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  if (normalized in PAYMENT_STATUS_SLUG_TO_STATUS) {
    return PAYMENT_STATUS_SLUG_TO_STATUS[normalized as PaymentStatusFilterSlug];
  }
  if (isPaymentStatus(normalized)) {
    return normalized;
  }
  return null;
}

export function parsePaymentStatusUrlSlug(
  raw: unknown
): '' | PaymentStatusFilterSlug {
  const status = parsePaymentStatusFilterValue(raw);
  return status ? PAYMENT_STATUS_TO_SLUG[status] : '';
}

export function resolvePaymentStatusFields(params: {
  status: PaymentStatus;
  paidDate?: string | null;
  today?: string;
}):
  | { ok: true; paymentStatus: PaymentStatus; paidAt: string | null }
  | { ok: false; error: string } {
  if (!isPaymentStatus(params.status)) {
    return { ok: false, error: 'Situação de pagamento inválida.' };
  }

  const trimmedDate =
    typeof params.paidDate === 'string' ? params.paidDate.trim() : params.paidDate;

  if (trimmedDate !== undefined && trimmedDate !== null && trimmedDate !== '') {
    if (!isValidCivilDate(trimmedDate)) {
      return {
        ok: false,
        error: 'Informe uma data de pagamento válida (AAAA-MM-DD).',
      };
    }
    if (params.status !== 'paid') {
      return {
        ok: false,
        error:
          'A data de pagamento só pode ser informada quando a situação for Pago.',
      };
    }
    return {
      ok: true,
      paymentStatus: 'paid',
      paidAt: trimmedDate,
    };
  }

  if (params.status === 'paid') {
    const resolvedToday = params.today ?? getTodayCivilDate();
    return {
      ok: true,
      paymentStatus: 'paid',
      paidAt: resolvedToday,
    };
  }

  return {
    ok: true,
    paymentStatus: params.status,
    paidAt: null,
  };
}

export interface PaymentStatusSummaryBucket {
  status: PaymentStatus;
  count: number;
  totalCents: number;
}

export type PaymentStatusSummaryMap = Record<
  PaymentStatus,
  PaymentStatusSummaryBucket
>;

export function createEmptyPaymentStatusSummary(): PaymentStatusSummaryMap {
  return {
    paid: { status: 'paid', count: 0, totalCents: 0 },
    pending: { status: 'pending', count: 0, totalCents: 0 },
    overdue: { status: 'overdue', count: 0, totalCents: 0 },
  };
}

export function summarizeExpensesByPaymentStatus(
  items: ReadonlyArray<{
    paymentStatus?: PaymentStatus | null;
    amountCents: number;
  }>
): PaymentStatusSummaryMap {
  const summary = createEmptyPaymentStatusSummary();
  for (const item of items) {
    const status = isPaymentStatus(item.paymentStatus)
      ? item.paymentStatus
      : DEFAULT_PAYMENT_STATUS;
    summary[status].count += 1;
    summary[status].totalCents += Math.trunc(item.amountCents);
  }
  return summary;
}
