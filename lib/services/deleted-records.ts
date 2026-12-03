import type { DomusDatabase } from '@/db';
import { deletedRecords, type NewDeletedRecordRow } from '@/db/schema';
import type { PaymentStatus } from '@/lib/domain/payment-status';
import type { ExpenseDeleteScope } from '@/lib/domain/schemas';

export type DeletedEntityType = 'expense' | 'recurring_expense';

export interface DeletedRecordLabels {
  categoryName: string;
  personName: string;
  bankAccountName: string | null;
}

export interface DeletedExpenseSnapshot {
  id: string;
  description: string;
  amountCents: number;
  date: string;
  categoryId: string;
  personId: string;
  bankAccountId: string | null;
  installmentGroupId: string | null;
  installmentNumber: number | null;
  installmentCount: number | null;
  recurringExpenseId: string | null;
  paymentStatus: PaymentStatus;
  paidAt: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface DeletedRecurringExpenseSnapshot {
  id: string;
  description: string;
  amountCents: number;
  categoryId: string;
  personId: string;
  bankAccountId: string | null;
  dayOfMonth: number;
  startDate: string;
  endDate: string | null;
  active: boolean;
  lastGeneratedDate: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface DeletedExpensePayload {
  expense: {
    id: string;
    description: string;
    amountCents: number;
    date: string;
    categoryId: string;
    personId: string;
    bankAccountId: string | null;
    installmentGroupId: string | null;
    installmentNumber: number | null;
    installmentCount: number | null;
    recurringExpenseId: string | null;
    paymentStatus: PaymentStatus;
    paidAt: string | null;
    createdAt: string;
    updatedAt: string;
  };
  labels: DeletedRecordLabels;
}

export interface DeletedRecurringExpensePayload {
  recurringExpense: {
    id: string;
    description: string;
    amountCents: number;
    categoryId: string;
    personId: string;
    bankAccountId: string | null;
    dayOfMonth: number;
    startDate: string;
    endDate: string | null;
    active: boolean;
    lastGeneratedDate: string | null;
    createdAt: string;
    updatedAt: string;
  };
  labels: DeletedRecordLabels;
}

export interface ArchiveDeletedRecordEntry {
  entityType: DeletedEntityType;
  entityId: string;
  deleteScope: ExpenseDeleteScope | null;
  payload: DeletedExpensePayload | DeletedRecurringExpensePayload;
}

export type DeletedRecordsWriter =
  | Pick<DomusDatabase, 'insert'>
  | ((rows: NewDeletedRecordRow[]) => Promise<void>);

function serializeTimestamp(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return value;
}

export function buildDeletedExpensePayload(
  expense: DeletedExpenseSnapshot,
  labels: DeletedRecordLabels
): DeletedExpensePayload {
  return {
    expense: {
      id: expense.id,
      description: expense.description,
      amountCents: expense.amountCents,
      date: expense.date,
      categoryId: expense.categoryId,
      personId: expense.personId,
      bankAccountId: expense.bankAccountId ?? null,
      installmentGroupId: expense.installmentGroupId ?? null,
      installmentNumber: expense.installmentNumber ?? null,
      installmentCount: expense.installmentCount ?? null,
      recurringExpenseId: expense.recurringExpenseId ?? null,
      paymentStatus: expense.paymentStatus,
      paidAt: expense.paidAt ?? null,
      createdAt: serializeTimestamp(expense.createdAt),
      updatedAt: serializeTimestamp(expense.updatedAt),
    },
    labels: {
      categoryName: labels.categoryName,
      personName: labels.personName,
      bankAccountName: labels.bankAccountName ?? null,
    },
  };
}

export function buildDeletedRecurringExpensePayload(
  recurringExpense: DeletedRecurringExpenseSnapshot,
  labels: DeletedRecordLabels
): DeletedRecurringExpensePayload {
  return {
    recurringExpense: {
      id: recurringExpense.id,
      description: recurringExpense.description,
      amountCents: recurringExpense.amountCents,
      categoryId: recurringExpense.categoryId,
      personId: recurringExpense.personId,
      bankAccountId: recurringExpense.bankAccountId ?? null,
      dayOfMonth: recurringExpense.dayOfMonth,
      startDate: recurringExpense.startDate,
      endDate: recurringExpense.endDate ?? null,
      active: recurringExpense.active,
      lastGeneratedDate: recurringExpense.lastGeneratedDate ?? null,
      createdAt: serializeTimestamp(recurringExpense.createdAt),
      updatedAt: serializeTimestamp(recurringExpense.updatedAt),
    },
    labels: {
      categoryName: labels.categoryName,
      personName: labels.personName,
      bankAccountName: labels.bankAccountName ?? null,
    },
  };
}

export async function archiveDeletedRecords(
  writer: DeletedRecordsWriter,
  entries: ArchiveDeletedRecordEntry[],
  batchId: string = crypto.randomUUID()
): Promise<{ batchId: string; count: number }> {
  if (entries.length === 0) {
    return { batchId, count: 0 };
  }

  const rows: NewDeletedRecordRow[] = entries.map((entry) => ({
    entityType: entry.entityType,
    entityId: entry.entityId,
    batchId,
    deleteScope: entry.entityType === 'expense' ? entry.deleteScope : null,
    payload: entry.payload as unknown as Record<string, unknown>,
  }));

  if (typeof writer === 'function') {
    await writer(rows);
  } else {
    await writer.insert(deletedRecords).values(rows);
  }

  return { batchId, count: rows.length };
}
