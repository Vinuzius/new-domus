import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildInstallmentDates,
  clampDayToMonth,
  getCurrentCycleEndDate,
  listRecurringOccurrenceDates,
} from '@/lib/domain/dates';
import {
  buildInstallmentAmounts,
  formatExpenseDescription,
  MAX_AMOUNT_CENTS,
} from '@/lib/domain/money';
import {
  expenseDeleteScopeSchema,
  installmentExpenseFormSchema,
  recurringExpenseActiveSchema,
  recurringExpenseFormSchema,
  recurringExpenseUpdateFormSchema,
} from '@/lib/domain/schemas';
import { getDatabaseUrl } from '@/lib/env';
import type { NewDeletedRecordRow } from '@/db/schema';
import {
  QUICK_CREATE_OPTION_VALUE,
  mergeQuickCreatedOption,
  type SelectOptionItem,
} from '@/components/quick-create-entity-modal';
import {
  archiveDeletedRecords,
  buildDeletedExpensePayload,
  buildDeletedRecurringExpensePayload,
  type DeletedExpensePayload,
  type DeletedRecurringExpensePayload,
} from '@/lib/services/deleted-records';
import { createCategoryService } from '@/lib/services/categories';
import {
  buildExpensesCsv,
  createExpenseService,
  type ExpenseListItem,
  type ExpenseRepository,
  type InstallmentInsertRow,
} from '@/lib/services/expenses';
import { createPersonService } from '@/lib/services/people';
import {
  computeRecurringMetadata,
  createRecurringExpenseService,
  type RecurringExpenseRecord,
  type RecurringExpenseRepository,
} from '@/lib/services/recurring-expenses';

const CAT_1 = '11111111-1111-4111-8111-111111111111';
const PERSON_1 = '22222222-2222-4222-8222-222222222221';
const ACC_ACTIVE = '33333333-3333-4333-8333-333333333331';
const ACC_ARCHIVED = '33333333-3333-4333-8333-333333333332';

function makeUuid(n: number): string {
  return `99999999-9999-4999-8999-${String(n).padStart(12, '0')}`;
}

function createInMemoryRecurringSetup(options?: {
  archiveShouldFail?: boolean;
}) {
  let recSeq = 1;
  let expSeq = 1;
  let generateCalls = 0;
  const recurringStore = new Map<string, RecurringExpenseRecord>();
  const archivedRecords: NewDeletedRecordRow[] = [];
  const generatedExpenses: Array<{
    id: string;
    recurringExpenseId: string | null;
    description: string;
    amountCents: number;
    date: string;
  }> = [];

  const repo: RecurringExpenseRepository = {
    async listAll() {
      return Array.from(recurringStore.values());
    },
    async listActiveGenerationCandidates() {
      return Array.from(recurringStore.values())
        .filter((model) => model.active)
        .map((model) => ({
          id: model.id,
          startDate: model.startDate,
          endDate: model.endDate,
          dayOfMonth: model.dayOfMonth,
          lastGeneratedDate: model.lastGeneratedDate,
        }));
    },
    async findById(id) {
      return recurringStore.get(id) ?? null;
    },
    async countGeneratedAfterDate(id, afterDate) {
      return generatedExpenses.filter(
        (exp) => exp.recurringExpenseId === id && exp.date > afterDate
      ).length;
    },
    async categoryExists(id) {
      return id === CAT_1;
    },
    async personExists(id) {
      return id === PERSON_1;
    },
    async findBankAccount(id) {
      if (id === ACC_ACTIVE) return { id: ACC_ACTIVE, archived: false };
      if (id === ACC_ARCHIVED) return { id: ACC_ARCHIVED, archived: true };
      return null;
    },
    async insert(data) {
      const id = makeUuid(100 + recSeq++);
      const now = new Date();
      const record: RecurringExpenseRecord = {
        id,
        description: data.description,
        amountCents: data.amountCents,
        categoryId: data.categoryId,
        categoryName: 'Moradia',
        personId: data.personId,
        personName: 'Eu',
        bankAccountId: data.bankAccountId,
        bankAccountName: data.bankAccountId ? 'Conta' : null,
        bankAccountArchived: data.bankAccountId === ACC_ARCHIVED,
        dayOfMonth: data.dayOfMonth,
        startDate: data.startDate,
        endDate: data.endDate,
        active: true,
        lastGeneratedDate: null,
        createdAt: now,
        updatedAt: now,
      };
      recurringStore.set(id, record);
      return record;
    },
    async update(id, data) {
      const existing = recurringStore.get(id);
      if (!existing) return null;
      const updated: RecurringExpenseRecord = {
        ...existing,
        ...data,
        updatedAt: new Date(),
      };
      recurringStore.set(id, updated);
      return updated;
    },
    async setActive(id, active, upToDate) {
      const existing = recurringStore.get(id);
      if (!existing) return null;
      let nextWatermark = existing.lastGeneratedDate;
      if (active && upToDate) {
        const allUpTo = listRecurringOccurrenceDates({
          startDate: existing.startDate,
          endDate: existing.endDate,
          dayOfMonth: existing.dayOfMonth,
          lastGeneratedDate: null,
          upToDate,
        });
        const catchUp = allUpTo.length > 0 ? allUpTo[allUpTo.length - 1] : null;
        if (catchUp && (!nextWatermark || catchUp > nextWatermark)) {
          nextWatermark = catchUp;
        }
      }
      const updated: RecurringExpenseRecord = {
        ...existing,
        active,
        lastGeneratedDate: nextWatermark,
        updatedAt: new Date(),
      };
      recurringStore.set(id, updated);
      return updated;
    },
    async deleteById(id) {
      const existing = recurringStore.get(id);
      if (!existing) return false;

      await archiveDeletedRecords(
        async (entries) => {
          if (options?.archiveShouldFail) {
            throw new Error('Falha simulada ao gravar auditoria de exclusão.');
          }
          archivedRecords.push(...entries);
        },
        [
          {
            entityType: 'recurring_expense',
            entityId: existing.id,
            deleteScope: null,
            payload: buildDeletedRecurringExpensePayload(existing, {
              categoryName: existing.categoryName,
              personName: existing.personName,
              bankAccountName: existing.bankAccountName,
            }),
          },
        ]
      );

      const existed = recurringStore.delete(id);
      if (existed) {
        for (const exp of generatedExpenses) {
          if (exp.recurringExpenseId === id) {
            exp.recurringExpenseId = null;
          }
        }
      }
      return existed;
    },
    async generateDueOccurrences(upToDate) {
      generateCalls += 1;
      let generatedCount = 0;
      let processedModels = 0;

      for (const model of recurringStore.values()) {
        if (!model.active) continue;
        processedModels += 1;

        const dueDates = listRecurringOccurrenceDates({
          startDate: model.startDate,
          endDate: model.endDate,
          dayOfMonth: model.dayOfMonth,
          lastGeneratedDate: model.lastGeneratedDate,
          upToDate,
        });

        if (dueDates.length === 0) continue;

        for (const date of dueDates) {
          const duplicate = generatedExpenses.some(
            (exp) => exp.recurringExpenseId === model.id && exp.date === date
          );
          if (!duplicate) {
            generatedExpenses.push({
              id: makeUuid(500 + expSeq++),
              recurringExpenseId: model.id,
              description: model.description,
              amountCents: model.amountCents,
              date,
            });
            generatedCount += 1;
          }
        }

        const latest = dueDates[dueDates.length - 1];
        if (!model.lastGeneratedDate || latest > model.lastGeneratedDate) {
          model.lastGeneratedDate = latest;
        }
      }

      return { generatedCount, processedModels };
    },
  };

  const service = createRecurringExpenseService(repo, async () => '2026-04-30');
  return {
    service,
    recurringStore,
    generatedExpenses,
    archivedRecords,
    getGenerateCalls: () => generateCalls,
  };
}

