import { describe, expect, it } from 'vitest';
import { getTodayCivilDate } from '@/lib/domain/dates';
import {
  batchExpensePaymentStatusSchema,
  DEFAULT_PAYMENT_STATUS,
  MAX_PAYMENT_STATUS_BATCH_SIZE,
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUS_VALUES,
  parsePaymentStatusFilterValue,
  parsePaymentStatusUrlSlug,
  resolvePaymentStatusFields,
  summarizeExpensesByPaymentStatus,
} from '@/lib/domain/payment-status';
import {
  toggleAllVisibleSelection,
  toggleSingleExpenseSelection,
} from '@/components/expenses-client';
import {
  expenseFilterSchema,
  expenseFormSchema,
  expenseInputSchema,
} from '@/lib/domain/schemas';
import { buildDeletedExpensePayload } from '@/lib/services/deleted-records';
import {
  buildExpensesCsv,
  createExpenseService,
  type ExpenseListItem,
  type ExpensePersistenceData,
  type ExpenseRepository,
  type InstallmentInsertRow,
  type NormalizedExpenseFilters,
} from '@/lib/services/expenses';

const CAT_1 = '11111111-1111-4111-8111-111111111111';
const CAT_2 = '11111111-1111-4111-8111-111111111112';
const PERSON_1 = '22222222-2222-4222-8222-222222222221';
const ACC_1 = '33333333-3333-4333-8333-333333333331';

function makeUuid(n: number): string {
  return `88888888-8888-4888-8888-${String(n).padStart(12, '0')}`;
}

