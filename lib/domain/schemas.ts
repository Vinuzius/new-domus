import { z } from 'zod';
import { isValidCivilDate, isValidYearMonth } from './dates';
import {
  buildInstallmentAmounts,
  MAX_AMOUNT_CENTS,
  MAX_INSTALLMENT_COUNT,
  MIN_INSTALLMENT_COUNT,
  parseBRLInputToCents,
} from './money';
import {
  optionalPaidDateSchema,
  parsePaymentStatusFilterValue,
  paymentStatusSchema,
} from './payment-status';

const uuidRegex =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const idSchema = z
  .string()
  .trim()
  .regex(uuidRegex, 'Identificador inválido.');

export const loginSchema = z.object({
  password: z
    .string()
    .min(1, 'Informe a senha de acesso.')
    .max(256, 'Senha excede o limite permitido.'),
});

export const categorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'O nome da categoria deve ter pelo menos 2 caracteres.')
    .max(60, 'O nome da categoria pode ter no máximo 60 caracteres.'),
});

export const personSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'O nome do responsável deve ter pelo menos 2 caracteres.')
    .max(60, 'O nome do responsável pode ter no máximo 60 caracteres.'),
});

export const personDefaultSchema = z.object({
  isDefault: z.boolean({
    error: 'Informe se a pessoa deve ser marcada como responsável padrão.',
  }),
});

export const bankAccountDefaultSchema = z.object({
  isDefault: z.boolean({
    error: 'Informe se a conta deve ser marcada como conta padrão.',
  }),
});

export const bankAccountFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'O nome da conta deve ter pelo menos 2 caracteres.')
    .max(80, 'O nome da conta pode ter no máximo 80 caracteres.'),
  institution: z
    .string()
    .trim()
    .max(80, 'O nome da instituição pode ter no máximo 80 caracteres.')
    .optional()
    .transform((val) => (val && val.length > 0 ? val : null)),
  initialBalance: z
    .string()
    .trim()
    .default('0,00')
    .transform((val, ctx) => {
      const normalized = val.length === 0 ? '0,00' : val;
      const cents = parseBRLInputToCents(normalized);
      if (cents === null) {
        ctx.addIssue({
          code: 'custom',
          message: 'Informe um saldo inicial válido em reais (ex.: 1.250,00).',
        });
        return z.NEVER;
      }
      return cents;
    }),
});

export const bankAccountInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'O nome da conta deve ter pelo menos 2 caracteres.')
    .max(80, 'O nome da conta pode ter no máximo 80 caracteres.'),
  institution: z
    .string()
    .trim()
    .max(80, 'O nome da instituição pode ter no máximo 80 caracteres.')
    .nullable()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : null)),
  initialBalanceCents: z
    .number()
    .int('O saldo inicial deve ser representado em centavos inteiros.')
    .min(-999_999_999, 'Valor abaixo do limite permitido.')
    .max(999_999_999, 'Valor acima do limite permitido.'),
});

export const expenseFormSchema = z
  .object({
    description: z
      .string()
      .trim()
      .min(2, 'A descrição deve ter pelo menos 2 caracteres.')
      .max(140, 'A descrição pode ter no máximo 140 caracteres.'),
    amount: z
      .string()
      .trim()
      .min(1, 'Informe o valor da despesa.')
      .transform((val, ctx) => {
        const cents = parseBRLInputToCents(val);
        if (cents === null || cents <= 0) {
          ctx.addIssue({
            code: 'custom',
            message: 'Informe um valor positivo válido em reais (ex.: 89,90).',
          });
          return z.NEVER;
        }
        return cents;
      }),
    date: z
      .string()
      .trim()
      .refine(isValidCivilDate, 'Selecione uma data válida (AAAA-MM-DD).'),
    categoryId: z
      .string()
      .trim()
      .regex(uuidRegex, 'Selecione uma categoria válida.'),
    personId: z
      .string()
      .trim()
      .regex(uuidRegex, 'Selecione um responsável válido.'),
    bankAccountId: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((val, ctx) => {
        if (!val || val.length === 0) {
          return null;
        }
        if (!uuidRegex.test(val)) {
          ctx.addIssue({
            code: 'custom',
            message: 'Selecione uma conta bancária válida.',
          });
          return z.NEVER;
        }
        return val;
      }),
    paymentStatus: paymentStatusSchema.optional(),
    paidDate: optionalPaidDateSchema,
  })
  .superRefine((data, ctx) => {
    if (data.paymentStatus && data.paymentStatus !== 'paid' && data.paidDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['paidDate'],
        message:
          'A data de pagamento só pode ser informada quando a situação for Pago.',
      });
    }
  });

