import { readdir, readFile, access } from "node:fs/promises";
import path from "node:path";

export const SKIPPED_FILES: ReadonlySet<string> = new Set([
  "Stuff-Wish-List.md",
  "Areas.md",
  "Events.md",
  "Calendar.md",
  "Work-Weekends.md",
  "00-Start-Here.md",
  "Review-Dashboard.md",
]);

/** Links to skipped pages are redirected to these platform routes. */
export const SKIP_REDIRECTS: Record<string, string> = {
  "Stuff-Wish-List.md": "/wishlist",
  "Areas.md": "/map",
  "Events.md": "/events",
  "Calendar.md": "/events",
  "Work-Weekends.md": "/tasks",
};

export type VaultPage = {
  file: string;
  title: string;
  sourceUrl: string;
  body: string;
  images: string[];
};

export class MissingImageError extends Error {
  constructor(
    public readonly page: string,
    public readonly image: string,
  ) {
    super(`${page} references missing image file ${image}`);
    this.name = "MissingImageError";
  }
}

function splitFrontmatter(markdown: string): { data: Record<string, string>; rest: string } {
  const text = markdown.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  if (!match) return { data: {}, rest: text };
  const data: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const kv = /^([A-Za-z_][\w-]*):[ \t]*(.*)$/.exec(line);
    if (!kv) continue;
    let value = kv[2].trim();
    if (/^"(.*)"$/.test(value)) value = value.slice(1, -1).replace(/\\"/g, '"');
    else if (/^'(.*)'$/.test(value)) value = value.slice(1, -1);
    data[kv[1]] = value;
  }
  return { data, rest: text.slice(match[0].length) };
}

export function cleanBody(markdown: string): string {
  let { rest } = splitFrontmatter(markdown);

  const cut = rest.search(/^## (?:Image sources|Editorial review)[ \t]*$/m);
  if (cut !== -1) rest = rest.slice(0, cut);

  const lines = rest.split("\n");
  const heading = lines.findIndex((l) => /^# /.test(l));
  if (heading !== -1) lines.splice(heading, 1);
  const original = lines.findIndex((l) => /^\[Original page\]\([^)]*\) · Saved /.test(l));
  if (original !== -1) lines.splice(original, 1);

  // Coda leaves empty headings ("###") where a toggle or gallery was.
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^#{1,6}[ \t]*$/.test(lines[i])) lines.splice(i, lines[i + 1]?.trim() === "" ? 2 : 1);
  }

  let body = lines.join("\n").trim();
  body = body.replace(/(?:\n\s*---\s*)+$/, "").trim();
  if (body === "---") body = "";
  return body;
}

function localImages(body: string): string[] {
  const images: string[] = [];
  for (const m of body.matchAll(/!\[[^\]]*\]\(([^)\s]+)[^)]*\)/g)) {
    const target = m[1];
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//")) continue;
    let name = target;
    try {
      name = decodeURIComponent(target);
    } catch {
      // keep raw
    }
    images.push(name);
  }
  return images;
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

export async function readVault(dir: string): Promise<VaultPage[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = entries
    .filter((e) => e.isFile() && e.name.endsWith(".md") && !SKIPPED_FILES.has(e.name))
    .map((e) => e.name)
    .sort();

  const pages: VaultPage[] = [];
  for (const file of files) {
    const raw = await readFile(path.join(dir, file), "utf8");
    const { data } = splitFrontmatter(raw);
    const body = cleanBody(raw);
    const images = localImages(body);
    for (const image of images) {
      if (!(await exists(path.join(dir, image)))) throw new MissingImageError(file, image);
    }
    pages.push({
      file,
      title: data.title ?? file.replace(/\.md$/, ""),
      sourceUrl: data.source ?? "",
      body,
      images,
    });
  }
  return pages;
}
