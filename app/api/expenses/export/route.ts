import { NextResponse } from 'next/server';
import { apiErrorResponse, guardReadApi } from '@/lib/api/http';
import { getTodayCivilDate } from '@/lib/domain/dates';
import { buildExpensesCsv, expenseService } from '@/lib/services/expenses';

export async function GET(req: Request) {
  const denied = await guardReadApi();
  if (denied) return denied;

  const { searchParams } = new URL(req.url);
  const rawFilters = {
    q: searchParams.get('q') ?? undefined,
    startDate: searchParams.get('inicio') ?? undefined,
    endDate: searchParams.get('fim') ?? undefined,
    categoryId: searchParams.get('categoria') ?? undefined,
    personId: searchParams.get('pessoa') ?? undefined,
    bankAccountId: searchParams.get('conta') ?? undefined,
    paymentStatus: searchParams.get('situacao') ?? undefined,
    sort: searchParams.get('ordenar') ?? undefined,
  };

  try {
    const result = await expenseService.listFiltered(rawFilters);
    const csv = buildExpensesCsv(result.items);
    const filename = `domus-despesas-${getTodayCivilDate()}.csv`;

    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return apiErrorResponse(error, 'Não foi possível exportar as despesas.');
  }
}
