/**
 * Drift guard for the curated snippets: each one must insert markup the
 * PreTeXt grammars accept, so a schema refresh that renames or drops an
 * element or attribute fails here instead of leaving a snippet that quietly
 * inserts stale markup.
 *
 * A snippet is expanded the way the editor would (empty tab stops, a choice's
 * options one at a time), parsed as XML, and its elements, parent/child pairs,
 * attributes, and attribute values are checked against the grammars in
 * `packages/vscode-extension/assets/schema`. Like the completion schema, a
 * grammar is read per element *name*: an element defined differently in two
 * places (a `description` in an image and in a notation) is checked against
 * all its definitions together.
 *
 * The extension's static snippets (`packages/vscode-extension/snippets`) are a
 * second copy of these, so they are checked the same way.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Element, Root } from "xast";
import { fromXml } from "xast-util-from-xml";
import {
  ATTRIBUTES,
  DOCUMENT_TEMPLATES,
  ELEMENTS,
  EXTRA_ELEMENT_SNIPPETS,
  XINCLUDE_SIBLINGS,
  XINCLUDE_SNIPPET,
} from "./constants";
import { defaultDevSchema } from "./default-dev-schema";

const EXTENSION_DIR = path.resolve(__dirname, "../../vscode-extension");
const SCHEMA_DIR = path.join(EXTENSION_DIR, "assets/schema");

// ------------------------------------------------------------------ grammars

/** An attribute's listed values, or "any" where it takes free text. */
type Values = Set<string> | "any";

interface ElementInfo {
  children: Set<string>;
  attributes: Map<string, Values>;
}

/** Each element name's children and attributes, over all its definitions. */
type Grammar = Map<string, ElementInfo>;

function childElements(node: Element | Root): Element[] {
  const children: (Element | Root)["children"][number][] = node.children;
  return children.filter((c): c is Element => c.type === "element");
}

