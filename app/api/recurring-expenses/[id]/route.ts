import { NextResponse } from 'next/server';
import { apiErrorResponse, guardMutationApi } from '@/lib/api/http';
import { recurringExpenseUpdateFormSchema } from '@/lib/domain/schemas';
import { recurringExpenseService } from '@/lib/services/recurring-expenses';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await guardMutationApi(req);
  if (denied) return denied;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Requisição inválida.' }, { status: 400 });
  }

  const parsed = recurringExpenseUpdateFormSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error:
          parsed.error.issues[0]?.message ??
          'Dados inválidos para despesa recorrente.',
      },
      { status: 400 }
    );
  }

  try {
    const updated = await recurringExpenseService.update(id, {
      description: parsed.data.description,
      amountCents: parsed.data.amount,
      dayOfMonth: parsed.data.dayOfMonth,
      endDate: parsed.data.endDate,
      categoryId: parsed.data.categoryId,
      personId: parsed.data.personId,
      bankAccountId: parsed.data.bankAccountId,
    });
    return NextResponse.json({ ok: true, data: updated });
  } catch (error) {
    return apiErrorResponse(error, 'Não foi possível atualizar a despesa recorrente.');
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = await guardMutationApi(req);
  if (denied) return denied;

  const { id } = await context.params;
  try {
    await recurringExpenseService.remove(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error, 'Não foi possível excluir a despesa recorrente.');
  }
}
