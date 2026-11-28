import { asc, count, eq, isNotNull } from 'drizzle-orm';
import { getDb } from '@/db';
import { bankAccounts, expenses, recurringExpenses } from '@/db/schema';
import {
  bankAccountDefaultSchema,
  bankAccountInputSchema,
  idSchema,
} from '@/lib/domain/schemas';
import { ServiceError, translateDbError } from './errors';

export interface BankAccountWithUsage {
  id: string;
  name: string;
  institution: string | null;
  initialBalanceCents: number;
  archived: boolean;
  isDefault: boolean;
  expenseCount: number;
  recurringCount?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface BankAccountRepository {
  listWithUsage(): Promise<BankAccountWithUsage[]>;
  findById(
    id: string
  ): Promise<{ id: string; name: string; archived: boolean; isDefault: boolean } | null>;
  countLinkedExpenses(id: string): Promise<number>;
  insert(data: {
    name: string;
    institution: string | null;
    initialBalanceCents: number;
  }): Promise<BankAccountWithUsage>;
  update(
    id: string,
    data: { name: string; institution: string | null; initialBalanceCents: number }
  ): Promise<BankAccountWithUsage | null>;
  setArchived(id: string, archived: boolean): Promise<BankAccountWithUsage | null>;
  setDefault(id: string, isDefault: boolean): Promise<BankAccountWithUsage | null>;
}

const drizzleBankAccountRepo: BankAccountRepository = {
  async listWithUsage() {
    const db = getDb();
    const [accountRows, expenseCounts, recurringCounts] = await Promise.all([
      db
        .select({
          id: bankAccounts.id,
          name: bankAccounts.name,
          institution: bankAccounts.institution,
          initialBalanceCents: bankAccounts.initialBalanceCents,
          archived: bankAccounts.archived,
          isDefault: bankAccounts.isDefault,
          createdAt: bankAccounts.createdAt,
          updatedAt: bankAccounts.updatedAt,
        })
        .from(bankAccounts)
        .orderBy(asc(bankAccounts.archived), asc(bankAccounts.name)),
      db
        .select({
          bankAccountId: expenses.bankAccountId,
          total: count(expenses.id),
        })
        .from(expenses)
        .where(isNotNull(expenses.bankAccountId))
        .groupBy(expenses.bankAccountId),
      db
        .select({
          bankAccountId: recurringExpenses.bankAccountId,
          total: count(recurringExpenses.id),
        })
        .from(recurringExpenses)
        .where(isNotNull(recurringExpenses.bankAccountId))
        .groupBy(recurringExpenses.bankAccountId),
    ]);

    const expenseMap = new Map(
      expenseCounts.map((row) => [row.bankAccountId, Number(row.total ?? 0)])
    );
    const recurringMap = new Map(
      recurringCounts.map((row) => [row.bankAccountId, Number(row.total ?? 0)])
    );

    return accountRows.map((row) => ({
      ...row,
      expenseCount: expenseMap.get(row.id) ?? 0,
      recurringCount: recurringMap.get(row.id) ?? 0,
    }));
  },

  async findById(id) {
    const db = getDb();
    const [row] = await db
      .select({
        id: bankAccounts.id,
        name: bankAccounts.name,
        archived: bankAccounts.archived,
        isDefault: bankAccounts.isDefault,
      })
      .from(bankAccounts)
      .where(eq(bankAccounts.id, id))
      .limit(1);
    return row ?? null;
  },

  async countLinkedExpenses(id) {
    const db = getDb();
    const [row] = await db
      .select({ total: count(expenses.id) })
      .from(expenses)
      .where(eq(expenses.bankAccountId, id));
    return Number(row?.total ?? 0);
  },

  async insert(data) {
    const db = getDb();
    const [created] = await db
      .insert(bankAccounts)
      .values({
        name: data.name,
        institution: data.institution,
        initialBalanceCents: data.initialBalanceCents,
        archived: false,
        isDefault: false,
      })
      .returning();

    return {
      ...created,
      expenseCount: 0,
    };
  },

  async update(id, data) {
    const db = getDb();
    const [updated] = await db
      .update(bankAccounts)
      .set({
        name: data.name,
        institution: data.institution,
        initialBalanceCents: data.initialBalanceCents,
        updatedAt: new Date(),
      })
      .where(eq(bankAccounts.id, id))
      .returning();

    if (!updated) return null;
    const expenseCount = await this.countLinkedExpenses(id);
    return { ...updated, expenseCount };
  },

  async setArchived(id, archived) {
    const db = getDb();
    const [updated] = await db
      .update(bankAccounts)
      .set({
        archived,
        ...(archived ? { isDefault: false } : {}),
        updatedAt: new Date(),
      })
      .where(eq(bankAccounts.id, id))
      .returning();

    if (!updated) return null;
    const expenseCount = await this.countLinkedExpenses(id);
    return { ...updated, expenseCount };
  },

  async setDefault(id, isDefault) {
    const db = getDb();
    return await db.transaction(async (tx) => {
      const [target] = await tx
        .select({ id: bankAccounts.id, archived: bankAccounts.archived })
        .from(bankAccounts)
        .where(eq(bankAccounts.id, id))
        .limit(1);

      if (!target) {
        return null;
      }

      if (isDefault && target.archived) {
        throw new ServiceError(
          'VALIDATION',
          'Não é possível definir uma conta bancária arquivada como padrão.',
          400
        );
      }

      const now = new Date();
      if (isDefault) {
        await tx
          .update(bankAccounts)
          .set({ isDefault: false, updatedAt: now })
          .where(eq(bankAccounts.isDefault, true));
      }

      const [updated] = await tx
        .update(bankAccounts)
        .set({ isDefault, updatedAt: now })
        .where(eq(bankAccounts.id, id))
        .returning();

      if (!updated) {
        return null;
      }

      const [usage] = await tx
        .select({ total: count(expenses.id) })
        .from(expenses)
        .where(eq(expenses.bankAccountId, id));

      return {
        ...updated,
        expenseCount: Number(usage?.total ?? 0),
      };
    });
  },
};

export function createBankAccountService(repo: BankAccountRepository = drizzleBankAccountRepo) {
  return {
    async list(): Promise<BankAccountWithUsage[]> {
      try {
        return await repo.listWithUsage();
      } catch (error) {
        console.error('Erro ao listar contas bancárias:', error);
        throw translateDbError(error, 'Não foi possível carregar as contas bancárias.');
      }
    },

    async create(input: unknown): Promise<BankAccountWithUsage> {
      const parsed = bankAccountInputSchema.safeParse(input);
      if (!parsed.success) {
        throw new ServiceError(
          'VALIDATION',
          parsed.error.issues[0]?.message ?? 'Dados inválidos para conta bancária.',
          400
        );
      }

      try {
        return await repo.insert(parsed.data);
      } catch (error) {
        console.error('Erro ao criar conta bancária:', error);
        throw translateDbError(error, 'Não foi possível cadastrar a conta bancária.');
      }
    },

    async update(idRaw: string, input: unknown): Promise<BankAccountWithUsage> {
      const idParsed = idSchema.safeParse(idRaw);
      if (!idParsed.success) {
        throw new ServiceError('VALIDATION', 'Identificador de conta inválido.', 400);
      }

      const parsed = bankAccountInputSchema.safeParse(input);
      if (!parsed.success) {
        throw new ServiceError(
          'VALIDATION',
          parsed.error.issues[0]?.message ?? 'Dados inválidos para conta bancária.',
          400
        );
      }

      try {
        const existing = await repo.findById(idParsed.data);
        if (!existing) {
          throw new ServiceError('NOT_FOUND', 'Conta bancária não encontrada.', 404);
        }

        const updated = await repo.update(idParsed.data, parsed.data);
        if (!updated) {
          throw new ServiceError('NOT_FOUND', 'Conta bancária não encontrada.', 404);
        }
        return updated;
      } catch (error) {
        console.error('Erro ao atualizar conta bancária:', error);
        throw translateDbError(error, 'Não foi possível atualizar a conta bancária.');
      }
    },

    async setArchived(idRaw: string, archived: boolean): Promise<BankAccountWithUsage> {
      const idParsed = idSchema.safeParse(idRaw);
      if (!idParsed.success) {
        throw new ServiceError('VALIDATION', 'Identificador de conta inválido.', 400);
      }

      try {
        const existing = await repo.findById(idParsed.data);
        if (!existing) {
          throw new ServiceError('NOT_FOUND', 'Conta bancária não encontrada.', 404);
        }

        const updated = await repo.setArchived(idParsed.data, archived);
        if (!updated) {
          throw new ServiceError('NOT_FOUND', 'Conta bancária não encontrada.', 404);
        }
        return updated;
      } catch (error) {
        console.error('Erro ao arquivar/reativar conta bancária:', error);
        throw translateDbError(error, 'Não foi possível atualizar o estado da conta.');
      }
    },

    async setDefault(idRaw: string, input: unknown): Promise<BankAccountWithUsage> {
      const idParsed = idSchema.safeParse(idRaw);
      if (!idParsed.success) {
        throw new ServiceError('VALIDATION', 'Identificador de conta inválido.', 400);
      }

      const parsed = bankAccountDefaultSchema.safeParse(input);
      if (!parsed.success) {
        throw new ServiceError(
          'VALIDATION',
          parsed.error.issues[0]?.message ?? 'Dados inválidos para conta padrão.',
          400
        );
      }

      try {
        const existing = await repo.findById(idParsed.data);
        if (!existing) {
          throw new ServiceError('NOT_FOUND', 'Conta bancária não encontrada.', 404);
        }

        if (parsed.data.isDefault && existing.archived) {
          throw new ServiceError(
            'VALIDATION',
            'Não é possível definir uma conta bancária arquivada como padrão.',
            400
          );
        }

        const updated = await repo.setDefault(idParsed.data, parsed.data.isDefault);
        if (!updated) {
          throw new ServiceError('NOT_FOUND', 'Conta bancária não encontrada.', 404);
        }
        return updated;
      } catch (error) {
        console.error('Erro ao definir conta padrão:', error);
        throw translateDbError(
          error,
          'Não foi possível atualizar a conta bancária padrão.'
        );
      }
    },
  };
}

export const bankAccountService = createBankAccountService();