function createInMemoryPaymentExpenseRepo(seed: ExpenseListItem[] = []) {
  const items = new Map<string, ExpenseListItem>(
    seed.map((item) => [item.id, { ...item }])
  );
  let seq = seed.length + 1;

  function matches(item: ExpenseListItem, filters: NormalizedExpenseFilters): boolean {
    if (filters.q && !item.description.toLowerCase().includes(filters.q.toLowerCase())) {
      return false;
    }
    if (filters.startDate && item.date < filters.startDate) return false;
    if (filters.endDate && item.date > filters.endDate) return false;
    if (filters.categoryId && item.categoryId !== filters.categoryId) return false;
    if (filters.personId && item.personId !== filters.personId) return false;
    if (filters.bankAccountId && item.bankAccountId !== filters.bankAccountId) return false;
    if (filters.paymentStatus && item.paymentStatus !== filters.paymentStatus) return false;
    return true;
  }

  const repo: ExpenseRepository = {
    async listAll() {
      return Array.from(items.values());
    },
    async listFiltered(filters) {
      return Array.from(items.values()).filter((item) => matches(item, filters));
    },
    async getMonthlySummaryRaw(startDate, endDate, recentLimit) {
      const periodItems = Array.from(items.values()).filter(
        (item) => item.date >= startDate && item.date <= endDate
      );
      const totalCents = periodItems.reduce((acc, item) => acc + item.amountCents, 0);
      const sortedByAmount = [...periodItems].sort(
        (a, b) => b.amountCents - a.amountCents
      );
      const top = sortedByAmount[0] ?? null;

      const byCategoryMap = new Map<
        string,
        { categoryId: string; categoryName: string; totalCents: number; expenseCount: number }
      >();
      for (const item of periodItems) {
        const current = byCategoryMap.get(item.categoryId);
        if (current) {
          current.totalCents += item.amountCents;
          current.expenseCount += 1;
        } else {
          byCategoryMap.set(item.categoryId, {
            categoryId: item.categoryId,
            categoryName: item.categoryName,
            totalCents: item.amountCents,
            expenseCount: 1,
          });
        }
      }

      return {
        totalCents,
        expenseCount: periodItems.length,
        largestExpense: top
          ? {
              id: top.id,
              description: top.description,
              amountCents: top.amountCents,
              date: top.date,
              categoryName: top.categoryName,
              personName: top.personName,
            }
          : null,
        byCategory: Array.from(byCategoryMap.values()),
        byPaymentStatus: summarizeExpensesByPaymentStatus(periodItems),
        recentExpenses: periodItems.slice(0, recentLimit),
      };
    },
    async findById(id) {
      const row = items.get(id);
      return row
        ? {
            id: row.id,
            bankAccountId: row.bankAccountId,
            installmentGroupId: row.installmentGroupId ?? null,
            installmentNumber: row.installmentNumber ?? null,
            installmentCount: row.installmentCount ?? null,
            recurringExpenseId: row.recurringExpenseId ?? null,
            paymentStatus: row.paymentStatus,
            paidAt: row.paidAt,
          }
        : null;
    },
    async categoryExists(id) {
      return id === CAT_1 || id === CAT_2;
    },
    async personExists(id) {
      return id === PERSON_1;
    },
    async findBankAccount(id) {
      return id === ACC_1 ? { id: ACC_1, archived: false } : null;
    },
    async insert(data: ExpensePersistenceData) {
      const id = makeUuid(seq++);
      const now = new Date('2026-11-28T12:00:00Z');
      items.set(id, {
        id,
        description: data.description,
        amountCents: data.amountCents,
        date: data.date,
        categoryId: data.categoryId,
        categoryName: data.categoryId === CAT_2 ? 'Moradia' : 'Mercado',
        personId: data.personId,
        personName: 'Ana',
        bankAccountId: data.bankAccountId ?? null,
        bankAccountName: data.bankAccountId ? 'Nubank' : null,
        bankAccountArchived: false,
        paymentStatus: data.paymentStatus,
        paidAt: data.paidAt,
        createdAt: now,
        updatedAt: now,
      });
      return id;
    },
    async insertInstallments(rows: InstallmentInsertRow[]) {
      const now = new Date('2026-11-28T12:00:00Z');
      const ids: string[] = [];
      for (const row of rows) {
        const id = makeUuid(seq++);
        items.set(id, {
          id,
          description: row.description,
          amountCents: row.amountCents,
          date: row.date,
          categoryId: row.categoryId,
          categoryName: 'Mercado',
          personId: row.personId,
          personName: 'Ana',
          bankAccountId: row.bankAccountId ?? null,
          bankAccountName: row.bankAccountId ? 'Nubank' : null,
          bankAccountArchived: false,
          installmentGroupId: row.installmentGroupId,
          installmentNumber: row.installmentNumber,
          installmentCount: row.installmentCount,
          paymentStatus: row.paymentStatus,
          paidAt: row.paidAt,
          createdAt: now,
          updatedAt: now,
        });
        ids.push(id);
      }
      return ids;
    },
    async update(id, data) {
      const existing = items.get(id);
      if (!existing) return false;
      items.set(id, {
        ...existing,
        description: data.description,
        amountCents: data.amountCents,
        date: data.date,
        categoryId: data.categoryId,
        categoryName: data.categoryId === CAT_2 ? 'Moradia' : 'Mercado',
        personId: data.personId,
        bankAccountId: data.bankAccountId ?? null,
        bankAccountName: data.bankAccountId ? 'Nubank' : null,
        paymentStatus: data.paymentStatus,
        paidAt: data.paidAt,
        updatedAt: new Date(),
      });
      return true;
    },
    async updatePaymentStatusBatch(ids, paymentStatus, paidAt) {
      // Simula transação atômica: valida todos antes de aplicar qualquer mudança
      for (const id of ids) {
        if (!items.has(id)) {
          throw new Error('Uma ou mais despesas selecionadas não foram encontradas.');
        }
      }
      for (const id of ids) {
        const current = items.get(id)!;
        items.set(id, {
          ...current,
          paymentStatus,
          paidAt,
          updatedAt: new Date(),
        });
      }
      return ids.length;
    },
    async deleteById(id) {
      return items.delete(id);
    },
  };

  return { repo, items };
}

