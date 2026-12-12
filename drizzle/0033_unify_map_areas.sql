-- Areas become map features of kind 'area'. Name, description and outline move to map_feature
-- (same id, so event_area keeps pointing at the right row); area keeps only the booking fields.
-- A plain INSERT: if an area id is already a map feature id, the migration fails instead of mixing them.
ALTER TABLE "map_feature" ALTER COLUMN "geometry" DROP NOT NULL;--> statement-breakpoint
INSERT INTO "map_feature" ("id", "kind", "name", "description", "geometry", "properties", "updated_at")
  SELECT "id", 'area', "name", "description", "geometry", '{}'::jsonb, now() FROM "area";--> statement-breakpoint
ALTER TABLE "area" ADD CONSTRAINT "area_id_map_feature_id_fk" FOREIGN KEY ("id") REFERENCES "public"."map_feature"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "area" DROP COLUMN "name";--> statement-breakpoint
ALTER TABLE "area" DROP COLUMN "description";--> statement-breakpoint
ALTER TABLE "area" DROP COLUMN "geometry";--> statement-breakpoint
ALTER TABLE "map_feature" ADD CONSTRAINT "map_feature_geometry_required" CHECK ("map_feature"."geometry" is not null or "map_feature"."kind" = 'area');
