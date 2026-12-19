import { fromXml } from "xast-util-from-xml";
import type {
  Root,
  Element,
  ElementContent,
  Instruction,
  RootContent,
} from "xast";
import type { Plugin } from "unified";
import {
  blockTags,
  headingTags,
  lineEndTags,
  mathDisplay,
  newlineTags,
  parTags,
  smartParTags,
  verbatimTags,
} from "./docStructure";

export interface FormatOptions {
  breakLines?: "few" | "some" | "many";
  breakSentences?: boolean;
  /** Wrap long block start-tag attributes onto separate lines. */
  breakLongAttributes?: boolean;
  insertSpaces?: boolean;
  tabSize?: number;
  /** Target line width for paragraph text reflow. 0 = no width limit. Default 80. */
  printWidth?: number;
}

interface Ctx {
  ind: string; // one indent unit (e.g. "  "); caller repeats it per depth level
  blankLines: "few" | "some" | "many";
  breakSentences: boolean;
  breakLongAttributes: boolean;
  printWidth: number;
}

function makeCtx(options?: FormatOptions): Ctx {
  const blankLines = options?.breakLines ?? "some";
  const tabSize = options?.tabSize ?? 2;
  const insertSpaces = options?.insertSpaces ?? true;
  const breakSentences = options?.breakSentences ?? false;
  const breakLongAttributes = options?.breakLongAttributes ?? false;
  const printWidth = options?.printWidth ?? 80;
  const ind = insertSpaces ? " ".repeat(tabSize) : "\t";
  return { ind, blankLines, breakSentences, breakLongAttributes, printWidth };
}

/**
 * Serialize an already-parsed xast Root tree to formatted PreTeXt XML.
 *
 * Pipeline: each node is dispatched to a category-specific appender that pushes
 * indented lines into an array, then applyBlankLines inserts blank separators as
 * a post-processing pass, and the array is joined with newlines.
 */
export function serializeXast(tree: Root, options?: FormatOptions): string {
  const ctx = makeCtx(options);
  const lines: string[] = [];
  // First remove the dummy root if present (see formatPretext) so it doesn't interfere with formatting decisions, but keep its children.
  if (
    tree.children.length === 1 &&
    tree.children[0].type === "element" &&
    tree.children[0].name === "tmp-root"
  ) {
    tree = { ...tree, children: tree.children[0].children };
  }
  // Route top-level content through the same mixed-content logic as a <p> body
  // rather than dispatching each sibling independently. This matters for
  // fragments that aren't wrapped in a block element — e.g. a paste-and-convert
  // selection like `text <m>x^2</m> more text` — where loose text and inline
  // elements (<m>, <c>, etc.) are logically one flowing run, not standalone
  // top-level nodes. Without this, each inline element fell through to
  // appendBlock and got expanded onto its own lines like a block environment.
  // Uses isTopLevelBlock (not the narrower isBlockChild used inside a real <p>)
  // so genuine structural elements like a bare top-level <title> still get
  // their normal dispatch instead of being flattened as an inline token.
  // Nothing flows in a whole document or a list of blocks, so comments and
  // processing instructions there each keep their own line; beside loose prose
  // they flow along with it, as they would inside a <p>.
  const flowing = tree.children.some(
    (c) =>
      c.type === "cdata" ||
      (c.type === "text" && c.value.trim() !== "") ||
      (c.type === "element" && !isTopLevelBlock(c)),
  );
  appendMixedContent(
    tree.children,
    lines,
    0,
    ctx,
    flowing ? isTopLevelBlock : (c) => c.type !== "text",
  );
  const result = applyBlankLines(lines, ctx);
  while (result.length > 0 && result[result.length - 1] === "") result.pop();
  return result.join("\n");
}

/** Unified compiler plugin: formats the xast tree produced by the pipeline. */
export const pretextFormatPlugin: Plugin<[FormatOptions?], Root, string> =
  function (options) {
    this.compiler = (tree) => serializeXast(tree as Root, options);
  };

