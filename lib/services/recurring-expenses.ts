import { and, asc, count, eq, gt, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import {
  bankAccounts,
  categories,
  expenses,
  people,
  recurringExpenses,
} from '@/db/schema';
import {
  formatCivilDateBR,
  getCurrentCycleEndDate,
  getLastRecurringOccurrenceUpTo,
  getNextRecurringOccurrenceDate,
  getTodayCivilDate,
  isValidCivilDate,
  listRecurringOccurrenceDates,
} from '@/lib/domain/dates';
import { DEFAULT_PAYMENT_STATUS } from '@/lib/domain/payment-status';
import {
  idSchema,
  recurringExpenseActiveSchema,
  recurringExpenseInputSchema,
  recurringExpenseUpdateInputSchema,
} from '@/lib/domain/schemas';
import {
  archiveDeletedRecords,
  buildDeletedRecurringExpensePayload,
} from './deleted-records';
import { ServiceError, translateDbError } from './errors';
import { settingsService } from './settings';

export type RecurringExpenseStatus = 'active' | 'paused' | 'ended';

export interface RecurringExpenseRecord {
  id: string;
  description: string;
  amountCents: number;
  categoryId: string;
  categoryName: string;
  personId: string;
  personName: string;
  bankAccountId: string | null;
  bankAccountName: string | null;
  bankAccountArchived: boolean;
  dayOfMonth: number;
  startDate: string;
  endDate: string | null;
  active: boolean;
  lastGeneratedDate: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RecurringExpenseListItem extends RecurringExpenseRecord {
  status: RecurringExpenseStatus;
  nextOccurrenceDate: string | null;
  expensesAfterEndDateCount?: number;
}

export interface EnsureRecurringResult {
  generatedCount: number;
  processedModels: number;
  upToDate: string;
}

export interface RecurringGenerationCandidate {
  id: string;
  startDate: string;
  endDate: string | null;
  dayOfMonth: number;
  lastGeneratedDate: string | null;
}

export interface RecurringExpenseRepository {
  listAll(): Promise<RecurringExpenseRecord[]>;
  listActiveGenerationCandidates?(): Promise<RecurringGenerationCandidate[]>;
  findById(id: string): Promise<RecurringExpenseRecord | null>;
  countGeneratedAfterDate?(id: string, afterDate: string): Promise<number>;
  categoryExists(id: string): Promise<boolean>;
  personExists(id: string): Promise<boolean>;
  findBankAccount(id: string): Promise<{ id: string; archived: boolean } | null>;
  insert(data: {
    description: string;
    amountCents: number;
    categoryId: string;
    personId: string;
    bankAccountId: string | null;
    dayOfMonth: number;
    startDate: string;
    endDate: string | null;
  }): Promise<RecurringExpenseRecord>;
  update(
    id: string,
    data: {
      description: string;
      amountCents: number;
      categoryId: string;
      personId: string;
      bankAccountId: string | null;
      dayOfMonth: number;
      endDate: string | null;
    }
  ): Promise<RecurringExpenseRecord | null>;
  setActive(
    id: string,
    active: boolean,
    upToDate?: string
  ): Promise<RecurringExpenseRecord | null>;
  deleteById(id: string): Promise<boolean>;
  generateDueOccurrences(upToDate: string): Promise<{
    generatedCount: number;
    processedModels: number;
  }>;
}

export function computeRecurringMetadata(
  row: RecurringExpenseRecord,
  referenceDate: string = getTodayCivilDate()
): {
  status: RecurringExpenseStatus;
  nextOccurrenceDate: string | null;
} {
  if (
    row.endDate &&
    (row.endDate < referenceDate || (!row.active && row.endDate <= referenceDate))
  ) {
    return { status: 'ended', nextOccurrenceDate: null };
  }

  if (!row.active) {
    return { status: 'paused', nextOccurrenceDate: null };
  }

  const nextOccurrenceDate = getNextRecurringOccurrenceDate({
    startDate: row.startDate,
    endDate: row.endDate,
    dayOfMonth: row.dayOfMonth,
    active: row.active,
    lastGeneratedDate: row.lastGeneratedDate,
  });

  if (!nextOccurrenceDate) {
    return { status: 'ended', nextOccurrenceDate: null };
  }

  return { status: 'active', nextOccurrenceDate };
}

function toListItem(row: RecurringExpenseRecord): RecurringExpenseListItem {
  return {
    ...row,
    ...computeRecurringMetadata(row),
  };
}

function maxCivilDate(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a >= b ? a : b;
}

const drizzleRecurringExpenseRepo: RecurringExpenseRepository = {
  async listAll() {
    const db = getDb();
    const rows = await db
      .select({
        id: recurringExpenses.id,
        description: recurringExpenses.description,
        amountCents: recurringExpenses.amountCents,
        categoryId: recurringExpenses.categoryId,
        categoryName: categories.name,
        personId: recurringExpenses.personId,
        personName: people.name,
        bankAccountId: recurringExpenses.bankAccountId,
        bankAccountName: bankAccounts.name,
        bankAccountArchived: bankAccounts.archived,
        dayOfMonth: recurringExpenses.dayOfMonth,
        startDate: recurringExpenses.startDate,
        endDate: recurringExpenses.endDate,
        active: recurringExpenses.active,
        lastGeneratedDate: recurringExpenses.lastGeneratedDate,
        createdAt: recurringExpenses.createdAt,
        updatedAt: recurringExpenses.updatedAt,
      })
      .from(recurringExpenses)
      .innerJoin(categories, eq(recurringExpenses.categoryId, categories.id))
      .innerJoin(people, eq(recurringExpenses.personId, people.id))
      .leftJoin(bankAccounts, eq(recurringExpenses.bankAccountId, bankAccounts.id))
      .orderBy(asc(recurringExpenses.dayOfMonth), asc(recurringExpenses.description));

    return rows.map((row) => ({
      ...row,
      bankAccountName: row.bankAccountName ?? null,
      bankAccountArchived: Boolean(row.bankAccountArchived),
    }));
  },

  async listActiveGenerationCandidates() {
    const db = getDb();
    return db
      .select({
        id: recurringExpenses.id,
        startDate: recurringExpenses.startDate,
        endDate: recurringExpenses.endDate,
        dayOfMonth: recurringExpenses.dayOfMonth,
        lastGeneratedDate: recurringExpenses.lastGeneratedDate,
      })
      .from(recurringExpenses)
      .where(eq(recurringExpenses.active, true));
  },

  async findById(id) {
    const db = getDb();
    const [row] = await db
      .select({
        id: recurringExpenses.id,
        description: recurringExpenses.description,
        amountCents: recurringExpenses.amountCents,
        categoryId: recurringExpenses.categoryId,
        categoryName: categories.name,
        personId: recurringExpenses.personId,
        personName: people.name,
        bankAccountId: recurringExpenses.bankAccountId,
        bankAccountName: bankAccounts.name,
        bankAccountArchived: bankAccounts.archived,
        dayOfMonth: recurringExpenses.dayOfMonth,
        startDate: recurringExpenses.startDate,
        endDate: recurringExpenses.endDate,
        active: recurringExpenses.active,
        lastGeneratedDate: recurringExpenses.lastGeneratedDate,
        createdAt: recurringExpenses.createdAt,
        updatedAt: recurringExpenses.updatedAt,
      })
      .from(recurringExpenses)
      .innerJoin(categories, eq(recurringExpenses.categoryId, categories.id))
      .innerJoin(people, eq(recurringExpenses.personId, people.id))
      .leftJoin(bankAccounts, eq(recurringExpenses.bankAccountId, bankAccounts.id))
      .where(eq(recurringExpenses.id, id))
      .limit(1);

    if (!row) return null;
    return {
      ...row,
      bankAccountName: row.bankAccountName ?? null,
      bankAccountArchived: Boolean(row.bankAccountArchived),
    };
  },

  async countGeneratedAfterDate(id, afterDate) {
    const db = getDb();
    const [row] = await db
      .select({ total: count(expenses.id) })
      .from(expenses)
      .where(and(eq(expenses.recurringExpenseId, id), gt(expenses.date, afterDate)));
    return Number(row?.total ?? 0);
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
      .insert(recurringExpenses)
      .values({
        description: data.description,
        amountCents: data.amountCents,
        categoryId: data.categoryId,
        personId: data.personId,
        bankAccountId: data.bankAccountId,
        dayOfMonth: data.dayOfMonth,
        startDate: data.startDate,
        endDate: data.endDate,
        active: true,
        lastGeneratedDate: null,
      })
      .returning({ id: recurringExpenses.id });

    const full = await this.findById(created.id);
    if (!full) {
      throw new Error('Recorrência recém-criada não encontrada.');
    }
    return full;
  },

  async update(id, data) {
    const db = getDb();
    const [updated] = await db
      .update(recurringExpenses)
      .set({
        description: data.description,
        amountCents: data.amountCents,
        categoryId: data.categoryId,
        personId: data.personId,
        bankAccountId: data.bankAccountId,
        dayOfMonth: data.dayOfMonth,
        endDate: data.endDate,
        updatedAt: new Date(),
      })
      .where(eq(recurringExpenses.id, id))
      .returning({ id: recurringExpenses.id });

    if (!updated) return null;
    return this.findById(id);
  },

  async setActive(id, active, upToDate) {
    const db = getDb();
    const changed = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(recurringExpenses)
        .where(eq(recurringExpenses.id, id))
        .for('update');

      if (!locked) return false;

      const now = new Date();
      if (!active) {
        await tx
          .update(recurringExpenses)
          .set({ active: false, updatedAt: now })
          .where(eq(recurringExpenses.id, id));
        return true;
      }

      const catchUpDate = upToDate
        ? getLastRecurringOccurrenceUpTo(
            {
              startDate: locked.startDate,
              endDate: locked.endDate,
              dayOfMonth: locked.dayOfMonth,
            },
            upToDate
          )
        : null;

      const nextWatermark = maxCivilDate(locked.lastGeneratedDate, catchUpDate);

      await tx
        .update(recurringExpenses)
        .set({
          active: true,
          lastGeneratedDate: nextWatermark,
          updatedAt: now,
        })
        .where(eq(recurringExpenses.id, id));

      return true;
    });

    if (!changed) return null;
    return this.findById(id);
  },

  async deleteById(id) {
    const db = getDb();
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          id: recurringExpenses.id,
          description: recurringExpenses.description,
          amountCents: recurringExpenses.amountCents,
          categoryId: recurringExpenses.categoryId,
          categoryName: categories.name,
          personId: recurringExpenses.personId,
          personName: people.name,
          bankAccountId: recurringExpenses.bankAccountId,
          bankAccountName: bankAccounts.name,
          dayOfMonth: recurringExpenses.dayOfMonth,
          startDate: recurringExpenses.startDate,
          endDate: recurringExpenses.endDate,
          active: recurringExpenses.active,
          lastGeneratedDate: recurringExpenses.lastGeneratedDate,
          createdAt: recurringExpenses.createdAt,
          updatedAt: recurringExpenses.updatedAt,
        })
        .from(recurringExpenses)
        .innerJoin(categories, eq(recurringExpenses.categoryId, categories.id))
        .innerJoin(people, eq(recurringExpenses.personId, people.id))
        .leftJoin(bankAccounts, eq(recurringExpenses.bankAccountId, bankAccounts.id))
        .where(eq(recurringExpenses.id, id))
        .limit(1);

      if (!row) {
        return false;
      }

      const deleted = await tx
        .delete(recurringExpenses)
        .where(eq(recurringExpenses.id, id))
        .returning({ id: recurringExpenses.id });

      if (deleted.length === 0) {
        return false;
      }

      await archiveDeletedRecords(tx, [
        {
          entityType: 'recurring_expense',
          entityId: row.id,
          deleteScope: null,
          payload: buildDeletedRecurringExpensePayload(row, {
            categoryName: row.categoryName,
            personName: row.personName,
            bankAccountName: row.bankAccountName ?? null,
          }),
        },
      ]);

      return true;
    });
  },

  async generateDueOccurrences(upToDate) {
    const db = getDb();
    return await db.transaction(async (tx) => {
      const activeModels = await tx
        .select()
        .from(recurringExpenses)
        .where(eq(recurringExpenses.active, true))
        .orderBy(asc(recurringExpenses.id))
        .for('update');

      let generatedCount = 0;
      const now = new Date();

      for (const model of activeModels) {
        const dueDates = listRecurringOccurrenceDates({
          startDate: model.startDate,
          endDate: model.endDate,
          dayOfMonth: model.dayOfMonth,
          lastGeneratedDate: model.lastGeneratedDate,
          upToDate,
        });

        if (dueDates.length === 0) {
          continue;
        }

        const inserted = await tx
          .insert(expenses)
          .values(
            dueDates.map((date) => ({
              description: model.description,
              amountCents: model.amountCents,
              date,
              categoryId: model.categoryId,
              personId: model.personId,
              bankAccountId: model.bankAccountId,
              recurringExpenseId: model.id,
              paymentStatus: DEFAULT_PAYMENT_STATUS,
              paidAt: null,
            }))
          )
          .onConflictDoNothing({
            target: [expenses.recurringExpenseId, expenses.date],
            where: sql`${expenses.recurringExpenseId} IS NOT NULL`,
          })
          .returning({ id: expenses.id });

        generatedCount += inserted.length;

        const latestDate = dueDates[dueDates.length - 1];
        await tx
          .update(recurringExpenses)
          .set({
            lastGeneratedDate: maxCivilDate(model.lastGeneratedDate, latestDate),
            updatedAt: now,
          })
          .where(eq(recurringExpenses.id, model.id));
      }

      return {
        generatedCount,
        processedModels: activeModels.length,
      };
    });
  },
};

