/** The UI catalogue covers the code: every literal tr("…") label has an English and an Albanian entry with the same
 * {0} placeholders, and no tr() call builds its text from values (that text could never be found). */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { parseAst } from "rolldown/parseAst";

import en from "@/i18n/en.json";
import sq from "@/i18n/sq.json";

const SRC = join(__dirname, "..");

type Node = { type?: string; [key: string]: unknown };

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === "test" ? [] : sources(p);
    return /\.tsx?$/.test(f) && !/\.(test|d)\.tsx?$/.test(f) ? [p] : [];
  });
}

/** Literal labels and interpolated calls of tr() in one file. */
function calls(file: string) {
  const labels: string[] = [];
  const built: string[] = [];
  const visit = (n: unknown): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { n.forEach(visit); return; }
    const node = n as Node;
    const callee = node.callee as Node | undefined;
    const args = node.arguments as Node[] | undefined;
    if (node.type === "CallExpression" && callee?.type === "Identifier" && callee.name === "tr" && args?.length) {
      const a = args[0];
      if (a.type === "Literal" && typeof a.value === "string") labels.push(a.value);
      else if (a.type === "TemplateLiteral" && (a.expressions as unknown[]).length === 0)
        labels.push(((a.quasis as Node[])[0].value as { cooked: string }).cooked);
      else if (a.type === "TemplateLiteral") built.push(relative(SRC, file));
    }
    for (const v of Object.values(node)) if (v && typeof v === "object") visit(v);
  };
  visit(parseAst(readFileSync(file, "utf8"), { lang: file.endsWith("x") ? "tsx" : "ts" }));
  return { labels, built };
}

const found = sources(SRC).map(calls);
const labels = [...new Set(found.flatMap((c) => c.labels))];
const placeholders = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort().join();

describe("UI catalogue", () => {
  it("finds the labels", () => {
    expect(labels.length).toBeGreaterThan(1500);
  });

  it.each([["en", en], ["sq", sq]] as const)("%s has every tr() label with its placeholders", (_lang, catalog) => {
    const cat = catalog as Record<string, string>;
    expect(labels.filter((k) => !cat[k])).toEqual([]);
    expect(labels.filter((k) => placeholders(cat[k]) !== placeholders(k))).toEqual([]);
  });

  it("has no tr() call with an interpolated template", () => {
    expect(found.flatMap((c) => c.built)).toEqual([]);
  });
});