/** An RNG file as XML, its `<include>`s inlined as the schema generator does. */
function readRng(file: string): Root {
  let source = readFileSync(path.join(SCHEMA_DIR, file), "utf8");
  const include = /<include\s+href=("|')(.*?)\1\s*\/>/;
  for (let match; (match = include.exec(source)); ) {
    const included = readFileSync(path.join(SCHEMA_DIR, match[2]), "utf8");
    source = source.replace(match[0], included.replace(/<\?xml.*?\?>/, ""));
  }
  return fromXml(source);
}

function readGrammar(file: string): Grammar {
  const defines = new Map<string, Element[]>();
  const definitions = new Map<string, Element[]>();
  const add = (map: Map<string, Element[]>, name: string, node: Element) =>
    map.set(name, [...(map.get(name) ?? []), node]);
  const collect = (node: Element | Root) => {
    for (const child of childElements(node)) {
      const name = child.attributes.name;
      if (name && child.name === "define") add(defines, name, child);
      if (name && child.name === "element") add(definitions, name, child);
      collect(child);
    }
  };
  collect(readRng(file));

  const attributeValues = (attribute: Element): Values => {
    const values = new Set<string>();
    let free = false;
    const seen = new Set<string>();
    const walk = (node: Element) => {
      for (const child of childElements(node)) {
        const name = child.attributes.name;
        if (child.name === "value") {
          values.add(
            child.children.map((c) => ("value" in c ? c.value : "")).join(""),
          );
        } else if (child.name === "data" || child.name === "text") {
          free = true;
        } else if (child.name === "ref" && name && !seen.has(name)) {
          seen.add(name);
          defines.get(name)?.forEach(walk);
        } else {
          walk(child);
        }
      }
    };
    walk(attribute);
    return free || values.size === 0 ? "any" : values;
  };

  const grammar: Grammar = new Map();
  for (const [elementName, nodes] of definitions) {
    const info: ElementInfo = { children: new Set(), attributes: new Map() };
    const seen = new Set<string>();
    // Element content: stop at nested elements and attributes, follow refs.
    const walk = (node: Element) => {
      for (const child of childElements(node)) {
        const name = child.attributes.name;
        if (child.name === "element" && name) {
          info.children.add(name);
        } else if (child.name === "attribute" && name) {
          const before = info.attributes.get(name);
          const values = attributeValues(child);
          info.attributes.set(
            name,
            before === "any" || values === "any"
              ? "any"
              : new Set([...(before ?? []), ...values]),
          );
        } else if (child.name === "ref" && name) {
          if (!seen.has(name)) {
            seen.add(name);
            defines.get(name)?.forEach(walk);
          }
        } else {
          walk(child);
        }
      }
    };
    nodes.forEach(walk);
    grammar.set(elementName, info);
  }
  return grammar;
}

const dev = readGrammar("pretext-dev.rng");
const grammars = [
  dev,
  readGrammar("project-ptx.rng"),
  readGrammar("publication-schema.rng"),
];

// XInclude is resolved before validation, so no grammar has it.
const XINCLUDE: ElementInfo = {
  children: new Set(),
  attributes: new Map<string, Values>([
    ["href", "any"],
    ["parse", new Set(["xml", "text"])],
    ["xpointer", "any"],
    ["encoding", "any"],
    ["accept", "any"],
    ["accept-language", "any"],
  ]),
};

// --------------------------------------------------------- snippet expansion

interface Expansion {
  text: string;
  /** Mistakes in the snippet syntax itself. */
  problems: string[];
  /** The most options any choice has: expand that many times to try them all. */
  maxOptions: number;
}

/**
 * The text a snippet inserts, with `$1`-style tab stops left empty, each
 * choice's option `pick` (or its last), a transform as a stand-in word, and
 * `$TM_SELECTED_TEXT` as nothing.
 */
function expand(body: string, pick = 0): Expansion {
  const problems: string[] = [];
  const placeholders = new Map<string, string>();
  let maxOptions = 1;
  let i = 0;

  const variable = (name: string, fallback?: string): string => {
    if (name === "TM_SELECTED_TEXT") return fallback ?? "";
    if (name === "TM_FILENAME_BASE") return "main";
    problems.push(`unknown snippet variable $${name}`);
    return fallback ?? name;
  };

  const parse = (until?: string): string => {
    let out = "";
    while (i < body.length && body[i] !== until) {
      const c = body[i];
      if (c === "\\" && "$}\\".includes(body[i + 1] ?? "")) {
        out += body[i + 1];
        i += 2;
        continue;
      }
      if (c !== "$") {
        out += c;
        i++;
        continue;
      }
      const rest = body.slice(i + 1);
      const bare = /^(\d+|[A-Za-z_]\w*)/.exec(rest);
      if (bare) {
        const id = bare[1];
        i += 1 + id.length;
        out += /^\d/.test(id) ? (placeholders.get(id) ?? "") : variable(id);
        continue;
      }
      const braced = /^\{(\d+|[A-Za-z_]\w*)([:|/}])/.exec(rest);
      if (!braced) {
        problems.push(
          `inserts a literal "$" (escape it as \\$ if that is meant): ${JSON.stringify(body.slice(Math.max(0, i - 10), i + 5))}`,
        );
        out += "$";
        i++;
        continue;
      }
      const [, id, kind] = braced;
      const numbered = /^\d/.test(id);
      i += 1 + braced[0].length;
      if (kind === "}") {
        out += numbered ? (placeholders.get(id) ?? "") : variable(id);
      } else if (kind === ":") {
        const inner = parse("}");
        i++;
        if (numbered && !placeholders.has(id)) placeholders.set(id, inner);
        out += numbered ? inner : variable(id, inner);
      } else if (kind === "|") {
        const end = body.indexOf("|}", i);
        const options = body.slice(i, end).split(",");
        i = end + 2;
        for (const option of options) {
          if (option !== option.trim()) {
            problems.push(
              `choice option ${JSON.stringify(option)} has spaces around it, which the editor keeps`,
            );
          }
        }
        maxOptions = Math.max(maxOptions, options.length);
        const option = options[Math.min(pick, options.length - 1)];
        if (!placeholders.has(id)) placeholders.set(id, option);
        out += option;
      } else {
        // A transform, `${1/regex/format/flags}`: skip to its closing brace.
        for (let depth = 0; i < body.length; i++) {
          if (body[i] === "\\") i++;
          else if (body[i] === "{") depth++;
          else if (body[i] === "}" && depth-- === 0) break;
        }
        i++;
        out += "x";
      }
    }
    return out;
  };

  const text = parse();
  return { text, problems, maxOptions };
}

/** Every expansion of a snippet: one per option of its longest choice. */
function expansions(body: string): Expansion[] {
  const first = expand(body);
  return [
    first,
    ...Array.from({ length: first.maxOptions - 1 }, (_, k) =>
      expand(body, k + 1),
    ),
  ];
}

// ------------------------------------------------------------ markup checks

interface MarkupCheck {
  problems: string[];
  /** The names of the outermost elements the snippet inserts. */
  top: string[];
}

/** Whether markup a snippet inserts is well formed and fits the grammars. */
function checkMarkup(body: string): MarkupCheck {
  const problems: string[] = [];
  let top: string[] = [];
  for (const [n, { text, problems: syntax }] of expansions(body).entries()) {
    if (n === 0) problems.push(...syntax);
    const declaration = /^<\?xml[^?]*\?>/.exec(text);
    if (declaration && !text.slice(declaration[0].length).trim()) break;
    let tree: Root;
    try {
      tree = fromXml(declaration ? text : `<snippet>${text}</snippet>`);
    } catch (error) {
      const cause = (error as { cause?: { message?: string } }).cause;
      problems.push(
        `not well-formed XML: ${String(cause?.message ?? error).trim()}`,
      );
      break;
    }
    const outer = declaration ? tree : childElements(tree)[0];
    top = childElements(outer).map((e) => e.name);
    // The grammar that knows the outermost element, e.g. publication's
    // `<chunking>`; the rest is checked against that one.
    const grammar = grammars.find((g) => g.has(top[0])) ?? dev;
    const walk = (node: Element, parent: string | undefined) => {
      const info =
        node.name === "xi:include" ? XINCLUDE : grammar.get(node.name);
      if (!info) {
        problems.push(`<${node.name}> is not an element`);
      } else {
        const parentInfo = parent && grammar.get(parent);
        if (
          parentInfo &&
          node.name !== "xi:include" &&
          !parentInfo.children.has(node.name)
        ) {
          problems.push(`<${node.name}> is not allowed in <${parent}>`);
        }
        for (const [name, value] of Object.entries(node.attributes)) {
          if (name === "xmlns" || name.startsWith("xmlns:")) continue;
          const allowed = info.attributes.get(name);
          if (!allowed) {
            problems.push(`@${name} is not allowed on <${node.name}>`);
          } else if (allowed !== "any" && value && !allowed.has(value)) {
            problems.push(
              `<${node.name} ${name}="${value}">: not one of ${[...allowed].join(", ")}`,
            );
          }
        }
      }
      for (const child of childElements(node)) walk(child, node.name);
    };
    for (const element of childElements(outer)) walk(element, undefined);
  }
  return { problems: [...new Set(problems)], top };
}

/** Whether an attribute snippet (`name="..."`) fits some element's grammar. */
function checkAttribute(body: string): { problems: string[]; name?: string } {
  const problems: string[] = [];
  let name: string | undefined;
  for (const [n, { text, problems: syntax }] of expansions(body).entries()) {
    if (n === 0) problems.push(...syntax);
    const match = /^([\w:-]+)="([^"]*)"/.exec(text);
    if (!match) {
      problems.push(`does not insert an attribute: ${JSON.stringify(text)}`);
      break;
    }
    const value = match[2];
    name = match[1];
    if (name === "xmlns" || name.startsWith("xmlns:")) break;
    // Offered on every element with an attribute of this name, so a value
    // must fit at least one of them.
    const owners = [...grammars.flatMap((g) => [...g.values()]), XINCLUDE]
      .map((info) => info.attributes.get(name!))
      .filter((values): values is Values => values !== undefined);
    if (!owners.length) {
      problems.push(`@${name} is not an attribute of any element`);
      break;
    }
    if (value && !owners.some((v) => v === "any" || v.has(value))) {
      const allowed = new Set(
        owners.flatMap((v) => (v === "any" ? [] : [...v])),
      );
      problems.push(
        `@${name}="${value}": not one of ${[...allowed].join(", ")}`,
      );
    }
  }
  return { problems: [...new Set(problems)], name };
}

