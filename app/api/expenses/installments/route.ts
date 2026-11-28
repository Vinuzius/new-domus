import { NextResponse } from 'next/server';
import { apiErrorResponse, guardMutationApi } from '@/lib/api/http';
import { installmentExpenseFormSchema } from '@/lib/domain/schemas';
import { expenseService } from '@/lib/services/expenses';

export async function POST(req: Request) {
  const denied = await guardMutationApi(req);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Requisição inválida.' }, { status: 400 });
  }

  const parsed = installmentExpenseFormSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error:
          parsed.error.issues[0]?.message ?? 'Dados inválidos para parcelamento.',
      },
      { status: 400 }
    );
  }

  try {
    const created = await expenseService.createInstallments({
      description: parsed.data.description,
      amountCents: parsed.data.amount,
      amountMode: parsed.data.amountMode,
      installmentCount: parsed.data.installmentCount,
      startInstallment: parsed.data.startInstallment,
      firstDate: parsed.data.firstDate,
      categoryId: parsed.data.categoryId,
      personId: parsed.data.personId,
      bankAccountId: parsed.data.bankAccountId,
    });
    return NextResponse.json({ ok: true, data: created }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error, 'Não foi possível registrar o parcelamento.');
  }
}
