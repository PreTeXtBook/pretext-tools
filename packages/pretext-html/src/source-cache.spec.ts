import { describe, expect, it } from "vitest";
import { toXml } from "xast-util-to-xml";
import { cloneTree, SourceCache } from "./source-cache.js";
import type { Element } from "xast";

describe("SourceCache", () => {
  it("parses once per distinct content and counts hits", () => {
    const cache = new SourceCache();
    cache.parse("/a.ptx", "<a><b/></a>");
    cache.parse("/a.ptx", "<a><b/></a>");
    cache.parse("/a.ptx", "<a><b/><c/></a>");
    expect(cache.hits).toBe(1);
    expect(cache.misses).toBe(2);
    expect(cache.size).toBe(1);
  });

  it("hands out copies, so mutating one does not poison the next", () => {
    const cache = new SourceCache();
    const first = cache.parse("/a.ptx", "<a><b>text</b></a>");
    const root = first.children[0] as Element;
    root.children = [];
    root.attributes["xml:id"] = "mutated";
    const second = cache.parse("/a.ptx", "<a><b>text</b></a>");
    expect(cache.hits).toBe(1);
    expect(toXml(second)).toBe("<a><b>text</b></a>");
  });

  it("keeps positions on the copies", () => {
    const cache = new SourceCache();
    cache.parse("/a.ptx", "<a>\n<b/></a>");
    const copy = cache.parse("/a.ptx", "<a>\n<b/></a>");
    const b = (copy.children[0] as Element).children[1] as Element;
    expect(b.position?.start.line).toBe(2);
  });

  it("evicts the least recently used file past maxEntries", () => {
    const cache = new SourceCache({ maxEntries: 2 });
    cache.parse("/a.ptx", "<a/>");
    cache.parse("/b.ptx", "<b/>");
    cache.parse("/a.ptx", "<a/>"); // touch a, so b is the oldest
    cache.parse("/c.ptx", "<c/>");
    expect(cache.size).toBe(2);
    cache.parse("/b.ptx", "<b/>");
    expect(cache.misses).toBe(4);
    cache.parse("/a.ptx", "<a/>");
    expect(cache.misses).toBe(5); // a was evicted when b came back
  });

  // A book-sized file is parsed again on every keystroke that changes it, so
  // the parse has to stay linear in the file. It was not, once: vfile-location
  // before 5.0.4 found each node's line by counting from line 1, which made an
  // 850KB, 22,000-line document cost 1.5s to parse instead of 40ms. Nothing
  // here can pin a transitive dependency for a consumer, but this fails when
  // this repository's own lockfile slips back.
  //
  // Measured against the same document written on one line, where finding a
  // line was never slow, so the machine's speed cancels out: the two cost
  // about the same when lines are found quickly, and the many-line one cost
  // 12 to 38 times as much when they were not.
  it("does not parse a file more slowly for its having many lines", () => {
    const document = (separator: string) =>
      `<book>${separator}${Array.from(
        { length: 12000 },
        (_, i) => `<p xml:id="p-${i}">Paragraph <m>x_{${i}}</m>.</p>`,
      ).join(separator)}${separator}</book>`;
    const fastest = (content: string) => {
      let best = Infinity;
      for (let run = 0; run < 3; run++) {
        // A fresh cache and distinct content each run: every parse is a miss.
        const cache = new SourceCache();
        const start = performance.now();
        cache.parse("/book.ptx", `${content}<!-- ${run} -->`);
        best = Math.min(best, performance.now() - start);
      }
      return best;
    };
    const oneLine = document(" ");
    const manyLines = document("\n");
    fastest(oneLine); // warm the parser up before either is timed
    expect(fastest(manyLines) / fastest(oneLine)).toBeLessThan(4);
  }, 60_000);

  it("caches nothing for malformed content", () => {
    const cache = new SourceCache();
    expect(() => cache.parse("/a.ptx", "<a>")).toThrow();
    expect(cache.size).toBe(0);
  });

  it("invalidates one file or all", () => {
    const cache = new SourceCache();
    cache.parse("/a.ptx", "<a/>");
    cache.parse("/b.ptx", "<b/>");
    cache.invalidate("/a.ptx");
    expect(cache.size).toBe(1);
    cache.invalidate();
    expect(cache.size).toBe(0);
  });
});

describe("cloneTree", () => {
  it("copies attributes, children and data but shares positions", () => {
    const cache = new SourceCache();
    const tree = cache.parse("/a.ptx", `<a x="1"><b/></a>`);
    const root = tree.children[0] as Element;
    root.data = { tag: "yes" };
    const copy = cloneTree(tree);
    const copyRoot = copy.children[0] as Element;
    expect(copyRoot).not.toBe(root);
    expect(copyRoot.attributes).not.toBe(root.attributes);
    expect(copyRoot.attributes).toEqual(root.attributes);
    expect(copyRoot.children[0]).not.toBe(root.children[0]);
    expect(copyRoot.data).not.toBe(root.data);
    expect(copyRoot.data).toEqual(root.data);
    expect(copyRoot.position).toBe(root.position);
  });
});