/** Main entry point for formatting PreTeXt XML strings. */
export function formatPretext(text: string, options?: FormatOptions): string {
  let tree: Root;
  // If the input contains an xml declaration, it must be preserved verbatim at the top of the output; the serializer doesn't handle it as a normal processing instruction node since it must always come first. So we extract it before parsing and prepend it back to the final output.
  let xmlDecl: string | null = null;
  if (text.startsWith("<?xml")) {
    const declEndIdx = text.indexOf("?>");
    if (declEndIdx !== -1) {
      const endIdx = declEndIdx + 2;
      xmlDecl = text.slice(0, endIdx);
      text = text.slice(endIdx);
    }
  }
  // Wrap the rest of the text in a dummy root in case text contains multiple top-level nodes.
  text = `<tmp-root>${text}</tmp-root>`;
  // Parse the XML text into an xast tree. If parsing fails (e.g. due to unescaped special characters), log a warning and return the original text unmodified.
  try {
    tree = fromXml(text);
  } catch {
    console.warn("Input is not well-formed XML; returning original text.");
    //strip the dummy root before returning, since it was only needed for parsing and would be confusing to include in the output.
    text = text.replace(/<tmp-root>(.*?)<\/tmp-root>/s, "$1");
    if (xmlDecl) {
      text = xmlDecl + "\n\n" + text;
    }
    return text;
  }
  // serializeXast will remove the dummy root.
  let result = serializeXast(tree, options);
  // Add back the XML declaration if it was present in the input, ensuring it's followed by a blank line for readability.
  if (xmlDecl) {
    result = xmlDecl + "\n\n" + result;
  }
  return result;
}

// General strategy: recursively walk the tree depth-first, building an array of output lines as we go.
// Each node is dispatched to an appender function based on its tag name and role in the document structure,
// which handles indentation and line breaks according to the formatting rules for that category of node.
// So we flow through appendNode → appendElement → appendPar/appendMixedPar/appendBlock/appendVerbatim/appendLineEnd, depending on the node type and tag,
// and these call appendNode or another appender recursively on their children as needed.

// After the tree is fully serialized into an array of lines,
// a post-processing pass inserts blank lines according to the breakLines option, and the array is joined into the final output string.

// ─── Node dispatch ────────────────────────────────────────────────────────────

function appendNode(
  node: RootContent | ElementContent,
  out: string[],
  depth: number,
  ctx: Ctx,
): void {
  switch (node.type) {
    case "instruction":
      out.push(`${ctx.ind.repeat(depth)}${instructionStr(node)}`);
      break;
    case "doctype":
      out.push(`<!DOCTYPE ${node.name}>`);
      break;
    case "comment":
      out.push(`${ctx.ind.repeat(depth)}<!--${node.value}-->`);
      break;
    case "cdata":
      out.push(`${ctx.ind.repeat(depth)}<![CDATA[${node.value}]]>`);
      break;
    case "text": {
      // Whitespace-only text between tags is dropped; non-empty text is
      // re-indented line by line (text-only display math, for one, lands here).
      const ind = ctx.ind.repeat(depth);
      const lines = dedentLines(node.value);
      if (lines.length > 0) {
        out.push(
          lines.map((l) => (l.trim() ? `${ind}${escText(l)}` : "")).join("\n"),
        );
      }
      break;
    }
    case "element":
      appendElement(node, out, depth, ctx);
      break;
  }
}