export const expenseInputSchema = z
  .object({
    description: z
      .string()
      .trim()
      .min(2, 'A descrição deve ter pelo menos 2 caracteres.')
      .max(140, 'A descrição pode ter no máximo 140 caracteres.'),
    amountCents: z
      .number()
      .int('O valor da despesa deve ser um número inteiro em centavos.')
      .positive('O valor da despesa deve ser maior que zero.')
      .max(999_999_999, 'Valor acima do limite permitido.'),
    date: z
      .string()
      .trim()
      .refine(isValidCivilDate, 'Selecione uma data válida (AAAA-MM-DD).'),
    categoryId: z
      .string()
      .trim()
      .regex(uuidRegex, 'Selecione uma categoria válida.'),
    personId: z
      .string()
      .trim()
      .regex(uuidRegex, 'Selecione um responsável válido.'),
    bankAccountId: z
      .string()
      .trim()
      .regex(uuidRegex, 'Selecione uma conta bancária válida.')
      .nullable()
      .optional()
      .transform((val) => val ?? null),
    paymentStatus: paymentStatusSchema.optional(),
    paidDate: optionalPaidDateSchema,
  })
  .superRefine((data, ctx) => {
    if (data.paymentStatus && data.paymentStatus !== 'paid' && data.paidDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['paidDate'],
        message:
          'A data de pagamento só pode ser informada quando a situação for Pago.',
      });
    }
  });

export const yearMonthSchema = z
  .string()
  .trim()
  .refine(isValidYearMonth, 'Competência mensal inválida (AAAA-MM).');

export const EXPENSE_SORT_VALUES = [
  'date_desc',
  'date_asc',
  'amount_desc',
  'amount_asc',
] as const;

export type ExpenseSortOption = (typeof EXPENSE_SORT_VALUES)[number];

export const expenseFilterSchema = z
  .object({
    q: z
      .string()
      .trim()
      .max(100, 'A pesquisa pode ter no máximo 100 caracteres.')
      .optional()
      .transform((val) => (val && val.length > 0 ? val : undefined)),
    startDate: z
      .string()
      .trim()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : undefined))
      .refine(
        (val) => val === undefined || isValidCivilDate(val),
        'Data inicial inválida (AAAA-MM-DD).'
      ),
    endDate: z
      .string()
      .trim()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : undefined))
      .refine(
        (val) => val === undefined || isValidCivilDate(val),
        'Data final inválida (AAAA-MM-DD).'
      ),
    categoryId: z
      .string()
      .trim()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : undefined))
      .refine(
        (val) => val === undefined || uuidRegex.test(val),
        'Filtro de categoria inválido.'
      ),
    personId: z
      .string()
      .trim()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : undefined))
      .refine(
        (val) => val === undefined || uuidRegex.test(val),
        'Filtro de responsável inválido.'
      ),
    bankAccountId: z
      .string()
      .trim()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : undefined))
      .refine(
        (val) => val === undefined || uuidRegex.test(val),
        'Filtro de conta bancária inválido.'
      ),
    paymentStatus: z
      .string()
      .trim()
      .optional()
      .transform((val, ctx) => {
        if (!val || val.length === 0) {
          return undefined;
        }
        const parsedStatus = parsePaymentStatusFilterValue(val);
        if (!parsedStatus) {
          ctx.addIssue({
            code: 'custom',
            message: 'Filtro de situação inválido.',
          });
          return z.NEVER;
        }
        return parsedStatus;
      }),
    sort: z.enum(EXPENSE_SORT_VALUES).optional().default('date_desc'),
  })
  .refine(
    (data) => !data.startDate || !data.endDate || data.startDate <= data.endDate,
    {
      message: 'A data inicial não pode ser posterior à data final.',
      path: ['startDate'],
    }
  );

