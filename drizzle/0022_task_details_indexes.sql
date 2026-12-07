ALTER TABLE "task" ADD COLUMN "details" text;--> statement-breakpoint
CREATE INDEX "task_attachment_task_idx" ON "task_attachment" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "task_checklist_item_task_idx" ON "task_checklist_item" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "task_comment_task_idx" ON "task_comment" USING btree ("task_id");