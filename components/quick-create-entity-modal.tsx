'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiMutate } from '@/lib/api/client';
import {
  bankAccountFormSchema,
  categorySchema,
  personSchema,
} from '@/lib/domain/schemas';
import { Modal } from './modal';

export interface SelectOptionItem {
  id: string;
  name: string;
  archived?: boolean;
  isDefault?: boolean;
}

export type QuickCreateEntityKind = 'category' | 'person' | 'bankAccount';

export const QUICK_CREATE_OPTION_VALUE = '__domus_quick_create__';

export function mergeQuickCreatedOption<T extends SelectOptionItem>(
  items: readonly T[],
  created: T
): T[] {
  const withoutDuplicate = items.filter((item) => item.id !== created.id);
  return [...withoutDuplicate, created].sort((a, b) => {
    const aArchived = Boolean(a.archived);
    const bArchived = Boolean(b.archived);
    if (aArchived !== bArchived) {
      return aArchived ? 1 : -1;
    }
    return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
  });
}

const MODAL_COPY: Record<
  QuickCreateEntityKind,
  {
    title: string;
    description: string;
    nameLabel: string;
    namePlaceholder: string;
    maxLength: number;
  }
> = {
  category: {
    title: 'Nova categoria',
    description: 'Crie uma categoria sem sair do lançamento atual.',
    nameLabel: 'Nome da categoria',
    namePlaceholder: 'Ex.: Alimentação',
    maxLength: 60,
  },
  person: {
    title: 'Novo responsável',
    description: 'Cadastre um responsável sem sair do lançamento atual.',
    nameLabel: 'Nome do responsável',
    namePlaceholder: 'Ex.: Ana Paula',
    maxLength: 60,
  },
  bankAccount: {
    title: 'Nova conta bancária',
    description: 'Cadastre uma conta sem sair do lançamento atual.',
    nameLabel: 'Nome da conta',
    namePlaceholder: 'Ex.: Conta Principal',
    maxLength: 80,
  },
};

interface ExpenseClassificationFieldsProps {
  idPrefix: string;
  categories: SelectOptionItem[];
  people: SelectOptionItem[];
  selectableAccounts: SelectOptionItem[];
  activeAccountsCount: number;
  categoryId: string;
  onCategoryChange: (id: string) => void;
  personId: string;
  onPersonChange: (id: string) => void;
  bankAccountId: string;
  onBankAccountChange: (id: string) => void;
  onCategoryCreated: (item: SelectOptionItem) => void;
  onPersonCreated: (item: SelectOptionItem) => void;
  onBankAccountCreated: (item: SelectOptionItem) => void;
  disabled?: boolean;
  emptyAccountsHint: string;
  onQuickCreateOpenChange?: (open: boolean) => void;
}

