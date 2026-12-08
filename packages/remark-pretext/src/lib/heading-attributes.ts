/**
 * Attributes on a heading, written the way a directive takes them:
 * `## Title {#id label="x"}`. The term of a definition list takes them the
 * same way (`Term {#id}`), for its `<li>`.
 *
 * The braces have to come last and start with the `#id`, so a title that ends
 * in something like `{x=1}` isn't mistaken for them. Write `\{` for a title that
 * really does end in `{#id}`.
 */

import type { Heading, PhrasingContent, Root } from "mdast";
import { visit } from "unist-util-visit";

const ATTRIBUTE = /([\w:.-]+)=(?:"([^"]*)"|'([^']*)'|([^\s"'{}]+))/g;
const TRAILING_ATTRIBUTES = new RegExp(
  String.raw`\s*\{#([\w:.-]+)((?:\s+${ATTRIBUTE.source})*)\s*\}$`,
);

/** What a heading or term keeps in `data`, once its attributes are read. */
export interface HeadingAttributes {
  id?: string;
  attributes?: Record<string, string>;
}

/** A node that is a title: a heading, or the term of a definition list. */
type Titled = Pick<Heading, "position" | "data"> & {
  children: PhrasingContent[];
};

const TITLED = new Set<string>(["heading", "defListTerm"]);

function isEscaped(node: Titled, source?: string): boolean {
  const { start, end } = node.position ?? {};
  const raw = source?.slice(start?.offset, end?.offset) ?? "";
  return raw[raw.lastIndexOf("{") - 1] === "\\";
}

/**
 * Move any trailing attributes out of the text of each heading and
 * definition-list term, and into its `data`.
 */
export function applyHeadingAttributes(tree: Root, source?: string): void {
  visit(tree, (visited) => {
    if (!TITLED.has(visited.type)) return;
    const node = visited as Titled;
    const last = node.children[node.children.length - 1];
    if (last?.type !== "text") return;
    const match = TRAILING_ATTRIBUTES.exec(last.value);
    if (!match || isEscaped(node, source)) return;

    const attributes: Record<string, string> = {};
    for (const [, name, ...values] of match[2].matchAll(ATTRIBUTE)) {
      attributes[name] = values.find((value) => value !== undefined) ?? "";
    }
    node.data = {
      ...node.data,
      id: match[1],
      attributes,
    } as Heading["data"];

    last.value = last.value.slice(0, match.index);
    if (!last.value) node.children.pop();
  });
}
