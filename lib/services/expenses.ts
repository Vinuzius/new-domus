import { and, asc, count, desc, eq, gte, ilike, inArray, lte, sql, type SQL } from 'drizzle-orm';
import { getDb, type DomusDatabase } from '@/db';
import { bankAccounts, categories, expenses, people } from '@/db/schema';
import {
  buildInstallmentDates,
  formatCivilDateBR,
  formatCycleRangeLabel,
  formatYearMonthLabelPTBR,
  getFinancialCycleRange,
} from '@/lib/domain/dates';
import { buildInstallmentAmounts } from '@/lib/domain/money';
import {
  batchExpensePaymentStatusSchema,
  createEmptyPaymentStatusSummary,
  DEFAULT_PAYMENT_STATUS,
  isPaymentStatus,
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUS_VALUES,
  resolvePaymentStatusFields,
  summarizeExpensesByPaymentStatus,
  type PaymentStatus,
  type PaymentStatusSummaryMap,
} from '@/lib/domain/payment-status';
import {
  archiveDeletedRecords,
  buildDeletedExpensePayload,
} from './deleted-records';
import {
  expenseDeleteScopeSchema,
  expenseFilterSchema,
  expenseInputSchema,
  financialSettingsSchema,
  idSchema,
  installmentExpenseInputSchema,
  yearMonthSchema,
  type ExpenseDeleteScope,
  type ExpenseSortOption,
} from '@/lib/domain/schemas';
import { ServiceError, translateDbError } from './errors';
import { settingsService } from './settings';

