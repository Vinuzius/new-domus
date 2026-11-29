CREATE TABLE "deleted_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"delete_scope" text,
	"payload" jsonb NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deleted_records_entity_type_check" CHECK ("deleted_records"."entity_type" IN ('expense', 'recurring_expense')),
	CONSTRAINT "deleted_records_delete_scope_check" CHECK ("deleted_records"."delete_scope" IS NULL OR "deleted_records"."delete_scope" IN ('single', 'following', 'all'))
);
--> statement-breakpoint
CREATE INDEX "deleted_records_batch_id_idx" ON "deleted_records" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "deleted_records_entity_type_deleted_at_idx" ON "deleted_records" USING btree ("entity_type","deleted_at");