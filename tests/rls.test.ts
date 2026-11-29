import { is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as schema from '@/db/schema';

describe('Segurança do banco (RLS)', () => {
  it('mantém RLS ativado em todas as tabelas exportadas pelo schema', () => {
    const schemaExports: Record<string, unknown> = schema;
    const tables = Object.entries(schemaExports).flatMap(([exportName, value]) =>
      is(value, PgTable)
        ? [{ exportName, config: getTableConfig(value) }]
        : []
    );

    expect(tables.length).toBeGreaterThan(0);

    const tablesWithoutRls = tables
      .filter(({ config }) => !config.enableRLS)
      .map(({ exportName, config }) => `${exportName} (${config.name})`);

    expect(tablesWithoutRls).toEqual([]);
  });
});
