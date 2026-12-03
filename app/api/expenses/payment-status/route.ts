import { NextResponse } from 'next/server';
import { apiErrorResponse, guardMutationApi } from '@/lib/api/http';
import { batchExpensePaymentStatusSchema } from '@/lib/domain/payment-status';
import { expenseService } from '@/lib/services/expenses';

export async function PATCH(req: Request) {
  const denied = await guardMutationApi(req);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Requisição inválida.' },
      { status: 400 }
    );
  }

  const parsed = batchExpensePaymentStatusSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error:
          parsed.error.issues[0]?.message ??
          'Dados inválidos para atualizar a situação das despesas.',
      },
      { status: 400 }
    );
  }

  try {
    const result = await expenseService.updatePaymentStatusBatch(parsed.data);
    return NextResponse.json({ ok: true, data: result });
  } catch (error) {
    return apiErrorResponse(
      error,
      'Não foi possível atualizar a situação das despesas.'
    );
  }
}