describe('P2.4 — Domínio e schemas de status de pagamento', () => {
  it('expõe os 3 status internos, padrão pendente e rótulos em português', () => {
    expect(PAYMENT_STATUS_VALUES).toEqual(['paid', 'pending', 'overdue']);
    expect(DEFAULT_PAYMENT_STATUS).toBe('pending');
    expect(PAYMENT_STATUS_LABELS).toEqual({
      paid: 'Pago',
      pending: 'Pendente',
      overdue: 'Atrasado',
    });
  });

  it('resolve paid_at automaticamente para hoje ao marcar Pago sem data e limpa para Pendente/Atrasado', () => {
    expect(
      resolvePaymentStatusFields({
        status: 'paid',
        today: '2026-12-03',
      })
    ).toEqual({
      ok: true,
      paymentStatus: 'paid',
      paidAt: '2026-12-03',
    });

    expect(
      resolvePaymentStatusFields({
        status: 'paid',
        paidDate: '2026-11-15',
        today: '2026-12-03',
      })
    ).toEqual({
      ok: true,
      paymentStatus: 'paid',
      paidAt: '2026-11-15',
    });

    expect(
      resolvePaymentStatusFields({
        status: 'pending',
        paidDate: null,
      })
    ).toEqual({
      ok: true,
      paymentStatus: 'pending',
      paidAt: null,
    });

    expect(
      resolvePaymentStatusFields({
        status: 'overdue',
        paidDate: undefined,
      })
    ).toEqual({
      ok: true,
      paymentStatus: 'overdue',
      paidAt: null,
    });

    expect(
      resolvePaymentStatusFields({
        status: 'pending',
        paidDate: '2026-11-15',
      }).ok
    ).toBe(false);

    expect(
      resolvePaymentStatusFields({
        status: 'overdue',
        paidDate: '2026-11-15',
      }).ok
    ).toBe(false);
  });

  it('converte slugs de URL (pago/pendente/atrasado) e valida filtros e payloads Zod', () => {
    expect(parsePaymentStatusFilterValue('pago')).toBe('paid');
    expect(parsePaymentStatusFilterValue('pendente')).toBe('pending');
    expect(parsePaymentStatusFilterValue('atrasado')).toBe('overdue');
    expect(parsePaymentStatusFilterValue('paid')).toBe('paid');
    expect(parsePaymentStatusFilterValue('invalido')).toBeNull();

    expect(parsePaymentStatusUrlSlug('paid')).toBe('pago');
    expect(parsePaymentStatusUrlSlug('pending')).toBe('pendente');
    expect(parsePaymentStatusUrlSlug('overdue')).toBe('atrasado');
    expect(parsePaymentStatusUrlSlug('')).toBe('');

    expect(expenseFilterSchema.parse({ paymentStatus: 'atrasado' }).paymentStatus).toBe(
      'overdue'
    );
    expect(
      expenseFilterSchema.safeParse({ paymentStatus: 'quitado' }).success
    ).toBe(false);

    expect(
      expenseFormSchema.safeParse({
        description: 'Luz',
        amount: '150,00',
        date: '2026-11-20',
        categoryId: CAT_1,
        personId: PERSON_1,
        paymentStatus: 'pending',
        paidDate: '2026-11-20',
      }).success
    ).toBe(false);

    expect(
      expenseInputSchema.safeParse({
        description: 'Luz',
        amountCents: 15000,
        date: '2026-11-20',
        categoryId: CAT_1,
        personId: PERSON_1,
        paymentStatus: 'overdue',
        paidDate: '2026-11-20',
      }).success
    ).toBe(false);

    expect(
      batchExpensePaymentStatusSchema.safeParse({
        ids: [],
        status: 'paid',
      }).success
    ).toBe(false);

    const tooManyIds = Array.from(
      { length: MAX_PAYMENT_STATUS_BATCH_SIZE + 1 },
      (_, idx) => makeUuid(idx + 1)
    );
    expect(
      batchExpensePaymentStatusSchema.safeParse({
        ids: tooManyIds,
        status: 'paid',
      }).success
    ).toBe(false);

    expect(
      batchExpensePaymentStatusSchema.safeParse({
        ids: [makeUuid(1)],
        status: 'overdue',
        paidDate: '2026-11-20',
      }).success
    ).toBe(false);
  });
});