export interface ExpenseListItem {
  id: string;
  description: string;
  amountCents: number;
  date: string;
  categoryId: string;
  categoryName: string;
  personId: string;
  personName: string;
  bankAccountId: string | null;
  bankAccountName: string | null;
  bankAccountArchived: boolean;
  installmentGroupId?: string | null;
  installmentNumber?: number | null;
  installmentCount?: number | null;
  recurringExpenseId?: string | null;
  paymentStatus: PaymentStatus;
  paidAt: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ExpenseFilteredResult {
  items: ExpenseListItem[];
  filteredTotalCents: number;
  filteredCount: number;
  statusSummary: PaymentStatusSummaryMap;
}

export interface MonthlyCategoryBreakdownItem {
  categoryId: string;
  categoryName: string;
  totalCents: number;
  expenseCount: number;
  percentage: number;
}

export interface MonthlyLargestExpense {
  id: string;
  description: string;
  amountCents: number;
  date: string;
  categoryName: string;
  personName: string;
  installmentNumber?: number | null;
  installmentCount?: number | null;
}

export interface MonthlySummaryRawData {
  totalCents: number;
  expenseCount: number;
  largestExpense: MonthlyLargestExpense | null;
  byCategory: Array<{
    categoryId: string;
    categoryName: string;
    totalCents: number;
    expenseCount: number;
  }>;
  byPaymentStatus?: PaymentStatusSummaryMap;
  recentExpenses: ExpenseListItem[];
}

export interface MonthlySummaryResult {
  yearMonth: string;
  startDate: string;
  endDate: string;
  cycleStartDay: number;
  periodLabel: string;
  rangeLabel: string;
  totalCents: number;
  expenseCount: number;
  averageCents: number;
  largestExpense: MonthlyLargestExpense | null;
  byCategory: MonthlyCategoryBreakdownItem[];
  byPaymentStatus: PaymentStatusSummaryMap;
  recentExpenses: ExpenseListItem[];
}

export function buildMonthlySummary(
  yearMonth: string,
  startDate: string,
  endDate: string,
  raw: MonthlySummaryRawData,
  cycleStartDay = 1
): MonthlySummaryResult {
  const totalCents = Math.max(0, Math.trunc(raw.totalCents));
  const expenseCount = Math.max(0, Math.trunc(raw.expenseCount));
  const averageCents = expenseCount > 0 ? Math.round(totalCents / expenseCount) : 0;

  const byCategory = raw.byCategory
    .filter((item) => item.expenseCount > 0 && item.totalCents > 0)
    .sort(
      (a, b) =>
        b.totalCents - a.totalCents ||
        a.categoryName.localeCompare(b.categoryName, 'pt-BR')
    )
    .map((item) => ({
      categoryId: item.categoryId,
      categoryName: item.categoryName,
      totalCents: Math.trunc(item.totalCents),
      expenseCount: Math.trunc(item.expenseCount),
      percentage:
        totalCents > 0
          ? Math.round((item.totalCents / totalCents) * 1000) / 10
          : 0,
    }));

  const byPaymentStatus = createEmptyPaymentStatusSummary();
  if (raw.byPaymentStatus) {
    for (const status of PAYMENT_STATUS_VALUES) {
      const bucket = raw.byPaymentStatus[status];
      if (bucket) {
        byPaymentStatus[status] = {
          status,
          count: Math.max(0, Math.trunc(bucket.count)),
          totalCents: Math.max(0, Math.trunc(bucket.totalCents)),
        };
      }
    }
  }

  const rangeLabel = formatCycleRangeLabel(startDate, endDate);
  const periodLabel =
    cycleStartDay === 1 ? formatYearMonthLabelPTBR(yearMonth) : rangeLabel;

  return {
    yearMonth,
    startDate,
    endDate,
    cycleStartDay,
    periodLabel,
    rangeLabel,
    totalCents,
    expenseCount,
    averageCents,
    largestExpense: raw.largestExpense,
    byCategory,
    byPaymentStatus,
    recentExpenses: raw.recentExpenses,
  };
}

export interface NormalizedExpenseFilters {
  q?: string;
  startDate?: string;
  endDate?: string;
  categoryId?: string;
  personId?: string;
  bankAccountId?: string;
  paymentStatus?: PaymentStatus;
  sort: ExpenseSortOption;
}

export interface ExpensePersistenceData {
  description: string;
  amountCents: number;
  date: string;
  categoryId: string;
  personId: string;
  bankAccountId: string | null;
  paymentStatus: PaymentStatus;
  paidAt: string | null;
}

export interface InstallmentInsertRow extends ExpensePersistenceData {
  installmentGroupId: string;
  installmentNumber: number;
  installmentCount: number;
}

export interface ExpenseRepository {
  listAll(): Promise<ExpenseListItem[]>;
  listFiltered(filters: NormalizedExpenseFilters): Promise<ExpenseListItem[]>;
  getMonthlySummaryRaw(
    startDate: string,
    endDate: string,
    recentLimit: number
  ): Promise<MonthlySummaryRawData>;
  findById(id: string): Promise<{
    id: string;
    bankAccountId: string | null;
    installmentGroupId?: string | null;
    installmentNumber?: number | null;
    installmentCount?: number | null;
    recurringExpenseId?: string | null;
    paymentStatus?: PaymentStatus;
    paidAt?: string | null;
  } | null>;
  categoryExists(id: string): Promise<boolean>;
  personExists(id: string): Promise<boolean>;
  findBankAccount(id: string): Promise<{ id: string; archived: boolean } | null>;
  insert(data: ExpensePersistenceData): Promise<string>;
  insertInstallments?(rows: InstallmentInsertRow[]): Promise<string[]>;
  update(id: string, data: ExpensePersistenceData): Promise<boolean>;
  updatePaymentStatusBatch?(
    ids: string[],
    paymentStatus: PaymentStatus,
    paidAt: string | null
  ): Promise<number>;
  deleteById(id: string): Promise<boolean>;
  deleteByGroupFrom?(groupId: string, fromInstallmentNumber: number): Promise<number>;
  deleteByGroup?(groupId: string): Promise<number>;
}

function escapeIlikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function formatCentsToCsvDecimal(cents: number): string {
  const truncated = Number.isFinite(cents) ? Math.trunc(cents) : 0;
  const sign = truncated < 0 ? '-' : '';
  const abs = Math.abs(truncated);
  const reais = Math.floor(abs / 100);
  const centavos = String(abs % 100).padStart(2, '0');
  return `${sign}${reais},${centavos}`;
}

function sanitizeCsvFormulaCell(value: string): string {
  if (/^[=+\-@]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

function escapeCsvField(value: string): string {
  if (/[;"\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatCsvTextField(value: string): string {
  return escapeCsvField(sanitizeCsvFormulaCell(value));
}

export function buildExpensesCsv(items: ExpenseListItem[]): string {
  const header = [
    'Data',
    'Descrição',
    'Valor',
    'Categoria',
    'Responsável',
    'Conta',
    'Parcela',
    'Recorrente',
    'Situação',
    'Data de pagamento',
  ].join(';');

  const lines = items.map((item) => {
    const installmentLabel =
      item.installmentGroupId &&
      typeof item.installmentNumber === 'number' &&
      typeof item.installmentCount === 'number'
        ? `${item.installmentNumber}/${item.installmentCount}`
        : '';

    const recurringLabel = item.recurringExpenseId ? 'Sim' : 'Não';
    const status = isPaymentStatus(item.paymentStatus)
      ? item.paymentStatus
      : DEFAULT_PAYMENT_STATUS;
    const statusLabel = PAYMENT_STATUS_LABELS[status];
    const paidAtLabel = item.paidAt ? formatCivilDateBR(item.paidAt) : '';

    return [
      escapeCsvField(formatCivilDateBR(item.date)),
      formatCsvTextField(item.description),
      escapeCsvField(formatCentsToCsvDecimal(item.amountCents)),
      formatCsvTextField(item.categoryName),
      formatCsvTextField(item.personName),
      formatCsvTextField(item.bankAccountName ?? ''),
      escapeCsvField(installmentLabel),
      escapeCsvField(recurringLabel),
      escapeCsvField(statusLabel),
      escapeCsvField(paidAtLabel),
    ].join(';');
  });

  return `\uFEFF${[header, ...lines].join('\r\n')}`;
}

type DrizzleTx = Parameters<Parameters<DomusDatabase['transaction']>[0]>[0];

async function selectExpensesForArchive(tx: DrizzleTx, condition: SQL) {
  const rows = await tx
    .select({
      id: expenses.id,
      description: expenses.description,
      amountCents: expenses.amountCents,
      date: expenses.date,
      categoryId: expenses.categoryId,
      categoryName: categories.name,
      personId: expenses.personId,
      personName: people.name,
      bankAccountId: expenses.bankAccountId,
      bankAccountName: bankAccounts.name,
      installmentGroupId: expenses.installmentGroupId,
      installmentNumber: expenses.installmentNumber,
      installmentCount: expenses.installmentCount,
      recurringExpenseId: expenses.recurringExpenseId,
      paymentStatus: expenses.paymentStatus,
      paidAt: expenses.paidAt,
      createdAt: expenses.createdAt,
      updatedAt: expenses.updatedAt,
    })
    .from(expenses)
    .innerJoin(categories, eq(expenses.categoryId, categories.id))
    .innerJoin(people, eq(expenses.personId, people.id))
    .leftJoin(bankAccounts, eq(expenses.bankAccountId, bankAccounts.id))
    .where(condition)
    .orderBy(asc(expenses.date), asc(expenses.installmentNumber), asc(expenses.createdAt));

  return rows.map((row) => ({
    ...row,
    paymentStatus: isPaymentStatus(row.paymentStatus)
      ? row.paymentStatus
      : DEFAULT_PAYMENT_STATUS,
    paidAt: row.paidAt ?? null,
  }));
}

async function deleteAndArchiveExpenses(
  tx: DrizzleTx,
  condition: SQL,
  deleteScope: ExpenseDeleteScope
): Promise<number> {
  const rows = await selectExpensesForArchive(tx, condition);
  if (rows.length === 0) {
    return 0;
  }

  const targetIds = rows.map((row) => row.id);
  const deleted = await tx
    .delete(expenses)
    .where(inArray(expenses.id, targetIds))
    .returning({ id: expenses.id });

  if (deleted.length === 0) {
    return 0;
  }

  const deletedIdSet = new Set(deleted.map((row) => row.id));
  const archivedRows = rows.filter((row) => deletedIdSet.has(row.id));

  await archiveDeletedRecords(
    tx,
    archivedRows.map((row) => ({
      entityType: 'expense',
      entityId: row.id,
      deleteScope,
      payload: buildDeletedExpensePayload(row, {
        categoryName: row.categoryName,
        personName: row.personName,
        bankAccountName: row.bankAccountName ?? null,
      }),
    }))
  );

  return deleted.length;
}

function getOrderByColumns(sort: ExpenseSortOption) {
  switch (sort) {
    case 'date_asc':
      return [asc(expenses.date), asc(expenses.installmentNumber), asc(expenses.createdAt)];
    case 'amount_desc':
      return [desc(expenses.amountCents), desc(expenses.date), desc(expenses.createdAt)];
    case 'amount_asc':
      return [asc(expenses.amountCents), desc(expenses.date), desc(expenses.createdAt)];
    case 'date_desc':
    default:
      return [desc(expenses.date), desc(expenses.installmentNumber), desc(expenses.createdAt)];
  }
}

const drizzleExpenseRepo: ExpenseRepository = {
  async listAll() {
    return this.listFiltered({ sort: 'date_desc' });
  },

  async listFiltered(filters) {
    const db = getDb();
    const conditions: SQL[] = [];

    if (filters.q) {
      conditions.push(ilike(expenses.description, `%${escapeIlikePattern(filters.q)}%`));
    }
    if (filters.startDate) {
      conditions.push(gte(expenses.date, filters.startDate));
    }
    if (filters.endDate) {
      conditions.push(lte(expenses.date, filters.endDate));
    }
    if (filters.categoryId) {
      conditions.push(eq(expenses.categoryId, filters.categoryId));
    }
    if (filters.personId) {
      conditions.push(eq(expenses.personId, filters.personId));
    }
    if (filters.bankAccountId) {
      conditions.push(eq(expenses.bankAccountId, filters.bankAccountId));
    }
    if (filters.paymentStatus) {
      conditions.push(eq(expenses.paymentStatus, filters.paymentStatus));
    }

    const baseQuery = db
      .select({
        id: expenses.id,
        description: expenses.description,
        amountCents: expenses.amountCents,
        date: expenses.date,
        categoryId: expenses.categoryId,
        categoryName: categories.name,
        personId: expenses.personId,
        personName: people.name,
        bankAccountId: expenses.bankAccountId,
        bankAccountName: bankAccounts.name,
        bankAccountArchived: bankAccounts.archived,
        installmentGroupId: expenses.installmentGroupId,
        installmentNumber: expenses.installmentNumber,
        installmentCount: expenses.installmentCount,
        recurringExpenseId: expenses.recurringExpenseId,
        paymentStatus: expenses.paymentStatus,
        paidAt: expenses.paidAt,
        createdAt: expenses.createdAt,
        updatedAt: expenses.updatedAt,
      })
      .from(expenses)
      .innerJoin(categories, eq(expenses.categoryId, categories.id))
      .innerJoin(people, eq(expenses.personId, people.id))
      .leftJoin(bankAccounts, eq(expenses.bankAccountId, bankAccounts.id));

    const rows = await (
      conditions.length > 0 ? baseQuery.where(and(...conditions)) : baseQuery
    ).orderBy(...getOrderByColumns(filters.sort));

    return rows.map((row) => ({
      ...row,
      bankAccountName: row.bankAccountName ?? null,
      bankAccountArchived: Boolean(row.bankAccountArchived),
      paymentStatus: isPaymentStatus(row.paymentStatus)
        ? row.paymentStatus
        : DEFAULT_PAYMENT_STATUS,
      paidAt: row.paidAt ?? null,
    }));
  },

  async getMonthlySummaryRaw(startDate, endDate, recentLimit) {
    const db = getDb();
    const periodCondition = and(
      gte(expenses.date, startDate),
      lte(expenses.date, endDate)
    );

    const [totalsRows, largestRows, categoryRows, statusRows, recentRows] =
      await Promise.all([
        db
          .select({
            totalCents: sql<number>`coalesce(sum(${expenses.amountCents}), 0)::bigint`,
            expenseCount: count(expenses.id),
          })
          .from(expenses)
          .where(periodCondition),

        db
          .select({
            id: expenses.id,
            description: expenses.description,
            amountCents: expenses.amountCents,
            date: expenses.date,
            categoryName: categories.name,
            personName: people.name,
            installmentNumber: expenses.installmentNumber,
            installmentCount: expenses.installmentCount,
          })
          .from(expenses)
          .innerJoin(categories, eq(expenses.categoryId, categories.id))
          .innerJoin(people, eq(expenses.personId, people.id))
          .where(periodCondition)
          .orderBy(desc(expenses.amountCents), desc(expenses.date), desc(expenses.createdAt))
          .limit(1),

        db
          .select({
            categoryId: categories.id,
            categoryName: categories.name,
            totalCents: sql<number>`coalesce(sum(${expenses.amountCents}), 0)::bigint`,
            expenseCount: count(expenses.id),
          })
          .from(expenses)
          .innerJoin(categories, eq(expenses.categoryId, categories.id))
          .where(periodCondition)
          .groupBy(categories.id, categories.name)
          .orderBy(
            desc(sql`coalesce(sum(${expenses.amountCents}), 0)`),
            asc(categories.name)
          ),

        db
          .select({
            paymentStatus: expenses.paymentStatus,
            totalCents: sql<number>`coalesce(sum(${expenses.amountCents}), 0)::bigint`,
            expenseCount: count(expenses.id),
          })
          .from(expenses)
          .where(periodCondition)
          .groupBy(expenses.paymentStatus),

        db
          .select({
            id: expenses.id,
            description: expenses.description,
            amountCents: expenses.amountCents,
            date: expenses.date,
            categoryId: expenses.categoryId,
            categoryName: categories.name,
            personId: expenses.personId,
            personName: people.name,
            bankAccountId: expenses.bankAccountId,
            bankAccountName: bankAccounts.name,
            bankAccountArchived: bankAccounts.archived,
            installmentGroupId: expenses.installmentGroupId,
            installmentNumber: expenses.installmentNumber,
            installmentCount: expenses.installmentCount,
            recurringExpenseId: expenses.recurringExpenseId,
            paymentStatus: expenses.paymentStatus,
            paidAt: expenses.paidAt,
            createdAt: expenses.createdAt,
            updatedAt: expenses.updatedAt,
          })
          .from(expenses)
          .innerJoin(categories, eq(expenses.categoryId, categories.id))
          .innerJoin(people, eq(expenses.personId, people.id))
          .leftJoin(bankAccounts, eq(expenses.bankAccountId, bankAccounts.id))
          .where(periodCondition)
          .orderBy(desc(expenses.date), desc(expenses.createdAt))
          .limit(recentLimit),
      ]);

    const byPaymentStatus = createEmptyPaymentStatusSummary();
    for (const row of statusRows) {
      if (isPaymentStatus(row.paymentStatus)) {
        byPaymentStatus[row.paymentStatus] = {
          status: row.paymentStatus,
          count: Number(row.expenseCount ?? 0),
          totalCents: Number(row.totalCents ?? 0),
        };
      }
    }

    const totals = totalsRows[0];
    return {
      totalCents: Number(totals?.totalCents ?? 0),
      expenseCount: Number(totals?.expenseCount ?? 0),
      largestExpense: largestRows[0] ?? null,
      byCategory: categoryRows.map((row) => ({
        categoryId: row.categoryId,
        categoryName: row.categoryName,
        totalCents: Number(row.totalCents ?? 0),
        expenseCount: Number(row.expenseCount ?? 0),
      })),
      byPaymentStatus,
      recentExpenses: recentRows.map((row) => ({
        ...row,
        bankAccountName: row.bankAccountName ?? null,
        bankAccountArchived: Boolean(row.bankAccountArchived),
        paymentStatus: isPaymentStatus(row.paymentStatus)
          ? row.paymentStatus
          : DEFAULT_PAYMENT_STATUS,
        paidAt: row.paidAt ?? null,
      })),
    };
  },

  async findById(id) {
    const db = getDb();
    const [row] = await db
      .select({
        id: expenses.id,
        bankAccountId: expenses.bankAccountId,
        installmentGroupId: expenses.installmentGroupId,
        installmentNumber: expenses.installmentNumber,
        installmentCount: expenses.installmentCount,
        recurringExpenseId: expenses.recurringExpenseId,
        paymentStatus: expenses.paymentStatus,
        paidAt: expenses.paidAt,
      })
      .from(expenses)
      .where(eq(expenses.id, id))
      .limit(1);

    if (!row) return null;
    return {
      ...row,
      paymentStatus: isPaymentStatus(row.paymentStatus)
        ? row.paymentStatus
        : DEFAULT_PAYMENT_STATUS,
      paidAt: row.paidAt ?? null,
    };
  },

  async categoryExists(id) {
    const db = getDb();
    const [row] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.id, id))
      .limit(1);
    return Boolean(row);
  },

  async personExists(id) {
    const db = getDb();
    const [row] = await db
      .select({ id: people.id })
      .from(people)
      .where(eq(people.id, id))
      .limit(1);
    return Boolean(row);
  },

  async findBankAccount(id) {
    const db = getDb();
    const [row] = await db
      .select({ id: bankAccounts.id, archived: bankAccounts.archived })
      .from(bankAccounts)
      .where(eq(bankAccounts.id, id))
      .limit(1);
    return row ?? null;
  },

  async insert(data) {
    const db = getDb();
    const [created] = await db
      .insert(expenses)
      .values({
        description: data.description,
        amountCents: data.amountCents,
        date: data.date,
        categoryId: data.categoryId,
        personId: data.personId,
        bankAccountId: data.bankAccountId ?? null,
        paymentStatus: data.paymentStatus,
        paidAt: data.paidAt,
      })
      .returning({ id: expenses.id });
    return created.id;
  },

  async insertInstallments(rows) {
    const db = getDb();
    return await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(expenses)
        .values(
          rows.map((row) => ({
            description: row.description,
            amountCents: row.amountCents,
            date: row.date,
            categoryId: row.categoryId,
            personId: row.personId,
            bankAccountId: row.bankAccountId ?? null,
            installmentGroupId: row.installmentGroupId,
            installmentNumber: row.installmentNumber,
            installmentCount: row.installmentCount,
            paymentStatus: row.paymentStatus,
            paidAt: row.paidAt,
          }))
        )
        .returning({ id: expenses.id });
      return inserted.map((item) => item.id);
    });
  },

  async update(id, data) {
    const db = getDb();
    const updated = await db
      .update(expenses)
      .set({
        description: data.description,
        amountCents: data.amountCents,
        date: data.date,
        categoryId: data.categoryId,
        personId: data.personId,
        bankAccountId: data.bankAccountId ?? null,
        paymentStatus: data.paymentStatus,
        paidAt: data.paidAt,
        updatedAt: new Date(),
      })
      .where(eq(expenses.id, id))
      .returning({ id: expenses.id });
    return updated.length > 0;
  },

  async updatePaymentStatusBatch(ids, paymentStatus, paidAt) {
    const db = getDb();
    return await db.transaction(async (tx) => {
      const updated = await tx
        .update(expenses)
        .set({
          paymentStatus,
          paidAt,
          updatedAt: new Date(),
        })
        .where(inArray(expenses.id, ids))
        .returning({ id: expenses.id });

      if (updated.length !== ids.length) {
        throw new ServiceError(
          'NOT_FOUND',
          'Uma ou mais despesas selecionadas não foram encontradas.',
          404
        );
      }

      return updated.length;
    });
  },

  async deleteById(id) {
    const db = getDb();
    return await db.transaction(async (tx) => {
      const deletedCount = await deleteAndArchiveExpenses(
        tx,
        eq(expenses.id, id),
        'single'
      );
      return deletedCount > 0;
    });
  },

  async deleteByGroupFrom(groupId, fromInstallmentNumber) {
    const db = getDb();
    return await db.transaction(async (tx) => {
      return deleteAndArchiveExpenses(
        tx,
        and(
          eq(expenses.installmentGroupId, groupId),
          gte(expenses.installmentNumber, fromInstallmentNumber)
        )!,
        'following'
      );
    });
  },

  async deleteByGroup(groupId) {
    const db = getDb();
    return await db.transaction(async (tx) => {
      return deleteAndArchiveExpenses(
        tx,
        eq(expenses.installmentGroupId, groupId),
        'all'
      );
    });
  },
};

export function createExpenseService(
  repo: ExpenseRepository = drizzleExpenseRepo,
  resolveCycleStartDay: () => Promise<number> = async () => {
    const settings = await settingsService.getFinancialSettings();
    return settings.cycleStartDay;
  }
) {
  async function validateRelationships(
    data: {
      categoryId: string;
      personId: string;
      bankAccountId?: string | null;
    },
    currentBankAccountId?: string | null
  ) {
    const [catOk, personOk] = await Promise.all([
      repo.categoryExists(data.categoryId),
      repo.personExists(data.personId),
    ]);

    if (!catOk) {
      throw new ServiceError(
        'VALIDATION',
        'A categoria selecionada não existe mais. Escolha outra categoria.',
        400
      );
    }

    if (!personOk) {
      throw new ServiceError(
        'VALIDATION',
        'O responsável selecionado não existe mais. Escolha outro responsável.',
        400
      );
    }

    if (data.bankAccountId) {
      const account = await repo.findBankAccount(data.bankAccountId);
      if (!account) {
        throw new ServiceError(
          'VALIDATION',
          'A conta bancária selecionada não foi encontrada.',
          400
        );
      }

      const isKeepingExistingArchivedAccount =
        currentBankAccountId !== undefined && currentBankAccountId === data.bankAccountId;

      if (account.archived && !isKeepingExistingArchivedAccount) {
        throw new ServiceError(
          'VALIDATION',
          'Não é possível vincular uma nova despesa a uma conta bancária arquivada.',
          400
        );
      }
    }
  }

  return {
    async list(): Promise<ExpenseListItem[]> {
      try {
        return await repo.listAll();
      } catch (error) {
        console.error('Erro ao listar despesas:', error);
        throw translateDbError(error, 'Não foi possível carregar as despesas.');
      }
    },

    async listFiltered(rawFilters: unknown): Promise<ExpenseFilteredResult> {
      const parsed = expenseFilterSchema.safeParse(rawFilters ?? {});
      if (!parsed.success) {
        throw new ServiceError(
          'VALIDATION',
          parsed.error.issues[0]?.message ?? 'Parâmetros de filtro inválidos.',
          400
        );
      }

      try {
        const items = await repo.listFiltered(parsed.data);
        const filteredTotalCents = items.reduce(
          (acc, item) => acc + Math.trunc(item.amountCents),
          0
        );
        const statusSummary = summarizeExpensesByPaymentStatus(items);
        return {
          items,
          filteredTotalCents,
          filteredCount: items.length,
          statusSummary,
        };
      } catch (error) {
        console.error('Erro ao filtrar despesas:', error);
        throw translateDbError(error, 'Não foi possível consultar as despesas.');
      }
    },

    async getCycleSummary(
      anchorYearMonthRaw: string,
      cycleStartDay = 1,
      recentLimit = 6
    ): Promise<MonthlySummaryResult> {
      const parsed = yearMonthSchema.safeParse(anchorYearMonthRaw);
      if (!parsed.success) {
        throw new ServiceError(
          'VALIDATION',
          parsed.error.issues[0]?.message ?? 'Competência mensal inválida.',
          400
        );
      }

      const dayParsed = financialSettingsSchema.safeParse({ cycleStartDay });
      if (!dayParsed.success) {
        throw new ServiceError(
          'VALIDATION',
          dayParsed.error.issues[0]?.message ?? 'Dia de início do ciclo inválido.',
          400
        );
      }

      const safeLimit = Math.max(1, Math.min(20, Math.trunc(recentLimit)));
      const { startDate, endDate } = getFinancialCycleRange(
        parsed.data,
        dayParsed.data.cycleStartDay
      );

      try {
        const raw = await repo.getMonthlySummaryRaw(startDate, endDate, safeLimit);
        return buildMonthlySummary(
          parsed.data,
          startDate,
          endDate,
          raw,
          dayParsed.data.cycleStartDay
        );
      } catch (error) {
        console.error('Erro ao calcular resumo do ciclo financeiro:', error);
        throw translateDbError(error, 'Não foi possível carregar o resumo financeiro.');
      }
    },

    async getMonthlySummary(
      yearMonthRaw: string,
      recentLimit = 6
    ): Promise<MonthlySummaryResult> {
      return this.getCycleSummary(yearMonthRaw, 1, recentLimit);
    },

    async create(input: unknown): Promise<{ id: string }> {
      const parsed = expenseInputSchema.safeParse(input);
      if (!parsed.success) {
        throw new ServiceError(
          'VALIDATION',
          parsed.error.issues[0]?.message ?? 'Dados inválidos para a despesa.',
          400
        );
      }

      const resolvedStatus = resolvePaymentStatusFields({
        status: parsed.data.paymentStatus ?? DEFAULT_PAYMENT_STATUS,
        paidDate: parsed.data.paidDate,
      });
      if (!resolvedStatus.ok) {
        throw new ServiceError('VALIDATION', resolvedStatus.error, 400);
      }

      try {
        await validateRelationships(parsed.data);
        const id = await repo.insert({
          description: parsed.data.description,
          amountCents: parsed.data.amountCents,
          date: parsed.data.date,
          categoryId: parsed.data.categoryId,
          personId: parsed.data.personId,
          bankAccountId: parsed.data.bankAccountId ?? null,
          paymentStatus: resolvedStatus.paymentStatus,
          paidAt: resolvedStatus.paidAt,
        });
        return { id };
      } catch (error) {
        console.error('Erro ao registrar despesa:', error);
        throw translateDbError(error, 'Não foi possível registrar a despesa.');
      }
    },

    async createInstallments(input: unknown): Promise<{
      groupId: string;
      ids: string[];
      count: number;
    }> {
      const parsed = installmentExpenseInputSchema.safeParse(input);
      if (!parsed.success) {
        throw new ServiceError(
          'VALIDATION',
          parsed.error.issues[0]?.message ?? 'Dados inválidos para parcelamento.',
          400
        );
      }

      const split = buildInstallmentAmounts({
        amountCents: parsed.data.amountCents,
        amountMode: parsed.data.amountMode,
        installmentCount: parsed.data.installmentCount,
        startInstallment: parsed.data.startInstallment,
      });

      if (!split.ok) {
        throw new ServiceError('VALIDATION', split.error, 400);
      }

      const groupId = crypto.randomUUID();

      try {
        const [, cycleStartDay] = await Promise.all([
          validateRelationships(parsed.data),
          resolveCycleStartDay(),
        ]);

        const dates = buildInstallmentDates(
          parsed.data.firstDate,
          split.amounts.length,
          cycleStartDay
        );

        const rows: InstallmentInsertRow[] = split.amounts.map((amountCents, index) => ({
          description: parsed.data.description,
          amountCents,
          date: dates[index],
          categoryId: parsed.data.categoryId,
          personId: parsed.data.personId,
          bankAccountId: parsed.data.bankAccountId ?? null,
          paymentStatus: DEFAULT_PAYMENT_STATUS,
          paidAt: null,
          installmentGroupId: groupId,
          installmentNumber: parsed.data.startInstallment + index,
          installmentCount: parsed.data.installmentCount,
        }));

        if (repo.insertInstallments) {
          const ids = await repo.insertInstallments(rows);
          return { groupId, ids, count: ids.length };
        }
        const ids: string[] = [];
        for (const row of rows) {
          ids.push(await repo.insert(row));
        }
        return { groupId, ids, count: ids.length };
      } catch (error) {
        console.error('Erro ao registrar parcelamento:', error);
        throw translateDbError(error, 'Não foi possível registrar o parcelamento.');
      }
    },

    async update(idRaw: string, input: unknown): Promise<{ id: string }> {
      const idParsed = idSchema.safeParse(idRaw);
      if (!idParsed.success) {
        throw new ServiceError('VALIDATION', 'Identificador de despesa inválido.', 400);
      }

      const parsed = expenseInputSchema.safeParse(input);
      if (!parsed.success) {
        throw new ServiceError(
          'VALIDATION',
          parsed.error.issues[0]?.message ?? 'Dados inválidos para a despesa.',
          400
        );
      }

      try {
        const existing = await repo.findById(idParsed.data);
        if (!existing) {
          throw new ServiceError('NOT_FOUND', 'Despesa não encontrada.', 404);
        }

        const currentStatus = existing.paymentStatus ?? DEFAULT_PAYMENT_STATUS;
        const currentPaidAt = existing.paidAt ?? null;

        let nextPaymentStatus: PaymentStatus = currentStatus;
        let nextPaidAt: string | null = currentPaidAt;

        if (parsed.data.paymentStatus === undefined) {
          if (parsed.data.paidDate !== undefined && parsed.data.paidDate !== null) {
            const resolved = resolvePaymentStatusFields({
              status: currentStatus,
              paidDate: parsed.data.paidDate,
            });
            if (!resolved.ok) {
              throw new ServiceError('VALIDATION', resolved.error, 400);
            }
            nextPaymentStatus = resolved.paymentStatus;
            nextPaidAt = resolved.paidAt;
          }
        } else if (
          parsed.data.paymentStatus === 'paid' &&
          parsed.data.paidDate === undefined &&
          currentStatus === 'paid'
        ) {
          nextPaymentStatus = 'paid';
          nextPaidAt = currentPaidAt;
        } else {
          const resolved = resolvePaymentStatusFields({
            status: parsed.data.paymentStatus,
            paidDate: parsed.data.paidDate,
          });
          if (!resolved.ok) {
            throw new ServiceError('VALIDATION', resolved.error, 400);
          }
          nextPaymentStatus = resolved.paymentStatus;
          nextPaidAt = resolved.paidAt;
        }

        await validateRelationships(parsed.data, existing.bankAccountId);

        const ok = await repo.update(idParsed.data, {
          description: parsed.data.description,
          amountCents: parsed.data.amountCents,
          date: parsed.data.date,
          categoryId: parsed.data.categoryId,
          personId: parsed.data.personId,
          bankAccountId: parsed.data.bankAccountId ?? null,
          paymentStatus: nextPaymentStatus,
          paidAt: nextPaidAt,
        });
        if (!ok) {
          throw new ServiceError('NOT_FOUND', 'Despesa não encontrada.', 404);
        }

        return { id: idParsed.data };
      } catch (error) {
        console.error('Erro ao atualizar despesa:', error);
        throw translateDbError(error, 'Não foi possível atualizar a despesa.');
      }
    },

    async updatePaymentStatusBatch(input: unknown): Promise<{
      updatedCount: number;
      paymentStatus: PaymentStatus;
      paidAt: string | null;
    }> {
      const parsed = batchExpensePaymentStatusSchema.safeParse(input);
      if (!parsed.success) {
        throw new ServiceError(
          'VALIDATION',
          parsed.error.issues[0]?.message ??
            'Dados inválidos para atualizar a situação das despesas.',
          400
        );
      }

      const resolved = resolvePaymentStatusFields({
        status: parsed.data.status,
        paidDate: parsed.data.paidDate,
      });
      if (!resolved.ok) {
        throw new ServiceError('VALIDATION', resolved.error, 400);
      }

      const uniqueIds = Array.from(new Set(parsed.data.ids));

      if (!repo.updatePaymentStatusBatch) {
        throw new ServiceError(
          'DATABASE',
          'Operação em lote não suportada pelo repositório.',
          500
        );
      }

      try {
        const updatedCount = await repo.updatePaymentStatusBatch(
          uniqueIds,
          resolved.paymentStatus,
          resolved.paidAt
        );
        return {
          updatedCount,
          paymentStatus: resolved.paymentStatus,
          paidAt: resolved.paidAt,
        };
      } catch (error) {
        console.error('Erro ao atualizar situação das despesas:', error);
        throw translateDbError(
          error,
          'Não foi possível atualizar a situação das despesas.'
        );
      }
    },

    async remove(
      idRaw: string,
      scopeRaw: ExpenseDeleteScope = 'single'
    ): Promise<{ deletedCount: number }> {
      const idParsed = idSchema.safeParse(idRaw);
      if (!idParsed.success) {
        throw new ServiceError('VALIDATION', 'Identificador de despesa inválido.', 400);
      }

      const scopeParsed = expenseDeleteScopeSchema.safeParse(scopeRaw);
      if (!scopeParsed.success) {
        throw new ServiceError('VALIDATION', 'Modo de exclusão inválido.', 400);
      }

      try {
        const existing = await repo.findById(idParsed.data);
        if (!existing) {
          throw new ServiceError('NOT_FOUND', 'Despesa não encontrada.', 404);
        }

        const scope = scopeParsed.data;
        if (
          scope === 'single' ||
          !existing.installmentGroupId ||
          existing.installmentNumber === null ||
          existing.installmentNumber === undefined
        ) {
          const ok = await repo.deleteById(idParsed.data);
          if (!ok) {
            throw new ServiceError('NOT_FOUND', 'Despesa não encontrada.', 404);
          }
          return { deletedCount: 1 };
        }

        if (scope === 'following') {
          if (!repo.deleteByGroupFrom) {
            const ok = await repo.deleteById(idParsed.data);
            return { deletedCount: ok ? 1 : 0 };
          }
          const deletedCount = await repo.deleteByGroupFrom(
            existing.installmentGroupId,
            existing.installmentNumber
          );
          if (deletedCount === 0) {
            throw new ServiceError('NOT_FOUND', 'Despesa não encontrada.', 404);
          }
          return { deletedCount };
        }

        if (!repo.deleteByGroup) {
          const ok = await repo.deleteById(idParsed.data);
          return { deletedCount: ok ? 1 : 0 };
        }
        const deletedCount = await repo.deleteByGroup(existing.installmentGroupId);
        if (deletedCount === 0) {
          throw new ServiceError('NOT_FOUND', 'Despesa não encontrada.', 404);
        }
        return { deletedCount };
      } catch (error) {
        console.error('Erro ao excluir despesa:', error);
        throw translateDbError(error, 'Não foi possível excluir a despesa.');
      }
    },
  };
}

export const expenseService = createExpenseService();
