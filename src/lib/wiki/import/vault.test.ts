import { copyFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cleanBody, MissingImageError, readVault, SKIP_REDIRECTS, SKIPPED_FILES } from "./vault";

const fixture = path.join(__dirname, "__fixtures__", "vault");

describe("readVault", () => {
  it("reads top-level notes, sorted, minus skipped files", async () => {
    const pages = await readVault(fixture);
    expect(pages.map((p) => p.file)).toEqual(["Child.md", "Root.md"]);
  });

  it("takes title and source from frontmatter and lists images", async () => {
    const child = (await readVault(fixture)).find((p) => p.file === "Child.md")!;
    expect(child.title).toBe("Child page");
    expect(child.sourceUrl).toBe("https://example.org/docs/Child");
    expect(child.images).toEqual(["Child-image-01.webp"]);
    expect(child.body).toContain("![image.png](Child-image-01.webp)");
    expect(child.body).toContain("*Invented caption*");
    expect(child.body).toContain("[root page](Root.md)");
    expect(child.body).not.toContain("Original page");
    expect(child.body).not.toContain("Image sources");
    expect(child.body).not.toContain("Editorial review");
    expect(child.body).not.toMatch(/^# /m);
    expect(child.body.endsWith("---")).toBe(false);
  });

  it("keeps inner rules and later headings in the body", async () => {
    const root = (await readVault(fixture)).find((p) => p.file === "Root.md")!;
    expect(root.body.startsWith("- [Child page](Child.md)")).toBe(true);
    expect(root.body).toContain("\n---\n");
    expect(root.body).toContain("# Permits");
  });

  it("throws MissingImageError naming the file when an image is absent", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "vault-"));
    try {
      await cp(fixture, tmp, { recursive: true });
      await rm(path.join(tmp, "Child-image-01.webp"));
      const err = await readVault(tmp).catch((e) => e);
      expect(err).toBeInstanceOf(MissingImageError);
      expect(err.message).toContain("Child-image-01.webp");
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("lists a subfolder image with a percent-encoded name by its decoded path", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "vault-"));
    try {
      await mkdir(path.join(tmp, "sub"));
      await copyFile(path.join(fixture, "Child-image-01.webp"), path.join(tmp, "sub", "My pic.webp"));
      await writeFile(path.join(tmp, "Page.md"), '---\ntitle: "Page"\n---\n\n![x](./sub/My%20pic.webp)\n');
      const [page] = await readVault(tmp);
      expect(page.images).toEqual(["sub/My pic.webp"]);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("cleanBody", () => {
  it("cuts at the first of the two trailing sections", () => {
    const md = "---\ntitle: \"T\"\n---\n\n# T\n\nbody\n\n---\n\n## Editorial review\n\n## Image sources\n";
    expect(cleanBody(md)).toBe("body");
  });

  it("drops empty headings, also when one sat just before the trailing rule", () => {
    const md = "# T\n\n### How to\n\n### \n\n- item\n\n### Photos\n\n###\n\n---\n";
    expect(cleanBody(md)).toBe("### How to\n\n- item\n\n### Photos");
  });
});

describe("skip lists", () => {
  it("redirects every skipped page that has a platform route", () => {
    for (const file of Object.keys(SKIP_REDIRECTS)) expect(SKIPPED_FILES.has(file)).toBe(true);
    expect(SKIP_REDIRECTS["Events.md"]).toBe("/events");
  });
});