function appendElement(
  node: Element,
  out: string[],
  depth: number,
  ctx: Ctx,
): void {
  // Dispatch order matters: verbatim is checked first so it wins even for tags
  // that also appear in blockTags. smartParTags is checked before lineEndTags so
  // it takes precedence for tags that appear in both lists (e.g. title, caption).
  // parTags are split by whether they contain structural block children.
  // Text mixed with markup flows like a paragraph whatever the tag, since block
  // layout would put whitespace at every boundary between the two.
  // Everything else falls through to appendBlock.
  const name = node.name;
  if (verbatimTags.includes(name)) {
    appendVerbatim(node, out, depth, ctx);
  } else if (smartParTags.includes(name)) {
    appendSmartPar(node, out, depth, ctx);
  } else if (lineEndTags.includes(name)) {
    appendLineEnd(node, out, depth, ctx);
  } else if (parTags.includes(name) && !hasBlockChildren(node)) {
    appendPar(node, out, depth, ctx);
  } else if (parTags.includes(name)) {
    appendMixedPar(node, out, depth, ctx);
  } else if (hasMixedContent(node)) {
    const children = node.children.map(unexpand);
    appendMixedPar({ ...node, children }, out, depth, ctx);
  } else {
    appendBlock(node, out, depth, ctx);
  }
}

// ─── Verbatim ─────────────────────────────────────────────────────────────────

function appendVerbatim(
  node: Element,
  out: string[],
  depth: number,
  ctx: Ctx,
): void {
  // If the element contains child elements (e.g. <program><input>...</input></program>),
  // fall back to block formatting — the children will be verbatim-handled individually.
  if (node.children.some((c) => c.type === "element")) {
    appendBlock(node, out, depth, ctx);
    return;
  }
  const ind = ctx.ind.repeat(depth);
  if (isEmptyElement(node)) {
    out.push(`${ind}${selfClose(node)}`);
    return;
  }

  // Preserve verbatim inner content exactly as parsed (including newlines and
  // trailing spaces), while still escaping text-node XML entities.
  const raw = inlineSerialize(node.children);
  const trailingNewlineWithWhitespace = /\n[ \t]*$/.test(raw);
  if (trailingNewlineWithWhitespace) {
    // Strip any trailing whitespace after the final newline so the closing tag
    // gets the correct indentation.
    const trimmedRaw = raw.replace(/\n[ \t]*$/, "\n");
    out.push(`${ind}${openTag(node)}${trimmedRaw}${ind}</${node.name}>`);
  } else {
    // Otherwise, render the whole verbatim element on one line. Any internal newlines will be preserved as literal \n characters in the text content, and any trailing spaces will be preserved because the closing tag is on the same line.
    out.push(`${ind}${openTag(node)}${raw}</${node.name}>`);
  }
}

// ─── Line-end ─────────────────────────────────────────────────────────────────

function appendLineEnd(
  node: Element,
  out: string[],
  depth: number,
  ctx: Ctx,
): void {
  const ind = ctx.ind.repeat(depth);
  if (isEmptyElement(node)) {
    out.push(`${ind}${selfClose(node)}`);
    return;
  }
  const content = inlineSerialize(node.children);
  out.push(`${ind}${openTag(node)}${content}</${node.name}>`);
}

// ─── Smart paragraph (single-line if fits, par reflow if too long) ───────────

function appendSmartPar(
  node: Element,
  out: string[],
  depth: number,
  ctx: Ctx,
): void {
  const ind = ctx.ind.repeat(depth);
  if (isEmptyElement(node)) {
    out.push(`${ind}${selfClose(node)}`);
    return;
  }
  // Uncommon: a smartParTag containing block children (e.g. display math in a title).
  // Delegate to mixed-par which handles the inline-run / block-child alternation.
  if (hasBlockChildren(node)) {
    appendMixedPar(node, out, depth, ctx);
    return;
  }
  // Always normalise through the token pipeline so author-introduced newlines or
  // extra whitespace in the source are collapsed, and inline elements are handled
  // the same way as in appendPar (punctuation merging, opaque token treatment).
  const tokens = collectTokens(node.children);
  const childInd = ctx.ind.repeat(depth + 1);

  // Try single-line: join all tokens and check if the whole rendered line fits.
  const singleLine = `${ind}${openTag(node)}${tokens.join(" ")}</${node.name}>`;
  if (ctx.printWidth === 0 || singleLine.length <= ctx.printWidth) {
    out.push(singleLine);
    return;
  }
  // Doesn't fit — reflow in par format (open tag, wrapped content, close tag).
  out.push(`${ind}${openTag(node)}`);
  pushProse(
    out,
    childInd,
    reflowTokens(tokens, ctx.printWidth, childInd.length, ctx.breakSentences),
  );
  out.push(`${ind}</${node.name}>`);
}