export const financialSettingsSchema = z.object({
  cycleStartDay: z
    .number({ error: 'Informe um dia de início entre 1 e 28.' })
    .int('O dia de início do ciclo deve ser um número inteiro.')
    .min(1, 'O dia de início do ciclo deve ser no mínimo 1.')
    .max(28, 'O dia de início do ciclo deve ser no máximo 28.'),
});

export const EXPENSE_DELETE_SCOPES = ['single', 'following', 'all'] as const;
export type ExpenseDeleteScope = (typeof EXPENSE_DELETE_SCOPES)[number];
export const expenseDeleteScopeSchema = z.enum(EXPENSE_DELETE_SCOPES);

export const INSTALLMENT_AMOUNT_MODES = ['installment', 'total'] as const;

const nullableBankAccountIdFormField = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((val, ctx) => {
    if (!val || val.length === 0) {
      return null;
    }
    if (!uuidRegex.test(val)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Selecione uma conta bancária válida.',
      });
      return z.NEVER;
    }
    return val;
  });

const nullableBankAccountIdInputField = z
  .string()
  .trim()
  .regex(uuidRegex, 'Selecione uma conta bancária válida.')
  .nullable()
  .optional()
  .transform((val) => val ?? null);

export const installmentExpenseFormSchema = z
  .object({
    description: z
      .string()
      .trim()
      .min(2, 'A descrição deve ter pelo menos 2 caracteres.')
      .max(140, 'A descrição pode ter no máximo 140 caracteres.'),
    amount: z
      .string()
      .trim()
      .min(1, 'Informe o valor da despesa.')
      .transform((val, ctx) => {
        const cents = parseBRLInputToCents(val);
        if (cents === null || cents <= 0 || cents > MAX_AMOUNT_CENTS) {
          ctx.addIssue({
            code: 'custom',
            message: 'Informe um valor positivo válido em reais (ex.: 89,90).',
          });
          return z.NEVER;
        }
        return cents;
      }),
    amountMode: z.enum(INSTALLMENT_AMOUNT_MODES).default('installment'),
    installmentCount: z
      .number({ error: 'Informe o número de parcelas entre 2 e 60.' })
      .int('O número de parcelas deve ser um número inteiro.')
      .min(
        MIN_INSTALLMENT_COUNT,
        `O número mínimo de parcelas é ${MIN_INSTALLMENT_COUNT}.`
      )
      .max(
        MAX_INSTALLMENT_COUNT,
        `O número máximo de parcelas é ${MAX_INSTALLMENT_COUNT}.`
      ),
    startInstallment: z
      .number({ error: 'Informe a parcela inicial.' })
      .int('A parcela inicial deve ser um número inteiro.')
      .min(1, 'A parcela inicial deve ser no mínimo 1.')
      .max(
        MAX_INSTALLMENT_COUNT,
        `A parcela inicial pode ser no máximo ${MAX_INSTALLMENT_COUNT}.`
      )
      .default(1),
    firstDate: z
      .string()
      .trim()
      .refine(isValidCivilDate, 'Selecione uma data válida (AAAA-MM-DD).'),
    categoryId: z
      .string()
      .trim()
      .regex(uuidRegex, 'Selecione uma categoria válida.'),
    personId: z
      .string()
      .trim()
      .regex(uuidRegex, 'Selecione um responsável válido.'),
    bankAccountId: nullableBankAccountIdFormField,
  })
  .superRefine((data, ctx) => {
    if (data.startInstallment > data.installmentCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['startInstallment'],
        message: 'A parcela inicial não pode ser maior que o número de parcelas.',
      });
      return;
    }

    const split = buildInstallmentAmounts({
      amountCents: data.amount,
      amountMode: data.amountMode,
      installmentCount: data.installmentCount,
      startInstallment: data.startInstallment,
    });

    if (!split.ok) {
      ctx.addIssue({
        code: 'custom',
        path: ['amount'],
        message: split.error,
      });
    }
  });