export function ExpenseClassificationFields({
  idPrefix,
  categories,
  people,
  selectableAccounts,
  activeAccountsCount,
  categoryId,
  onCategoryChange,
  personId,
  onPersonChange,
  bankAccountId,
  onBankAccountChange,
  onCategoryCreated,
  onPersonCreated,
  onBankAccountCreated,
  disabled = false,
  emptyAccountsHint,
  onQuickCreateOpenChange,
}: ExpenseClassificationFieldsProps) {
  const router = useRouter();
  const categorySelectRef = useRef<HTMLSelectElement | null>(null);
  const personSelectRef = useRef<HTMLSelectElement | null>(null);
  const accountSelectRef = useRef<HTMLSelectElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const lastTriggerRef = useRef<HTMLSelectElement | null>(null);
  const wasOpenRef = useRef(false);

  const [activeKind, setActiveKind] = useState<QuickCreateEntityKind | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [institutionInput, setInstitutionInput] = useState('');
  const [balanceInput, setBalanceInput] = useState('0,00');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const modalOpen = activeKind !== null;

  useEffect(() => {
    onQuickCreateOpenChange?.(modalOpen);
  }, [modalOpen, onQuickCreateOpenChange]);

  useEffect(() => {
    if (modalOpen) {
      wasOpenRef.current = true;
      const frame = requestAnimationFrame(() => {
        nameInputRef.current?.focus();
      });
      return () => cancelAnimationFrame(frame);
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const trigger = lastTriggerRef.current;
      const frame = requestAnimationFrame(() => {
        trigger?.focus();
      });
      return () => cancelAnimationFrame(frame);
    }

    return undefined;
  }, [modalOpen]);

  function openQuickCreate(
    kind: QuickCreateEntityKind,
    trigger: HTMLSelectElement | null
  ) {
    lastTriggerRef.current = trigger;
    setNameInput('');
    setInstitutionInput('');
    setBalanceInput('0,00');
    setFormError(null);
    setActiveKind(kind);
  }

  function closeQuickCreate() {
    if (saving) return;
    setActiveKind(null);
    setFormError(null);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();

    if (!activeKind || saving) return;
    setFormError(null);

    if (activeKind === 'category') {
      const parsed = categorySchema.safeParse({ name: nameInput });
      if (!parsed.success) {
        setFormError(parsed.error.issues[0]?.message ?? 'Nome inválido.');
        return;
      }

      setSaving(true);
      const result = await apiMutate<{ id: string; name: string }>(
        '/api/categories',
        'POST',
        parsed.data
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

      if (!result.data) {
        setFormError('Não foi possível criar a categoria.');
        return;
      }

      const created: SelectOptionItem = {
        id: result.data.id,
        name: result.data.name,
      };
      onCategoryCreated(created);
      onCategoryChange(created.id);
      setActiveKind(null);
      router.refresh();
      return;
    }

    if (activeKind === 'person') {
      const parsed = personSchema.safeParse({ name: nameInput });
      if (!parsed.success) {
        setFormError(parsed.error.issues[0]?.message ?? 'Nome inválido.');
        return;
      }

      setSaving(true);
      const result = await apiMutate<{ id: string; name: string }>(
        '/api/people',
        'POST',
        parsed.data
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

      if (!result.data) {
        setFormError('Não foi possível cadastrar o responsável.');
        return;
      }

      const created: SelectOptionItem = {
        id: result.data.id,
        name: result.data.name,
        isDefault: false,
      };
      onPersonCreated(created);
      onPersonChange(created.id);
      setActiveKind(null);
      router.refresh();
      return;
    }

    const parsed = bankAccountFormSchema.safeParse({
      name: nameInput,
      institution: institutionInput,
      initialBalance: balanceInput,
    });

    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Dados inválidos para conta.');
      return;
    }

    setSaving(true);
    const result = await apiMutate<{ id: string; name: string }>(
      '/api/bank-accounts',
      'POST',
      {
        name: nameInput.trim(),
        institution: institutionInput.trim(),
        initialBalance: balanceInput.trim(),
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

    if (!result.data) {
      setFormError('Não foi possível cadastrar a conta bancária.');
      return;
    }

    const created: SelectOptionItem = {
      id: result.data.id,
      name: result.data.name,
      archived: false,
      isDefault: false,
    };
    onBankAccountCreated(created);
    onBankAccountChange(created.id);
    setActiveKind(null);
    router.refresh();
  }

  const copy = activeKind ? MODAL_COPY[activeKind] : null;

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor={`${idPrefix}-category`}
            className="block text-sm font-medium text-slate-800"
          >
            Categoria
          </label>
          <select
            ref={categorySelectRef}
            id={`${idPrefix}-category`}
            value={categoryId}
            onChange={(e) => {
              if (e.target.value === QUICK_CREATE_OPTION_VALUE) {
                openQuickCreate('category', categorySelectRef.current);
                return;
              }
              onCategoryChange(e.target.value);
            }}
            disabled={disabled}
            className="mt-1.5 block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
          >
            {categories.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
            <option value={QUICK_CREATE_OPTION_VALUE}>+ Nova categoria…</option>
          </select>
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-person`}
            className="block text-sm font-medium text-slate-800"
          >
            Responsável
          </label>
          <select
            ref={personSelectRef}
            id={`${idPrefix}-person`}
            value={personId}
            onChange={(e) => {
              if (e.target.value === QUICK_CREATE_OPTION_VALUE) {
                openQuickCreate('person', personSelectRef.current);
                return;
              }
              onPersonChange(e.target.value);
            }}
            disabled={disabled}
            className="mt-1.5 block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
          >
            {people.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
            <option value={QUICK_CREATE_OPTION_VALUE}>+ Novo responsável…</option>
          </select>
        </div>
      </div>

      <div>
        <label
          htmlFor={`${idPrefix}-account`}
          className="block text-sm font-medium text-slate-800"
        >
          Conta bancária <span className="font-normal text-slate-500">(opcional)</span>
        </label>
        <select
          ref={accountSelectRef}
          id={`${idPrefix}-account`}
          value={bankAccountId}
          onChange={(e) => {
            if (e.target.value === QUICK_CREATE_OPTION_VALUE) {
              openQuickCreate('bankAccount', accountSelectRef.current);
              return;
            }
            onBankAccountChange(e.target.value);
          }}
          disabled={disabled}
          className="mt-1.5 block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
        >
          <option value="">Sem conta vinculada</option>
          {selectableAccounts.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
              {item.archived ? ' (arquivada)' : ''}
            </option>
          ))}
          <option value={QUICK_CREATE_OPTION_VALUE}>+ Nova conta…</option>
        </select>
        {activeAccountsCount === 0 && selectableAccounts.length === 0 ? (
          <p className="mt-1 text-xs text-slate-500">{emptyAccountsHint}</p>
        ) : null}
      </div>

      <Modal
        open={modalOpen}
        onClose={closeQuickCreate}
        title={copy?.title ?? ''}
        description={copy?.description}
        size="sm"
        stacked
      >
        {copy ? (
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div>
              <label
                htmlFor={`${idPrefix}-quick-create-name`}
                className="block text-sm font-medium text-slate-800"
              >
                {copy.nameLabel}
              </label>
              <input
                ref={nameInputRef}
                id={`${idPrefix}-quick-create-name`}
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder={copy.namePlaceholder}
                maxLength={copy.maxLength}
                disabled={saving}
                autoFocus
                className="mt-1.5 block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
              />
            </div>

            {activeKind === 'bankAccount' ? (
              <>
                <div>
                  <label
                    htmlFor={`${idPrefix}-quick-create-institution`}
                    className="block text-sm font-medium text-slate-800"
                  >
                    Instituição{' '}
                    <span className="font-normal text-slate-500">(opcional)</span>
                  </label>
                  <input
                    id={`${idPrefix}-quick-create-institution`}
                    type="text"
                    value={institutionInput}
                    onChange={(e) => setInstitutionInput(e.target.value)}
                    placeholder="Ex.: Banco do Brasil, Nubank"
                    maxLength={80}
                    disabled={saving}
                    className="mt-1.5 block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label
                    htmlFor={`${idPrefix}-quick-create-balance`}
                    className="block text-sm font-medium text-slate-800"
                  >
                    Saldo inicial informativo (R$)
                  </label>
                  <input
                    id={`${idPrefix}-quick-create-balance`}
                    type="text"
                    inputMode="decimal"
                    value={balanceInput}
                    onChange={(e) => setBalanceInput(e.target.value)}
                    placeholder="0,00"
                    disabled={saving}
                    className="mt-1.5 block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
                  />
                </div>
              </>
            ) : null}

            {formError ? (
              <p role="alert" className="text-sm text-red-700">
                {formError}
              </p>
            ) : null}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={closeQuickCreate}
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
                {saving ? 'Criando...' : 'Criar'}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </>
  );
}