export function createRecurringExpenseService(
  repo: RecurringExpenseRepository = drizzleRecurringExpenseRepo,
  resolveDefaultUpToDate: () => Promise<string> = async () => {
    const settings = await settingsService.getFinancialSettings();
    return getCurrentCycleEndDate(settings.cycleStartDay);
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
          'Não é possível vincular uma despesa recorrente a uma conta bancária arquivada.',
          400
        );
      }
    }
  }

  async function resolveUpToDate(upToDateOverride?: string): Promise<string> {
    if (upToDateOverride !== undefined) {
      if (!isValidCivilDate(upToDateOverride)) {
        throw new ServiceError('VALIDATION', 'Data limite de geração inválida.', 400);
      }
      return upToDateOverride;
    }
    return resolveDefaultUpToDate();
  }

  return {
    async ensureRecurringExpenses(
      upToDateOverride?: string
    ): Promise<EnsureRecurringResult> {
      try {
        const upToDate = await resolveUpToDate(upToDateOverride);

        if (repo.listActiveGenerationCandidates) {
          const candidates = await repo.listActiveGenerationCandidates();
          const hasPending = candidates.some(
            (model) =>
              listRecurringOccurrenceDates({
                startDate: model.startDate,
                endDate: model.endDate,
                dayOfMonth: model.dayOfMonth,
                lastGeneratedDate: model.lastGeneratedDate,
                upToDate,
              }).length > 0
          );

          if (!hasPending) {
            return {
              generatedCount: 0,
              processedModels: 0,
              upToDate,
            };
          }
        }

        const result = await repo.generateDueOccurrences(upToDate);
        return {
          ...result,
          upToDate,
        };
      } catch (error) {
        console.error('Erro ao gerar despesas recorrentes:', error);
        throw translateDbError(
          error,
          'Não foi possível processar as despesas recorrentes.'
        );
      }
    },

    async list(): Promise<RecurringExpenseListItem[]> {
      try {
        const rows = await repo.listAll();
        return rows.map(toListItem);
      } catch (error) {
        console.error('Erro ao listar despesas recorrentes:', error);
        throw translateDbError(error, 'Não foi possível carregar as despesas recorrentes.');
      }
    },

    async create(
      input: unknown,
      upToDateOverride?: string
    ): Promise<{ item: RecurringExpenseListItem; generatedCount: number }> {
      const parsed = recurringExpenseInputSchema.safeParse(input);
      if (!parsed.success) {
        throw new ServiceError(
          'VALIDATION',
          parsed.error.issues[0]?.message ?? 'Dados inválidos para despesa recorrente.',
          400
        );
      }

      const dayOfMonth = Number.parseInt(parsed.data.startDate.slice(8, 10), 10);

      try {
        await validateRelationships(parsed.data);
        const created = await repo.insert({
          description: parsed.data.description,
          amountCents: parsed.data.amountCents,
          categoryId: parsed.data.categoryId,
          personId: parsed.data.personId,
          bankAccountId: parsed.data.bankAccountId ?? null,
          dayOfMonth,
          startDate: parsed.data.startDate,
          endDate: parsed.data.endDate ?? null,
        });

        const upToDate = await resolveUpToDate(upToDateOverride);
        const generation = await repo.generateDueOccurrences(upToDate);
        const refreshed = (await repo.findById(created.id)) ?? created;

        return {
          item: toListItem(refreshed),
          generatedCount: generation.generatedCount,
        };
      } catch (error) {
        console.error('Erro ao criar despesa recorrente:', error);
        throw translateDbError(error, 'Não foi possível criar a despesa recorrente.');
      }
    },

    async update(idRaw: string, input: unknown): Promise<RecurringExpenseListItem> {
      const idParsed = idSchema.safeParse(idRaw);
      if (!idParsed.success) {
        throw new ServiceError(
          'VALIDATION',
          'Identificador de despesa recorrente inválido.',
          400
        );
      }

      const parsed = recurringExpenseUpdateInputSchema.safeParse(input);
      if (!parsed.success) {
        throw new ServiceError(
          'VALIDATION',
          parsed.error.issues[0]?.message ?? 'Dados inválidos para despesa recorrente.',
          400
        );
      }

      try {
        const existing = await repo.findById(idParsed.data);
        if (!existing) {
          throw new ServiceError('NOT_FOUND', 'Despesa recorrente não encontrada.', 404);
        }

        if (parsed.data.endDate && parsed.data.endDate < existing.startDate) {
          throw new ServiceError(
            'VALIDATION',
            `A data final deve ser igual ou posterior à data inicial (${formatCivilDateBR(
              existing.startDate
            )}).`,
            400
          );
        }

        await validateRelationships(parsed.data, existing.bankAccountId);

        const updated = await repo.update(idParsed.data, {
          description: parsed.data.description,
          amountCents: parsed.data.amountCents,
          categoryId: parsed.data.categoryId,
          personId: parsed.data.personId,
          bankAccountId: parsed.data.bankAccountId ?? null,
          dayOfMonth: parsed.data.dayOfMonth,
          endDate: parsed.data.endDate ?? null,
        });

        if (!updated) {
          throw new ServiceError('NOT_FOUND', 'Despesa recorrente não encontrada.', 404);
        }

        const expensesAfterEndDateCount =
          parsed.data.endDate && repo.countGeneratedAfterDate
            ? await repo.countGeneratedAfterDate(idParsed.data, parsed.data.endDate)
            : 0;

        return {
          ...toListItem(updated),
          expensesAfterEndDateCount,
        };
      } catch (error) {
        console.error('Erro ao atualizar despesa recorrente:', error);
        throw translateDbError(
          error,
          'Não foi possível atualizar a despesa recorrente.'
        );
      }
    },

    async setActive(
      idRaw: string,
      input: unknown,
      upToDateOverride?: string
    ): Promise<RecurringExpenseListItem> {
      const idParsed = idSchema.safeParse(idRaw);
      if (!idParsed.success) {
        throw new ServiceError(
          'VALIDATION',
          'Identificador de despesa recorrente inválido.',
          400
        );
      }

      const parsed = recurringExpenseActiveSchema.safeParse(input);
      if (!parsed.success) {
        throw new ServiceError(
          'VALIDATION',
          parsed.error.issues[0]?.message ?? 'Dados inválidos.',
          400
        );
      }

      try {
        const existing = await repo.findById(idParsed.data);
        if (!existing) {
          throw new ServiceError('NOT_FOUND', 'Despesa recorrente não encontrada.', 404);
        }

        const upToDate = parsed.data.active
          ? await resolveUpToDate(upToDateOverride)
          : undefined;

        const updated = await repo.setActive(
          idParsed.data,
          parsed.data.active,
          upToDate
        );

        if (!updated) {
          throw new ServiceError('NOT_FOUND', 'Despesa recorrente não encontrada.', 404);
        }

        if (parsed.data.active && upToDate) {
          await repo.generateDueOccurrences(upToDate);
          const refreshed = await repo.findById(idParsed.data);
          return toListItem(refreshed ?? updated);
        }

        return toListItem(updated);
      } catch (error) {
        console.error('Erro ao pausar/retomar despesa recorrente:', error);
        throw translateDbError(
          error,
          'Não foi possível atualizar o status da despesa recorrente.'
        );
      }
    },

    async remove(idRaw: string): Promise<void> {
      const idParsed = idSchema.safeParse(idRaw);
      if (!idParsed.success) {
        throw new ServiceError(
          'VALIDATION',
          'Identificador de despesa recorrente inválido.',
          400
        );
      }

      try {
        const existing = await repo.findById(idParsed.data);
        if (!existing) {
          throw new ServiceError('NOT_FOUND', 'Despesa recorrente não encontrada.', 404);
        }

        const deleted = await repo.deleteById(idParsed.data);
        if (!deleted) {
          throw new ServiceError('NOT_FOUND', 'Despesa recorrente não encontrada.', 404);
        }
      } catch (error) {
        console.error('Erro ao excluir despesa recorrente:', error);
        throw translateDbError(error, 'Não foi possível excluir a despesa recorrente.');
      }
    },
  };
}

export const recurringExpenseService = createRecurringExpenseService();

export async function ensureRecurringExpenses(
  upToDate?: string
): Promise<EnsureRecurringResult> {
  return recurringExpenseService.ensureRecurringExpenses(upToDate);
}