export const installmentExpenseInputSchema = z
  .object({
    description: z
      .string()
      .trim()
      .min(2, 'A descrição deve ter pelo menos 2 caracteres.')
      .max(140, 'A descrição pode ter no máximo 140 caracteres.'),
    amountCents: z
      .number()
      .int('O valor deve ser um número inteiro em centavos.')
      .positive('O valor deve ser maior que zero.')
      .max(MAX_AMOUNT_CENTS, 'Valor acima do limite permitido.'),
    amountMode: z.enum(INSTALLMENT_AMOUNT_MODES).default('installment'),
    installmentCount: z
      .number({ error: 'Informe o número de parcelas entre 2 e 60.' })
      .int('O número de parcelas deve ser um número inteiro.')
      .min(
        MIN_INSTALLMENT_COUNT,
        `O número mínimo de parcelas é ${MIN_INSTALLMENT_COUNT}.`
      )
      .max(
        MAX_INSTALLMENT_COUNT,
        `O número máximo de parcelas é ${MAX_INSTALLMENT_COUNT}.`
      ),
    startInstallment: z
      .number({ error: 'Informe a parcela inicial.' })
      .int('A parcela inicial deve ser um número inteiro.')
      .min(1, 'A parcela inicial deve ser no mínimo 1.')
      .max(
        MAX_INSTALLMENT_COUNT,
        `A parcela inicial pode ser no máximo ${MAX_INSTALLMENT_COUNT}.`
      )
      .default(1),
    firstDate: z
      .string()
      .trim()
      .refine(isValidCivilDate, 'Selecione uma data válida (AAAA-MM-DD).'),
    categoryId: z
      .string()
      .trim()
      .regex(uuidRegex, 'Selecione uma categoria válida.'),
    personId: z
      .string()
      .trim()
      .regex(uuidRegex, 'Selecione um responsável válido.'),
    bankAccountId: nullableBankAccountIdInputField,
  })
  .superRefine((data, ctx) => {
    if (data.startInstallment > data.installmentCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['startInstallment'],
        message: 'A parcela inicial não pode ser maior que o número de parcelas.',
      });
      return;
    }

    const split = buildInstallmentAmounts({
      amountCents: data.amountCents,
      amountMode: data.amountMode,
      installmentCount: data.installmentCount,
      startInstallment: data.startInstallment,
    });

    if (!split.ok) {
      ctx.addIssue({
        code: 'custom',
        path: ['amountCents'],
        message: split.error,
      });
    }
  });

const optionalEndDateField = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((val, ctx) => {
    if (!val || val.length === 0) {
      return null;
    }
    if (!isValidCivilDate(val)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Selecione uma data final válida (AAAA-MM-DD).',
      });
      return z.NEVER;
    }
    return val;
  });

export const recurringExpenseFormSchema = z
  .object({
    description: z
      .string()
      .trim()
      .min(2, 'A descrição deve ter pelo menos 2 caracteres.')
      .max(140, 'A descrição pode ter no máximo 140 caracteres.'),
    amount: z
      .string()
      .trim()
      .min(1, 'Informe o valor da despesa.')
      .transform((val, ctx) => {
        const cents = parseBRLInputToCents(val);
        if (cents === null || cents <= 0 || cents > MAX_AMOUNT_CENTS) {
          ctx.addIssue({
            code: 'custom',
            message: 'Informe um valor positivo válido em reais (ex.: 89,90).',
          });
          return z.NEVER;
        }
        return cents;
      }),
    startDate: z
      .string()
      .trim()
      .refine(
        isValidCivilDate,
        'Selecione uma data inicial válida (AAAA-MM-DD).'
      ),
    endDate: optionalEndDateField,
    categoryId: z
      .string()
      .trim()
      .regex(uuidRegex, 'Selecione uma categoria válida.'),
    personId: z
      .string()
      .trim()
      .regex(uuidRegex, 'Selecione um responsável válido.'),
    bankAccountId: nullableBankAccountIdFormField,
  })
  .superRefine((data, ctx) => {
    if (data.endDate && data.endDate < data.startDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'A data final deve ser igual ou posterior à data inicial.',
      });
    }
  });