// ─── Pure paragraph (no block children) ──────────────────────────────────────

function appendPar(
  node: Element,
  out: string[],
  depth: number,
  ctx: Ctx,
): void {
  const ind = ctx.ind.repeat(depth);
  const childInd = ctx.ind.repeat(depth + 1);
  if (isEmptyElement(node)) {
    out.push(`${ind}${selfClose(node)}`);
    return;
  }
  out.push(`${ind}${openTag(node)}`);
  const tokens = collectTokens(node.children);
  pushProse(
    out,
    childInd,
    reflowTokens(tokens, ctx.printWidth, childInd.length, ctx.breakSentences),
  );
  out.push(`${ind}</${node.name}>`);
}

// ─── Mixed content (inline runs alternating with block children) ────────────

/**
 * Serializes a sequence of children that alternates between flowing inline
 * content (text + inline elements like <m>) and structural block children
 * (display math, lists, etc.). Each inline run is collected and reflowed as a
 * unit at `depth`; each block child is recursively serialized at `depth`.
 *
 * Used both for the body of a mixed <p> and for the top-level content of a
 * fragment that isn't wrapped in a block element (e.g. a paste-and-convert
 * selection formatted on its own) — in both cases loose text and inline
 * elements are logically one flowing run and must reflow together rather than
 * each becoming an isolated top-level node.
 *
 * `children` must keep whitespace-only text nodes: they are what separates
 * neighboring inline elements (see collectTokens).
 */
function appendMixedContent(
  children: (RootContent | ElementContent)[],
  out: string[],
  depth: number,
  ctx: Ctx,
  isBlock: (child: RootContent | ElementContent) => boolean,
): void {
  const ind = ctx.ind.repeat(depth);
  let i = 0;
  while (i < children.length) {
    if (isBlock(children[i])) {
      const child = children[i];
      i++;

      // Fuse any immediately-following punctuation (e.g. the "." after </md>, or
      // the ")." closing a parenthetical) onto the closing tag line rather than
      // letting it appear as a dangling token on the next line.
      let punctuation = "";
      if (i < children.length && children[i].type === "text") {
        const textVal: string = (children[i] as any).value;
        const m = /^(\s*)([.,;:!?)\]}]+)/.exec(textVal);
        if (m) {
          punctuation = m[2];
          const remaining = textVal.slice(m[0].length);
          // Consume the punctuation from the text node; skip the node if now empty.
          (children[i] as any).value = remaining;
          if (!remaining.trim()) i++;
        }
      }

      const blockLines: string[] = [];
      appendNode(child, blockLines, depth, ctx);
      if (punctuation && blockLines.length > 0) {
        blockLines[blockLines.length - 1] += punctuation;
      }
      out.push(...blockLines);
    } else {
      // Collect contiguous inline children (text nodes + inline elements) into one
      // run, then reflow the whole run at printWidth.
      const run: (RootContent | ElementContent)[] = [];
      while (i < children.length && !isBlock(children[i])) {
        run.push(children[i]);
        i++;
      }
      const tokens = collectTokens(run);
      if (tokens.length > 0) {
        pushProse(
          out,
          ind,
          reflowTokens(tokens, ctx.printWidth, ind.length, ctx.breakSentences),
        );
      }
    }
  }
}

