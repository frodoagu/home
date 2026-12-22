import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DICTS, LANGS } from "./i18n/index.js";
import { headTags, markdown, pageHtml, SITE, sitemap } from "./seo.js";

const file = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const jsonLd = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);

describe("search engines", () => {
  it("every language describes itself within the lengths results show", () => {
    for (const id of LANGS) {
      const { title, description, keywords } = DICTS[id].seo;
      expect(title.length, id).toBeLessThanOrEqual(65);
      expect(description.length, id).toBeLessThanOrEqual(165);
      expect(keywords, id).toBeTruthy();
    }
  });

  it("each page is its own canonical and links every other language", () => {
    for (const id of [null, ...LANGS]) {
      const head = headTags(id);
      const url = id ? `${SITE}/${id}/` : `${SITE}/`;
      expect(head).toContain(`<link rel="canonical" href="${url}" />`);
      for (const l of LANGS) expect(head).toContain(`hreflang="${l}" href="${SITE}/${l}/"`);
      expect(head).toContain(`hreflang="x-default" href="${SITE}/"`);
      expect(jsonLd(head)).toMatchObject({ "@type": "WebApplication", name: "Trance Lab", url });
    }
  });

  it("writes one page's head and lang into index.html", () => {
    const html = pageHtml(file("index.html"), "pt");
    expect(html).toContain('<html lang="pt"');
    expect(html).toContain(`<title>${DICTS.pt.seo.title}</title>`);
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(() => pageHtml("<html></html>", "pt")).toThrow(/markers/);
  });

  it("the sitemap lists `/` and every language", () => {
    const locs = [...sitemap().matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual([`${SITE}/`, ...LANGS.map((l) => `${SITE}/${l}/`)]);
    expect(file("public/robots.txt")).toContain(`Sitemap: ${SITE}/sitemap.xml`);
    expect(file("public/robots.txt")).toMatch(/^Content-Signal: search=yes, ai-input=yes, ai-train=no$/m);
  });

  it("each page has a Markdown twin for agents, in its language and with its URL", () => {
    for (const id of [null, ...LANGS]) {
      const tx = DICTS[id ?? "en"];
      const [, front, body] = markdown(id).match(/^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/);
      const fields = Object.fromEntries(
        front.split("\n").map((line) => {
          const i = line.indexOf(": ");
          return [line.slice(0, i), JSON.parse(line.slice(i + 2))];
        }),
      );
      expect(fields, id).toEqual({ title: tx.seo.title, description: tx.seo.description, url: id ? `${SITE}/${id}/` : `${SITE}/` });
      expect(body, id).toMatch(/^# Trance Lab\n/);
      for (const [question] of tx.about.faq) expect(body, id).toContain(`### ${question}\n`);
      for (const l of LANGS) expect(body, id).toContain(`](${SITE}/${l}/)`);
    }
  });

  it("only the sampler is indexed, not the visuals window or the 404", () => {
    expect(file("visuals.html")).toContain('<meta name="robots" content="noindex" />');
    expect(file("public/404.html")).toContain('<meta name="robots" content="noindex" />');
  });
});
