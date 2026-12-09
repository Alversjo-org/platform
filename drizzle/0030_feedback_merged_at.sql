ALTER TABLE "feedback" ADD COLUMN "merged_at" timestamp;--> statement-breakpoint
UPDATE "feedback" SET "merged_at" = (
	SELECT max(a."created_at") FROM "feedback_activity" a WHERE a."feedback_id" = "feedback"."id" AND a."kind" = 'merged'
) WHERE "merged_into_id" IS NOT NULL;