function appendMixedPar(
  node: Element,
  out: string[],
  depth: number,
  ctx: Ctx,
): void {
  const ind = ctx.ind.repeat(depth);
  if (isEmptyElement(node)) {
    out.push(`${ind}${selfClose(node)}`);
    return;
  }
  out.push(`${ind}${openTag(node)}`);
  // The <title> of an <li> is a heading, on a line of its own, where in a raw
  // <biblio> it is part of the citation and flows with the text.
  const isBlock =
    node.name === "li"
      ? (c: RootContent | ElementContent) =>
          isBlockChild(c) ||
          (c.type === "element" && headingTags.includes(c.name))
      : isBlockChild;
  appendMixedContent(node.children, out, depth + 1, ctx, isBlock);
  out.push(`${ind}</${node.name}>`);
}

// ─── Block ────────────────────────────────────────────────────────────────────

function appendBlock(
  node: Element,
  out: string[],
  depth: number,
  ctx: Ctx,
): void {
  const ind = ctx.ind.repeat(depth);
  if (isEmptyElement(node)) {
    out.push(...startTagLines(node, depth, ctx, true));
    return;
  }

  // Special case: any node whose only meaningful child is xi:include stays on one line.
  // e.g. <outernode><xi:include href="..."/></outernode>
  const mc = meaningfulChildren(node);
  if (
    mc.length === 1 &&
    mc[0].type === "element" &&
    (mc[0] as Element).name === "xi:include"
  ) {
    const el = mc[0] as Element;
    const startLines = startTagLines(node, depth, ctx);
    if (startLines.length === 1) {
      const inner = isEmptyElement(el)
        ? selfClose(el)
        : `${openTag(el)}${inlineSerialize(el.children)}</${el.name}>`;
      out.push(`${startLines[0]}${inner}</${node.name}>`);
      return;
    }
    out.push(...startLines);
    appendNode(el, out, depth + 1, ctx);
    out.push(`${ind}</${node.name}>`);
    return;
  }

  //Add starting tag as its own line.
  out.push(...startTagLines(node, depth, ctx));
  for (const child of meaningfulChildren(node)) {
    appendNode(child, out, depth + 1, ctx);
  }
  // Add closing tag as its own line.
  out.push(`${ind}</${node.name}>`);
}

// ─── Prose lines ──────────────────────────────────────────────────────────────
// applyBlankLines decides from the text of each line, and a wrapped line of
// prose can begin with inline markup (`<m>x</m> is ...`) that looks just like an
// opening tag. So each line of reflowed prose carries this prefix until
// applyBlankLines removes it. U+0000 is not allowed anywhere in an XML document,
// so no content can begin with it.
const PROSE = "\u0000";

function pushProse(out: string[], indent: string, lines: string[]): void {
  for (const line of lines) out.push(`${PROSE}${indent}${line}`);
}

// ─── Blank line post-processing ───────────────────────────────────────────────
// Blank lines are inserted as a separate pass so the serializer functions above
// don't need look-ahead logic while building the line array.

function applyBlankLines(lines: string[], ctx: Ctx): string[] {
  const result: string[] = [];
  // A prose line is never a tag, whatever it begins with, so it reads as empty
  // to the rules below.
  const markup = (line: string) => (line.startsWith(PROSE) ? "" : line.trim());

  for (let i = 0; i < lines.length; i++) {
    const cur = markup(lines[i]);
    const next = i < lines.length - 1 ? markup(lines[i + 1]) : null;

    result.push(
      lines[i].startsWith(PROSE) ? lines[i].slice(PROSE.length) : lines[i],
    );

    // Always insert a blank line after the XML declaration.
    if (i === 0 && /^<\?xml(?:\s|\?>)/.test(cur)) {
      result.push("");
      continue;
    }

    if (ctx.blankLines === "few") continue;

    if (ctx.blankLines === "some") {
      // Blank before section/environment opening tags (the most common readable spacing).
      if (cur.startsWith("</") && next !== null && next.startsWith("<")) {
        const nextTag = /^<([^\s>/]+)/.exec(next)?.[1];
        if (nextTag && newlineTags.includes(nextTag)) result.push("");
      } else if (/^<title[\s>]/.test(cur) && cur.includes("</title>")) {
        // Blank after a complete single-line <title>...</title>.
        // Don't fire for the opening tag of a multi-line expanded title — that
        // would inject a blank line between the open tag and the title text.
        result.push("");
      }
    } else if (ctx.blankLines === "many") {
      // Blank after every closing tag, or between consecutive opening tags.
      if (
        cur.startsWith("</") ||
        (cur.startsWith("<") && next !== null && next.startsWith("<"))
      ) {
        result.push("");
      }
    }
  }

  return result;
}

