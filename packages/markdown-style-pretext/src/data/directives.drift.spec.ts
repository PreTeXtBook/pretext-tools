import { describe, it, expect } from "vitest";
import { DIRECTIVE_MAP, markdownToPretext } from "@pretextbook/remark-pretext";
import { CONTAINER_DIRECTIVES } from "./directives";

// Drift-guard, in both directions:
// - every curated container directive must still be recognized by the real
//   converter. If someone renames or removes a directive in
//   `@pretextbook/remark-pretext`, converting our curated name produces an
//   `unknown directive` TODO placeholder, and this test fails — pointing at the
//   exact entry to reconcile.
// - every directive the converter supports must be curated, with the same
//   category, or authors are never offered it and lint flags it as unknown.

describe("curated directives match the converter", () => {
  it("curates every container directive the converter supports", () => {
    const curated = new Map(CONTAINER_DIRECTIVES.map((d) => [d.name, d]));
    for (const [name, info] of Object.entries(DIRECTIVE_MAP)) {
      expect(curated.get(name)?.category, `missing: ${name}`).toBe(
        info.category,
      );
    }
  });

  it.each(CONTAINER_DIRECTIVES.map((d) => d.name))(
    "%s converts without an unsupported warning",
    (name) => {
      const xml = markdownToPretext(`:::${name}\nSome content.\n:::\n`);
      expect(xml).not.toContain(`unknown directive "${name}"`);
      expect(xml).not.toContain("unknown-directive");
    },
  );
});
