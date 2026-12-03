'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  ListChecks,
  Pencil,
  Plus,
  ReceiptText,
  Repeat,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiMutate } from '@/lib/api/client';
import {
  buildInstallmentDates,
  formatCivilDateBR,
  getTodayCivilDate,
  isValidCivilDate,
  type FinancialCyclePeriod,
} from '@/lib/domain/dates';
import {
  buildInstallmentAmounts,
  formatCentsToBRL,
  formatCentsToInput,
  formatExpenseDescription,
  MAX_INSTALLMENT_COUNT,
  MIN_INSTALLMENT_COUNT,
  parseMaskCurrencyInput,
  type InstallmentAmountMode,
} from '@/lib/domain/money';
import {
  DEFAULT_PAYMENT_STATUS,
  MAX_PAYMENT_STATUS_BATCH_SIZE,
  PAYMENT_STATUS_FILTER_OPTIONS,
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUS_VALUES,
  summarizeExpensesByPaymentStatus,
  type PaymentStatus,
  type PaymentStatusFilterSlug,
  type PaymentStatusSummaryMap,
} from '@/lib/domain/payment-status';
import { resolveDefaultPersonId } from '@/lib/domain/people';
import {
  expenseFormSchema,
  installmentExpenseFormSchema,
  recurringExpenseFormSchema,
  type ExpenseDeleteScope,
  type ExpenseSortOption,
} from '@/lib/domain/schemas';
import { DatePickerInput } from './date-picker-input';
import { FeedbackBanner, type FeedbackState } from './feedback-banner';
import { Modal } from './modal';
import {
  ExpenseClassificationFields,
  mergeQuickCreatedOption,
  type SelectOptionItem,
} from './quick-create-entity-modal';

export type { SelectOptionItem };

export interface ExpenseRowItem {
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
}

type ExpenseEntryType = 'single' | 'installment' | 'recurring';

export interface ExpenseFilterState {
  q: string;
  startDate: string;
  endDate: string;
  categoryId: string;
  personId: string;
  bankAccountId: string;
  situacao: '' | PaymentStatusFilterSlug;
  sort: ExpenseSortOption;
}

interface ExpensesClientProps {
  initialExpenses: ExpenseRowItem[];
  initialFilteredTotalCents: number;
  initialStatusSummary?: PaymentStatusSummaryMap;
  initialFilters: ExpenseFilterState;
  currentCycle: FinancialCyclePeriod;
  categories: SelectOptionItem[];
  people: SelectOptionItem[];
  bankAccounts: SelectOptionItem[];
}

const PAYMENT_STATUS_STYLE: Record<
  PaymentStatus,
  {
    badgeClass: string;
    dotClass: string;
    Icon: typeof CheckCircle2;
  }
> = {
  paid: {
    badgeClass:
      'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100',
    dotClass: 'bg-emerald-600',
    Icon: CheckCircle2,
  },
  pending: {
    badgeClass:
      'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100',
    dotClass: 'bg-amber-500',
    Icon: Clock,
  },
  overdue: {
    badgeClass: 'border-red-200 bg-red-50 text-red-800 hover:bg-red-100',
    dotClass: 'bg-red-600',
    Icon: AlertCircle,
  },
};

