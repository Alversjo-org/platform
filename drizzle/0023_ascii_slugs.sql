-- Mirrors slugify() in src/lib/slug.ts (Latin-1 Supplement + Latin Extended-A). Rewrite non-ASCII slugs to ASCII; on collision append -2, -3, ...
DO $$
DECLARE
  r record;
  base text;
  candidate text;
  n integer;
BEGIN
  FOR r IN SELECT id, slug FROM project WHERE slug ~ '[^a-z0-9-]' ORDER BY slug, id LOOP
    base := lower(r.slug);
    base := replace(replace(replace(replace(replace(base, 'æ', 'ae'), 'ß', 'ss'), 'œ', 'oe'), 'ĳ', 'ij'), 'ø', 'o');
    base := translate(base, 'đłàáâãäåçèéêëìíîïñòóôõöùúûüýÿāăąćĉċčďēĕėęěĝğġģĥĩīĭįĵķĺļľńņňōŏőŕŗřśŝşšţťũūŭůűųŵŷźżžſ', 'dlaaaaaaceeeeiiiinooooouuuuyyaaaccccdeeeeegggghiiiijklllnnnooorrrssssttuuuuuuwyzzzs');
    base := regexp_replace(base, '[^a-z0-9-]+', '-', 'g');
    base := regexp_replace(base, '-{2,}', '-', 'g');
    base := trim(both '-' from base);
    IF base = '' THEN base := 'item'; END IF;
    candidate := base;
    n := 2;
    WHILE EXISTS (SELECT 1 FROM project WHERE slug = candidate AND id <> r.id) LOOP
      candidate := base || '-' || n;
      n := n + 1;
    END LOOP;
    UPDATE project SET slug = candidate WHERE id = r.id;
  END LOOP;
END $$;
--> statement-breakpoint
DO $$
DECLARE
  r record;
  base text;
  candidate text;
  n integer;
BEGIN
  FOR r IN SELECT id, slug FROM wiki_page WHERE slug ~ '[^a-z0-9-]' ORDER BY slug, id LOOP
    base := lower(r.slug);
    base := replace(replace(replace(replace(replace(base, 'æ', 'ae'), 'ß', 'ss'), 'œ', 'oe'), 'ĳ', 'ij'), 'ø', 'o');
    base := translate(base, 'đłàáâãäåçèéêëìíîïñòóôõöùúûüýÿāăąćĉċčďēĕėęěĝğġģĥĩīĭįĵķĺļľńņňōŏőŕŗřśŝşšţťũūŭůűųŵŷźżžſ', 'dlaaaaaaceeeeiiiinooooouuuuyyaaaccccdeeeeegggghiiiijklllnnnooorrrssssttuuuuuuwyzzzs');
    base := regexp_replace(base, '[^a-z0-9-]+', '-', 'g');
    base := regexp_replace(base, '-{2,}', '-', 'g');
    base := trim(both '-' from base);
    IF base = '' THEN base := 'item'; END IF;
    candidate := base;
    n := 2;
    WHILE EXISTS (SELECT 1 FROM wiki_page WHERE slug = candidate AND id <> r.id) LOOP
      candidate := base || '-' || n;
      n := n + 1;
    END LOOP;
    UPDATE wiki_page SET slug = candidate WHERE id = r.id;
  END LOOP;
END $$;