// ─── Inline serialization ─────────────────────────────────────────────────────

function inlineSerialize(children: ElementContent[]): string {
  return children
    .map((c) => {
      if (c.type === "text") return escText(c.value);
      if (c.type === "element") return inlineEl(c);
      if (c.type === "comment") return `<!--${c.value}-->`;
      if (c.type === "cdata") return `<![CDATA[${c.value}]]>`;
      if (c.type === "instruction") return instructionStr(c);
      return "";
    })
    .join("");
}

function instructionStr(node: Instruction): string {
  return `<?${node.name}${node.value ? " " + node.value : ""}?>`;
}

function inlineEl(node: Element): string {
  if (isEmptyElement(node)) return selfClose(node);
  return `${openTag(node)}${inlineSerialize(node.children)}</${node.name}>`;
}

// ─── Token collection and reflow ──────────────────────────────────────────────

function collectTokens(children: (RootContent | ElementContent)[]): string[] {
  // Produces a flat list of reflow tokens: words from text nodes, and serialized
  // inline elements treated as opaque single tokens. Whether two neighbors are
  // separated is significant to the rendered text, so anything with no whitespace
  // between it in the source stays in one token (and so can't gain a space or a
  // line break): "(<m>x</m>)" must not become "( <m>x</m> )".
  const tokens: string[] = [];
  // True when the previous node ended with no trailing whitespace.
  let touching = false;
  const add = (tok: string, merge: boolean) => {
    if (merge && tokens.length > 0) tokens[tokens.length - 1] += tok;
    else tokens.push(tok);
  };
  for (const c of children) {
    if (c.type === "text") {
      const words: string[] = c.value
        .split(/\s+/)
        .filter((w: string) => w.length > 0);
      for (let j = 0; j < words.length; j++) {
        const w = escText(words[j]);
        // Sentence punctuation merges onto the previous token even across
        // whitespace, so it never dangles at the start of a line.
        const merge =
          j === 0 &&
          ((touching && !/^\s/.test(c.value)) || /^[.,;:!?]/.test(w));
        add(w, merge);
      }
      touching = !/\s$/.test(c.value);
    } else if (c.type !== "doctype") {
      add(inlineSerialize([c]), touching);
      touching = true;
    }
  }
  return tokens;
}