describe('P2.1 — Parcelamento (valores, datas e exclusão em 3 modos)', () => {
  it('divide valores com centavo remanescente na primeira parcela gerada e preserva soma exata', () => {
    const res100 = buildInstallmentAmounts({
      amountCents: 10000,
      amountMode: 'total',
      installmentCount: 3,
      startInstallment: 1,
    });
    expect(res100).toEqual({
      ok: true,
      amounts: [3334, 3333, 3333],
      totalCents: 10000,
    });

    const res5 = buildInstallmentAmounts({
      amountCents: 5,
      amountMode: 'total',
      installmentCount: 3,
      startInstallment: 1,
    });
    expect(res5).toEqual({
      ok: true,
      amounts: [3, 1, 1],
      totalCents: 5,
    });

    const resSubCent = buildInstallmentAmounts({
      amountCents: 2,
      amountMode: 'total',
      installmentCount: 3,
      startInstallment: 1,
    });
    expect(resSubCent.ok).toBe(false);

    const resPerInstallment = buildInstallmentAmounts({
      amountCents: 11822,
      amountMode: 'installment',
      installmentCount: 3,
      startInstallment: 1,
    });
    expect(resPerInstallment).toEqual({
      ok: true,
      amounts: [11822, 11822, 11822],
      totalCents: 35466,
    });
  });

  it('suporta parcela inicial maior que 1 e rejeita limites inválidos', () => {
    const partialTotal = buildInstallmentAmounts({
      amountCents: 1000,
      amountMode: 'total',
      installmentCount: 5,
      startInstallment: 3,
    });
    expect(partialTotal).toEqual({
      ok: true,
      amounts: [334, 333, 333],
      totalCents: 1000,
    });

    const partialInstallment = buildInstallmentAmounts({
      amountCents: 5000,
      amountMode: 'installment',
      installmentCount: 5,
      startInstallment: 4,
    });
    expect(partialInstallment).toEqual({
      ok: true,
      amounts: [5000, 5000],
      totalCents: 10000,
    });

    expect(
      buildInstallmentAmounts({
        amountCents: 1000,
        amountMode: 'installment',
        installmentCount: 1,
      }).ok
    ).toBe(false);

    expect(
      buildInstallmentAmounts({
        amountCents: 1000,
        amountMode: 'installment',
        installmentCount: 61,
      }).ok
    ).toBe(false);

    expect(
      buildInstallmentAmounts({
        amountCents: 1000,
        amountMode: 'installment',
        installmentCount: 5,
        startInstallment: 6,
      }).ok
    ).toBe(false);

    expect(
      buildInstallmentAmounts({
        amountCents: MAX_AMOUNT_CENTS,
        amountMode: 'installment',
        installmentCount: 2,
      }).ok
    ).toBe(false);
  });

  it('calcula datas das parcelas alinhadas ao ciclo financeiro e respeita virada de ano', () => {
    expect(clampDayToMonth(2026, 2, 31)).toBe('2026-02-28');
    expect(clampDayToMonth(2024, 2, 31)).toBe('2024-02-29');

    // cycle_start_day = 1: primeira mantém data informada; seguintes caem no dia 1
    expect(buildInstallmentDates('2026-01-31', 4, 1)).toEqual([
      '2026-01-31',
      '2026-02-01',
      '2026-03-01',
      '2026-04-01',
    ]);

    // cycle_start_day = 4 com data 15/11 (dentro do ciclo de novembro)
    expect(buildInstallmentDates('2026-11-15', 3, 4)).toEqual([
      '2026-11-15',
      '2026-12-04',
      '2027-01-04',
    ]);

    // cycle_start_day = 4 com data 02/11 (ainda ciclo de outubro -> segunda em 04/11)
    expect(buildInstallmentDates('2026-11-02', 3, 4)).toEqual([
      '2026-11-02',
      '2026-11-04',
      '2026-12-04',
    ]);

    // Virada de ano no ciclo de dezembro e antes do dia de corte em janeiro
    expect(buildInstallmentDates('2026-12-10', 3, 4)).toEqual([
      '2026-12-10',
      '2027-01-04',
      '2027-02-04',
    ]);
    expect(buildInstallmentDates('2027-01-02', 2, 4)).toEqual([
      '2027-01-02',
      '2027-01-04',
    ]);
  });

  it('formata descrição de parcela com ou sem sufixo conforme contexto', () => {
    expect(formatExpenseDescription('Notebook', 2, 3)).toBe('Notebook (2/3)');
    expect(
      formatExpenseDescription('Notebook', 2, 3, {
        includeInstallmentSuffix: false,
      })
    ).toBe('Notebook');
    expect(formatExpenseDescription('Aluguel', null, null)).toBe('Aluguel');
  });

  it('cria parcelas sem sufixo no banco e executa exclusão nos 3 modos (só esta, esta e seguintes, todas)', async () => {
    let seq = 1;
    const rows = new Map<
      string,
      InstallmentInsertRow & { id: string; createdAt: Date; updatedAt: Date }
    >();
    const archivedRows: NewDeletedRecordRow[] = [];

    const repo: ExpenseRepository = {
      async listAll() {
        return [];
      },
      async listFiltered() {
        return [];
      },
      async getMonthlySummaryRaw() {
        return {
          totalCents: 0,
          expenseCount: 0,
          largestExpense: null,
          byCategory: [],
          recentExpenses: [],
        };
      },
      async findById(id) {
        const row = rows.get(id);
        return row
          ? {
              id: row.id,
              bankAccountId: row.bankAccountId ?? null,
              installmentGroupId: row.installmentGroupId,
              installmentNumber: row.installmentNumber,
              installmentCount: row.installmentCount,
              recurringExpenseId: null,
            }
          : null;
      },
      async categoryExists(id) {
        return id === CAT_1;
      },
      async personExists(id) {
        return id === PERSON_1;
      },
      async findBankAccount(id) {
        return id === ACC_ACTIVE ? { id: ACC_ACTIVE, archived: false } : null;
      },
      async insert() {
        return makeUuid(seq++);
      },
      async insertInstallments(inputRows) {
        const ids: string[] = [];
        const now = new Date();
        for (const item of inputRows) {
          const id = makeUuid(seq++);
          rows.set(id, { ...item, id, createdAt: now, updatedAt: now });
          ids.push(id);
        }
        return ids;
      },
      async update() {
        return true;
      },
      async deleteById(id) {
        const row = rows.get(id);
        if (!row) return false;
        await archiveDeletedRecords(
          async (entries) => {
            archivedRows.push(...entries);
          },
          [
            {
              entityType: 'expense',
              entityId: row.id,
              deleteScope: 'single',
              payload: buildDeletedExpensePayload(
                { ...row, bankAccountId: row.bankAccountId ?? null, recurringExpenseId: null },
                {
                  categoryName: 'Moradia',
                  personName: 'Eu',
                  bankAccountName: row.bankAccountId ? 'Conta' : null,
                }
              ),
            },
          ]
        );
        return rows.delete(id);
      },
      async deleteByGroupFrom(groupId, fromNum) {
        const targets = Array.from(rows.values()).filter(
          (row) =>
            row.installmentGroupId === groupId &&
            row.installmentNumber >= fromNum
        );
        if (targets.length === 0) return 0;
        await archiveDeletedRecords(
          async (entries) => {
            archivedRows.push(...entries);
          },
          targets.map((row) => ({
            entityType: 'expense' as const,
            entityId: row.id,
            deleteScope: 'following' as const,
            payload: buildDeletedExpensePayload(
              { ...row, bankAccountId: row.bankAccountId ?? null, recurringExpenseId: null },
              {
                categoryName: 'Moradia',
                personName: 'Eu',
                bankAccountName: row.bankAccountId ? 'Conta' : null,
              }
            ),
          }))
        );
        for (const target of targets) {
          rows.delete(target.id);
        }
        return targets.length;
      },
      async deleteByGroup(groupId) {
        const targets = Array.from(rows.values()).filter(
          (row) => row.installmentGroupId === groupId
        );
        if (targets.length === 0) return 0;
        await archiveDeletedRecords(
          async (entries) => {
            archivedRows.push(...entries);
          },
          targets.map((row) => ({
            entityType: 'expense' as const,
            entityId: row.id,
            deleteScope: 'all' as const,
            payload: buildDeletedExpensePayload(
              { ...row, bankAccountId: row.bankAccountId ?? null, recurringExpenseId: null },
              {
                categoryName: 'Moradia',
                personName: 'Eu',
                bankAccountName: row.bankAccountId ? 'Conta' : null,
              }
            ),
          }))
        );
        for (const target of targets) {
          rows.delete(target.id);
        }
        return targets.length;
      },
    };

    const service = createExpenseService(repo, async () => 1);
    const serviceCycle4 = createExpenseService(repo, async () => 4);

    // Criar grupo A com parcela inicial 2/4 (gera 2/4, 3/4, 4/4) no ciclo padrão (dia 1)
    const createdA = await service.createInstallments({
      description: 'Geladeira',
      amountCents: 10000,
      amountMode: 'total',
      installmentCount: 4,
      startInstallment: 2,
      firstDate: '2026-01-31',
      categoryId: CAT_1,
      personId: PERSON_1,
      bankAccountId: ACC_ACTIVE,
    });

    expect(createdA.count).toBe(3);
    const createdARows = createdA.ids.map((id) => rows.get(id)!);
    expect(createdARows.map((r) => r.description)).toEqual([
      'Geladeira',
      'Geladeira',
      'Geladeira',
    ]);
    expect(createdARows.map((r) => r.installmentNumber)).toEqual([2, 3, 4]);
    expect(createdARows.map((r) => r.amountCents)).toEqual([3334, 3333, 3333]);
    expect(createdARows.map((r) => r.date)).toEqual([
      '2026-01-31',
      '2026-02-01',
      '2026-03-01',
    ]);

    // Parcela inicial > 1 com cycle_start_day = 4
    const createdCycle4 = await serviceCycle4.createInstallments({
      description: 'Fogão',
      amountCents: 9000,
      amountMode: 'total',
      installmentCount: 4,
      startInstallment: 2,
      firstDate: '2026-11-15',
      categoryId: CAT_1,
      personId: PERSON_1,
      bankAccountId: ACC_ACTIVE,
    });
    expect(
      createdCycle4.ids.map((id) => rows.get(id)!.date)
    ).toEqual(['2026-11-15', '2026-12-04', '2027-01-04']);
    expect(
      createdCycle4.ids.map((id) => rows.get(id)!.installmentNumber)
    ).toEqual([2, 3, 4]);

    // Excluir "só esta" (3/4)
    const delSingle = await service.remove(createdA.ids[1], 'single');
    expect(delSingle).toEqual({ deletedCount: 1 });
    expect(rows.has(createdA.ids[0])).toBe(true);
    expect(rows.has(createdA.ids[1])).toBe(false);
    expect(rows.has(createdA.ids[2])).toBe(true);

    // Criar grupo B (1/4 .. 4/4)
    const createdB = await service.createInstallments({
      description: 'Sofá',
      amountCents: 5000,
      amountMode: 'installment',
      installmentCount: 4,
      startInstallment: 1,
      firstDate: '2026-05-10',
      categoryId: CAT_1,
      personId: PERSON_1,
      bankAccountId: null,
    });

    // Excluir "esta e as seguintes" a partir da 3/4 -> remove 3/4 e 4/4
    const delFollowing = await service.remove(createdB.ids[2], 'following');
    expect(delFollowing).toEqual({ deletedCount: 2 });
    expect(rows.has(createdB.ids[0])).toBe(true);
    expect(rows.has(createdB.ids[1])).toBe(true);
    expect(rows.has(createdB.ids[2])).toBe(false);
    expect(rows.has(createdB.ids[3])).toBe(false);

    // Excluir "todas as parcelas do grupo" no restante do grupo B (1/4 e 2/4)
    const delAll = await service.remove(createdB.ids[0], 'all');
    expect(delAll).toEqual({ deletedCount: 2 });
    expect(rows.has(createdB.ids[0])).toBe(false);
    expect(rows.has(createdB.ids[1])).toBe(false);
    // Grupo A não foi afetado
    expect(rows.has(createdA.ids[0])).toBe(true);
    expect(archivedRows).toHaveLength(5);
  });
});

