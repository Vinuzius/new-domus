import { DbErrorBanner } from '@/components/db-error-banner';
import type { SelectOptionItem } from '@/components/expenses-client';
import {
  RecurringExpensesClient,
  type RecurringExpenseRowItem,
} from '@/components/recurring-expenses-client';
import { requirePageAuth } from '@/lib/auth/guard';
import {
  getCurrentFinancialCycle,
  type FinancialCyclePeriod,
} from '@/lib/domain/dates';
import { bankAccountService } from '@/lib/services/bank-accounts';
import { categoryService } from '@/lib/services/categories';
import { personService } from '@/lib/services/people';
import {
  ensureRecurringExpenses,
  recurringExpenseService,
} from '@/lib/services/recurring-expenses';
import { settingsService } from '@/lib/services/settings';

export const dynamic = 'force-dynamic';

export default async function RecorrentesPage() {
  await requirePageAuth();

  let data: {
    items: RecurringExpenseRowItem[];
    currentCycle: FinancialCyclePeriod;
    categories: SelectOptionItem[];
    people: SelectOptionItem[];
    bankAccounts: SelectOptionItem[];
  } | null = null;
  let errorMessage: string | null = null;

  try {
    const settings = await settingsService.getFinancialSettings();
    const currentCycle = getCurrentFinancialCycle(settings.cycleStartDay);
    await ensureRecurringExpenses(currentCycle.endDate);

    const [items, categories, people, bankAccounts] = await Promise.all([
      recurringExpenseService.list(),
      categoryService.list(),
      personService.list(),
      bankAccountService.list(),
    ]);

    data = {
      items: items.map((item) => ({
        id: item.id,
        description: item.description,
        amountCents: item.amountCents,
        categoryId: item.categoryId,
        categoryName: item.categoryName,
        personId: item.personId,
        personName: item.personName,
        bankAccountId: item.bankAccountId,
        bankAccountName: item.bankAccountName,
        bankAccountArchived: item.bankAccountArchived,
        dayOfMonth: item.dayOfMonth,
        startDate: item.startDate,
        endDate: item.endDate,
        active: item.active,
        lastGeneratedDate: item.lastGeneratedDate,
        status: item.status,
        nextOccurrenceDate: item.nextOccurrenceDate,
      })),
      currentCycle,
      categories: categories.map((c) => ({ id: c.id, name: c.name })),
      people: people.map((p) => ({
        id: p.id,
        name: p.name,
        isDefault: p.isDefault,
      })),
      bankAccounts: bankAccounts.map((a) => ({
        id: a.id,
        name: a.name,
        archived: a.archived,
        isDefault: a.isDefault,
      })),
    };
  } catch (error) {
    errorMessage =
      error instanceof Error
        ? error.message
        : 'Erro ao carregar despesas recorrentes.';
  }

  if (!data) {
    return <DbErrorBanner message={errorMessage ?? undefined} />;
  }

  return (
    <RecurringExpensesClient
      initialItems={data.items}
      currentCycle={data.currentCycle}
      categories={data.categories}
      people={data.people}
      bankAccounts={data.bankAccounts}
    />
  );
}
