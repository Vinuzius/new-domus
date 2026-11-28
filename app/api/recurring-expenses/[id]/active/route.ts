import { NextResponse } from 'next/server';
import { apiErrorResponse, guardMutationApi } from '@/lib/api/http';
import { recurringExpenseActiveSchema } from '@/lib/domain/schemas';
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

  const parsed = recurringExpenseActiveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message ?? 'Dados inválidos.',
      },
      { status: 400 }
    );
  }

  try {
    const updated = await recurringExpenseService.setActive(id, parsed.data);
    return NextResponse.json({ ok: true, data: updated });
  } catch (error) {
    return apiErrorResponse(
      error,
      'Não foi possível atualizar o status da despesa recorrente.'
    );
  }
}