function reflowTokens(
  tokens: string[],
  printWidth: number,
  indentLen: number,
  breakSentences: boolean,
): string[] {
  if (tokens.length === 0) return [];
  // 0 means no width limit; otherwise floor at 20 so deeply-nested content
  // doesn't produce a zero/negative target when the indent exceeds printWidth.
  const width =
    printWidth === 0 ? Infinity : Math.max(20, printWidth - indentLen);
  const lines: string[] = [];
  let cur = "";

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (cur === "") {
      cur = tok;
    } else if (cur.length + 1 + tok.length <= width) {
      cur += " " + tok;
    } else {
      lines.push(cur);
      cur = tok;
    }
    if (breakSentences && /[.!?]$/.test(tok) && i < tokens.length - 1) {
      lines.push(cur);
      cur = "";
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// ─── Tag building helpers ─────────────────────────────────────────────────────

function openTag(node: Element): string {
  const attrs = buildAttrs(node);
  return attrs ? `<${node.name} ${attrs}>` : `<${node.name}>`;
}

function selfClose(node: Element): string {
  const attrs = buildAttrs(node);
  return attrs ? `<${node.name} ${attrs}/>` : `<${node.name}/>`;
}

function buildAttrs(node: Element): string {
  return buildAttrList(node).join(" ");
}

function buildAttrList(node: Element): string[] {
  return (
    Object.entries(node.attributes || {})
      // v == null (loose equality) covers both null and undefined that can appear
      // in Object.entries output for boolean/valueless XML attributes.
      .map(([k, v]) => (v == null ? k : `${k}="${escAttr(v)}"`))
  );
}

function startTagLines(
  node: Element,
  depth: number,
  ctx: Ctx,
  selfClosing = false,
): string[] {
  const ind = ctx.ind.repeat(depth);
  const attrs = buildAttrList(node);
  const close = selfClosing ? "/>" : ">";
  if (attrs.length === 0) {
    return [`${ind}<${node.name}${close}`];
  }

  const singleLine = `${ind}<${node.name} ${attrs.join(" ")}${close}`;
  if (
    !ctx.breakLongAttributes ||
    ctx.printWidth === 0 ||
    singleLine.length <= ctx.printWidth
  ) {
    return [singleLine];
  }

  const continuationIndent = `${ind}${" ".repeat(node.name.length + 2)}`;
  const lines = [`${ind}<${node.name} ${attrs[0]}`];
  for (const attr of attrs.slice(1)) {
    lines.push(`${continuationIndent}${attr}`);
  }
  lines[lines.length - 1] += close;
  return lines;
}

// ─── Predicates ───────────────────────────────────────────────────────────────

function isEmptyElement(node: Element): boolean {
  // The XML parser always emits text nodes for whitespace between tags, so "empty"
  // means every child is a whitespace-only text node.
  return node.children.every((c) => c.type === "text" && c.value.trim() === "");
}

function meaningfulChildren(node: Element): ElementContent[] {
  // Strip the whitespace-only text nodes the parser emits between elements so
  // the serializer only sees structurally significant children.
  return node.children.filter(
    (c) => !(c.type === "text" && c.value.trim() === ""),
  );
}

function isBlockChild(child: RootContent | ElementContent): boolean {
  if (child.type !== "element") return false;
  const name = child.name;
  // <c> and <pf> are in verbatimTags (inline code) but are always rendered inline,
  // never as a structural block, so they must be excluded before the verbatimTags
  // check below.
  if (name === "c" || name === "pf") return false;
  // Some tag names are reused for both a block-level environment (with content,
  // e.g. the root <pretext> document or a <webwork> exercise) and an inline macro
  // (empty/self-closing, e.g. the <pretext/> logo or an embedded <webwork/>
  // problem reference). An empty element is always the inline-macro usage, so it
  // should flow with the surrounding text like <latex/> rather than force a line
  // break.
  if (isEmptyElement(child)) return false;
  // verbatimTags is included alongside blockTags because structural verbatim elements
  // (<pre>, <program>, etc.) break the inline flow of a <p> just like block elements do.
  return (
    (blockTags.includes(name) || verbatimTags.includes(name)) &&
    !lineEndTags.includes(name)
  );
}

// Like isBlockChild, but for content at the top level of a fragment rather
// than inside a real <p>. isBlockChild is deliberately narrow: tags like
// <title>, <caption>, or <fn> are never legitimate children of a <p>, so it
// doesn't need to recognize them and safely treats them as opaque inline
// tokens if they ever show up there. But those same tags commonly *are* the
// top-level content of a fragment (e.g. a copied `<title>...</title>`), where
// flattening them into a single raw token would skip their normal whitespace
// reflow (see appendSmartPar) instead of just rendering them inline. So at
// the top level, any tag recognized by name in another category — not just
// blockTags/verbatimTags — is dispatched normally rather than flattened.
function isTopLevelBlock(child: RootContent | ElementContent): boolean {
  if (isBlockChild(child)) return true;
  if (child.type !== "element") return false;
  const name = child.name;
  return (
    smartParTags.includes(name) ||
    lineEndTags.includes(name) ||
    parTags.includes(name)
  );
}

function hasBlockChildren(node: Element): boolean {
  return node.children.some((c) => isBlockChild(c));
}

/**
 * Whether an element with no dedicated layout is prose: text alongside markup,
 * like a raw <biblio>, <intertext>, or <feedback>. Display math is excluded
 * because its line breaks matter (reflowing would pull the next line into a
 * LaTeX `%` comment), and so is anything with a heading, which is a structural
 * element holding stray text. The <title> of a raw <biblio> is part of the
 * citation, not a heading.
 */
function hasMixedContent(node: Element): boolean {
  const children = meaningfulChildren(node);
  return (
    !mathDisplay.includes(node.name) &&
    children.some((c) => c.type === "text") &&
    children.some((c) => c.type !== "text") &&
    (node.name === "biblio" ||
      !children.some(
        (c) => c.type === "element" && headingTags.includes(c.name),
      ))
  );
}

/**
 * Removes the line breaks an inline child picked up when its parent was laid out
 * as a block (<m>\n  x\n</m>, which is how such files were previously formatted),
 * so they don't get carried into the flowing text. Inside <m> only the padding
 * goes, for the same reason display math doesn't reflow.
 */
function unexpand(child: ElementContent): ElementContent {
  if (
    child.type !== "element" ||
    isBlockChild(child) ||
    verbatimTags.includes(child.name)
  ) {
    return child;
  }
  const last = child.children.length - 1;
  const children = child.children.map((c, i) => {
    if (c.type !== "text") return c;
    let value = c.value;
    if (i === 0) value = value.replace(/^\s*\n\s*/, "");
    if (i === last) value = value.replace(/\s*\n\s*$/, "");
    if (child.name !== "m") value = value.replace(/\s*\n\s*/g, " ");
    return { ...c, value };
  });
  return { ...child, children };
}

/**
 * The lines of a text node, ready to be indented: leading and trailing blank
 * lines dropped, and the text's own left margin taken off, so that each line
 * keeps only its indentation relative to the others. Whitespace-only text gives
 * []. Line breaks are kept, since in display math a LaTeX `%` comment runs to
 * the end of its line.
 *
 * The text's margin used to be kept on every line but the first. So
 * `<md>\n        a\n        + b\n      </md>` at a shallower depth came out with
 * `a` re-indented and `+ b` left where it was, which pulled the source left of
 * its element and broke the "View Source" annotations of pretextbook.org.
 *
 * The first line needs thought: when the text begins on the opening tag's line
 * (`<me>a % comment\n      b</me>`), its column in the source is unknown, and
 * it has no leading whitespace to measure.
 */
function dedentLines(value: string): string[] {
  // Text that begins on the opening tag's line has a first line with no
  // indentation of its own: it is set flush, and only the later lines decide
  // the margin.
  const onTagLine = !/^[ \t]*\n/.test(value);
  const lines = value
    .replace(/^\s*\n/, "")
    .trimEnd()
    .split("\n");
  if (lines[0] === "") return [];
  const indents = lines
    .filter((line, i) => line.trim() && !(i === 0 && onTagLine))
    .map((line) => line.length - line.trimStart().length);
  const margin = indents.length > 0 ? Math.min(...indents) : 0;
  return lines.map((line, i) =>
    i === 0 && onTagLine ? line.trimStart() : line.slice(margin),
  );
}

// ─── Text escaping ────────────────────────────────────────────────────────────
// The functions above will usually be passed a tree that was produced by parsing xml, so there would not be any special characters.  However, other libraries might forget to escape these, so we include them here just in case.
function escText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}
