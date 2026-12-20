CREATE TABLE "fx_voucher_file" (
	"id" text PRIMARY KEY NOT NULL,
	"voucher_id" text NOT NULL,
	"fortnox_file_id" text NOT NULL,
	"origin" text NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"storage_key" text NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "fx_voucher_file_key" UNIQUE("voucher_id","fortnox_file_id")
);
--> statement-breakpoint
CREATE TABLE "ledger_assignment" (
	"voucher_row_id" text PRIMARY KEY NOT NULL,
	"category_id" text NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"assigned_by_user_id" text,
	"assigned_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger_category" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"parent_id" text,
	"created_by_user_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_category_parent_name_key" UNIQUE("parent_id","name")
);
--> statement-breakpoint
ALTER TABLE "fx_voucher" ADD COLUMN "files_checked_at" timestamp;--> statement-breakpoint
ALTER TABLE "fx_voucher_file" ADD CONSTRAINT "fx_voucher_file_voucher_id_fx_voucher_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."fx_voucher"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_assignment" ADD CONSTRAINT "ledger_assignment_voucher_row_id_fx_voucher_row_id_fk" FOREIGN KEY ("voucher_row_id") REFERENCES "public"."fx_voucher_row"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_assignment" ADD CONSTRAINT "ledger_assignment_category_id_ledger_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."ledger_category"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_assignment" ADD CONSTRAINT "ledger_assignment_assigned_by_user_id_user_id_fk" FOREIGN KEY ("assigned_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_category" ADD CONSTRAINT "ledger_category_parent_id_ledger_category_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."ledger_category"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_category" ADD CONSTRAINT "ledger_category_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ledger_assignment_category_idx" ON "ledger_assignment" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "fx_voucher_year_date_idx" ON "fx_voucher" USING btree ("year","date");