/** `key: problem` for each problem, to read well in a failed `toEqual([])`. */
function report(key: string, problems: string[]): string[] {
  return problems.map((problem) => `${key}: ${problem}`);
}

// --------------------------------------------------------------------- tests

describe("the snippet checker", () => {
  it("reads pretext-dev.rng as the generated default schema does", () => {
    const generated = defaultDevSchema.elementChildren;
    expect([...dev.keys()].sort()).toEqual(Object.keys(generated).sort());
    for (const [name, info] of dev) {
      expect([...info.children].sort(), name).toEqual(
        [...generated[name].elements].sort(),
      );
      expect([...info.attributes.keys()].sort(), name).toEqual(
        [...generated[name].attributes].sort(),
      );
    }
  });

  it("catches the mistakes it is for", () => {
    expect(
      checkMarkup('<program language="$1$">\n\t<input>$0</input>\n</program>')
        .problems,
    ).toEqual([
      expect.stringContaining('inserts a literal "$"'),
      "<input> is not allowed in <program>",
    ]);
    expect(checkMarkup("<solutions $1>\n\t$0\n<solutions>").problems).toEqual([
      expect.stringContaining("not well-formed XML"),
    ]);
    expect(checkMarkup("<me>$1</me>").problems).toEqual([
      "<me> is not an element",
    ]);
    expect(checkMarkup('<match order="$1">$0</match>').problems).toEqual([
      "@order is not allowed on <match>",
    ]);
    expect(checkAttribute('bottom="${1|minor, medium|}"').problems).toEqual([
      expect.stringContaining('" medium" has spaces around it'),
    ]);
    expect(checkAttribute('level="${1|0,9|}"').problems).toEqual([
      expect.stringContaining('@level="9": not one of'),
    ]);
    expect(checkAttribute('randomized="${1|yes,no|}"').problems).toEqual([
      "@randomized is not an attribute of any element",
    ]);
  });
});

