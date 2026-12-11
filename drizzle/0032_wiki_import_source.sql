ALTER TABLE "wiki_page" ADD COLUMN "import_source_file" text;--> statement-breakpoint
ALTER TABLE "wiki_page" ADD COLUMN "import_source_url" text;--> statement-breakpoint
ALTER TABLE "wiki_page" ADD CONSTRAINT "wiki_page_import_source_file_unique" UNIQUE("import_source_file");