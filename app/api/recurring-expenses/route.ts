import { NextResponse } from 'next/server';
import { apiErrorResponse, guardMutationApi, guardReadApi } from '@/lib/api/http';
import { getCurrentCycleEndDate } from '@/lib/domain/dates';
import { recurringExpenseFormSchema } from '@/lib/domain/schemas';
import {
  ensureRecurringExpenses,
  recurringExpenseService,
} from '@/lib/services/recurring-expenses';
import { settingsService } from '@/lib/services/settings';

export async function GET() {
  const denied = await guardReadApi();
  if (denied) return denied;

  try {
    const settings = await settingsService.getFinancialSettings();
    await ensureRecurringExpenses(getCurrentCycleEndDate(settings.cycleStartDay));
    const items = await recurringExpenseService.list();
    return NextResponse.json({ ok: true, data: items });
  } catch (error) {
    return apiErrorResponse(error, 'Não foi possível carregar as despesas recorrentes.');
  }
}

export async function POST(req: Request) {
  const denied = await guardMutationApi(req);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Requisição inválida.' }, { status: 400 });
  }

  const parsed = recurringExpenseFormSchema.safeParse(body);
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
    const result = await recurringExpenseService.create({
      description: parsed.data.description,
      amountCents: parsed.data.amount,
      startDate: parsed.data.startDate,
      endDate: parsed.data.endDate,
      categoryId: parsed.data.categoryId,
      personId: parsed.data.personId,
      bankAccountId: parsed.data.bankAccountId,
    });
    return NextResponse.json({ ok: true, data: result }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error, 'Não foi possível criar a despesa recorrente.');
  }
}