describe('P2.1 — Despesas recorrentes (geração idempotente, pausa/retomada e integridade)', () => {

  it('gera retroativamente com idempotência, respeita dia 31 e não recria ocorrência excluída', async () => {
    const { service, recurringStore, generatedExpenses } =
      createInMemoryRecurringSetup();

    const created = await service.create(
      {
        description: 'Aluguel',
        amountCents: 250000,
        startDate: '2026-01-31',
        endDate: null,
        categoryId: CAT_1,
        personId: PERSON_1,
        bankAccountId: ACC_ACTIVE,
      },
      '2026-04-30'
    );

    expect(created.generatedCount).toBe(4);
    expect(generatedExpenses.map((e) => e.date)).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
    ]);
    expect(recurringStore.get(created.item.id)?.lastGeneratedDate).toBe('2026-04-30');

    // Segunda execução idempotente
    const secondRun = await service.ensureRecurringExpenses('2026-04-30');
    expect(secondRun.generatedCount).toBe(0);

    // Simula usuário excluindo a ocorrência de fevereiro
    const febIndex = generatedExpenses.findIndex((e) => e.date === '2026-02-28');
    generatedExpenses.splice(febIndex, 1);

    // Nova execução até abril não recria fevereiro
    const afterDelete = await service.ensureRecurringExpenses('2026-04-30');
    expect(afterDelete.generatedCount).toBe(0);
    expect(generatedExpenses.map((e) => e.date)).toEqual([
      '2026-01-31',
      '2026-03-31',
      '2026-04-30',
    ]);
  });

  it('respeita end_date e calcula status encerrada', async () => {
    const { service, generatedExpenses } = createInMemoryRecurringSetup();

    const created = await service.create(
      {
        description: 'Curso',
        amountCents: 30000,
        startDate: '2026-01-10',
        endDate: '2026-02-15',
        categoryId: CAT_1,
        personId: PERSON_1,
        bankAccountId: null,
      },
      '2026-05-31'
    );

    expect(created.generatedCount).toBe(2);
    expect(generatedExpenses.map((e) => e.date)).toEqual([
      '2026-01-10',
      '2026-02-10',
    ]);
    expect(created.item.status).toBe('ended');
    expect(created.item.nextOccurrenceDate).toBeNull();
  });

  it('ao pausar e retomar NÃO gera retroativamente o período em que ficou pausada', async () => {
    const { service, generatedExpenses } = createInMemoryRecurringSetup();

    const created = await service.create(
      {
        description: 'Academia',
        amountCents: 12000,
        startDate: '2026-01-05',
        endDate: null,
        categoryId: CAT_1,
        personId: PERSON_1,
        bankAccountId: null,
      },
      '2026-01-31'
    );
    expect(generatedExpenses.map((e) => e.date)).toEqual(['2026-01-05']);

    // Pausa em fevereiro
    const paused = await service.setActive(created.item.id, { active: false });
    expect(paused.status).toBe('paused');
    expect(paused.nextOccurrenceDate).toBeNull();

    // Meses passam (fevereiro e março) enquanto pausada
    const whilePaused = await service.ensureRecurringExpenses('2026-03-31');
    expect(whilePaused.generatedCount).toBe(0);

    // Retoma em março (ciclo atual termina em 2026-03-31) -> NÃO gera fev/mar retroativamente
    const resumed = await service.setActive(
      created.item.id,
      { active: true },
      '2026-03-31'
    );
    expect(resumed.status).toBe('active');
    expect(resumed.nextOccurrenceDate).toBe('2026-04-05');
    expect(generatedExpenses.map((e) => e.date)).toEqual(['2026-01-05']);

    // Avança para abril -> gera abril normalmente
    const aprilRun = await service.ensureRecurringExpenses('2026-04-30');
    expect(aprilRun.generatedCount).toBe(1);
    expect(generatedExpenses.map((e) => e.date)).toEqual([
      '2026-01-05',
      '2026-04-05',
    ]);
  });

  it('editar modelo não altera lançamentos já gerados, excluir modelo mantém despesas e bloqueia conta arquivada', async () => {
    const { service, generatedExpenses } = createInMemoryRecurringSetup();

    await expect(
      service.create({
        description: 'Streaming',
        amountCents: 4990,
        startDate: '2026-01-15',
        endDate: null,
        categoryId: CAT_1,
        personId: PERSON_1,
        bankAccountId: ACC_ARCHIVED,
      })
    ).rejects.toMatchObject({ code: 'VALIDATION' });

    const created = await service.create(
      {
        description: 'Streaming',
        amountCents: 4990,
        startDate: '2026-01-15',
        endDate: null,
        categoryId: CAT_1,
        personId: PERSON_1,
        bankAccountId: ACC_ACTIVE,
      },
      '2026-01-31'
    );

    const updated = await service.update(created.item.id, {
      description: 'Streaming 4K',
      amountCents: 5990,
      dayOfMonth: 20,
      endDate: null,
      categoryId: CAT_1,
      personId: PERSON_1,
      bankAccountId: ACC_ACTIVE,
    });
    expect(updated.description).toBe('Streaming 4K');
    expect(updated.amountCents).toBe(5990);
    // Lançamento anterior preservado com valores originais
    expect(generatedExpenses[0].description).toBe('Streaming');
    expect(generatedExpenses[0].amountCents).toBe(4990);

    // Próximo mês usa o modelo editado
    await service.ensureRecurringExpenses('2026-02-28');
    expect(generatedExpenses[1]).toMatchObject({
      description: 'Streaming 4K',
      amountCents: 5990,
      date: '2026-02-20',
    });

    // Excluir modelo mantém lançamentos gerados no histórico
    await service.remove(created.item.id);
    expect(generatedExpenses).toHaveLength(2);
    expect(generatedExpenses[0].recurringExpenseId).toBeNull();
    expect(generatedExpenses[1].recurringExpenseId).toBeNull();
  });

  it('calcula fim do ciclo atual corretamente em America/Sao_Paulo', () => {
    // 2026-11-28T01:30:00Z ainda é 2026-11-27 em Brasília -> ciclo com início dia 4 é 04/11 a 03/12
    const cycleEnd = getCurrentCycleEndDate(4, new Date('2026-11-28T01:30:00Z'));
    expect(cycleEnd).toBe('2026-12-03');
  });

  it('bloqueia exclusão de categoria e responsável vinculados a despesas recorrentes', async () => {
    const catService = createCategoryService({
      async listWithUsage() {
        return [];
      },
      async findById(id) {
        return id === CAT_1 ? { id: CAT_1, name: 'Moradia' } : null;
      },
      async findByNameCaseInsensitive() {
        return null;
      },
      async countLinkedExpenses() {
        return 0;
      },
      async countLinkedRecurring() {
        return 1;
      },
      async insert() {
        throw new Error('not used');
      },
      async updateName() {
        return null;
      },
      async deleteById() {
        return true;
      },
    });

    await expect(catService.remove(CAT_1)).rejects.toMatchObject({
      code: 'FORBIDDEN_DELETE',
    });

    const personService = createPersonService({
      async listWithUsage() {
        return [];
      },
      async findById(id) {
        return id === PERSON_1
          ? { id: PERSON_1, name: 'Ana', isDefault: false }
          : null;
      },
      async findByNameCaseInsensitive() {
        return null;
      },
      async countLinkedExpenses() {
        return 0;
      },
      async countLinkedRecurring() {
        return 2;
      },
      async insert() {
        throw new Error('not used');
      },
      async updateName() {
        return null;
      },
      async setDefault() {
        return null;
      },
      async deleteById() {
        return true;
      },
    });

    await expect(personService.remove(PERSON_1)).rejects.toMatchObject({
      code: 'FORBIDDEN_DELETE',
    });
  });

  it('valida metadados de status via computeRecurringMetadata', () => {
    const base: RecurringExpenseRecord = {
      id: makeUuid(1),
      description: 'Internet',
      amountCents: 12000,
      categoryId: CAT_1,
      categoryName: 'Casa',
      personId: PERSON_1,
      personName: 'Eu',
      bankAccountId: null,
      bankAccountName: null,
      bankAccountArchived: false,
      dayOfMonth: 10,
      startDate: '2026-01-10',
      endDate: null,
      active: true,
      lastGeneratedDate: '2026-03-10',
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    expect(computeRecurringMetadata(base, '2026-03-15')).toEqual({
      status: 'active',
      nextOccurrenceDate: '2026-04-10',
    });

    expect(
      computeRecurringMetadata({ ...base, active: false }, '2026-03-15')
    ).toEqual({
      status: 'paused',
      nextOccurrenceDate: null,
    });

    expect(
      computeRecurringMetadata({ ...base, endDate: '2026-03-20' }, '2026-03-25')
    ).toEqual({
      status: 'ended',
      nextOccurrenceDate: null,
    });

    expect(
      computeRecurringMetadata(
        { ...base, active: false, endDate: '2026-03-20' },
        '2026-03-25'
      )
    ).toEqual({
      status: 'ended',
      nextOccurrenceDate: null,
    });
  });

  it('encerra recorrência gravando end_date, preservando anteriores, bloqueando futuras e contando já geradas após a data', async () => {
    const { service, recurringStore, generatedExpenses } =
      createInMemoryRecurringSetup();

    const created = await service.create(
      {
        description: 'Plano de Saúde',
        amountCents: 80000,
        startDate: '2026-01-10',
        endDate: null,
        categoryId: CAT_1,
        personId: PERSON_1,
        bankAccountId: ACC_ACTIVE,
      },
      '2026-04-30'
    );
    expect(generatedExpenses.map((e) => e.date)).toEqual([
      '2026-01-10',
      '2026-02-10',
      '2026-03-10',
      '2026-04-10',
    ]);

    const ended = await service.update(created.item.id, {
      description: 'Plano de Saúde',
      amountCents: 80000,
      dayOfMonth: 10,
      endDate: '2026-02-20',
      categoryId: CAT_1,
      personId: PERSON_1,
      bankAccountId: ACC_ACTIVE,
    });

    expect(recurringStore.get(created.item.id)?.endDate).toBe('2026-02-20');
    expect(ended.expensesAfterEndDateCount).toBe(2);
    expect(generatedExpenses.map((e) => e.date)).toEqual([
      '2026-01-10',
      '2026-02-10',
      '2026-03-10',
      '2026-04-10',
    ]);

    // Nenhuma nova despesa é gerada após a data de encerramento
    const afterEnd = await service.ensureRecurringExpenses('2026-07-31');
    expect(afterEnd.generatedCount).toBe(0);
    expect(generatedExpenses).toHaveLength(4);
  });

  it('evita abrir transação quando não há pendência e gera normalmente com idempotência quando há', async () => {
    const { service, generatedExpenses, getGenerateCalls } =
      createInMemoryRecurringSetup();

    // Sem modelos cadastrados: não abre transação
    const emptyRun = await service.ensureRecurringExpenses('2026-04-30');
    expect(emptyRun).toEqual({
      generatedCount: 0,
      processedModels: 0,
      upToDate: '2026-04-30',
    });
    expect(getGenerateCalls()).toBe(0);

    // Cria modelo -> abre transação na criação (1 chamada)
    await service.create(
      {
        description: 'Seguro',
        amountCents: 15000,
        startDate: '2026-01-15',
        endDate: null,
        categoryId: CAT_1,
        personId: PERSON_1,
        bankAccountId: null,
      },
      '2026-04-30'
    );
    expect(getGenerateCalls()).toBe(1);
    expect(generatedExpenses).toHaveLength(4);

    // Visitas repetidas no mesmo ciclo não abrem transação
    const idleRun1 = await service.ensureRecurringExpenses('2026-04-30');
    const idleRun2 = await service.ensureRecurringExpenses('2026-04-30');
    expect(idleRun1.generatedCount).toBe(0);
    expect(idleRun2.generatedCount).toBe(0);
    expect(getGenerateCalls()).toBe(1);

    // Ao virar para o ciclo seguinte, detecta pendência e abre transação uma única vez
    const mayRun = await service.ensureRecurringExpenses('2026-05-31');
    expect(mayRun.generatedCount).toBe(1);
    expect(getGenerateCalls()).toBe(2);
    expect(generatedExpenses.map((e) => e.date)).toContain('2026-05-15');

    // Nova visita em maio volta a pular transação
    const mayIdle = await service.ensureRecurringExpenses('2026-05-31');
    expect(mayIdle.generatedCount).toBe(0);
    expect(getGenerateCalls()).toBe(2);
  });
});

