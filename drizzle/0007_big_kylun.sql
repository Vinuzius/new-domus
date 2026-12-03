ALTER TABLE "expenses" ADD COLUMN "payment_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "paid_at" date;--> statement-breakpoint
UPDATE "expenses" SET "payment_status" = 'paid';--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_payment_status_check" CHECK ("expenses"."payment_status" IN ('paid', 'pending', 'overdue'));--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_paid_at_check" CHECK ("expenses"."paid_at" IS NULL OR "expenses"."payment_status" = 'paid');