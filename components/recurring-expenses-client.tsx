'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Ban,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  Trash2,
} from 'lucide-react';
import { apiMutate } from '@/lib/api/client';
import {
  formatCivilDateBR,
  getTodayCivilDate,
  isValidCivilDate,
  type FinancialCyclePeriod,
} from '@/lib/domain/dates';
import {
  formatCentsToBRL,
  formatCentsToInput,
  parseMaskCurrencyInput,
} from '@/lib/domain/money';
import { resolveDefaultPersonId } from '@/lib/domain/people';
import {
  recurringExpenseFormSchema,
  recurringExpenseUpdateFormSchema,
} from '@/lib/domain/schemas';
import type { RecurringExpenseStatus } from '@/lib/services/recurring-expenses';
import { DatePickerInput } from './date-picker-input';
import type { SelectOptionItem } from './expenses-client';
import { FeedbackBanner, type FeedbackState } from './feedback-banner';
import { Modal } from './modal';

export interface RecurringExpenseRowItem {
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
  status: RecurringExpenseStatus;
  nextOccurrenceDate: string | null;
  expensesAfterEndDateCount?: number;
}

interface RecurringExpensesClientProps {
  initialItems: RecurringExpenseRowItem[];
  currentCycle: FinancialCyclePeriod;
  categories: SelectOptionItem[];
  people: SelectOptionItem[];
  bankAccounts: SelectOptionItem[];
}

function resolveDefaultBankAccountId(accounts: SelectOptionItem[]): string {
  const defaultActive = accounts.find(
    (account) => Boolean(account.isDefault) && !account.archived
  );
  return defaultActive?.id ?? '';
}

function StatusLabel({ status }: { status: RecurringExpenseStatus }) {
  if (status === 'active') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 whitespace-nowrap">
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-teal-600" />
        <span>Ativa</span>
      </span>
    );
  }
  if (status === 'paused') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber-600" />
        <span>Pausada</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 whitespace-nowrap">
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-slate-400" />
      <span>Encerrada</span>
    </span>
  );
}