describe('P2.1b — Aviso do Transaction Pooler em lib/env.ts', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.__domusPoolerPortWarned = undefined;
    vi.restoreAllMocks();
  });

  it('emite console.warn uma única vez em produção quando DATABASE_URL usa porta 6543', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    Object.assign(process.env, {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:pass@pooler.supabase.com:6543/postgres',
    });
    globalThis.__domusPoolerPortWarned = undefined;

    expect(getDatabaseUrl()).toContain(':6543/');
    expect(getDatabaseUrl()).toContain(':6543/');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain('porta 6543');
  });

  it('não emite aviso quando DATABASE_URL usa Session Pooler (porta 5432)', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    Object.assign(process.env, {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:pass@pooler.supabase.com:5432/postgres',
    });
    globalThis.__domusPoolerPortWarned = undefined;

    expect(getDatabaseUrl()).toContain(':5432/');
    expect(warnSpy).not.toHaveBeenCalled();
  });
});

describe('P2.1 — Schemas Zod de parcelamento e recorrência', () => {
  it('valida formulários de parcelamento, recorrência e escopos de exclusão', () => {
    expect(
      installmentExpenseFormSchema.safeParse({
        description: 'TV 4K',
        amount: '3.000,00',
        amountMode: 'total',
        installmentCount: 10,
        startInstallment: 1,
        firstDate: '2026-11-28',
        categoryId: CAT_1,
        personId: PERSON_1,
        bankAccountId: ACC_ACTIVE,
      }).success
    ).toBe(true);

    expect(
      installmentExpenseFormSchema.safeParse({
        description: 'Bala',
        amount: '0,02',
        amountMode: 'total',
        installmentCount: 3,
        startInstallment: 1,
        firstDate: '2026-11-28',
        categoryId: CAT_1,
        personId: PERSON_1,
      }).success
    ).toBe(false);

    expect(
      recurringExpenseFormSchema.safeParse({
        description: 'Condomínio',
        amount: '850,00',
        startDate: '2026-11-05',
        endDate: '2026-10-05',
        categoryId: CAT_1,
        personId: PERSON_1,
      }).success
    ).toBe(false);

    expect(
      recurringExpenseUpdateFormSchema.safeParse({
        description: 'Condomínio',
        amount: '900,00',
        dayOfMonth: 31,
        endDate: null,
        categoryId: CAT_1,
        personId: PERSON_1,
        bankAccountId: null,
      }).success
    ).toBe(true);

    expect(expenseDeleteScopeSchema.safeParse('following').success).toBe(true);
    expect(expenseDeleteScopeSchema.safeParse('invalid').success).toBe(false);
    expect(recurringExpenseActiveSchema.safeParse({ active: false }).success).toBe(true);
  });
});

