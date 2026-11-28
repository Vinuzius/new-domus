'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Pencil, Plus, Trash2, Users } from 'lucide-react';
import { apiMutate } from '@/lib/api/client';
import { personSchema } from '@/lib/domain/schemas';
import { FeedbackBanner, type FeedbackState } from './feedback-banner';
import { Modal } from './modal';

export interface PersonItem {
  id: string;
  name: string;
  isDefault: boolean;
  expenseCount: number;
  recurringCount: number;
}

function formatPersonUsage(expenseCount: number, recurringCount: number): string {
  const parts: string[] = [];
  if (expenseCount > 0) {
    parts.push(`${expenseCount} ${expenseCount === 1 ? 'despesa' : 'despesas'}`);
  }
  if (recurringCount > 0) {
    parts.push(
      `${recurringCount} ${recurringCount === 1 ? 'recorrente' : 'recorrentes'}`
    );
  }
  return parts.length > 0 ? parts.join(' · ') : 'Sem vínculos';
}

interface PeopleClientProps {
  initialPeople: PersonItem[];
}

export function PeopleClient({ initialPeople }: PeopleClientProps) {
  const router = useRouter();
  const [prevInitialPeople, setPrevInitialPeople] = useState(initialPeople);
  const [optimisticPeople, setOptimisticPeople] = useState<PersonItem[] | null>(null);
  const [updatingDefaultId, setUpdatingDefaultId] = useState<string | null>(null);

  if (prevInitialPeople !== initialPeople) {
    setPrevInitialPeople(initialPeople);
    setOptimisticPeople(null);
  }

  const people = optimisticPeople ?? initialPeople;

  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PersonItem | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleting, setDeleting] = useState<PersonItem | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  function openCreate() {
    setEditing(null);
    setNameInput('');
    setFormError(null);
    setFormOpen(true);
  }

  function openEdit(item: PersonItem) {
    setEditing(item);
    setNameInput(item.name);
    setFormError(null);
    setFormOpen(true);
  }

  async function handleToggleDefault(person: PersonItem, nextIsDefault: boolean) {
    if (updatingDefaultId !== null) return;

    const previousSnapshot = people;
    setUpdatingDefaultId(person.id);
    setFeedback(null);

    setOptimisticPeople(
      people.map((item) => {
        if (nextIsDefault) {
          return { ...item, isDefault: item.id === person.id };
        }
        return item.id === person.id ? { ...item, isDefault: false } : item;
      })
    );

    const result = await apiMutate<PersonItem>(
      `/api/people/${person.id}/default`,
      'PATCH',
      { isDefault: nextIsDefault }
    );

    setUpdatingDefaultId(null);

    if (!result.ok) {
      if (result.unauthorized) {
        router.replace('/login');
        return;
      }
      setOptimisticPeople(previousSnapshot);
      setFeedback({ type: 'error', message: result.error });
      return;
    }

    setFeedback({
      type: 'success',
      message: nextIsDefault
        ? `"${person.name}" definido como responsável padrão para novas despesas.`
        : `"${person.name}" removido como responsável padrão.`,
    });
    router.refresh();
  }

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const parsed = personSchema.safeParse({ name: nameInput });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Nome inválido.');
      return;
    }

    setSaving(true);
    const result = editing
      ? await apiMutate(`/api/people/${editing.id}`, 'PATCH', parsed.data)
      : await apiMutate('/api/people', 'POST', parsed.data);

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
        ? 'Responsável atualizado com sucesso.'
        : 'Responsável cadastrado com sucesso.',
    });
    router.refresh();
  }

  async function handleConfirmDelete() {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    const result = await apiMutate(`/api/people/${deleting.id}`, 'DELETE');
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
    setFeedback({ type: 'success', message: 'Responsável excluído com sucesso.' });
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Pessoas e responsáveis
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Identifique quem realizou cada despesa da casa e marque opcionalmente um
            responsável padrão para novos lançamentos.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
        >
          <Plus className="h-4 w-4" />
          <span>Novo responsável</span>
        </button>
      </div>

      <FeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      {people.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700">
            <Users className="h-5 w-5" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-slate-900">
            Nenhum responsável cadastrado
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            Cadastre pelo menos uma pessoa responsável antes de registrar despesas.
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="mt-5 inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" />
            <span>Cadastrar primeiro responsável</span>
          </button>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-600">
                <th className="px-5 py-3">Responsável padrão</th>
                <th className="px-5 py-3">Vínculos</th>
                <th className="px-5 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {people.map((person) => {
                const isRowUpdating = updatingDefaultId === person.id;
                const checkboxDisabled = updatingDefaultId !== null;
                const checkboxId = `default-person-${person.id}`;

                return (
                  <tr key={person.id} className="transition-colors hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <input
                          id={checkboxId}
                          type="checkbox"
                          checked={person.isDefault}
                          disabled={checkboxDisabled}
                          aria-busy={isRowUpdating}
                          aria-label={`Definir ${person.name} como responsável padrão`}
                          onChange={(e) =>
                            handleToggleDefault(person, e.target.checked)
                          }
                          className="h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 accent-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-wait disabled:opacity-50"
                        />
                        <label
                          htmlFor={checkboxId}
                          className={`font-medium text-slate-900 select-none ${
                            checkboxDisabled ? 'cursor-wait' : 'cursor-pointer'
                          }`}
                        >
                          {person.name}
                        </label>
                        {person.isDefault ? (
                          <span className="text-xs font-normal text-slate-500 whitespace-nowrap">
                            · Padrão
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-slate-600 tabular-nums">
                      {formatPersonUsage(person.expenseCount, person.recurringCount)}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => openEdit(person)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>Editar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleting(person)}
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
      )}

      <Modal
        open={formOpen}
        onClose={() => !saving && setFormOpen(false)}
        title={editing ? 'Editar responsável' : 'Novo responsável'}
        description="Informe o nome da pessoa que aparecerá nos lançamentos."
      >
        <form onSubmit={handleSave} className="space-y-4" noValidate>
          <div>
            <label
              htmlFor="person-name"
              className="block text-sm font-medium text-slate-800"
            >
              Nome do responsável
            </label>
            <input
              id="person-name"
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Ex.: Ana Paula"
              maxLength={60}
              disabled={saving}
              autoFocus
              className="mt-1.5 block min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
            />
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
              {saving ? 'Salvando...' : editing ? 'Salvar alterações' : 'Cadastrar'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleting)}
        onClose={() => !deleteBusy && setDeleting(null)}
        title="Excluir responsável"
      >
        {deleting ? (
          <div className="space-y-4">
            {deleting.expenseCount + deleting.recurringCount > 0 ? (
              <p className="text-sm leading-relaxed text-slate-700">
                <strong>{deleting.name}</strong> possui{' '}
                <strong>
                  {formatPersonUsage(deleting.expenseCount, deleting.recurringCount)}
                </strong>{' '}
                vinculados. Altere o responsável ou exclua esses vínculos antes de
                continuar.
              </p>
            ) : (
              <p className="text-sm leading-relaxed text-slate-700">
                Tem certeza que deseja excluir <strong>{deleting.name}</strong>? Esta ação
                não pode ser desfeita.
              </p>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDeleting(null)}
                disabled={deleteBusy}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                {deleting.expenseCount + deleting.recurringCount > 0
                  ? 'Entendi'
                  : 'Cancelar'}
              </button>
              {deleting.expenseCount + deleting.recurringCount === 0 ? (
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  disabled={deleteBusy}
                  className="min-h-[40px] rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700 disabled:opacity-60"
                >
                  {deleteBusy ? 'Excluindo...' : 'Confirmar exclusão'}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
