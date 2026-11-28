import { NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { getDb } from '@/db';
import { guardReadApi } from '@/lib/api/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms)
    ),
  ]);
}

async function timed(label: string, fn: () => Promise<unknown>) {
  const start = performance.now();
  try {
    await withTimeout(fn(), 6000);
    return { label, ok: true, ms: Math.round(performance.now() - start) };
  } catch (error) {
    return {
      label,
      ok: false,
      ms: Math.round(performance.now() - start),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function GET() {
  const denied = await guardReadApi();
  if (denied) return denied;

  const db = getDb();
  const results = [
    await timed('cached client: select 1 (first)', () => db.execute(sql`select 1`)),
    await timed('cached client: select 1 (second)', () => db.execute(sql`select 1`)),
    await timed('cached client: count expenses', () =>
      db.execute(sql`select count(*) from expenses`)
    ),
    await timed('fresh client: connect + select 1', async () => {
      const fresh = postgres(process.env.DATABASE_URL ?? '', {
        prepare: false,
        max: 1,
        ssl: 'require',
        connect_timeout: 6,
      });
      try {
        await fresh`select 1`;
      } finally {
        await fresh.end({ timeout: 1 });
      }
    }),
  ];

  return NextResponse.json({
    ok: true,
    region: process.env.VERCEL_REGION ?? null,
    instanceUptimeSeconds: Math.round(process.uptime()),
    results,
  });
}