export function RecurringExpensesClient({
  initialItems,
  currentCycle,
  categories,
  people,
  bankAccounts,
}: RecurringExpensesClientProps) {
  const router = useRouter();
  const [prevInitialItems, setPrevInitialItems] = useState(initialItems);
  const [items, setItems] = useState(initialItems);

  if (prevInitialItems !== initialItems) {
    setPrevInitialItems(initialItems);
    setItems(initialItems);
  }

  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [formSessionId, setFormSessionId] = useState(0);
  const [editing, setEditing] = useState<RecurringExpenseRowItem | null>(null);

  const [description, setDescription] = useState('');
  const [amountCents, setAmountCents] = useState<number | null>(null);
  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const [startDate, setStartDate] = useState('');
  const [startDateError, setStartDateError] = useState<string | null>(null);
  const [dayOfMonthInput, setDayOfMonthInput] = useState('1');
  const [endDate, setEndDate] = useState('');
  const [endDateError, setEndDateError] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState('');
  const [personId, setPersonId] = useState('');
  const [bankAccountId, setBankAccountId] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [ending, setEnding] = useState<RecurringExpenseRowItem | null>(null);
  const [endingSessionId, setEndingSessionId] = useState(0);
  const [endingEndDate, setEndingEndDate] = useState('');
  const [endingDateError, setEndingDateError] = useState<string | null>(null);
  const [endingFormError, setEndingFormError] = useState<string | null>(null);
  const [endingBusy, setEndingBusy] = useState(false);
  const [deleting, setDeleting] = useState<RecurringExpenseRowItem | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const missingDependencies = categories.length === 0 || people.length === 0;
  const activeAccounts = bankAccounts.filter((account) => !account.archived);
  const amountDisplay =
    amountCents === null ? '' : formatCentsToInput(amountCents);

  function moveAmountCaretToEnd() {
    const input = amountInputRef.current;
    if (!input) return;
    const end = input.value.length;
    input.setSelectionRange(end, end);
  }

  useLayoutEffect(() => {
    if (!formOpen) return;
    const input = amountInputRef.current;
    if (!input || document.activeElement !== input) return;
    const end = input.value.length;
    input.setSelectionRange(end, end);
  }, [formOpen, amountDisplay]);

  function openCreate() {
    setFormSessionId((prev) => prev + 1);
    setEditing(null);
    setDescription('');
    setAmountCents(null);
    setStartDate(getTodayCivilDate());
    setStartDateError(null);
    setEndDate('');
    setEndDateError(null);
    setDayOfMonthInput('1');
    setCategoryId(categories[0]?.id ?? '');
    setPersonId(resolveDefaultPersonId(people));
    setBankAccountId(resolveDefaultBankAccountId(bankAccounts));
    setFormError(null);
    setFormOpen(true);
  }

  function openEdit(item: RecurringExpenseRowItem) {
    setFormSessionId((prev) => prev + 1);
    setEditing(item);
    setDescription(item.description);
    setAmountCents(item.amountCents);
    setStartDate(item.startDate);
    setStartDateError(null);
    setDayOfMonthInput(String(item.dayOfMonth));
    setEndDate(item.endDate ?? '');
    setEndDateError(null);
    setCategoryId(item.categoryId);
    setPersonId(item.personId);
    setBankAccountId(item.bankAccountId ?? '');
    setFormError(null);
    setFormOpen(true);
  }

  function openEndModal(item: RecurringExpenseRowItem) {
    setEndingSessionId((prev) => prev + 1);
    setEnding(item);
    setEndingEndDate(getTodayCivilDate());
    setEndingDateError(null);
    setEndingFormError(null);
  }

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    if (!editing && startDateError) {
      setFormError(startDateError);
      return;
    }

    if (endDateError) {
      setFormError(endDateError);
      return;
    }

    const amountInputValue =
      amountCents === null ? '' : formatCentsToInput(amountCents);

    if (editing) {
      const parsedDay = Number.parseInt(dayOfMonthInput, 10);
      const parsed = recurringExpenseUpdateFormSchema.safeParse({
        description,
        amount: amountInputValue,
        dayOfMonth: Number.isNaN(parsedDay) ? undefined : parsedDay,
        endDate: endDate || null,
        categoryId,
        personId,
        bankAccountId: bankAccountId || null,
      });

      if (!parsed.success) {
        setFormError(
          parsed.error.issues[0]?.message ??
            'Dados inválidos para despesa recorrente.'
        );
        return;
      }

      if (endDate && endDate < editing.startDate) {
        setFormError(
          `A data final deve ser igual ou posterior à data inicial (${formatCivilDateBR(
            editing.startDate
          )}).`
        );
        return;
      }

      setSaving(true);
      const result = await apiMutate<RecurringExpenseRowItem>(
        `/api/recurring-expenses/${editing.id}`,
        'PATCH',
        {
          description: description.trim(),
          amount: amountInputValue,
          dayOfMonth: parsedDay,
          endDate: endDate || null,
          categoryId,
          personId,
          bankAccountId: bankAccountId || null,
        }
      );
      setSaving(false);

      if (!result.ok) {
        if (result.unauthorized) {
          router.replace('/login');
          return;
        }
        setFormError(result.error);
        return;
      }

      const afterCount = result.data?.expensesAfterEndDateCount ?? 0;
      setFormOpen(false);
      setFeedback({
        type: 'success',
        message:
          afterCount > 0
            ? `Despesa recorrente atualizada. ${afterCount} ${
                afterCount === 1
                  ? 'despesa já gerada após a data final foi mantida; exclua-a manualmente se necessário.'
                  : 'despesas já geradas após a data final foram mantidas; exclua-as manualmente se necessário.'
              }`
            : 'Despesa recorrente atualizada. As alterações valem para as próximas ocorrências.',
      });
      router.refresh();
      return;
    }

    if (!isValidCivilDate(startDate)) {
      setFormError('Informe uma data da primeira ocorrência válida (DD/MM/AAAA).');
      return;
    }

    const parsed = recurringExpenseFormSchema.safeParse({
      description,
      amount: amountInputValue,
      startDate,
      endDate: endDate || null,
      categoryId,
      personId,
      bankAccountId: bankAccountId || null,
    });

    if (!parsed.success) {
      setFormError(
        parsed.error.issues[0]?.message ??
          'Dados inválidos para despesa recorrente.'
      );
      return;
    }

    setSaving(true);
    const result = await apiMutate<{
      item: RecurringExpenseRowItem;
      generatedCount: number;
    }>('/api/recurring-expenses', 'POST', {
      description: description.trim(),
      amount: amountInputValue,
      startDate,
      endDate: endDate || null,
      categoryId,
      personId,
      bankAccountId: bankAccountId || null,
    });
    setSaving(false);

    if (!result.ok) {
      if (result.unauthorized) {
        router.replace('/login');
        return;
      }
      setFormError(result.error);
      return;
    }

    const generatedCount = result.data?.generatedCount ?? 0;
    setFormOpen(false);
    setFeedback({
      type: 'success',
      message:
        generatedCount > 0
          ? `Despesa recorrente criada com ${generatedCount} ${
              generatedCount === 1
                ? 'ocorrência lançada'
                : 'ocorrências lançadas'
            } até o ciclo atual.`
          : 'Despesa recorrente cadastrada com sucesso.',
    });
    router.refresh();
  }

  async function handleToggleActive(item: RecurringExpenseRowItem) {
    if (togglingId !== null) return;
    const nextActive = !item.active;
    setTogglingId(item.id);
    setFeedback(null);

    const result = await apiMutate<RecurringExpenseRowItem>(
      `/api/recurring-expenses/${item.id}/active`,
      'PATCH',
      { active: nextActive }
    );
    setTogglingId(null);

    if (!result.ok) {
      if (result.unauthorized) {
        router.replace('/login');
        return;
      }
      setFeedback({ type: 'error', message: result.error });
      return;
    }

    setFeedback({
      type: 'success',
      message: nextActive
        ? `"${item.description}" retomada. O período pausado não foi gerado retroativamente.`
        : `"${item.description}" pausada. Novas ocorrências não serão geradas enquanto estiver pausada.`,
    });
    router.refresh();
  }

  async function handleConfirmDelete() {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    const result = await apiMutate(`/api/recurring-expenses/${deleting.id}`, 'DELETE');
    setDeleteBusy(false);

    if (!result.ok) {
      if (result.unauthorized) {
        router.replace('/login');
        return;
      }
      setDeleting(null);
      setFeedback({ type: 'error', message: result.error });
      return;
    }

    setDeleting(null);
    setFeedback({
      type: 'success',
      message:
        'Modelo recorrente excluído. As despesas já geradas foram preservadas no histórico.',
    });
    router.refresh();
  }

  async function handleConfirmEnd(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ending || endingBusy) return;
    setEndingFormError(null);

    if (endingDateError) {
      setEndingFormError(endingDateError);
      return;
    }

    if (!isValidCivilDate(endingEndDate)) {
      setEndingFormError('Informe uma data de encerramento válida (DD/MM/AAAA).');
      return;
    }

    if (endingEndDate < ending.startDate) {
      setEndingFormError(
        `A data de encerramento deve ser igual ou posterior à data inicial (${formatCivilDateBR(
          ending.startDate
        )}).`
      );
      return;
    }

    setEndingBusy(true);
    const result = await apiMutate<RecurringExpenseRowItem>(
      `/api/recurring-expenses/${ending.id}`,
      'PATCH',
      {
        description: ending.description,
        amount: formatCentsToInput(ending.amountCents),
        dayOfMonth: ending.dayOfMonth,
        endDate: endingEndDate,
        categoryId: ending.categoryId,
        personId: ending.personId,
        bankAccountId: ending.bankAccountId,
      }
    );
    setEndingBusy(false);

    if (!result.ok) {
      if (result.unauthorized) {
        router.replace('/login');
        return;
      }
      setEndingFormError(result.error);
      return;
    }

    const afterCount = result.data?.expensesAfterEndDateCount ?? 0;
    const closedDescription = ending.description;
    setEnding(null);
    setFeedback({
      type: 'success',
      message:
        afterCount > 0
          ? `"${closedDescription}" encerrada. ${afterCount} ${
              afterCount === 1
                ? 'despesa já gerada após essa data foi mantida; exclua-a manualmente se necessário.'
                : 'despesas já geradas após essa data foram mantidas; exclua-as manualmente se necessário.'
            }`
          : `"${closedDescription}" encerrada em ${formatCivilDateBR(
              endingEndDate
            )}. As despesas já lançadas foram mantidas.`,
    });
    router.refresh();
  }

  const selectableAccounts = bankAccounts.filter(
    (account) => !account.archived || account.id === editing?.bankAccountId
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Despesas recorrentes
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Gerencie gastos fixos mensais. As ocorrências devidas são lançadas
            automaticamente até o fim do ciclo atual (
            <span className="font-mono tabular-nums">
              {formatCivilDateBR(currentCycle.endDate)}
            </span>
            ).
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          disabled={missingDependencies}
          className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
        >
          <Plus className="h-4 w-4" />
          <span>Nova recorrente</span>
        </button>
      </div>

      <p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs leading-relaxed text-slate-600">
        As despesas recorrentes são criadas automaticamente quando você abre o app,
        até o fim do ciclo atual. A próxima ocorrência aparece a partir do início do
        ciclo que a contém.
      </p>

      <FeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      {missingDependencies ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-5 text-sm text-amber-950">
          <p className="font-semibold">Cadastros prévios necessários</p>
          <p className="mt-1 leading-relaxed text-amber-900">
            Toda despesa recorrente exige uma categoria e um responsável. Cadastre pelo
            menos uma opção nos links abaixo:
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            {categories.length === 0 ? (
              <Link
                href="/categorias"
                className="inline-flex min-h-[38px] items-center rounded-lg border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-900 hover:bg-slate-50"
              >
                Cadastrar categoria
              </Link>
            ) : null}
            {people.length === 0 ? (
              <Link
                href="/pessoas"
                className="inline-flex min-h-[38px] items-center rounded-lg border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-900 hover:bg-slate-50"
              >
                Cadastrar responsável
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}

      {items.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700">
            <Repeat className="h-5 w-5" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-slate-900">
            Nenhuma despesa recorrente cadastrada
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            Cadastre despesas fixas mensais como aluguel, internet ou assinaturas para
            lançamento automático sem repetição manual.
          </p>
          {!missingDependencies ? (
            <button
              type="button"
              onClick={openCreate}
              className="mt-5 inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" />
              <span>Cadastrar primeira recorrente</span>
            </button>
          ) : null}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="hidden md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-600">
                  <th className="px-5 py-3">Descrição</th>
                  <th className="px-5 py-3">Dia</th>
                  <th className="px-5 py-3">Categoria / Responsável</th>
                  <th className="px-5 py-3">Período / Próxima</th>
                  <th className="px-5 py-3">Situação</th>
                  <th className="px-5 py-3 text-right">Valor</th>
                  <th className="px-5 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((item) => {
                  const isToggling = togglingId === item.id;
                  return (
                    <tr key={item.id} className="transition-colors hover:bg-slate-50/70">
                      <td className="px-5 py-3.5">
                        <p className="font-medium text-slate-900">{item.description}</p>
                        {item.bankAccountName ? (
                          <p className="mt-0.5 text-xs text-slate-500">
                            {item.bankAccountName}
                            {item.bankAccountArchived ? ' (arquivada)' : ''}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        Dia {String(item.dayOfMonth).padStart(2, '0')}
                      </td>
                      <td className="px-5 py-3.5 text-slate-700">
                        <p>{item.categoryName}</p>
                        <p className="mt-0.5 text-xs text-slate-500">{item.personName}</p>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-slate-600">
                        <p className="font-mono tabular-nums">
                          Início: {formatCivilDateBR(item.startDate)}
                        </p>
                        <p className="mt-0.5 font-mono tabular-nums text-slate-500">
                          {item.endDate
                            ? `Fim: ${formatCivilDateBR(item.endDate)}`
                            : 'Sem data final'}
                        </p>
                        {item.nextOccurrenceDate ? (
                          <p className="mt-0.5 font-mono tabular-nums text-slate-700">
                            Próxima: {formatCivilDateBR(item.nextOccurrenceDate)}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-5 py-3.5">
                        <StatusLabel status={item.status} />
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {formatCentsToBRL(item.amountCents)}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            <span>Editar</span>
                          </button>
                          {item.status !== 'ended' ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggleActive(item)}
                                disabled={togglingId !== null}
                                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-60 whitespace-nowrap shrink-0"
                              >
                                {item.active ? (
                                  <>
                                    <Pause className="h-3.5 w-3.5" />
                                    <span>{isToggling ? 'Pausando...' : 'Pausar'}</span>
                                  </>
                                ) : (
                                  <>
                                    <Play className="h-3.5 w-3.5" />
                                    <span>{isToggling ? 'Retomando...' : 'Retomar'}</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => openEndModal(item)}
                                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0"
                              >
                                <Ban className="h-3.5 w-3.5" />
                                <span>Encerrar</span>
                              </button>
                            </>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => setDeleting(item)}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 transition-colors hover:border-red-200 hover:bg-red-50 whitespace-nowrap shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Excluir</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <ul className="divide-y divide-slate-100 md:hidden">
            {items.map((item) => {
              const isToggling = togglingId === item.id;
              return (
                <li key={item.id} className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium text-slate-900">{item.description}</p>
                        <StatusLabel status={item.status} />
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        <span className="font-mono tabular-nums">
                          Dia {String(item.dayOfMonth).padStart(2, '0')}
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span>{item.categoryName}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{item.personName}</span>
                        {item.bankAccountName ? (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span>
                              {item.bankAccountName}
                              {item.bankAccountArchived ? ' (arquivada)' : ''}
                            </span>
                          </>
                        ) : null}
                      </p>
                      <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                        Início: {formatCivilDateBR(item.startDate)}
                        {item.endDate ? ` · Fim: ${formatCivilDateBR(item.endDate)}` : ''}
                        {item.nextOccurrenceDate
                          ? ` · Próxima: ${formatCivilDateBR(item.nextOccurrenceDate)}`
                          : ''}
                      </p>
                    </div>
                    <p className="font-mono text-sm font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatCentsToBRL(item.amountCents)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEdit(item)}
                      className="inline-flex min-h-[40px] min-w-[calc(50%-0.25rem)] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      <span>Editar</span>
                    </button>
                    {item.status !== 'ended' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleToggleActive(item)}
                          disabled={togglingId !== null}
                          className="inline-flex min-h-[40px] min-w-[calc(50%-0.25rem)] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 disabled:opacity-60"
                        >
                          {item.active ? (
                            <>
                              <Pause className="h-3.5 w-3.5" />
                              <span>{isToggling ? 'Pausando...' : 'Pausar'}</span>
                            </>
                          ) : (
                            <>
                              <Play className="h-3.5 w-3.5" />
                              <span>{isToggling ? 'Retomando...' : 'Retomar'}</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEndModal(item)}
                          className="inline-flex min-h-[40px] min-w-[calc(50%-0.25rem)] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          <span>Encerrar</span>
                        </button>
                      </>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setDeleting(item)}
                      className="inline-flex min-h-[40px] min-w-[calc(50%-0.25rem)] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-red-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Excluir</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <Modal
        open={formOpen}
        onClose={() => !saving && setFormOpen(false)}
        title={editing ? 'Editar despesa recorrente' : 'Nova despesa recorrente'}
        description={
          editing
            ? 'Ajuste o modelo mensal para os próximos lançamentos.'
            : 'Cadastre uma despesa fixa mensal com geração automática.'
        }
      >
        <form onSubmit={handleSave} className="space-y-4" noValidate>
          {editing ? (
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-700">
              As alterações valem apenas para as próximas ocorrências ainda não geradas.
              As despesas já lançadas permanecem inalteradas.
            </p>
          ) : (
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-700">
              Serão criadas as ocorrências desde a data inicial até o ciclo atual.
            </p>
          )}

          <div>
            <label
              htmlFor="recurring-description"
              className="block text-sm font-medium text-slate-800"
            >
              Descrição
            </label>
            <input
              id="recurring-description"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex.: Aluguel, Internet fibra"
              maxLength={140}
              disabled={saving}
              autoFocus
              className="mt-1.5 block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="recurring-amount"
                className="block text-sm font-medium text-slate-800"
              >
                Valor (R$)
              </label>
              <input
                ref={amountInputRef}
                id="recurring-amount"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={amountDisplay}
                onFocus={moveAmountCaretToEnd}
                onClick={moveAmountCaretToEnd}
                onChange={(e) => {
                  const next = parseMaskCurrencyInput(e.target.value, amountCents);
                  setAmountCents(next.cents);
                  requestAnimationFrame(moveAmountCaretToEnd);
                }}
                placeholder="0,00"
                disabled={saving}
                className="mt-1.5 block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
              />
            </div>

            {editing ? (
              <div>
                <label
                  htmlFor="recurring-day"
                  className="block text-sm font-medium text-slate-800"
                >
                  Dia de vencimento (1 a 31)
                </label>
                <input
                  id="recurring-day"
                  type="number"
                  min={1}
                  max={31}
                  inputMode="numeric"
                  value={dayOfMonthInput}
                  onChange={(e) => setDayOfMonthInput(e.target.value)}
                  disabled={saving}
                  className="mt-1.5 block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
                />
              </div>
            ) : (
              <DatePickerInput
                key={`recurring-start-${formSessionId}`}
                id="recurring-start-date"
                label="Data da primeira ocorrência"
                value={startDate}
                onChange={(iso) => {
                  setStartDate(iso);
                  setStartDateError(null);
                }}
                onTextValidityChange={setStartDateError}
                clearable={false}
                variant="form"
                popoverAlign="right"
                disabled={saving}
              />
            )}
          </div>

          <DatePickerInput
            key={`recurring-end-${editing?.id ?? 'new'}-${formSessionId}`}
            id="recurring-end-date"
            label="Data final (opcional)"
            value={endDate}
            minDate={(editing ? editing.startDate : startDate) || undefined}
            onChange={(iso) => {
              setEndDate(iso);
              setEndDateError(null);
            }}
            onTextValidityChange={setEndDateError}
            clearable={true}
            variant="form"
            disabled={saving}
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="recurring-category"
                className="block text-sm font-medium text-slate-800"
              >
                Categoria
              </label>
              <select
                id="recurring-category"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                disabled={saving}
                className="mt-1.5 block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
              >
                {categories.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="recurring-person"
                className="block text-sm font-medium text-slate-800"
              >
                Responsável
              </label>
              <select
                id="recurring-person"
                value={personId}
                onChange={(e) => setPersonId(e.target.value)}
                disabled={saving}
                className="mt-1.5 block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
              >
                {people.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="recurring-account"
              className="block text-sm font-medium text-slate-800"
            >
              Conta bancária <span className="font-normal text-slate-500">(opcional)</span>
            </label>
            <select
              id="recurring-account"
              value={bankAccountId}
              onChange={(e) => setBankAccountId(e.target.value)}
              disabled={saving}
              className="mt-1.5 block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
            >
              <option value="">Sem conta vinculada</option>
              {selectableAccounts.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                  {item.archived ? ' (arquivada)' : ''}
                </option>
              ))}
            </select>
            {activeAccounts.length === 0 && selectableAccounts.length === 0 ? (
              <p className="mt-1 text-xs text-slate-500">
                Nenhuma conta ativa cadastrada.
              </p>
            ) : null}
          </div>

          {formError ? (
            <p role="alert" className="text-sm text-red-700">
              {formError}
            </p>
          ) : null}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              disabled={saving}
              className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[40px] rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
            >
              {saving
                ? 'Salvando...'
                : editing
                ? 'Salvar alterações'
                : 'Criar recorrente'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleting)}
        onClose={() => !deleteBusy && setDeleting(null)}
        title="Excluir despesa recorrente"
      >
        {deleting ? (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-slate-700">
              Tem certeza que deseja excluir o modelo recorrente{' '}
              <strong>{deleting.description}</strong>? As despesas já geradas
              anteriormente serão mantidas no histórico como lançamentos independentes.
            </p>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDeleting(null)}
                disabled={deleteBusy}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleteBusy}
                className="min-h-[40px] rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700 disabled:opacity-60"
              >
                {deleteBusy ? 'Excluindo...' : 'Confirmar exclusão'}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(ending)}
        onClose={() => !endingBusy && setEnding(null)}
        title="Encerrar despesa recorrente"
        description={ending ? `Modelo: ${ending.description}` : undefined}
      >
        {ending ? (
          <form onSubmit={handleConfirmEnd} className="space-y-4" noValidate>
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-700">
              Nenhuma nova despesa será gerada após esta data. As despesas já
              lançadas serão mantidas.
            </p>

            <DatePickerInput
              key={`recurring-close-${ending.id}-${endingSessionId}`}
              id="recurring-close-end-date"
              label="Data de encerramento"
              value={endingEndDate}
              minDate={ending.startDate}
              onChange={(iso) => {
                setEndingEndDate(iso);
                setEndingDateError(null);
                setEndingFormError(null);
              }}
              onTextValidityChange={setEndingDateError}
              clearable={false}
              variant="form"
              disabled={endingBusy}
            />

            {endingFormError ? (
              <p role="alert" className="text-sm text-red-700">
                {endingFormError}
              </p>
            ) : null}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEnding(null)}
                disabled={endingBusy}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={endingBusy}
                className="min-h-[40px] rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
              >
                {endingBusy ? 'Encerrando...' : 'Confirmar encerramento'}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </div>
  );
}
