ALTER TABLE "task" ADD COLUMN "deleted_at" timestamp;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "deleted_by_user_id" text;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_deleted_by_user_id_user_id_fk" FOREIGN KEY ("deleted_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;