export const recurringExpenseInputSchema = z
  .object({
    description: z
      .string()
      .trim()
      .min(2, 'A descrição deve ter pelo menos 2 caracteres.')
      .max(140, 'A descrição pode ter no máximo 140 caracteres.'),
    amountCents: z
      .number()
      .int('O valor deve ser um número inteiro em centavos.')
      .positive('O valor deve ser maior que zero.')
      .max(MAX_AMOUNT_CENTS, 'Valor acima do limite permitido.'),
    startDate: z
      .string()
      .trim()
      .refine(
        isValidCivilDate,
        'Selecione uma data inicial válida (AAAA-MM-DD).'
      ),
    endDate: optionalEndDateField,
    categoryId: z
      .string()
      .trim()
      .regex(uuidRegex, 'Selecione uma categoria válida.'),
    personId: z
      .string()
      .trim()
      .regex(uuidRegex, 'Selecione um responsável válido.'),
    bankAccountId: nullableBankAccountIdInputField,
  })
  .superRefine((data, ctx) => {
    if (data.endDate && data.endDate < data.startDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'A data final deve ser igual ou posterior à data inicial.',
      });
    }
  });

export const recurringExpenseUpdateFormSchema = z.object({
  description: z
    .string()
    .trim()
    .min(2, 'A descrição deve ter pelo menos 2 caracteres.')
    .max(140, 'A descrição pode ter no máximo 140 caracteres.'),
  amount: z
    .string()
    .trim()
    .min(1, 'Informe o valor da despesa.')
    .transform((val, ctx) => {
      const cents = parseBRLInputToCents(val);
      if (cents === null || cents <= 0 || cents > MAX_AMOUNT_CENTS) {
        ctx.addIssue({
          code: 'custom',
          message: 'Informe um valor positivo válido em reais (ex.: 89,90).',
        });
        return z.NEVER;
      }
      return cents;
    }),
  dayOfMonth: z
    .number({ error: 'Informe um dia de vencimento entre 1 e 31.' })
    .int('O dia do mês deve ser um número inteiro.')
    .min(1, 'O dia do mês deve ser no mínimo 1.')
    .max(31, 'O dia do mês deve ser no máximo 31.'),
  endDate: optionalEndDateField,
  categoryId: z
    .string()
    .trim()
    .regex(uuidRegex, 'Selecione uma categoria válida.'),
  personId: z
    .string()
    .trim()
    .regex(uuidRegex, 'Selecione um responsável válido.'),
  bankAccountId: nullableBankAccountIdFormField,
});

export const recurringExpenseUpdateInputSchema = z.object({
  description: z
    .string()
    .trim()
    .min(2, 'A descrição deve ter pelo menos 2 caracteres.')
    .max(140, 'A descrição pode ter no máximo 140 caracteres.'),
  amountCents: z
    .number()
    .int('O valor deve ser um número inteiro em centavos.')
    .positive('O valor deve ser maior que zero.')
    .max(MAX_AMOUNT_CENTS, 'Valor acima do limite permitido.'),
  dayOfMonth: z
    .number({ error: 'Informe um dia de vencimento entre 1 e 31.' })
    .int('O dia do mês deve ser um número inteiro.')
    .min(1, 'O dia do mês deve ser no mínimo 1.')
    .max(31, 'O dia do mês deve ser no máximo 31.'),
  endDate: optionalEndDateField,
  categoryId: z
    .string()
    .trim()
    .regex(uuidRegex, 'Selecione uma categoria válida.'),
  personId: z
    .string()
    .trim()
    .regex(uuidRegex, 'Selecione um responsável válido.'),
  bankAccountId: nullableBankAccountIdInputField,
});

export const recurringExpenseActiveSchema = z.object({
  active: z.boolean({
    error: 'Informe se a despesa recorrente deve ficar ativa ou pausada.',
  }),
});

export type CategoryInput = z.infer<typeof categorySchema>;
export type PersonInput = z.infer<typeof personSchema>;
export type BankAccountInput = z.infer<typeof bankAccountInputSchema>;
export type ExpenseInput = z.infer<typeof expenseInputSchema>;
export type InstallmentExpenseInput = z.infer<typeof installmentExpenseInputSchema>;
export type RecurringExpenseInput = z.infer<typeof recurringExpenseInputSchema>;
export type RecurringExpenseUpdateInput = z.infer<typeof recurringExpenseUpdateInputSchema>;
export type ExpenseFilterInput = z.infer<typeof expenseFilterSchema>;
export type FinancialSettingsInput = z.infer<typeof financialSettingsSchema>;