/**
 * ELEMENTS keys that are no longer elements, each with the element that
 * replaced it: completions never offer them, but wrapping a selection in one
 * by name (`@pretextbook/typing-shortcuts`) makes the new element.
 */
const RETIRED: Record<string, string> = { me: "md" };

describe("completion snippets fit the PreTeXt grammars", () => {
  it("ELEMENTS: each inserts the element it is keyed by", () => {
    const problems = Object.entries(ELEMENTS).flatMap(([key, item]) => {
      const { problems, top } = checkMarkup(String(item.insertText));
      const expected = RETIRED[key] ?? key;
      if (top.length !== 1 || top[0] !== expected) {
        problems.push(
          `inserts ${top.map((t) => `<${t}>`).join(" ") || "no element"}, not <${expected}>`,
        );
      }
      if (key in RETIRED && grammars.some((g) => g.has(key))) {
        problems.push(`is an element again: take it out of RETIRED`);
      }
      return report(key, problems);
    });
    expect(problems).toEqual([]);
  });

  it("ATTRIBUTES: each is an attribute of some element, with its values", () => {
    const problems = Object.entries(ATTRIBUTES).flatMap(([key, item]) => {
      const { problems, name } = checkAttribute(String(item.insertText));
      if (name !== key) {
        problems.push(`inserts @${name}; completions offer it for @${key}`);
      }
      return report(key, problems);
    });
    expect(problems).toEqual([]);
  });

  it("EXTRA_ELEMENT_SNIPPETS: each fits everywhere it is offered", () => {
    const problems = Object.entries(EXTRA_ELEMENT_SNIPPETS).flatMap(
      ([key, item]) => {
        const { problems, top } = checkMarkup(item.insertText);
        if (!dev.has(item.alias)) {
          problems.push(`its alias <${item.alias}> is not an element`);
        }
        // Offered in each element that allows the alias (and is one of its
        // `parents`, if it names them).
        for (const [parent, info] of dev) {
          if (!info.children.has(item.alias)) continue;
          if (item.parents && !item.parents.includes(parent)) continue;
          for (const name of top) {
            if (!info.children.has(name)) {
              problems.push(`offered in <${parent}>, which has no <${name}>`);
            }
          }
        }
        return report(key, problems);
      },
    );
    expect(problems).toEqual([]);
  });

  it("DOCUMENT_TEMPLATES: each is a document rooted at its root element", () => {
    const problems = DOCUMENT_TEMPLATES.flatMap((template) => {
      const { problems, top } = checkMarkup(template.insertText);
      if (top.join() !== template.root) {
        problems.push(
          `its root is <${top.join("> <")}>, not <${template.root}>`,
        );
      }
      if (!defaultDevSchema.rootElements?.includes(template.root)) {
        problems.push(`<${template.root}> cannot be the root of a document`);
      }
      return report(template.label, problems);
    });
    expect(problems).toEqual([]);
  });

  it("XINCLUDE_SNIPPET: inserts an xi:include, among siblings that are elements", () => {
    const { problems, top } = checkMarkup(String(XINCLUDE_SNIPPET.insertText));
    if (top.join() !== "xi:include") {
      problems.push(`inserts <${top.join("> <")}>, not <xi:include>`);
    }
    for (const sibling of XINCLUDE_SIBLINGS) {
      if (!dev.has(sibling)) {
        problems.push(`its sibling <${sibling}> is not an element`);
      }
    }
    expect(report("XINCLUDE_SNIPPET", problems)).toEqual([]);
  });

  it("the extension's static snippets fit too", () => {
    const manifest = JSON.parse(
      readFileSync(path.join(EXTENSION_DIR, "package.json"), "utf8"),
    ) as { contributes: { snippets: { path: string }[] } };
    const problems = manifest.contributes.snippets.flatMap(({ path: file }) => {
      const snippets = JSON.parse(
        readFileSync(path.join(EXTENSION_DIR, file), "utf8"),
      ) as Record<string, { body: string | string[] }>;
      return Object.entries(snippets).flatMap(([key, snippet]) => {
        const body = [snippet.body].flat().join("\n");
        const { problems } = /^[<&]/.test(body)
          ? checkMarkup(body)
          : checkAttribute(body);
        return report(`${path.basename(file)} "${key}"`, problems);
      });
    });
    expect(problems).toEqual([]);
  });

  // The checks above can't see this one: any xml:id is valid markup.
  it("the divisions all build an xml:id from the title the same way", () => {
    const transform = (key: string) =>
      /\$\{1\/.*?\/gi\}/.exec(String(ELEMENTS[key].insertText))?.[0];
    expect(transform("chapter")).toContain("(\\w+)");
    for (const key of ["part", "section", "subsection", "subsubsection"]) {
      expect(transform(key), key).toBe(transform("chapter"));
    }
  });
});