describe('P2.2 — Registro de exclusões (deleted_records), exportação CSV e cadastro rápido', () => {
  function createAuditedExpenseStore(options?: { archiveShouldFail?: boolean }) {
    let seq = 1;
    const rows = new Map<
      string,
      {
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
        paymentStatus: 'paid' | 'pending' | 'overdue';
        paidAt: string | null;
        createdAt: Date;
        updatedAt: Date;
      }
    >();
    const archived: NewDeletedRecordRow[] = [];

    async function writeArchive(entries: NewDeletedRecordRow[]) {
      if (options?.archiveShouldFail) {
        throw new Error('Falha simulada ao gravar deleted_records.');
      }
      archived.push(...entries);
    }

    const repo: ExpenseRepository = {
      async listAll() {
        return [];
      },
      async listFiltered() {
        return [];
      },
      async getMonthlySummaryRaw() {
        return {
          totalCents: 0,
          expenseCount: 0,
          largestExpense: null,
          byCategory: [],
          recentExpenses: [],
        };
      },
      async findById(id) {
        const row = rows.get(id);
        return row
          ? {
              id: row.id,
              bankAccountId: row.bankAccountId,
              installmentGroupId: row.installmentGroupId,
              installmentNumber: row.installmentNumber,
              installmentCount: row.installmentCount,
              recurringExpenseId: row.recurringExpenseId,
              paymentStatus: row.paymentStatus,
              paidAt: row.paidAt,
            }
          : null;
      },
      async categoryExists(id) {
        return id === CAT_1;
      },
      async personExists(id) {
        return id === PERSON_1;
      },
      async findBankAccount(id) {
        return id === ACC_ACTIVE ? { id: ACC_ACTIVE, archived: false } : null;
      },
      async insert(data) {
        const id = makeUuid(seq++);
        const now = new Date('2026-11-28T12:00:00Z');
        rows.set(id, {
          id,
          description: data.description,
          amountCents: data.amountCents,
          date: data.date,
          categoryId: data.categoryId,
          personId: data.personId,
          bankAccountId: data.bankAccountId ?? null,
          installmentGroupId: null,
          installmentNumber: null,
          installmentCount: null,
          recurringExpenseId: null,
          paymentStatus: data.paymentStatus,
          paidAt: data.paidAt,
          createdAt: now,
          updatedAt: now,
        });
        return id;
      },
      async insertInstallments(inputRows) {
        const now = new Date('2026-11-28T12:00:00Z');
        const ids: string[] = [];
        for (const item of inputRows) {
          const id = makeUuid(seq++);
          rows.set(id, {
            id,
            description: item.description,
            amountCents: item.amountCents,
            date: item.date,
            categoryId: item.categoryId,
            personId: item.personId,
            bankAccountId: item.bankAccountId ?? null,
            installmentGroupId: item.installmentGroupId,
            installmentNumber: item.installmentNumber,
            installmentCount: item.installmentCount,
            recurringExpenseId: null,
            paymentStatus: item.paymentStatus,
            paidAt: item.paidAt,
            createdAt: now,
            updatedAt: now,
          });
          ids.push(id);
        }
        return ids;
      },
      async update() {
        return true;
      },
      async deleteById(id) {
        const target = rows.get(id);
        if (!target) return false;
        await archiveDeletedRecords(writeArchive, [
          {
            entityType: 'expense',
            entityId: target.id,
            deleteScope: 'single',
            payload: buildDeletedExpensePayload(target, {
              categoryName: 'Moradia',
              personName: 'Eu',
              bankAccountName: target.bankAccountId ? 'Conta Principal' : null,
            }),
          },
        ]);
        return rows.delete(id);
      },
      async deleteByGroupFrom(groupId, fromNum) {
        const targets = Array.from(rows.values()).filter(
          (row) =>
            row.installmentGroupId === groupId &&
            row.installmentNumber !== null &&
            row.installmentNumber >= fromNum
        );
        if (targets.length === 0) return 0;
        await archiveDeletedRecords(
          writeArchive,
          targets.map((target) => ({
            entityType: 'expense' as const,
            entityId: target.id,
            deleteScope: 'following' as const,
            payload: buildDeletedExpensePayload(target, {
              categoryName: 'Moradia',
              personName: 'Eu',
              bankAccountName: target.bankAccountId ? 'Conta Principal' : null,
            }),
          }))
        );
        for (const target of targets) {
          rows.delete(target.id);
        }
        return targets.length;
      },
      async deleteByGroup(groupId) {
        const targets = Array.from(rows.values()).filter(
          (row) => row.installmentGroupId === groupId
        );
        if (targets.length === 0) return 0;
        await archiveDeletedRecords(
          writeArchive,
          targets.map((target) => ({
            entityType: 'expense' as const,
            entityId: target.id,
            deleteScope: 'all' as const,
            payload: buildDeletedExpensePayload(target, {
              categoryName: 'Moradia',
              personName: 'Eu',
              bankAccountName: target.bankAccountId ? 'Conta Principal' : null,
            }),
          }))
        );
        for (const target of targets) {
          rows.delete(target.id);
        }
        return targets.length;
      },
    };

    const service = createExpenseService(repo, async () => 1);
    return { service, rows, archived };
  }

  it('registra exclusão de despesa única e de parcelamentos nos 3 escopos compartilhando batch_id', async () => {
    const { service, rows, archived } = createAuditedExpenseStore();

    // 1. Despesa não parcelada -> deleteScope = 'single', 1 registro com snapshot e labels
    const single = await service.create({
      description: 'Farmácia',
      amountCents: 8790,
      date: '2026-11-28',
      categoryId: CAT_1,
      personId: PERSON_1,
      bankAccountId: ACC_ACTIVE,
    });
    await service.remove(single.id);

    expect(rows.has(single.id)).toBe(false);
    expect(archived).toHaveLength(1);
    expect(archived[0].entityType).toBe('expense');
    expect(archived[0].entityId).toBe(single.id);
    expect(archived[0].deleteScope).toBe('single');
    expect(archived[0].batchId).toBeTruthy();

    const singlePayload = archived[0].payload as unknown as DeletedExpensePayload;
    expect(singlePayload).toMatchObject({
      expense: {
        id: single.id,
        description: 'Farmácia',
        amountCents: 8790,
        date: '2026-11-28',
        categoryId: CAT_1,
        personId: PERSON_1,
        bankAccountId: ACC_ACTIVE,
        installmentGroupId: null,
        installmentNumber: null,
        installmentCount: null,
        recurringExpenseId: null,
      },
      labels: {
        categoryName: 'Moradia',
        personName: 'Eu',
        bankAccountName: 'Conta Principal',
      },
    });
    expect(typeof singlePayload.expense.createdAt).toBe('string');
    expect(typeof singlePayload.expense.updatedAt).toBe('string');

    // 2. Parcelamento de 4x -> excluir 2/4 com 'following' registra 3 itens com o mesmo batch_id
    const groupA = await service.createInstallments({
      description: 'Notebook',
      amountCents: 120000,
      amountMode: 'total',
      installmentCount: 4,
      startInstallment: 1,
      firstDate: '2026-11-10',
      categoryId: CAT_1,
      personId: PERSON_1,
      bankAccountId: ACC_ACTIVE,
    });

    await service.remove(groupA.ids[1], 'following');
    const followingEntries = archived.slice(1);
    expect(followingEntries).toHaveLength(3);
    const followingBatchIds = new Set(followingEntries.map((e) => e.batchId));
    expect(followingBatchIds.size).toBe(1);
    expect(followingEntries.every((e) => e.deleteScope === 'following')).toBe(true);
    expect(
      followingEntries.map(
        (e) =>
          (e.payload as unknown as DeletedExpensePayload).expense.installmentNumber
      )
    ).toEqual([2, 3, 4]);

    // 3. Parcelamento de 2x -> excluir com 'all' registra todas as parcelas com o mesmo batch_id
    const groupB = await service.createInstallments({
      description: 'Cadeira',
      amountCents: 50000,
      amountMode: 'installment',
      installmentCount: 2,
      startInstallment: 1,
      firstDate: '2026-11-15',
      categoryId: CAT_1,
      personId: PERSON_1,
      bankAccountId: null,
    });

    await service.remove(groupB.ids[1], 'all');
    const allEntries = archived.slice(4);
    expect(allEntries).toHaveLength(2);
    expect(new Set(allEntries.map((e) => e.batchId)).size).toBe(1);
    expect(allEntries.every((e) => e.deleteScope === 'all')).toBe(true);
    expect(
      (allEntries[0].payload as unknown as DeletedExpensePayload).labels.bankAccountName
    ).toBeNull();
  });

  it('registra exclusão de modelo recorrente com todas as colunas e garante atomicidade em falha', async () => {
    // 1. Sucesso na exclusão de modelo recorrente
    const okSetup = createInMemoryRecurringSetup();
    const created = await okSetup.service.create(
      {
        description: 'Internet Fibra',
        amountCents: 12990,
        startDate: '2026-03-10',
        endDate: null,
        categoryId: CAT_1,
        personId: PERSON_1,
        bankAccountId: ACC_ACTIVE,
      },
      '2026-04-30'
    );

    await okSetup.service.remove(created.item.id);
    expect(okSetup.recurringStore.has(created.item.id)).toBe(false);
    expect(okSetup.generatedExpenses).toHaveLength(2);
    expect(okSetup.archivedRecords).toHaveLength(1);
    expect(okSetup.archivedRecords[0].entityType).toBe('recurring_expense');
    expect(okSetup.archivedRecords[0].entityId).toBe(created.item.id);
    expect(okSetup.archivedRecords[0].deleteScope).toBeNull();

    const recPayload = okSetup.archivedRecords[0]
      .payload as unknown as DeletedRecurringExpensePayload;
    expect(recPayload).toMatchObject({
      recurringExpense: {
        id: created.item.id,
        description: 'Internet Fibra',
        amountCents: 12990,
        categoryId: CAT_1,
        personId: PERSON_1,
        bankAccountId: ACC_ACTIVE,
        dayOfMonth: 10,
        startDate: '2026-03-10',
        endDate: null,
        active: true,
        lastGeneratedDate: '2026-04-10',
      },
      labels: {
        categoryName: 'Moradia',
        personName: 'Eu',
        bankAccountName: 'Conta',
      },
    });

    // 2. Atomicidade: se falhar ao gravar deleted_records, despesa e modelo NÃO são excluídos
    const failingExpenseSetup = createAuditedExpenseStore({ archiveShouldFail: true });
    const exp = await failingExpenseSetup.service.create({
      description: 'Despesa protegida',
      amountCents: 4500,
      date: '2026-11-28',
      categoryId: CAT_1,
      personId: PERSON_1,
      bankAccountId: null,
    });
    await expect(failingExpenseSetup.service.remove(exp.id)).rejects.toThrow();
    expect(failingExpenseSetup.rows.has(exp.id)).toBe(true);
    expect(failingExpenseSetup.archived).toHaveLength(0);

    const failingRecurringSetup = createInMemoryRecurringSetup({
      archiveShouldFail: true,
    });
    const rec = await failingRecurringSetup.service.create(
      {
        description: 'Recorrente protegida',
        amountCents: 9900,
        startDate: '2026-04-05',
        endDate: null,
        categoryId: CAT_1,
        personId: PERSON_1,
        bankAccountId: null,
      },
      '2026-04-30'
    );
    await expect(failingRecurringSetup.service.remove(rec.item.id)).rejects.toThrow();
    expect(failingRecurringSetup.recurringStore.has(rec.item.id)).toBe(true);
    expect(failingRecurringSetup.archivedRecords).toHaveLength(0);
  });

  it('gera CSV com BOM UTF-8, ponto e vírgula, CRLF, colunas corretas, escape e proteção contra fórmulas', () => {
    // Lista vazia retorna apenas BOM + cabeçalho
    const emptyCsv = buildExpensesCsv([]);
    expect(emptyCsv.startsWith('\uFEFF')).toBe(true);
    expect(emptyCsv).toBe(
      '\uFEFFData;Descrição;Valor;Categoria;Responsável;Conta;Parcela;Recorrente;Situação;Data de pagamento'
    );

    const sampleItems: ExpenseListItem[] = [
      {
        id: makeUuid(1),
        description: 'Compra "Notebook"; Loja X',
        amountCents: 11822,
        date: '2026-11-28',
        categoryId: CAT_1,
        categoryName: 'Eletrônicos',
        personId: PERSON_1,
        personName: 'Ana',
        bankAccountId: ACC_ACTIVE,
        bankAccountName: 'Nubank',
        bankAccountArchived: false,
        installmentGroupId: makeUuid(99),
        installmentNumber: 2,
        installmentCount: 3,
        recurringExpenseId: null,
        paymentStatus: 'paid',
        paidAt: '2026-11-29',
        createdAt: new Date('2026-11-28T10:00:00Z'),
        updatedAt: new Date('2026-11-28T10:00:00Z'),
      },
      {
        id: makeUuid(2),
        description: '=SUM(A1:A2)',
        amountCents: 125000,
        date: '2026-11-05',
        categoryId: CAT_1,
        categoryName: '+Moradia',
        personId: PERSON_1,
        personName: '-Carlos',
        bankAccountId: null,
        bankAccountName: '@Conta',
        bankAccountArchived: false,
        installmentGroupId: null,
        installmentNumber: null,
        installmentCount: null,
        recurringExpenseId: makeUuid(88),
        paymentStatus: 'pending',
        paidAt: null,
        createdAt: new Date('2026-11-05T10:00:00Z'),
        updatedAt: new Date('2026-11-05T10:00:00Z'),
      },
      {
        id: makeUuid(3),
        description: 'Padaria',
        amountCents: 1500,
        date: '2026-11-01',
        categoryId: CAT_1,
        categoryName: 'Alimentação',
        personId: PERSON_1,
        personName: 'Eu',
        bankAccountId: null,
        bankAccountName: null,
        bankAccountArchived: false,
        installmentGroupId: null,
        installmentNumber: null,
        installmentCount: null,
        recurringExpenseId: null,
        paymentStatus: 'overdue',
        paidAt: null,
        createdAt: new Date('2026-11-01T10:00:00Z'),
        updatedAt: new Date('2026-11-01T10:00:00Z'),
      },
    ];

    const csv = buildExpensesCsv(sampleItems);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines).toEqual([
      'Data;Descrição;Valor;Categoria;Responsável;Conta;Parcela;Recorrente;Situação;Data de pagamento',
      '28/11/2026;"Compra ""Notebook""; Loja X";118,22;Eletrônicos;Ana;Nubank;2/3;Não;Pago;29/11/2026',
      "05/11/2026;'=SUM(A1:A2);1250,00;'+Moradia;-Carlos;'@Conta;;Sim;Pendente;".replace(
        ';-Carlos;',
        ";'-Carlos;"
      ),
      '01/11/2026;Padaria;15,00;Alimentação;Eu;;;Não;Atrasado;',
    ]);
  });

  it('ordena e mescla item recém-criado via cadastro rápido sem mutar lista nem marcar como padrão', () => {
    expect(QUICK_CREATE_OPTION_VALUE).not.toBe('');

    const existing: SelectOptionItem[] = [
      { id: ACC_ARCHIVED, name: 'Banco Antigo', archived: true, isDefault: false },
      { id: ACC_ACTIVE, name: 'Nubank', archived: false, isDefault: true },
    ];
    const snapshot = [...existing];

    const merged = mergeQuickCreatedOption(existing, {
      id: makeUuid(77),
      name: 'Inter',
      archived: false,
      isDefault: false,
    });

    // Não muta o array original
    expect(existing).toEqual(snapshot);
    // Ativas em ordem alfabética pt-BR antes das arquivadas
    expect(merged.map((item) => item.name)).toEqual([
      'Inter',
      'Nubank',
      'Banco Antigo',
    ]);
    expect(merged.find((item) => item.name === 'Inter')?.isDefault).toBe(false);

    // Deduplica por id se o mesmo item já existir
    const deduped = mergeQuickCreatedOption(merged, {
      id: makeUuid(77),
      name: 'Inter Atualizada',
      archived: false,
      isDefault: false,
    });
    expect(deduped.filter((item) => item.id === makeUuid(77))).toHaveLength(1);
  });
});
