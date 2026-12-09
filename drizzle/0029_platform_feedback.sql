CREATE TABLE "feedback" (
	"id" text PRIMARY KEY NOT NULL,
	"reporter_user_id" text NOT NULL,
	"kind" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"wont_do_reason" text,
	"rank" double precision DEFAULT 0 NOT NULL,
	"page_path" text NOT NULL,
	"page_title" text NOT NULL,
	"viewport_w" integer NOT NULL,
	"viewport_h" integer NOT NULL,
	"dpr" double precision NOT NULL,
	"user_agent" text NOT NULL,
	"app_version" text NOT NULL,
	"anchor" jsonb,
	"map_lon" double precision,
	"map_lat" double precision,
	"map_feature_id" text,
	"screenshot_key" text,
	"merged_into_id" text,
	"needs_reply" boolean DEFAULT false NOT NULL,
	"closed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feedback_activity" (
	"id" text PRIMARY KEY NOT NULL,
	"feedback_id" text NOT NULL,
	"actor_user_id" text,
	"kind" text NOT NULL,
	"detail" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feedback_comment" (
	"id" text PRIMARY KEY NOT NULL,
	"feedback_id" text NOT NULL,
	"author_user_id" text NOT NULL,
	"body" text NOT NULL,
	"team_only" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feedback_follower" (
	"feedback_id" text NOT NULL,
	"user_id" text NOT NULL,
	CONSTRAINT "feedback_follower_feedback_id_user_id_pk" PRIMARY KEY("feedback_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "feedback_label" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"color" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feedback_label_assignment" (
	"feedback_id" text NOT NULL,
	"label_id" text NOT NULL,
	CONSTRAINT "feedback_label_assignment_feedback_id_label_id_pk" PRIMARY KEY("feedback_id","label_id")
);
--> statement-breakpoint
CREATE TABLE "feedback_link" (
	"id" text PRIMARY KEY NOT NULL,
	"feedback_id" text NOT NULL,
	"url" text NOT NULL,
	"added_by_user_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_reporter_user_id_user_id_fk" FOREIGN KEY ("reporter_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_map_feature_id_map_feature_id_fk" FOREIGN KEY ("map_feature_id") REFERENCES "public"."map_feature"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_merged_into_id_feedback_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."feedback"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_activity" ADD CONSTRAINT "feedback_activity_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_activity" ADD CONSTRAINT "feedback_activity_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_comment" ADD CONSTRAINT "feedback_comment_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_comment" ADD CONSTRAINT "feedback_comment_author_user_id_user_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_follower" ADD CONSTRAINT "feedback_follower_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_follower" ADD CONSTRAINT "feedback_follower_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_label_assignment" ADD CONSTRAINT "feedback_label_assignment_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_label_assignment" ADD CONSTRAINT "feedback_label_assignment_label_id_feedback_label_id_fk" FOREIGN KEY ("label_id") REFERENCES "public"."feedback_label"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_link" ADD CONSTRAINT "feedback_link_feedback_id_feedback_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedback"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_link" ADD CONSTRAINT "feedback_link_added_by_user_id_user_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_reporter_idx" ON "feedback" USING btree ("reporter_user_id");--> statement-breakpoint
CREATE INDEX "feedback_status_rank_idx" ON "feedback" USING btree ("status","rank");--> statement-breakpoint
CREATE INDEX "feedback_page_path_idx" ON "feedback" USING btree ("page_path");--> statement-breakpoint
CREATE INDEX "feedback_activity_feedback_created_idx" ON "feedback_activity" USING btree ("feedback_id","created_at");--> statement-breakpoint
CREATE INDEX "feedback_comment_feedback_idx" ON "feedback_comment" USING btree ("feedback_id");