describe('P2.4 — Serviços, operações em lote, parcelamento, filtros e resumo', () => {
  it('cria despesa única como pendente por padrão e preenche paid_at quando marcada como paga', async () => {
    const { repo, items } = createInMemoryPaymentExpenseRepo();
    const service = createExpenseService(repo, async () => 1);
    const today = getTodayCivilDate();

    const defaultCreated = await service.create({
      description: 'Farmácia',
      amountCents: 8900,
      date: '2026-11-10',
      categoryId: CAT_1,
      personId: PERSON_1,
    });
    expect(items.get(defaultCreated.id)).toMatchObject({
      paymentStatus: 'pending',
      paidAt: null,
    });

    const paidWithoutDate = await service.create({
      description: 'Internet',
      amountCents: 12000,
      date: '2026-11-12',
      categoryId: CAT_2,
      personId: PERSON_1,
      paymentStatus: 'paid',
    });
    expect(items.get(paidWithoutDate.id)).toMatchObject({
      paymentStatus: 'paid',
      paidAt: today,
    });

    const paidWithDate = await service.create({
      description: 'Água',
      amountCents: 7500,
      date: '2026-11-14',
      categoryId: CAT_2,
      personId: PERSON_1,
      paymentStatus: 'paid',
      paidDate: '2026-11-16',
    });
    expect(items.get(paidWithDate.id)).toMatchObject({
      paymentStatus: 'paid',
      paidAt: '2026-11-16',
    });
  });

  it('atualiza status individualmente preservando valores quando omitido e limpando paid_at ao voltar para pendente/atrasado', async () => {
    const { repo, items } = createInMemoryPaymentExpenseRepo();
    const service = createExpenseService(repo, async () => 1);

    const created = await service.create({
      description: 'Energia',
      amountCents: 21000,
      date: '2026-11-05',
      categoryId: CAT_2,
      personId: PERSON_1,
      paymentStatus: 'paid',
      paidDate: '2026-11-08',
    });

    // Edita apenas o valor sem enviar paymentStatus/paidDate -> preserva status e paidAt
    await service.update(created.id, {
      description: 'Energia elétrica',
      amountCents: 22500,
      date: '2026-11-05',
      categoryId: CAT_2,
      personId: PERSON_1,
    });
    expect(items.get(created.id)).toMatchObject({
      description: 'Energia elétrica',
      amountCents: 22500,
      paymentStatus: 'paid',
      paidAt: '2026-11-08',
    });

    // Muda para 'overdue' -> paidAt volta a null
    await service.update(created.id, {
      description: 'Energia elétrica',
      amountCents: 22500,
      date: '2026-11-05',
      categoryId: CAT_2,
      personId: PERSON_1,
      paymentStatus: 'overdue',
    });
    expect(items.get(created.id)).toMatchObject({
      paymentStatus: 'overdue',
      paidAt: null,
    });

    // Rejeita informar paidDate quando status não é paid
    await expect(
      service.update(created.id, {
        description: 'Energia elétrica',
        amountCents: 22500,
        date: '2026-11-05',
        categoryId: CAT_2,
        personId: PERSON_1,
        paidDate: '2026-11-09',
      })
    ).rejects.toMatchObject({ code: 'VALIDATION', status: 400 });
  });

  it('cria todas as parcelas sempre com status pendente e paid_at nulo', async () => {
    const { repo, items } = createInMemoryPaymentExpenseRepo();
    const service = createExpenseService(repo, async () => 1);

    const res = await service.createInstallments({
      description: 'Notebook',
      amountCents: 300000,
      amountMode: 'total',
      installmentCount: 3,
      startInstallment: 1,
      firstDate: '2026-11-10',
      categoryId: CAT_1,
      personId: PERSON_1,
      bankAccountId: ACC_1,
    });

    expect(res.ids).toHaveLength(3);
    for (const id of res.ids) {
      expect(items.get(id)).toMatchObject({
        paymentStatus: 'pending',
        paidAt: null,
      });
    }
  });

  it('atualiza status em lote e faz rollback integral se algum ID não existir', async () => {
    const { repo, items } = createInMemoryPaymentExpenseRepo();
    const service = createExpenseService(repo, async () => 1);

    const a = await service.create({
      description: 'Compra A',
      amountCents: 10000,
      date: '2026-11-01',
      categoryId: CAT_1,
      personId: PERSON_1,
    });
    const b = await service.create({
      description: 'Compra B',
      amountCents: 20000,
      date: '2026-11-02',
      categoryId: CAT_1,
      personId: PERSON_1,
    });

    // Se um dos IDs não existir, nenhum registro é alterado
    await expect(
      service.updatePaymentStatusBatch({
        ids: [a.id, makeUuid(999)],
        status: 'paid',
        paidDate: '2026-11-20',
      })
    ).rejects.toThrow();

    expect(items.get(a.id)?.paymentStatus).toBe('pending');
    expect(items.get(b.id)?.paymentStatus).toBe('pending');

    // Lote válido atualiza todos para 'paid' com a data informada
    const batchPaid = await service.updatePaymentStatusBatch({
      ids: [a.id, b.id, a.id],
      status: 'paid',
      paidDate: '2026-11-20',
    });
    expect(batchPaid).toEqual({
      updatedCount: 2,
      paymentStatus: 'paid',
      paidAt: '2026-11-20',
    });
    expect(items.get(a.id)).toMatchObject({
      paymentStatus: 'paid',
      paidAt: '2026-11-20',
    });
    expect(items.get(b.id)).toMatchObject({
      paymentStatus: 'paid',
      paidAt: '2026-11-20',
    });

    // Lote para 'pending' limpa paidAt
    await service.updatePaymentStatusBatch({
      ids: [a.id],
      status: 'pending',
    });
    expect(items.get(a.id)).toMatchObject({
      paymentStatus: 'pending',
      paidAt: null,
    });
  });

  it('filtra por situação e agrega resumo do ciclo por status sem alterar os KPIs gerais', async () => {
    const { repo } = createInMemoryPaymentExpenseRepo();
    const service = createExpenseService(repo, async () => 1);

    await service.create({
      description: 'Aluguel',
      amountCents: 200000,
      date: '2026-11-05',
      categoryId: CAT_2,
      personId: PERSON_1,
      paymentStatus: 'paid',
      paidDate: '2026-11-05',
    });
    await service.create({
      description: 'Mercado',
      amountCents: 45000,
      date: '2026-11-10',
      categoryId: CAT_1,
      personId: PERSON_1,
      paymentStatus: 'pending',
    });
    await service.create({
      description: 'Empréstimo amigo',
      amountCents: 30000,
      date: '2026-11-12',
      categoryId: CAT_1,
      personId: PERSON_1,
      paymentStatus: 'overdue',
    });

    const filteredPaid = await service.listFiltered({ paymentStatus: 'pago' });
    expect(filteredPaid.filteredCount).toBe(1);
    expect(filteredPaid.filteredTotalCents).toBe(200000);
    expect(filteredPaid.statusSummary.paid).toEqual({
      status: 'paid',
      count: 1,
      totalCents: 200000,
    });

    const filteredOverdue = await service.listFiltered({
      paymentStatus: 'atrasado',
      categoryId: CAT_1,
    });
    expect(filteredOverdue.filteredCount).toBe(1);
    expect(filteredOverdue.items[0].description).toBe('Empréstimo amigo');

    const summary = await service.getCycleSummary('2026-11', 1);
    // KPIs continuam somando todas as despesas, independente do status
    expect(summary.totalCents).toBe(275000);
    expect(summary.expenseCount).toBe(3);
    expect(summary.byCategory).toHaveLength(2);
    expect(summary.byPaymentStatus).toEqual({
      paid: { status: 'paid', count: 1, totalCents: 200000 },
      pending: { status: 'pending', count: 1, totalCents: 45000 },
      overdue: { status: 'overdue', count: 1, totalCents: 30000 },
    });
  });

  it('exporta Situação e Data de pagamento no CSV e inclui status no arquivo de exclusão', () => {
    const now = new Date('2026-11-28T12:00:00Z');
    const items: ExpenseListItem[] = [
      {
        id: makeUuid(1),
        description: 'Aluguel',
        amountCents: 250000,
        date: '2026-11-05',
        categoryId: CAT_2,
        categoryName: 'Moradia',
        personId: PERSON_1,
        personName: 'Ana',
        bankAccountId: ACC_1,
        bankAccountName: 'Nubank',
        bankAccountArchived: false,
        paymentStatus: 'paid',
        paidAt: '2026-11-06',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: makeUuid(2),
        description: 'Luz',
        amountCents: 18050,
        date: '2026-11-15',
        categoryId: CAT_2,
        categoryName: 'Moradia',
        personId: PERSON_1,
        personName: 'Ana',
        bankAccountId: null,
        bankAccountName: null,
        bankAccountArchived: false,
        paymentStatus: 'overdue',
        paidAt: null,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const csv = buildExpensesCsv(items).replace(/^\uFEFF/, '');
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(
      'Data;Descrição;Valor;Categoria;Responsável;Conta;Parcela;Recorrente;Situação;Data de pagamento'
    );
    expect(lines[1]).toBe(
      '05/11/2026;Aluguel;2500,00;Moradia;Ana;Nubank;;Não;Pago;06/11/2026'
    );
    expect(lines[2]).toBe(
      '15/11/2026;Luz;180,50;Moradia;Ana;;;Não;Atrasado;'
    );

    const deletedPayload = buildDeletedExpensePayload(
      {
        id: items[0].id,
        description: items[0].description,
        amountCents: items[0].amountCents,
        date: items[0].date,
        categoryId: items[0].categoryId,
        personId: items[0].personId,
        bankAccountId: items[0].bankAccountId,
        installmentGroupId: null,
        installmentNumber: null,
        installmentCount: null,
        recurringExpenseId: null,
        paymentStatus: 'paid',
        paidAt: '2026-11-06',
        createdAt: now,
        updatedAt: now,
      },
      {
        categoryName: 'Moradia',
        personName: 'Ana',
        bankAccountName: 'Nubank',
      }
    );

    expect(deletedPayload.expense.paymentStatus).toBe('paid');
    expect(deletedPayload.expense.paidAt).toBe('2026-11-06');
  });

  it('respeita o limite máximo de 200 itens na seleção coletiva e individual', () => {
    const visibleIds = Array.from({ length: 230 }, (_, idx) => makeUuid(idx + 1));

    // Selecionar todas com mais de 200 visíveis seleciona apenas as primeiras 200 e sinaliza capped
    const selectAllResult = toggleAllVisibleSelection(visibleIds, []);
    expect(selectAllResult.capped).toBe(true);
    expect(selectAllResult.nextSelectedIds).toHaveLength(MAX_PAYMENT_STATUS_BATCH_SIZE);
    expect(selectAllResult.nextSelectedIds[0]).toBe(visibleIds[0]);
    expect(selectAllResult.nextSelectedIds[199]).toBe(visibleIds[199]);

    // Tentar marcar um 201º item individualmente ignora e sinaliza limitReached
    const overLimit = toggleSingleExpenseSelection(
      visibleIds[200],
      visibleIds,
      selectAllResult.nextSelectedIds
    );
    expect(overLimit.limitReached).toBe(true);
    expect(overLimit.nextSelectedIds).toHaveLength(MAX_PAYMENT_STATUS_BATCH_SIZE);
    expect(overLimit.nextSelectedIds).not.toContain(visibleIds[200]);

    // Desmarcar um item existente reduz para 199 e permite marcar outro item
    const deselected = toggleSingleExpenseSelection(
      visibleIds[0],
      visibleIds,
      selectAllResult.nextSelectedIds
    );
    expect(deselected.limitReached).toBe(false);
    expect(deselected.nextSelectedIds).toHaveLength(199);

    const addedOther = toggleSingleExpenseSelection(
      visibleIds[200],
      visibleIds,
      deselected.nextSelectedIds
    );
    expect(addedOther.limitReached).toBe(false);
    expect(addedOther.nextSelectedIds).toHaveLength(200);
    expect(addedOther.nextSelectedIds).toContain(visibleIds[200]);

    // Clicar em "Selecionar todas" quando o limite máximo já está marcado limpa tudo
    const cleared = toggleAllVisibleSelection(visibleIds, addedOther.nextSelectedIds);
    expect(cleared).toEqual({ nextSelectedIds: [], capped: false });
  });
});

