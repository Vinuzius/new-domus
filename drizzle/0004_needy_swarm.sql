CREATE TABLE "recurring_expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"description" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"category_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"bank_account_id" uuid,
	"day_of_month" integer NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"active" boolean DEFAULT true NOT NULL,
	"last_generated_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recurring_expenses_amount_positive_check" CHECK ("recurring_expenses"."amount_cents" > 0),
	CONSTRAINT "recurring_expenses_day_of_month_check" CHECK ("recurring_expenses"."day_of_month" >= 1 AND "recurring_expenses"."day_of_month" <= 31),
	CONSTRAINT "recurring_expenses_end_date_check" CHECK ("recurring_expenses"."end_date" IS NULL OR "recurring_expenses"."end_date" >= "recurring_expenses"."start_date")
);
--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "installment_group_id" uuid;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "installment_number" integer;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "installment_count" integer;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "recurring_expense_id" uuid;--> statement-breakpoint
ALTER TABLE "recurring_expenses" ADD CONSTRAINT "recurring_expenses_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "recurring_expenses" ADD CONSTRAINT "recurring_expenses_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "recurring_expenses" ADD CONSTRAINT "recurring_expenses_bank_account_id_bank_accounts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "recurring_expenses_category_id_idx" ON "recurring_expenses" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "recurring_expenses_person_id_idx" ON "recurring_expenses" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "recurring_expenses_bank_account_id_idx" ON "recurring_expenses" USING btree ("bank_account_id");--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_recurring_expense_id_recurring_expenses_id_fk" FOREIGN KEY ("recurring_expense_id") REFERENCES "public"."recurring_expenses"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "expenses_installment_group_id_idx" ON "expenses" USING btree ("installment_group_id");--> statement-breakpoint
CREATE INDEX "expenses_recurring_expense_id_idx" ON "expenses" USING btree ("recurring_expense_id");--> statement-breakpoint
CREATE UNIQUE INDEX "expenses_recurring_unique_date_idx" ON "expenses" USING btree ("recurring_expense_id","date") WHERE "expenses"."recurring_expense_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_installments_check" CHECK (("expenses"."installment_group_id" IS NULL AND "expenses"."installment_number" IS NULL AND "expenses"."installment_count" IS NULL) OR ("expenses"."installment_group_id" IS NOT NULL AND "expenses"."installment_number" IS NOT NULL AND "expenses"."installment_count" IS NOT NULL AND "expenses"."installment_count" >= 2 AND "expenses"."installment_count" <= 60 AND "expenses"."installment_number" >= 1 AND "expenses"."installment_number" <= "expenses"."installment_count"));