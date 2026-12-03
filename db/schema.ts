import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const categories = pgTable('categories', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}).enableRLS();

export const people = pgTable(
  'people',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('people_single_default_idx')
      .on(table.isDefault)
      .where(sql`${table.isDefault} = true`),
  ]
).enableRLS();

export const bankAccounts = pgTable(
  'bank_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    institution: text('institution'),
    initialBalanceCents: integer('initial_balance_cents').notNull().default(0),
    archived: boolean('archived').notNull().default(false),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('bank_accounts_single_default_idx')
      .on(table.isDefault)
      .where(sql`${table.isDefault} = true`),
  ]
).enableRLS();

export const recurringExpenses = pgTable(
  'recurring_expenses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    description: text('description').notNull(),
    amountCents: integer('amount_cents').notNull(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
    personId: uuid('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
    bankAccountId: uuid('bank_account_id').references(() => bankAccounts.id, {
      onDelete: 'restrict',
      onUpdate: 'cascade',
    }),
    dayOfMonth: integer('day_of_month').notNull(),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    endDate: date('end_date', { mode: 'string' }),
    active: boolean('active').notNull().default(true),
    lastGeneratedDate: date('last_generated_date', { mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('recurring_expenses_category_id_idx').on(table.categoryId),
    index('recurring_expenses_person_id_idx').on(table.personId),
    index('recurring_expenses_bank_account_id_idx').on(table.bankAccountId),
    check(
      'recurring_expenses_amount_positive_check',
      sql`${table.amountCents} > 0`
    ),
    check(
      'recurring_expenses_day_of_month_check',
      sql`${table.dayOfMonth} >= 1 AND ${table.dayOfMonth} <= 31`
    ),
    check(
      'recurring_expenses_end_date_check',
      sql`${table.endDate} IS NULL OR ${table.endDate} >= ${table.startDate}`
    ),
  ]
).enableRLS();

export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    description: text('description').notNull(),
    amountCents: integer('amount_cents').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
    personId: uuid('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
    bankAccountId: uuid('bank_account_id').references(() => bankAccounts.id, {
      onDelete: 'restrict',
      onUpdate: 'cascade',
    }),
    installmentGroupId: uuid('installment_group_id'),
    installmentNumber: integer('installment_number'),
    installmentCount: integer('installment_count'),
    recurringExpenseId: uuid('recurring_expense_id').references(() => recurringExpenses.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
    paymentStatus: text('payment_status').notNull().default('pending'),
    paidAt: date('paid_at', { mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('expenses_date_idx').on(table.date),
    index('expenses_category_id_idx').on(table.categoryId),
    index('expenses_person_id_idx').on(table.personId),
    index('expenses_bank_account_id_idx').on(table.bankAccountId),
    index('expenses_installment_group_id_idx').on(table.installmentGroupId),
    index('expenses_recurring_expense_id_idx').on(table.recurringExpenseId),
    uniqueIndex('expenses_recurring_unique_date_idx')
      .on(table.recurringExpenseId, table.date)
      .where(sql`${table.recurringExpenseId} IS NOT NULL`),
    check(
      'expenses_installments_check',
      sql`(${table.installmentGroupId} IS NULL AND ${table.installmentNumber} IS NULL AND ${table.installmentCount} IS NULL) OR (${table.installmentGroupId} IS NOT NULL AND ${table.installmentNumber} IS NOT NULL AND ${table.installmentCount} IS NOT NULL AND ${table.installmentCount} >= 2 AND ${table.installmentCount} <= 60 AND ${table.installmentNumber} >= 1 AND ${table.installmentNumber} <= ${table.installmentCount})`
    ),
    check(
      'expenses_payment_status_check',
      sql`${table.paymentStatus} IN ('paid', 'pending', 'overdue')`
    ),
    check(
      'expenses_paid_at_check',
      sql`${table.paidAt} IS NULL OR ${table.paymentStatus} = 'paid'`
    ),
  ]
).enableRLS();

export const categoriesRelations = relations(categories, ({ many }) => ({
  expenses: many(expenses),
  recurringExpenses: many(recurringExpenses),
}));

export const peopleRelations = relations(people, ({ many }) => ({
  expenses: many(expenses),
  recurringExpenses: many(recurringExpenses),
}));

export const bankAccountsRelations = relations(bankAccounts, ({ many }) => ({
  expenses: many(expenses),
  recurringExpenses: many(recurringExpenses),
}));

export const recurringExpensesRelations = relations(recurringExpenses, ({ one, many }) => ({
  category: one(categories, {
    fields: [recurringExpenses.categoryId],
    references: [categories.id],
  }),
  person: one(people, {
    fields: [recurringExpenses.personId],
    references: [people.id],
  }),
  bankAccount: one(bankAccounts, {
    fields: [recurringExpenses.bankAccountId],
    references: [bankAccounts.id],
  }),
  expenses: many(expenses),
}));

export const expensesRelations = relations(expenses, ({ one }) => ({
  category: one(categories, {
    fields: [expenses.categoryId],
    references: [categories.id],
  }),
  person: one(people, {
    fields: [expenses.personId],
    references: [people.id],
  }),
  bankAccount: one(bankAccounts, {
    fields: [expenses.bankAccountId],
    references: [bankAccounts.id],
  }),
  recurringExpense: one(recurringExpenses, {
    fields: [expenses.recurringExpenseId],
    references: [recurringExpenses.id],
  }),
}));

export const financialSettings = pgTable(
  'financial_settings',
  {
    id: integer('id').primaryKey().default(1),
    cycleStartDay: integer('cycle_start_day').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('financial_settings_singleton_id_check', sql`${table.id} = 1`),
    check(
      'financial_settings_cycle_start_day_check',
      sql`${table.cycleStartDay} >= 1 AND ${table.cycleStartDay} <= 28`
    ),
  ]
).enableRLS();

export const deletedRecords = pgTable(
  'deleted_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    batchId: uuid('batch_id').notNull(),
    deleteScope: text('delete_scope'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('deleted_records_batch_id_idx').on(table.batchId),
    index('deleted_records_entity_type_deleted_at_idx').on(
      table.entityType,
      table.deletedAt
    ),
    check(
      'deleted_records_entity_type_check',
      sql`${table.entityType} IN ('expense', 'recurring_expense')`
    ),
    check(
      'deleted_records_delete_scope_check',
      sql`${table.deleteScope} IS NULL OR ${table.deleteScope} IN ('single', 'following', 'all')`
    ),
  ]
).enableRLS();

export type CategoryRow = typeof categories.$inferSelect;
export type PersonRow = typeof people.$inferSelect;
export type BankAccountRow = typeof bankAccounts.$inferSelect;
export type RecurringExpenseRow = typeof recurringExpenses.$inferSelect;
export type ExpenseRow = typeof expenses.$inferSelect;
export type FinancialSettingsRow = typeof financialSettings.$inferSelect;
export type DeletedRecordRow = typeof deletedRecords.$inferSelect;
export type NewDeletedRecordRow = typeof deletedRecords.$inferInsert;