function PaymentStatusBadgeMenu({
  expense,
  isOpen,
  isUpdating,
  openUpward = false,
  align = 'left',
  onToggle,
  onClose,
  onSelectStatus,
}: {
  expense: ExpenseRowItem;
  isOpen: boolean;
  isUpdating: boolean;
  openUpward?: boolean;
  align?: 'left' | 'right';
  onToggle: () => void;
  onClose: () => void;
  onSelectStatus: (expense: ExpenseRowItem, nextStatus: PaymentStatus) => void;
}) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    function handlePointerDown(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    }

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  const currentStyle = PAYMENT_STATUS_STYLE[expense.paymentStatus];
  const CurrentIcon = currentStyle.Icon;

  return (
    <div ref={menuRef} className="relative inline-block">
      <button
        type="button"
        onClick={onToggle}
        disabled={isUpdating}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={`Alterar situação de ${expense.description} (atual: ${PAYMENT_STATUS_LABELS[expense.paymentStatus]})`}
        title={
          expense.paymentStatus === 'paid' && expense.paidAt
            ? `Pago em ${formatCivilDateBR(expense.paidAt)}`
            : 'Clique para alterar a situação'
        }
        className={`inline-flex min-h-[28px] items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-wait disabled:opacity-60 ${currentStyle.badgeClass}`}
      >
        <CurrentIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          {isUpdating
            ? 'Salvando...'
            : PAYMENT_STATUS_LABELS[expense.paymentStatus]}
        </span>
        <ChevronDown className="h-3 w-3 opacity-70" aria-hidden="true" />
      </button>

      {isOpen ? (
        <div
          role="menu"
          aria-label="Escolher situação do pagamento"
          className={`absolute z-30 w-48 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg ${
            openUpward ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
          } ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          {PAYMENT_STATUS_VALUES.map((status) => {
            const optionStyle = PAYMENT_STATUS_STYLE[status];
            const OptionIcon = optionStyle.Icon;
            const active = expense.paymentStatus === status;

            return (
              <button
                key={status}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => onSelectStatus(expense, status)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                  active
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <OptionIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{PAYMENT_STATUS_LABELS[status]}</span>
                </span>
                {active ? (
                  <Check className="h-3.5 w-3.5 text-slate-900" aria-hidden="true" />
                ) : null}
              </button>
            );
          })}

          {expense.paymentStatus === 'paid' && expense.paidAt ? (
            <p className="mt-1 border-t border-slate-100 px-2.5 pt-1.5 pb-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
              Pago em {formatCivilDateBR(expense.paidAt)}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function buildQueryParams(filters: ExpenseFilterState): string {
  const params = new URLSearchParams();
  const q = filters.q.trim();
  if (q) params.set('q', q);
  if (filters.startDate) params.set('inicio', filters.startDate);
  if (filters.endDate) params.set('fim', filters.endDate);
  if (filters.categoryId) params.set('categoria', filters.categoryId);
  if (filters.personId) params.set('pessoa', filters.personId);
  if (filters.bankAccountId) params.set('conta', filters.bankAccountId);
  if (filters.situacao) params.set('situacao', filters.situacao);
  if (filters.sort && filters.sort !== 'date_desc') {
    params.set('ordenar', filters.sort);
  }
  return params.toString();
}

function resolveDefaultBankAccountId(accounts: SelectOptionItem[]): string {
  const defaultActive = accounts.find(
    (account) => Boolean(account.isDefault) && !account.archived
  );
  return defaultActive?.id ?? '';
}

export function toggleAllVisibleSelection(
  visibleIds: readonly string[],
  currentSelectedIds: readonly string[],
  maxBatchSize: number = MAX_PAYMENT_STATUS_BATCH_SIZE
): { nextSelectedIds: string[]; capped: boolean } {
  const visibleSet = new Set(visibleIds);
  const currentlyVisibleSelected = currentSelectedIds.filter((id) =>
    visibleSet.has(id)
  );
  const maxSelectableCount = Math.min(visibleIds.length, maxBatchSize);

  if (
    maxSelectableCount > 0 &&
    currentlyVisibleSelected.length >= maxSelectableCount
  ) {
    return { nextSelectedIds: [], capped: false };
  }

  return {
    nextSelectedIds: visibleIds.slice(0, maxBatchSize),
    capped: visibleIds.length > maxBatchSize,
  };
}

export function toggleSingleExpenseSelection(
  id: string,
  visibleIds: readonly string[],
  currentSelectedIds: readonly string[],
  maxBatchSize: number = MAX_PAYMENT_STATUS_BATCH_SIZE
): { nextSelectedIds: string[]; limitReached: boolean } {
  const visibleSet = new Set(visibleIds);
  const filteredPrev = currentSelectedIds.filter((itemId) =>
    visibleSet.has(itemId)
  );

  if (filteredPrev.includes(id)) {
    return {
      nextSelectedIds: filteredPrev.filter((itemId) => itemId !== id),
      limitReached: false,
    };
  }

  if (filteredPrev.length >= maxBatchSize) {
    return {
      nextSelectedIds: filteredPrev,
      limitReached: true,
    };
  }

  return {
    nextSelectedIds: [...filteredPrev, id],
    limitReached: false,
  };
}

export function ExpensesClient({
  initialExpenses,
  initialFilteredTotalCents,
  initialStatusSummary,
  initialFilters,
  currentCycle,
  categories,
  people,
  bankAccounts,
}: ExpensesClientProps) {
  const router = useRouter();
  const [prevInitialExpenses, setPrevInitialExpenses] = useState(initialExpenses);
  const [expenses, setExpenses] = useState(initialExpenses);
  const [filteredTotalCents, setFilteredTotalCents] = useState(initialFilteredTotalCents);
  const [statusSummary, setStatusSummary] = useState<PaymentStatusSummaryMap>(
    () =>
      initialStatusSummary ?? summarizeExpensesByPaymentStatus(initialExpenses)
  );

  if (prevInitialExpenses !== initialExpenses) {
    setPrevInitialExpenses(initialExpenses);
    setExpenses(initialExpenses);
    setFilteredTotalCents(initialFilteredTotalCents);
    setStatusSummary(
      initialStatusSummary ?? summarizeExpensesByPaymentStatus(initialExpenses)
    );
  }

  const [prevCategories, setPrevCategories] = useState(categories);
  const [localCategories, setLocalCategories] = useState(categories);
  if (prevCategories !== categories) {
    setPrevCategories(categories);
    setLocalCategories(categories);
  }

  const [prevPeople, setPrevPeople] = useState(people);
  const [localPeople, setLocalPeople] = useState(people);
  if (prevPeople !== people) {
    setPrevPeople(people);
    setLocalPeople(people);
  }

  const [prevBankAccounts, setPrevBankAccounts] = useState(bankAccounts);
  const [localBankAccounts, setLocalBankAccounts] = useState(bankAccounts);
  if (prevBankAccounts !== bankAccounts) {
    setPrevBankAccounts(bankAccounts);
    setLocalBankAccounts(bankAccounts);
  }

  const [filters, setFilters] = useState<ExpenseFilterState>(initialFilters);
  const [searchInput, setSearchInput] = useState(initialFilters.q);
  const [filterDateError, setFilterDateError] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectionLimitWarning, setSelectionLimitWarning] = useState<string | null>(
    null
  );
  const selectAllCheckboxRef = useRef<HTMLInputElement | null>(null);
  const mobileSelectAllCheckboxRef = useRef<HTMLInputElement | null>(null);
  const [openStatusMenuKey, setOpenStatusMenuKey] = useState<string | null>(null);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);
  const [batchTargetStatus, setBatchTargetStatus] = useState<PaymentStatus | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  const [feedback, setFeedback] = useState<FeedbackState | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [formSessionId, setFormSessionId] = useState(0);
  const [editing, setEditing] = useState<ExpenseRowItem | null>(null);
  const [entryType, setEntryType] = useState<ExpenseEntryType>('single');
  const [description, setDescription] = useState('');
  const [amountCents, setAmountCents] = useState<number | null>(null);
  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const [date, setDate] = useState('');
  const [dateTextError, setDateTextError] = useState<string | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>(
    DEFAULT_PAYMENT_STATUS
  );
  const [paidDate, setPaidDate] = useState('');
  const [paidDateTextError, setPaidDateTextError] = useState<string | null>(null);
  const [installmentCountInput, setInstallmentCountInput] = useState('2');
  const [startInstallmentInput, setStartInstallmentInput] = useState('1');
  const [amountMode, setAmountMode] = useState<InstallmentAmountMode>('installment');
  const [recurringEndDate, setRecurringEndDate] = useState('');
  const [recurringEndDateError, setRecurringEndDateError] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState('');
  const [personId, setPersonId] = useState('');
  const [bankAccountId, setBankAccountId] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);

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

  const [deleting, setDeleting] = useState<ExpenseRowItem | null>(null);
  const [deleteScope, setDeleteScope] = useState<ExpenseDeleteScope>('single');
  const [deleteBusy, setDeleteBusy] = useState(false);

  const missingDependencies = localCategories.length === 0 || localPeople.length === 0;
  const activeAccounts = localBankAccounts.filter((account) => !account.archived);

  const visibleExpenseIds = expenses.map((expense) => expense.id);
  const visibleExpenseIdSet = new Set(visibleExpenseIds);
  const selectedVisibleIds = selectedIds.filter((id) => visibleExpenseIdSet.has(id));
  const selectedVisibleIdSet = new Set(selectedVisibleIds);
  const maxSelectableVisibleCount = Math.min(
    expenses.length,
    MAX_PAYMENT_STATUS_BATCH_SIZE
  );
  const allVisibleSelected =
    maxSelectableVisibleCount > 0 &&
    selectedVisibleIds.length >= maxSelectableVisibleCount;
  const someVisibleSelected =
    selectedVisibleIds.length > 0 && !allVisibleSelected;

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = someVisibleSelected;
    }
    if (mobileSelectAllCheckboxRef.current) {
      mobileSelectAllCheckboxRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected, selectionMode]);

  useEffect(() => {
    if (!selectionMode) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (
        event.defaultPrevented ||
        formOpen ||
        deleting ||
        batchTargetStatus ||
        openStatusMenuKey ||
        batchBusy
      ) {
        return;
      }
      setSelectionMode(false);
      setSelectedIds([]);
      setSelectionLimitWarning(null);
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [
    selectionMode,
    formOpen,
    deleting,
    batchTargetStatus,
    openStatusMenuKey,
    batchBusy,
  ]);

  const hasActiveFilters = Boolean(
    filters.q.trim() ||
      filters.startDate ||
      filters.endDate ||
      filters.categoryId ||
      filters.personId ||
      filters.bankAccountId ||
      filters.situacao ||
      filters.sort !== 'date_desc' ||
      searchInput.trim() ||
      filterDateError
  );

  const isUsingCurrentCycle =
    filters.startDate === currentCycle.startDate &&
    filters.endDate === currentCycle.endDate;

  async function executeFetch(nextFilters: ExpenseFilterState, syncUrl = true) {
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    const query = buildQueryParams(nextFilters);
    if (syncUrl && typeof window !== 'undefined') {
      const nextUrl = query ? `/despesas?${query}` : '/despesas';
      window.history.replaceState(null, '', nextUrl);
    }

    setLoadingList(true);
    setListError(null);

    try {
      const response = await fetch(`/api/expenses${query ? `?${query}` : ''}`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });

      if (response.status === 401) {
        router.replace('/login');
        return;
      }

      const payload = (await response.json()) as {
        ok?: boolean;
        error?: string;
        data?: {
          items: ExpenseRowItem[];
          filteredTotalCents: number;
          statusSummary?: PaymentStatusSummaryMap;
        };
      };

      if (!response.ok || !payload.ok || !payload.data) {
        setListError(payload.error ?? 'Não foi possível filtrar as despesas.');
        setLoadingList(false);
        return;
      }

      setExpenses(payload.data.items);
      setFilteredTotalCents(payload.data.filteredTotalCents);
      setStatusSummary(
        payload.data.statusSummary ??
          summarizeExpensesByPaymentStatus(payload.data.items)
      );
      const nextVisibleSet = new Set(payload.data.items.map((item) => item.id));
      setSelectedIds((prev) => prev.filter((id) => nextVisibleSet.has(id)));
      setSelectionLimitWarning(null);
      setLoadingList(false);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      setListError('Erro de conexão ao consultar despesas.');
      setLoadingList(false);
    }
  }

  function applyImmediateFilter(nextFilters: ExpenseFilterState) {
    setFilters(nextFilters);
    void executeFetch(nextFilters);
  }

  function handleSearchChange(value: string) {
    setSearchInput(value);
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }

    debounceRef.current = setTimeout(() => {
      const nextFilters: ExpenseFilterState = {
        ...filters,
        q: value.trim(),
      };
      setFilters(nextFilters);
      void executeFetch(nextFilters);
    }, 280);
  }

  function handleApplyCurrentCycle() {
    setFilterDateError(null);
    setListError(null);
    applyImmediateFilter({
      ...filters,
      startDate: currentCycle.startDate,
      endDate: currentCycle.endDate,
    });
  }

  function handleClearFilters() {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    setSearchInput('');
    setFilterDateError(null);
    setListError(null);
    applyImmediateFilter({
      q: '',
      startDate: '',
      endDate: '',
      categoryId: '',
      personId: '',
      bankAccountId: '',
      situacao: '',
      sort: 'date_desc',
    });
  }

  function openCreate() {
    setFormSessionId((prev) => prev + 1);
    setEditing(null);
    setEntryType('single');
    setDescription('');
    setAmountCents(null);
    setDate(getTodayCivilDate());
    setDateTextError(null);
    setPaymentStatus(DEFAULT_PAYMENT_STATUS);
    setPaidDate('');
    setPaidDateTextError(null);
    setInstallmentCountInput('2');
    setStartInstallmentInput('1');
    setAmountMode('installment');
    setRecurringEndDate('');
    setRecurringEndDateError(null);
    setCategoryId(localCategories[0]?.id ?? '');
    setPersonId(resolveDefaultPersonId(localPeople));
    setBankAccountId(resolveDefaultBankAccountId(localBankAccounts));
    setFormError(null);
    setFormOpen(true);
  }

  async function handleExportCsv() {
    if (exporting) return;
    setExporting(true);

    try {
      const query = buildQueryParams(filters);
      const response = await fetch(
        `/api/expenses/export${query ? `?${query}` : ''}`,
        {
          method: 'GET',
          cache: 'no-store',
        }
      );

      if (response.status === 401) {
        router.replace('/login');
        return;
      }

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        setFeedback({
          type: 'error',
          message: payload?.error ?? 'Não foi possível exportar as despesas em CSV.',
        });
        return;
      }

      const blob = await response.blob();
      const disposition = response.headers.get('Content-Disposition') ?? '';
      const filenameMatch = /filename="([^"]+)"/.exec(disposition);
      const filename =
        filenameMatch?.[1] ?? `domus-despesas-${getTodayCivilDate()}.csv`;

      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(objectUrl);
    } catch {
      setFeedback({
        type: 'error',
        message: 'Erro de conexão ao exportar despesas em CSV.',
      });
    } finally {
      setExporting(false);
    }
  }

  function openEdit(expense: ExpenseRowItem) {
    setFormSessionId((prev) => prev + 1);
    setEditing(expense);
    setEntryType('single');
    setDescription(expense.description);
    setAmountCents(expense.amountCents);
    setDate(expense.date);
    setDateTextError(null);
    setPaymentStatus(expense.paymentStatus);
    setPaidDate(expense.paidAt ?? '');
    setPaidDateTextError(null);
    setRecurringEndDate('');
    setRecurringEndDateError(null);
    setCategoryId(expense.categoryId);
    setPersonId(expense.personId);
    setBankAccountId(expense.bankAccountId ?? '');
    setFormError(null);
    setFormOpen(true);
  }

  function openDelete(expense: ExpenseRowItem) {
    setDeleting(expense);
    setDeleteScope('single');
  }

  function handleToggleSelectionMode() {
    if (selectionMode) {
      setSelectionMode(false);
      setSelectedIds([]);
      setSelectionLimitWarning(null);
      setBatchTargetStatus(null);
      return;
    }
    setSelectionMode(true);
    setSelectedIds([]);
    setSelectionLimitWarning(null);
  }

  function toggleSelectAll() {
    const result = toggleAllVisibleSelection(
      visibleExpenseIds,
      selectedIds,
      MAX_PAYMENT_STATUS_BATCH_SIZE
    );
    setSelectedIds(result.nextSelectedIds);
    if (result.capped) {
      setSelectionLimitWarning(
        `Selecionadas as primeiras ${MAX_PAYMENT_STATUS_BATCH_SIZE} de ${expenses.length} despesas. Refine o filtro para marcar o restante.`
      );
    } else {
      setSelectionLimitWarning(null);
    }
  }

  function toggleSelectOne(id: string) {
    const result = toggleSingleExpenseSelection(
      id,
      visibleExpenseIds,
      selectedIds,
      MAX_PAYMENT_STATUS_BATCH_SIZE
    );
    setSelectedIds(result.nextSelectedIds);
    if (result.limitReached) {
      setSelectionLimitWarning(
        `Limite de ${MAX_PAYMENT_STATUS_BATCH_SIZE} despesas por lote atingido. Desmarque um lançamento ou refine o filtro para continuar.`
      );
    } else if (result.nextSelectedIds.length < MAX_PAYMENT_STATUS_BATCH_SIZE) {
      setSelectionLimitWarning(null);
    }
  }

  async function handleInlineStatusChange(
    expense: ExpenseRowItem,
    nextStatus: PaymentStatus
  ) {
    setOpenStatusMenuKey(null);
    if (nextStatus === expense.paymentStatus || updatingStatusId) {
      return;
    }

    setUpdatingStatusId(expense.id);
    const result = await apiMutate<{
      updatedCount: number;
      paymentStatus: PaymentStatus;
      paidAt: string | null;
    }>('/api/expenses/payment-status', 'PATCH', {
      ids: [expense.id],
      status: nextStatus,
    });
    setUpdatingStatusId(null);

    if (!result.ok) {
      if (result.unauthorized) {
        router.replace('/login');
        return;
      }
      setFeedback({ type: 'error', message: result.error });
      return;
    }

    await executeFetch(filters, false);
    router.refresh();
  }

  async function handleConfirmBatchStatus() {
    if (!batchTargetStatus || batchBusy || selectedVisibleIds.length === 0) {
      return;
    }

    const count = selectedVisibleIds.length;
    setBatchBusy(true);
    const result = await apiMutate<{ updatedCount: number }>(
      '/api/expenses/payment-status',
      'PATCH',
      {
        ids: selectedVisibleIds,
        status: batchTargetStatus,
      }
    );
    setBatchBusy(false);

    if (!result.ok) {
      if (result.unauthorized) {
        router.replace('/login');
        return;
      }
      setBatchTargetStatus(null);
      setFeedback({ type: 'error', message: result.error });
      return;
    }

    const updatedCount = result.data?.updatedCount ?? count;
    const statusLabel = PAYMENT_STATUS_LABELS[batchTargetStatus];
    setBatchTargetStatus(null);
    setSelectionMode(false);
    setSelectedIds([]);
    setSelectionLimitWarning(null);
    setFeedback({
      type: 'success',
      message: `${updatedCount} ${
        updatedCount === 1 ? 'despesa marcada' : 'despesas marcadas'
      } como ${statusLabel}.`,
    });
    await executeFetch(filters, false);
    router.refresh();
  }

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    if (dateTextError) {
      setFormError(dateTextError);
      return;
    }

    if (!isValidCivilDate(date)) {
      setFormError('Informe uma data válida no padrão DD/MM/AAAA.');
      return;
    }

    const amountInputValue =
      amountCents === null ? '' : formatCentsToInput(amountCents);

    if (!editing && entryType === 'installment') {
      const parsedCount = Number.parseInt(installmentCountInput, 10);
      const parsedStart = Number.parseInt(startInstallmentInput, 10);

      const parsed = installmentExpenseFormSchema.safeParse({
        description,
        amount: amountInputValue,
        amountMode,
        installmentCount: Number.isNaN(parsedCount) ? undefined : parsedCount,
        startInstallment: Number.isNaN(parsedStart) ? undefined : parsedStart,
        firstDate: date,
        categoryId,
        personId,
        bankAccountId: bankAccountId || null,
      });

      if (!parsed.success) {
        setFormError(
          parsed.error.issues[0]?.message ?? 'Dados inválidos para parcelamento.'
        );
        return;
      }

      setSaving(true);
      const result = await apiMutate<{ count: number }>(
        '/api/expenses/installments',
        'POST',
        {
          description: description.trim(),
          amount: amountInputValue,
          amountMode,
          installmentCount: parsedCount,
          startInstallment: parsedStart,
          firstDate: date,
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

      const count = result.data?.count ?? parsed.data.installmentCount;
      setFormOpen(false);
      setFeedback({
        type: 'success',
        message: `Parcelamento registrado com ${count} ${
          count === 1 ? 'parcela' : 'parcelas'
        }.`,
      });
      await executeFetch(filters, false);
      router.refresh();
      return;
    }

    if (!editing && entryType === 'recurring') {
      if (recurringEndDateError) {
        setFormError(recurringEndDateError);
        return;
      }

      const parsed = recurringExpenseFormSchema.safeParse({
        description,
        amount: amountInputValue,
        startDate: date,
        endDate: recurringEndDate || null,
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
      const result = await apiMutate<{ generatedCount: number }>(
        '/api/recurring-expenses',
        'POST',
        {
          description: description.trim(),
          amount: amountInputValue,
          startDate: date,
          endDate: recurringEndDate || null,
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
      await executeFetch(filters, false);
      router.refresh();
      return;
    }

    if (paymentStatus === 'paid') {
      if (paidDateTextError) {
        setFormError(paidDateTextError);
        return;
      }
      if (paidDate && !isValidCivilDate(paidDate)) {
        setFormError('Informe uma data de pagamento válida no padrão DD/MM/AAAA.');
        return;
      }
    }

    const resolvedPaidDatePayload =
      paymentStatus === 'paid' ? (paidDate ? paidDate : undefined) : null;

    const parsed = expenseFormSchema.safeParse({
      description,
      amount: amountInputValue,
      date,
      categoryId,
      personId,
      bankAccountId: bankAccountId || null,
      paymentStatus,
      paidDate: resolvedPaidDatePayload,
    });

    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Dados inválidos para a despesa.');
      return;
    }

    setSaving(true);
    const payload = {
      description: description.trim(),
      amount: amountInputValue,
      date,
      categoryId,
      personId,
      bankAccountId: bankAccountId || null,
      paymentStatus,
      paidDate: resolvedPaidDatePayload,
    };

    const result = editing
      ? await apiMutate(`/api/expenses/${editing.id}`, 'PATCH', payload)
      : await apiMutate('/api/expenses', 'POST', payload);

    setSaving(false);

    if (!result.ok) {
      if (result.unauthorized) {
        router.replace('/login');
        return;
      }
      setFormError(result.error);
      return;
    }

    setFormOpen(false);
    setFeedback({
      type: 'success',
      message: editing
        ? 'Despesa atualizada com sucesso.'
        : 'Despesa registrada com sucesso.',
    });
    await executeFetch(filters, false);
    router.refresh();
  }

  async function handleConfirmDelete() {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    const query = deleting.installmentGroupId ? `?escopo=${deleteScope}` : '';
    const result = await apiMutate<{ deletedCount?: number }>(
      `/api/expenses/${deleting.id}${query}`,
      'DELETE'
    );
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

    const deletedCount = result.data?.deletedCount ?? 1;
    setDeleting(null);
    setFeedback({
      type: 'success',
      message:
        deletedCount > 1
          ? `${deletedCount} parcelas excluídas com sucesso.`
          : 'Despesa excluída com sucesso.',
    });
    await executeFetch(filters, false);
    router.refresh();
  }

  const selectableAccounts = localBankAccounts.filter(
    (account) => !account.archived || account.id === editing?.bankAccountId
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Despesas
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Consulte, filtre e registre os gastos da casa em reais (BRL).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleToggleSelectionMode}
            disabled={!selectionMode && expenses.length === 0}
            aria-pressed={selectionMode}
            className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 ${
              selectionMode
                ? 'border-slate-900 bg-slate-100 text-slate-900 hover:bg-slate-200'
                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
            }`}
          >
            {selectionMode ? (
              <X className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ListChecks className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{selectionMode ? 'Cancelar seleção' : 'Selecionar'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={exporting}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
          >
            <Download className="h-4 w-4" />
            <span>{exporting ? 'Exportando...' : 'Exportar CSV'}</span>
          </button>

          <button
            type="button"
            onClick={openCreate}
            disabled={missingDependencies}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
          >
            <Plus className="h-4 w-4" />
            <span>Nova despesa</span>
          </button>
        </div>
      </div>

      <FeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      {missingDependencies ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-5 text-sm text-amber-950">
          <p className="font-semibold">Cadastros prévios necessários</p>
          <p className="mt-1 leading-relaxed text-amber-900">
            Toda despesa exige uma categoria e um responsável. Para começar, cadastre
            pelo menos uma opção nos links abaixo:
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            {localCategories.length === 0 ? (
              <Link
                href="/categorias"
                className="inline-flex min-h-[38px] items-center rounded-lg border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-900 hover:bg-slate-50"
              >
                Cadastrar categoria
              </Link>
            ) : null}
            {localPeople.length === 0 ? (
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

      <section
        aria-label="Pesquisa e filtros de despesas"
        className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5"
      >
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                id="expense-search"
                type="search"
                value={searchInput}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="Pesquisar despesas pela descrição..."
                aria-label="Pesquisar despesas pela descrição"
                maxLength={100}
                className="block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white py-2 pr-10 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
              />
              {searchInput ? (
                <button
                  type="button"
                  onClick={() => handleSearchChange('')}
                  aria-label="Limpar pesquisa"
                  className="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>

            <div className="flex items-center gap-2 sm:w-56">
              <label htmlFor="filter-sort" className="sr-only">
                Ordenação
              </label>
              <select
                id="filter-sort"
                value={filters.sort}
                onChange={(e) =>
                  applyImmediateFilter({
                    ...filters,
                    sort: e.target.value as ExpenseSortOption,
                  })
                }
                aria-label="Ordenar despesas"
                className="block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="date_desc">Mais recentes primeiro</option>
                <option value="date_asc">Mais antigas primeiro</option>
                <option value="amount_desc">Maior valor</option>
                <option value="amount_asc">Menor valor</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <DatePickerInput
              id="filter-start-date"
              label="Data inicial"
              value={filters.startDate}
              maxDate={filters.endDate || undefined}
              onInvalidInput={setFilterDateError}
              onChange={(iso) => {
                setFilterDateError(null);
                applyImmediateFilter({ ...filters, startDate: iso });
              }}
            />

            <DatePickerInput
              id="filter-end-date"
              label="Data final"
              value={filters.endDate}
              minDate={filters.startDate || undefined}
              onInvalidInput={setFilterDateError}
              onChange={(iso) => {
                setFilterDateError(null);
                applyImmediateFilter({ ...filters, endDate: iso });
              }}
            />

            <div>
              <label
                htmlFor="filter-category"
                className="block text-xs font-medium text-slate-600"
              >
                Categoria
              </label>
              <select
                id="filter-category"
                value={filters.categoryId}
                onChange={(e) =>
                  applyImmediateFilter({ ...filters, categoryId: e.target.value })
                }
                className="mt-1 block min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="">Todas as categorias</option>
                {localCategories.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="filter-person"
                className="block text-xs font-medium text-slate-600"
              >
                Responsável
              </label>
              <select
                id="filter-person"
                value={filters.personId}
                onChange={(e) =>
                  applyImmediateFilter({ ...filters, personId: e.target.value })
                }
                className="mt-1 block min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="">Todos os responsáveis</option>
                {localPeople.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="filter-account"
                className="block text-xs font-medium text-slate-600"
              >
                Conta bancária
              </label>
              <select
                id="filter-account"
                value={filters.bankAccountId}
                onChange={(e) =>
                  applyImmediateFilter({ ...filters, bankAccountId: e.target.value })
                }
                className="mt-1 block min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="">Todas as contas</option>
                {localBankAccounts.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                    {item.archived ? ' (arquivada)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="filter-payment-status"
                className="block text-xs font-medium text-slate-600"
              >
                Situação
              </label>
              <select
                id="filter-payment-status"
                value={filters.situacao}
                onChange={(e) =>
                  applyImmediateFilter({
                    ...filters,
                    situacao: e.target.value as '' | PaymentStatusFilterSlug,
                  })
                }
                className="mt-1 block min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="">Todas</option>
                {PAYMENT_STATUS_FILTER_OPTIONS.map((option) => (
                  <option key={option.slug} value={option.slug}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {filterDateError ? (
            <p role="alert" className="text-xs font-medium text-red-700">
              {filterDateError}
            </p>
          ) : null}

          {listError ? (
            <p role="alert" className="text-xs font-medium text-red-700">
              {listError}
            </p>
          ) : null}

          <div className="space-y-2.5 border-t border-slate-100 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                <span className="text-slate-600">
                  {hasActiveFilters
                    ? 'Total dos resultados filtrados:'
                    : 'Total das despesas listadas:'}
                </span>
                <span className="font-mono text-base font-semibold text-slate-900 tabular-nums">
                  {formatCentsToBRL(filteredTotalCents)}
                </span>
                <span className="text-xs text-slate-500 tabular-nums">
                  · {expenses.length}{' '}
                  {expenses.length === 1 ? 'lançamento' : 'lançamentos'}
                  {loadingList ? ' · Atualizando...' : ''}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleApplyCurrentCycle}
                  aria-pressed={isUsingCurrentCycle}
                  title={`Preencher período com o ciclo financeiro atual (${currentCycle.rangeLabel})`}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    isUsingCurrentCycle
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <CalendarClock className="h-3.5 w-3.5" />
                  <span>Usar ciclo atual</span>
                  <span
                    className={`hidden sm:inline font-mono tabular-nums ${
                      isUsingCurrentCycle ? 'text-slate-200' : 'text-slate-500'
                    }`}
                  >
                    ({currentCycle.rangeLabel})
                  </span>
                </button>

                {hasActiveFilters ? (
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Limpar filtros</span>
                  </button>
                ) : null}
              </div>
            </div>

            <div
              aria-label="Totais por situação na lista"
              className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600"
            >
              {PAYMENT_STATUS_VALUES.map((status) => {
                const bucket = statusSummary[status];
                const style = PAYMENT_STATUS_STYLE[status];
                return (
                  <span
                    key={status}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${style.dotClass}`}
                      aria-hidden="true"
                    />
                    <span className="font-medium text-slate-700">
                      {PAYMENT_STATUS_LABELS[status]}:
                    </span>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      {formatCentsToBRL(bucket.totalCents)}
                    </span>
                    <span className="text-slate-500 tabular-nums">
                      ({bucket.count})
                    </span>
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {expenses.length === 0 ? (
        hasActiveFilters ? (
          <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700">
              <Search className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-slate-900">
              Nenhuma despesa encontrada para os filtros selecionados
            </h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
              Tente ajustar o texto da pesquisa, ampliar o período ou limpar os filtros
              para visualizar todos os lançamentos.
            </p>
            <button
              type="button"
              onClick={handleClearFilters}
              className="mt-5 inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 transition-colors hover:bg-slate-50"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Limpar filtros</span>
            </button>
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700">
              <ReceiptText className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-slate-900">
              Nenhuma despesa registrada ainda
            </h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
              Quando você registrar despesas, elas aparecerão aqui ordenadas pela data
              civil selecionada.
            </p>
            {!missingDependencies ? (
              <button
                type="button"
                onClick={openCreate}
                className="mt-5 inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800"
              >
                <Plus className="h-4 w-4" />
                <span>Registrar primeira despesa</span>
              </button>
            ) : null}
          </div>
        )
      ) : (
        <div className="space-y-3">
          {selectionMode && selectedVisibleIds.length > 0 ? (
            <section
              aria-label="Ações em lote para despesas selecionadas"
              className="sticky top-[4.5rem] z-20 animate-in fade-in duration-150 space-y-2.5 rounded-xl border border-slate-300 bg-slate-50 px-4 py-3 shadow-sm"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-sm font-semibold text-slate-900 tabular-nums">
                    {selectedVisibleIds.length}{' '}
                    {selectedVisibleIds.length === 1
                      ? 'despesa selecionada'
                      : 'despesas selecionadas'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedIds([]);
                      setSelectionLimitWarning(null);
                    }}
                    disabled={batchBusy}
                    className="text-xs font-medium text-slate-600 underline-offset-2 hover:text-slate-900 hover:underline disabled:opacity-50"
                  >
                    Limpar seleção
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setBatchTargetStatus('paid')}
                    disabled={batchBusy}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900 transition-colors hover:bg-emerald-100 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Marcar como Pago</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBatchTargetStatus('pending')}
                    disabled={batchBusy}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-100 disabled:opacity-50"
                  >
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Marcar como Pendente</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBatchTargetStatus('overdue')}
                    disabled={batchBusy}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-900 transition-colors hover:bg-red-100 disabled:opacity-50"
                  >
                    <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Marcar como Atrasado</span>
                  </button>
                </div>
              </div>

              {selectionLimitWarning ? (
                <p
                  role="status"
                  className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
                >
                  <AlertCircle
                    className="h-3.5 w-3.5 shrink-0 text-amber-700"
                    aria-hidden="true"
                  />
                  <span>{selectionLimitWarning}</span>
                </p>
              ) : null}
            </section>
          ) : null}

          <div
            className={`rounded-xl border border-slate-200 bg-white transition-opacity ${
              loadingList ? 'opacity-70' : 'opacity-100'
            }`}
          >
            <div className="hidden md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-600">
                    {selectionMode ? (
                      <th className="w-12 rounded-tl-xl px-2 py-2 text-center">
                        <label className="inline-flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-md hover:bg-slate-200/60 animate-in fade-in duration-150">
                          <input
                            ref={selectAllCheckboxRef}
                            type="checkbox"
                            checked={allVisibleSelected}
                            onChange={toggleSelectAll}
                            aria-label={
                              expenses.length > MAX_PAYMENT_STATUS_BATCH_SIZE
                                ? `Selecionar as primeiras ${MAX_PAYMENT_STATUS_BATCH_SIZE} despesas visíveis`
                                : 'Selecionar todas as despesas visíveis'
                            }
                            className="h-4 w-4 rounded border-slate-300 accent-slate-900"
                          />
                        </label>
                      </th>
                    ) : null}
                    <th className={`${selectionMode ? '' : 'rounded-tl-xl '}px-4 py-3`}>
                      Data
                    </th>
                    <th className="px-4 py-3">Descrição</th>
                    <th className="px-4 py-3">Categoria</th>
                    <th className="px-4 py-3">Responsável</th>
                    <th className="px-4 py-3">Conta</th>
                    <th className="px-4 py-3">Situação</th>
                    <th className="px-4 py-3 text-right">Valor</th>
                    <th className="rounded-tr-xl px-4 py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {expenses.map((expense, index) => {
                    const formattedDescription = formatExpenseDescription(
                      expense.description,
                      expense.installmentNumber,
                      expense.installmentCount,
                      { includeInstallmentSuffix: false }
                    );
                    const isInstallment =
                      Boolean(expense.installmentGroupId) &&
                      typeof expense.installmentNumber === 'number' &&
                      typeof expense.installmentCount === 'number';
                    const isRecurring = Boolean(expense.recurringExpenseId);
                    const isSelected =
                      selectionMode && selectedVisibleIdSet.has(expense.id);
                    const desktopMenuKey = `desktop-${expense.id}`;

                    return (
                      <tr
                        key={expense.id}
                        className={`transition-colors ${
                          isSelected ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        {selectionMode ? (
                          <td className="px-2 py-2 text-center">
                            <label className="inline-flex min-h-[40px] min-w-[40px] cursor-pointer items-center justify-center rounded-lg hover:bg-slate-100 animate-in fade-in duration-150">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelectOne(expense.id)}
                                aria-label={`Selecionar despesa ${formattedDescription}`}
                                className="h-4 w-4 rounded border-slate-300 accent-slate-900"
                              />
                            </label>
                          </td>
                        ) : null}
                        <td className="px-4 py-3.5 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {formatCivilDateBR(expense.date)}
                        </td>
                        <td className="px-4 py-3.5 font-medium text-slate-900">
                          <div className="flex flex-wrap items-center gap-2">
                            <span>{formattedDescription}</span>
                            {isInstallment ? (
                              <span className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-600 tabular-nums">
                                {expense.installmentNumber}/{expense.installmentCount}
                              </span>
                            ) : null}
                            {isRecurring ? (
                              <span className="inline-flex items-center gap-1 rounded border border-teal-200 bg-teal-50/70 px-1.5 py-0.5 text-[11px] font-medium text-teal-800">
                                <Repeat className="h-2.5 w-2.5" aria-hidden="true" />
                                <span>Recorrente</span>
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-slate-700">{expense.categoryName}</td>
                        <td className="px-4 py-3.5 text-slate-700">{expense.personName}</td>
                        <td className="px-4 py-3.5 text-slate-600">
                          {expense.bankAccountName ? (
                            <span>
                              {expense.bankAccountName}
                              {expense.bankAccountArchived ? ' (arquivada)' : ''}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <PaymentStatusBadgeMenu
                            expense={expense}
                            isOpen={openStatusMenuKey === desktopMenuKey}
                            isUpdating={updatingStatusId === expense.id}
                            openUpward={
                              index >= expenses.length - 2 && expenses.length > 2
                            }
                            align="left"
                            onToggle={() =>
                              setOpenStatusMenuKey((prev) =>
                                prev === desktopMenuKey ? null : desktopMenuKey
                              )
                            }
                            onClose={() => setOpenStatusMenuKey(null)}
                            onSelectStatus={handleInlineStatusChange}
                          />
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                          {formatCentsToBRL(expense.amountCents)}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => openEdit(expense)}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              <span>Editar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openDelete(expense)}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 transition-colors hover:border-red-200 hover:bg-red-50"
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

            <div className="md:hidden">
              {selectionMode ? (
                <div className="animate-in fade-in duration-150 flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-3 py-1.5">
                  <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2.5 px-1 text-xs font-medium text-slate-700">
                    <input
                      ref={mobileSelectAllCheckboxRef}
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAll}
                      aria-label={
                        expenses.length > MAX_PAYMENT_STATUS_BATCH_SIZE
                          ? `Selecionar as primeiras ${MAX_PAYMENT_STATUS_BATCH_SIZE} despesas visíveis`
                          : 'Selecionar todas as despesas visíveis'
                      }
                      className="h-4 w-4 rounded border-slate-300 accent-slate-900"
                    />
                    <span>
                      {expenses.length > MAX_PAYMENT_STATUS_BATCH_SIZE
                        ? `Selecionar primeiras ${MAX_PAYMENT_STATUS_BATCH_SIZE} (de ${expenses.length})`
                        : `Selecionar todas (${expenses.length})`}
                    </span>
                  </label>
                  {selectedVisibleIds.length > 0 ? (
                    <span className="text-xs font-medium text-slate-600 tabular-nums">
                      {selectedVisibleIds.length} marcadas
                    </span>
                  ) : null}
                </div>
              ) : null}

              <ul className="divide-y divide-slate-100">
                {expenses.map((expense, index) => {
                  const formattedDescription = formatExpenseDescription(
                    expense.description,
                    expense.installmentNumber,
                    expense.installmentCount,
                    { includeInstallmentSuffix: false }
                  );
                  const isInstallment =
                    Boolean(expense.installmentGroupId) &&
                    typeof expense.installmentNumber === 'number' &&
                    typeof expense.installmentCount === 'number';
                  const isRecurring = Boolean(expense.recurringExpenseId);
                  const isSelected =
                    selectionMode && selectedVisibleIdSet.has(expense.id);
                  const mobileMenuKey = `mobile-${expense.id}`;

                  return (
                    <li
                      key={expense.id}
                      className={`space-y-3 p-4 transition-colors ${
                        isSelected ? 'bg-slate-50' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-2.5">
                          {selectionMode ? (
                            <label className="animate-in fade-in duration-150 -mt-1.5 -ml-2 inline-flex min-h-[40px] min-w-[40px] shrink-0 cursor-pointer items-center justify-center rounded-lg active:bg-slate-100">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelectOne(expense.id)}
                                aria-label={`Selecionar despesa ${formattedDescription}`}
                                className="h-4 w-4 rounded border-slate-300 accent-slate-900"
                              />
                            </label>
                          ) : null}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-medium text-slate-900">
                                {formattedDescription}
                              </p>
                              {isInstallment ? (
                                <span className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-600 tabular-nums">
                                  {expense.installmentNumber}/{expense.installmentCount}
                                </span>
                              ) : null}
                              {isRecurring ? (
                                <span className="inline-flex items-center gap-1 rounded border border-teal-200 bg-teal-50/70 px-1.5 py-0.5 text-[11px] font-medium text-teal-800">
                                  <Repeat className="h-2.5 w-2.5" aria-hidden="true" />
                                  <span>Recorrente</span>
                                </span>
                              ) : null}
                            </div>
                            <p className="mt-1 text-xs text-slate-600">
                              <span className="font-mono tabular-nums">
                                {formatCivilDateBR(expense.date)}
                              </span>
                              <span aria-hidden="true"> · </span>
                              <span>{expense.categoryName}</span>
                              <span aria-hidden="true"> · </span>
                              <span>{expense.personName}</span>
                              {expense.bankAccountName ? (
                                <>
                                  <span aria-hidden="true"> · </span>
                                  <span>
                                    {expense.bankAccountName}
                                    {expense.bankAccountArchived ? ' (arquivada)' : ''}
                                  </span>
                                </>
                              ) : null}
                            </p>
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <PaymentStatusBadgeMenu
                                expense={expense}
                                isOpen={openStatusMenuKey === mobileMenuKey}
                                isUpdating={updatingStatusId === expense.id}
                                openUpward={
                                  index >= expenses.length - 1 && expenses.length > 2
                                }
                                align="left"
                                onToggle={() =>
                                  setOpenStatusMenuKey((prev) =>
                                    prev === mobileMenuKey ? null : mobileMenuKey
                                  )
                                }
                                onClose={() => setOpenStatusMenuKey(null)}
                                onSelectStatus={handleInlineStatusChange}
                              />
                            </div>
                          </div>
                        </div>
                        <p className="font-mono text-sm font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatCentsToBRL(expense.amountCents)}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEdit(expense)}
                          className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>Editar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openDelete(expense)}
                          className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-red-700"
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
          </div>
        </div>
      )}

      <Modal
        open={formOpen}
        onClose={() => !saving && !quickCreateOpen && setFormOpen(false)}
        title={editing ? 'Editar despesa' : 'Nova despesa'}
        description="Preencha os dados da despesa. Valores são salvos exatamente em centavos."
      >
        <form onSubmit={handleSave} className="space-y-4" noValidate>
          {editing ? (
            editing.installmentGroupId ? (
              <p className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700">
                Editando apenas a parcela{' '}
                <strong className="font-mono">
                  {editing.installmentNumber}/{editing.installmentCount}
                </strong>
                . As demais parcelas do grupo não serão alteradas.
              </p>
            ) : editing.recurringExpenseId ? (
              <p className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700">
                Editando apenas este lançamento individual. Para alterar os próximos
                meses, edite o modelo na aba Recorrentes.
              </p>
            ) : null
          ) : (
            <div>
              <span className="block text-sm font-medium text-slate-800">
                Tipo de lançamento
              </span>
              <div
                role="tablist"
                aria-label="Tipo de lançamento"
                className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1"
              >
                {(
                  [
                    { value: 'single', label: 'Único' },
                    { value: 'installment', label: 'Parcelado' },
                    { value: 'recurring', label: 'Recorrente' },
                  ] as const
                ).map((option) => {
                  const active = entryType === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      disabled={saving}
                      onClick={() => {
                        setEntryType(option.value);
                        setFormError(null);
                      }}
                      className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="expense-description"
              className="block text-sm font-medium text-slate-800"
            >
              Descrição
            </label>
            <input
              id="expense-description"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                !editing && entryType === 'installment'
                  ? 'Ex.: Notebook, Compra no cartão'
                  : !editing && entryType === 'recurring'
                  ? 'Ex.: Aluguel, Internet fibra'
                  : 'Ex.: Supermercado da semana'
              }
              maxLength={140}
              disabled={saving}
              autoFocus
              className="mt-1.5 block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="expense-amount"
                className="block text-sm font-medium text-slate-800"
              >
                Valor (R$)
              </label>
              <input
                ref={amountInputRef}
                id="expense-amount"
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

            <DatePickerInput
              key={`${editing?.id ?? 'new-expense'}-${formSessionId}`}
              id="expense-date"
              label={
                !editing && entryType === 'recurring'
                  ? 'Data da primeira ocorrência'
                  : !editing && entryType === 'installment'
                  ? 'Data da primeira parcela'
                  : 'Data (DD/MM/AAAA)'
              }
              value={date}
              onChange={(iso) => {
                setDate(iso);
                setDateTextError(null);
              }}
              onTextValidityChange={setDateTextError}
              clearable={false}
              variant="form"
              popoverAlign="right"
              disabled={saving}
            />
          </div>

          {!editing && entryType === 'installment' ? (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="installment-count"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Número de parcelas
                  </label>
                  <input
                    id="installment-count"
                    type="number"
                    min={MIN_INSTALLMENT_COUNT}
                    max={MAX_INSTALLMENT_COUNT}
                    inputMode="numeric"
                    value={installmentCountInput}
                    onChange={(e) => setInstallmentCountInput(e.target.value)}
                    disabled={saving}
                    className="mt-1 block min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="installment-start"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Parcela inicial
                  </label>
                  <input
                    id="installment-start"
                    type="number"
                    min={1}
                    max={MAX_INSTALLMENT_COUNT}
                    inputMode="numeric"
                    value={startInstallmentInput}
                    onChange={(e) => setStartInstallmentInput(e.target.value)}
                    disabled={saving}
                    className="mt-1 block min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="installment-amount-mode"
                    className="block text-xs font-medium text-slate-700"
                  >
                    O valor informado é
                  </label>
                  <select
                    id="installment-amount-mode"
                    value={amountMode}
                    onChange={(e) =>
                      setAmountMode(e.target.value as InstallmentAmountMode)
                    }
                    disabled={saving}
                    className="mt-1 block min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
                  >
                    <option value="installment">da parcela</option>
                    <option value="total">total da compra</option>
                  </select>
                </div>
              </div>

              {(() => {
                const parsedCount = Number.parseInt(installmentCountInput, 10);
                const parsedStart = Number.parseInt(startInstallmentInput, 10);

                if (
                  amountCents === null ||
                  amountCents <= 0 ||
                  Number.isNaN(parsedCount) ||
                  Number.isNaN(parsedStart) ||
                  !isValidCivilDate(date)
                ) {
                  return (
                    <p className="text-xs text-slate-500">
                      Informe valor, data e quantidade para visualizar a prévia das
                      parcelas.
                    </p>
                  );
                }

                const split = buildInstallmentAmounts({
                  amountCents,
                  amountMode,
                  installmentCount: parsedCount,
                  startInstallment: parsedStart,
                });

                if (!split.ok) {
                  return <p className="text-xs text-amber-800">{split.error}</p>;
                }

                const previewDates = buildInstallmentDates(
                  date,
                  split.amounts.length,
                  currentCycle.cycleStartDay
                );
                return (
                  <div className="space-y-2 border-t border-slate-200 pt-2.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-800">
                        Prévia: {split.amounts.length}{' '}
                        {split.amounts.length === 1
                          ? 'parcela gerada'
                          : 'parcelas geradas'}{' '}
                        ({parsedStart}/{parsedCount}
                        {split.amounts.length > 1
                          ? ` a ${parsedCount}/${parsedCount}`
                          : ''}
                        )
                      </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        Total: {formatCentsToBRL(split.totalCents)}
                      </span>
                    </div>
                    <ul className="max-h-32 space-y-1 overflow-y-auto pr-1 text-xs text-slate-600">
                      {split.amounts.map((cents, index) => (
                        <li
                          key={`${parsedStart + index}-${previewDates[index]}`}
                          className="flex items-center justify-between font-mono tabular-nums"
                        >
                          <span>
                            {parsedStart + index}/{parsedCount} ·{' '}
                            {formatCivilDateBR(previewDates[index])}
                          </span>
                          <span className="font-medium text-slate-900">
                            {formatCentsToBRL(cents)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })()}
            </div>
          ) : null}

          {!editing && entryType === 'recurring' ? (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <DatePickerInput
                key={`expense-recurring-end-${formSessionId}`}
                id="expense-recurring-end-date"
                label="Data final (opcional)"
                value={recurringEndDate}
                minDate={isValidCivilDate(date) ? date : undefined}
                onChange={(iso) => {
                  setRecurringEndDate(iso);
                  setRecurringEndDateError(null);
                }}
                onTextValidityChange={setRecurringEndDateError}
                clearable={true}
                variant="form"
                disabled={saving}
              />
              <p className="text-xs leading-relaxed text-slate-700">
                Serão criadas as ocorrências desde a data inicial até o ciclo atual.
              </p>
            </div>
          ) : null}

          {editing || entryType === 'single' ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="expense-payment-status"
                  className="block text-sm font-medium text-slate-800"
                >
                  Situação
                </label>
                <select
                  id="expense-payment-status"
                  value={paymentStatus}
                  disabled={saving}
                  onChange={(e) => {
                    const nextStatus = e.target.value as PaymentStatus;
                    setPaymentStatus(nextStatus);
                    setPaidDateTextError(null);
                    if (nextStatus === 'paid') {
                      if (!paidDate) {
                        setPaidDate(getTodayCivilDate());
                      }
                    } else {
                      setPaidDate('');
                    }
                  }}
                  className="mt-1.5 block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
                >
                  {PAYMENT_STATUS_VALUES.map((status) => (
                    <option key={status} value={status}>
                      {PAYMENT_STATUS_LABELS[status]}
                    </option>
                  ))}
                </select>
              </div>

              {paymentStatus === 'paid' ? (
                <DatePickerInput
                  key={`expense-paid-date-${editing?.id ?? 'new'}-${formSessionId}`}
                  id="expense-paid-date"
                  label="Data do pagamento"
                  value={paidDate}
                  onChange={(iso) => {
                    setPaidDate(iso);
                    setPaidDateTextError(null);
                  }}
                  onTextValidityChange={setPaidDateTextError}
                  clearable={Boolean(editing && editing.paymentStatus === 'paid' && !editing.paidAt)}
                  variant="form"
                  popoverAlign="right"
                  disabled={saving}
                />
              ) : null}
            </div>
          ) : null}

          <ExpenseClassificationFields
            idPrefix="expense"
            categories={localCategories}
            people={localPeople}
            selectableAccounts={selectableAccounts}
            activeAccountsCount={activeAccounts.length}
            categoryId={categoryId}
            onCategoryChange={setCategoryId}
            personId={personId}
            onPersonChange={setPersonId}
            bankAccountId={bankAccountId}
            onBankAccountChange={setBankAccountId}
            onCategoryCreated={(created) =>
              setLocalCategories((prev) => mergeQuickCreatedOption(prev, created))
            }
            onPersonCreated={(created) =>
              setLocalPeople((prev) => mergeQuickCreatedOption(prev, created))
            }
            onBankAccountCreated={(created) =>
              setLocalBankAccounts((prev) => mergeQuickCreatedOption(prev, created))
            }
            disabled={saving}
            emptyAccountsHint="Nenhuma conta ativa cadastrada. Você pode registrar sem conta ou criar uma agora."
            onQuickCreateOpenChange={setQuickCreateOpen}
          />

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
                : entryType === 'installment'
                ? 'Registrar parcelas'
                : entryType === 'recurring'
                ? 'Criar recorrente'
                : 'Registrar despesa'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleting)}
        onClose={() => !deleteBusy && setDeleting(null)}
        title={deleting?.installmentGroupId ? 'Excluir parcela' : 'Excluir despesa'}
      >
        {deleting ? (
          <div className="space-y-4">
            {deleting.installmentGroupId ? (
              <>
                <p className="text-sm leading-relaxed text-slate-700">
                  A despesa{' '}
                  <strong>
                    {formatExpenseDescription(
                      deleting.description,
                      deleting.installmentNumber,
                      deleting.installmentCount
                    )}
                  </strong>{' '}
                  (<strong className="font-mono">{formatCentsToBRL(deleting.amountCents)}</strong>)
                  faz parte de um parcelamento. Escolha o que deseja excluir:
                </p>

                <fieldset className="space-y-2" disabled={deleteBusy}>
                  <legend className="sr-only">Escopo da exclusão do parcelamento</legend>
                  {(
                    [
                      {
                        value: 'single',
                        title: 'Só esta',
                        description: `Remove somente a parcela ${deleting.installmentNumber}/${deleting.installmentCount} (${formatCivilDateBR(
                          deleting.date
                        )}).`,
                      },
                      {
                        value: 'following',
                        title: 'Esta e as seguintes',
                        description: `Remove da parcela ${deleting.installmentNumber}/${deleting.installmentCount} até a parcela ${deleting.installmentCount}/${deleting.installmentCount}.`,
                      },
                      {
                        value: 'all',
                        title: 'Todas as parcelas do grupo',
                        description:
                          'Remove todas as parcelas deste parcelamento que ainda existem.',
                      },
                    ] as const
                  ).map((option) => (
                    <label
                      key={option.value}
                      className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors ${
                        deleteScope === option.value
                          ? 'border-slate-900 bg-slate-50'
                          : 'border-slate-200 bg-white hover:bg-slate-50/70'
                      }`}
                    >
                      <input
                        type="radio"
                        name="installment-delete-scope"
                        value={option.value}
                        checked={deleteScope === option.value}
                        onChange={() => setDeleteScope(option.value)}
                        className="mt-1 h-4 w-4 accent-slate-900"
                      />
                      <div>
                        <span className="block font-medium text-slate-900">
                          {option.title}
                        </span>
                        <span className="mt-0.5 block text-xs text-slate-600">
                          {option.description}
                        </span>
                      </div>
                    </label>
                  ))}
                </fieldset>
              </>
            ) : (
              <p className="text-sm leading-relaxed text-slate-700">
                Tem certeza que deseja excluir a despesa{' '}
                <strong>{deleting.description}</strong> no valor de{' '}
                <strong className="font-mono">
                  {formatCentsToBRL(deleting.amountCents)}
                </strong>
                ? Esta ação não pode ser desfeita.
              </p>
            )}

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
        open={Boolean(batchTargetStatus)}
        onClose={() => !batchBusy && setBatchTargetStatus(null)}
        title="Alterar situação em lote"
        size="sm"
      >
        {batchTargetStatus ? (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-slate-700">
              Confirmar a alteração de{' '}
              <strong className="font-mono tabular-nums">
                {selectedVisibleIds.length}
              </strong>{' '}
              {selectedVisibleIds.length === 1
                ? 'despesa selecionada'
                : 'despesas selecionadas'}{' '}
              para <strong>{PAYMENT_STATUS_LABELS[batchTargetStatus]}</strong>?
            </p>
            <p className="text-xs leading-relaxed text-slate-600">
              {batchTargetStatus === 'paid'
                ? `A data de pagamento será definida como hoje (${formatCivilDateBR(
                    getTodayCivilDate()
                  )}).`
                : 'Eventual data de pagamento preenchida nessas despesas será removida.'}
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setBatchTargetStatus(null)}
                disabled={batchBusy}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmBatchStatus}
                disabled={batchBusy}
                className="min-h-[40px] rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
              >
                {batchBusy ? 'Atualizando...' : 'Confirmar'}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
