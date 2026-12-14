/**
 * mdast-to-xast: transforms an mdast Root into an xast Root containing
 * PreTeXt element nodes.
 *
 * Architecture (Phase 1 refactor):
 * - Uses handler dictionaries (blockHandlers, inlineHandlers) for extensibility
 * - Passes VisitContext through the pipeline for handler awareness
 * - Collects conversion messages (warnings/errors) for diagnostics
 *
 * Handles:
 *   - Headings  chapter/section/subsection/subsubsection/paragraphs elements
 *     (via recursive section nesting)
 *   - Paragraphs  p elements
 *   - Blockquotes  blockquote elements
 *   - Lists  ol/ul elements with li children
 *   - Definition lists (`Term` / `: text`)  dl elements with titled li children
 *   - Fenced code  program elements
 *   - GFM pipe tables  tabular elements
 *   - Display math (custom parser or mdast `math` nodes)  md elements
 *   - Container directives (remark-directive)  theorem/proof/example/... elements
 *   - Inline: text, emphasis, strong, inlineCode, custom `math` nodes
 *   - Raw PreTeXt tags (block and inline), via `raw-pretext.ts`
 */

import type {
  Root as MdastRoot,
  Content,
  BlockContent,
  DefinitionContent,
  PhrasingContent,
  Paragraph,
  Heading,
  Text,
  Strong,
  Emphasis,
  Html,
  InlineCode,
  Link,
  List,
  ListItem,
  Blockquote as MdastBlockquote,
  Code,
  Table,
  TableRow,
  AlignType,
} from "mdast";
import type { ContainerDirective, LeafDirective } from "mdast-util-directive";
import type { DefListNode, DefListTermNode } from "mdast-util-definition-list";
import { applyHeadingAttributes } from "./heading-attributes.js";
import type { HeadingAttributes } from "./heading-attributes.js";
import type { Math as CustomMath } from "./math-parser.js";
import { parseInlineMarkdown } from "./parse-markdown.js";
import { directiveToPlusInclude } from "./plus-include.js";
import {
  collectRawBlocks,
  findClosingTag,
  parseRawInlineTag,
  parseRawXml,
  VERBATIM_ELEMENTS,
} from "./raw-pretext.js";
import type { RawBlock } from "./raw-pretext.js";
import type { Root } from "xast";
import type { Element } from "xast";
import { getDirectiveSpec, DIRECTIVE_MAP } from "./directive-map.js";
import { buildDirectiveWithSpec } from "./directive-factory.js";
import type { VisitContext, ConversionMessage } from "./context.js";
import type {
  DivisionType,
  ExtraDivisionType,
  RootDivisionType,
  TopLevelDivisionType,
} from "@pretextbook/ptxast";
import {
  divisionTypeAtRelativeDepth,
  divisionTypeAtRootDepth,
  isTitlelessDivisionType,
  isTopLevelDivisionType,
} from "@pretextbook/ptxast";

// ---------------------------------------------------------------------------
// Xast node builders (local helpers for this module)
// ---------------------------------------------------------------------------

type XastText = { type: "text"; value: string };
type XastComment = { type: "comment"; value: string };
type XastChild = Element | XastText | XastComment;

function text(value: string): XastText {
  return { type: "text", value };
}

function el(
  name: string,
  children: XastChild[],
  attributes?: Record<string, string>,
): Element {
  return {
    type: "element",
    name,
    attributes: attributes ?? {},
    children: children as Element["children"],
  };
}

/** Create a value element: single text child holds the raw string content. */
function valueEl(
  name: string,
  value: string,
  attributes?: Record<string, string>,
): Element {
  return el(name, [text(value)], attributes);
}

function comment(value: string): XastComment {
  // XML comments cannot contain '--'; replace to keep output well-formed
  return { type: "comment", value: value.replace(/--/g, "- -") };
}

/** Extract the original source text for a node using its position offsets. */
function nodeSource(node: unknown, ctx: VisitContext): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pos = (node as any)?.position;
  const start: number | undefined = pos?.start?.offset;
  const end: number | undefined = pos?.end?.offset;
  if (ctx.source && start != null && end != null) {
    return ctx.restoreSource(ctx.source.slice(start, end));
  }
  return "";
}

/**
 * Build a <TODO> placeholder for unrecognized block content.
 * Structure: <TODO type="..."><!-- todo: ... --><pre>raw source</pre></TODO>
 * The XML comment is compatible with PreTeXt's author.tools="yes" mechanism.
 * The schema-invalid <TODO> element surfaces as a validation error in the LSP.
 */
function todoBlock(type: string, label: string, rawSource: string): Element {
  return el("TODO", [comment(`todo: ${label}`), valueEl("pre", rawSource)], {
    type,
  });
}

/** Build a <TODO> placeholder for unrecognized inline content, using <c> instead of <pre>. */
function todoInline(type: string, label: string, rawSource: string): Element {
  return el("TODO", [comment(`todo: ${label}`), valueEl("c", rawSource)], {
    type,
  });
}

const LIST_ELEMENTS = new Set(["ul", "ol", "dl"]);

/**
 * Wrap orphaned lists (ul/ol/dl) that don't follow paragraphs in <p> elements.
 * This ensures PreTeXt schema compliance: lists must be inside <p> tags.
 */
function nestListsInParagraphs(elements: Element[]): Element[] {
  const result: Element[] = [];

  for (const elem of elements) {
    if (LIST_ELEMENTS.has(elem.name)) {
      if (result.length > 0 && result[result.length - 1]?.name === "p") {
        // Append list to preceding paragraph
        (result[result.length - 1].children as XastChild[]).push(elem);
      } else {
        // Wrap orphaned list in new <p>
        result.push(el("p", [elem]));
      }
    } else {
      result.push(elem);
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/** Result type for conversion: tree + diagnostic messages. */
export interface ConversionResult {
  tree: Root;
  messages: ConversionMessage[];
}

/** Options controlling heading-to-division conversion. */
export interface MdastToPtxastOptions {
  /** The division type that a depth-1 heading (`#`) maps to. Defaults to `'chapter'`. */
  topLevelDivision?: TopLevelDivisionType;
  /** When set, wrap the whole document in this root element
   * (`book`/`article`/`slideshow`); `topLevelDivision` is then the division a
   * depth-1 heading maps to inside the root. */
  documentRoot?: RootDivisionType;
  /** Attributes (`xml:id`, `label`, `component`) applied to the first
   * root-level division built from the document, e.g. from frontmatter. */
  topLevelAttributes?: Record<string, string>;
  /** Title of the document's top-level division (or document root), e.g.
   * from frontmatter `title`, written as inline markdown. When set for a
   * non-root document, a depth-1 heading (`#`) no longer supplies that title —
   * it starts the first subdivision instead. */
  topLevelTitle?: string;
  /** Turns a slice of `source` back into what the author wrote, if `source`
   * isn't already that (math is tokenized before parsing). */
  restoreSource?: (text: string) => string;
}

/** Transform an mdast Root node into an xast Root node (backwards compatible). */
export function mdastToPtxast(
  tree: MdastRoot,
  source?: string,
  options?: MdastToPtxastOptions,
): Root {
  const result = mdastToPtxastWithDiagnostics(tree, source, options);
  return result.tree;
}

// keep legacy export name for backwards compatibility
export { mdastToPtxast as mdastToXast };

/** Transform an mdast Root node, returning tree + diagnostic messages. */
export function mdastToPtxastWithDiagnostics(
  tree: MdastRoot,
  source?: string,
  options?: MdastToPtxastOptions,
): ConversionResult {
  const messages: ConversionMessage[] = [];
  const restoreSource = options?.restoreSource ?? ((text: string) => text);
  collectRawBlocks(tree, source, restoreSource);
  applyHeadingAttributes(tree, source);
  const ctx: VisitContext = {
    ancestors: [],
    depth: 0,
    messages,
    source,
    restoreSource,
    topLevelDivision: options?.topLevelDivision ?? "chapter",
    documentRoot: options?.documentRoot,
    topLevelAttributes: options?.topLevelAttributes,
    topLevelAttributesApplied: options?.topLevelAttributes
      ? { done: false }
      : undefined,
    topLevelTitle: options?.topLevelTitle,
  };
  const nodes = tree.children as Array<BlockContent | DefinitionContent>;

  // A declared document root (`book`/`article`/`slideshow`) wraps the entire
  // document. Its depth-1 headings have already been resolved to the root's
  // outermost child division (`ctx.topLevelDivision`), so the body converts
  // just like a normal document; we only wrap the result, hoist the
  // frontmatter attributes onto the root element itself, and (if given) give
  // the root its own `<title>` from `topLevelTitle`.
  if (ctx.documentRoot) {
    const attrs = takeTopLevelAttributes(ctx);
    const titleEl = ctx.topLevelTitle
      ? buildTopLevelTitle(ctx.topLevelTitle, ctx)
      : null;
    // Content before the first depth-1 heading has no division of its own
    // (the root's own <title>, if any, isn't a division boundary), so it's
    // wrapped in an <introduction>, same as every other division-building
    // path.
    const { front, rest } = splitDivisionIntroduction(nodes, ctx);
    // A slideshow written with explicit `---` breaks is split on those instead
    // of on heading depth; a deck without any keeps the heading hierarchy
    // (`#` → section, `##` → slide). See `nestSlidesAtBreaks`.
    const bodyChildren =
      ctx.documentRoot === "slideshow" && hasThematicBreak(rest)
        ? nestSlidesAtBreaks(rest, ctx)
        : nestSections(rest, ctx);
    const children = [...(titleEl ? [titleEl] : []), ...front, ...bodyChildren];
    const wrapper = el(ctx.documentRoot, children, attrs);
    return {
      tree: { type: "root", children: [wrapper] as Root["children"] },
      messages,
    };
  }

  // `introduction`/`conclusion` have no `<title>` in the PreTeXt schema, so
  // they can't be produced from a heading like other divisions. Instead, the
  // whole document becomes their (titleless) body, wrapped in a single
  // top-level element; any headings inside become `paragraphs` divisions
  // (divisionTypeAtRelativeDepth already maps every depth to `paragraphs`
  // for these two types). `topLevelTitle` has no title slot to go in, so
  // it's ignored here.
  if (isTitlelessDivisionType(ctx.topLevelDivision)) {
    const attrs = takeTopLevelAttributes(ctx);
    const bodyChildren = nestListsInParagraphs(
      nestSections(nodes, { ...ctx, depth: 1 }, true),
    );
    const wrapper = el(ctx.topLevelDivision, bodyChildren, attrs);
    return {
      tree: { type: "root", children: [wrapper] as Root["children"] },
      messages,
    };
  }

  // With a `topLevelTitle` (e.g. from frontmatter `title:`), the whole
  // document is a single top-level division whose title comes from
  // `topLevelTitle` rather than from a heading. Depth-1 headings (`#`) start
  // its first subdivision instead, so every heading depth resolves one level
  // deeper than usual (`headingDepthOffset`). The title stands in for a
  // depth-0 heading, so `##` straight under it skips a level.
  if (ctx.topLevelTitle) {
    const attrs = takeTopLevelAttributes(ctx);
    const titleEl = buildTopLevelTitle(ctx.topLevelTitle, ctx);
    const childCtx: VisitContext = {
      ...ctx,
      depth: ctx.depth + 1,
      headingDepthOffset: (ctx.headingDepthOffset ?? 0) + 1,
      parentHeadingDepth: 0,
    };
    const { front, rest } = splitDivisionIntroduction(nodes, childCtx);
    const innerChildren = nestListsInParagraphs(
      nestSections(rest, childCtx, true),
    );
    const children = [titleEl, ...front, ...innerChildren];
    const wrapper = el(ctx.topLevelDivision, children, attrs);
    return {
      tree: { type: "root", children: [wrapper] as Root["children"] },
      messages,
    };
  }

  // No document root and no top-level title: depth-1 headings become
  // sibling top-level divisions directly. Content before the first one has
  // no division of its own, so — just like content before a subdivision
  // inside a division (`buildDivision`) — it's wrapped in an <introduction>.
  const { front, rest } = splitDivisionIntroduction(nodes, ctx);
  const children = nestSections(rest, ctx);
  const allChildren = [...front, ...children];
  return {
    tree: { type: "root", children: allChildren as Root["children"] },
    messages,
  };
}

/** Build the `<title>` for `topLevelTitle`, which isn't part of the body. */
function buildTopLevelTitle(title: string, ctx: VisitContext): Element {
  const { tree, source, restoreSource } = parseInlineMarkdown(title);
  return el(
    "title",
    convertInlineNodes(tree, { ...ctx, source, restoreSource }),
  );
}

// ---------------------------------------------------------------------------
// Section nesting
// ---------------------------------------------------------------------------

/**
 * Does this node list contain an explicit `---` slide break?
 *
 * `thematicBreak` has no PreTeXt rendering of its own and is otherwise dropped
 * by `convertBlockSequence`, so treating it as a slide separator inside a
 * slideshow costs nothing elsewhere. A leading `---` cannot reach here: the
 * frontmatter parser consumes that form before parsing.
 */
function hasThematicBreak(
  nodes: Array<BlockContent | DefinitionContent>,
): boolean {
  return nodes.some((node) => node.type === "thematicBreak");
}

/**
 * Split a slideshow body into `<slide>` elements at each `---`.
 *
 * This is the reveal.js / Marp / Pandoc deck dialect: the author marks slide
 * boundaries explicitly, and heading depth carries no structural meaning — a
 * deck where every slide opens with `#` would otherwise collapse into a single
 * section full of empty `<slide>`s.
 *
 * TODO(contribution): implement the partition. The mechanical part is a fold
 * over `nodes` that starts a new group at every `thematicBreak`; the decisions
 * that need PreTeXt judgement are:
 *
 *   - **Title.** If a group opens with a `heading`, that heading is almost
 *     certainly the slide's title — emit it as `<title>` (build it the way
 *     `buildDivision` does: `el("title", convertInlineNodes(heading.children, ctx))`)
 *     and convert the remaining nodes as the body. A group with no leading
 *     heading has no title; `<slide>` permits that, so emitting a titleless
 *     slide is legal.
 *   - **Deeper headings inside a group.** Once `---` is doing the splitting,
 *     a `##` inside a slide is emphasis, not structure. Converting the body
 *     with `convertBlockSequence(rest, ctx, true)` keeps it flat; passing it
 *     through `nestSections` would nest divisions inside a slide, which the
 *     schema does not allow.
 *   - **Content before the first `---`.** `splitDivisionIntroduction` has
 *     already lifted the run before the first *division* into an
 *     `<introduction>`, so what arrives here may still have a leading group.
 *     Treating it as the first slide is the reading that matches how authors
 *     write decks.
 *   - **Empty groups.** Consecutive breaks, or a trailing `---`, produce
 *     groups with no nodes. Dropping them avoids emitting an empty `<slide>`,
 *     which the schema rejects.
 *
 * @param nodes The slideshow body, `---` separators included.
 * @param ctx   The visit context; `ctx.documentRoot` is `"slideshow"` here.
 * @returns One `<slide>` element per group, in document order.
 */
function nestSlidesAtBreaks(
  nodes: Array<BlockContent | DefinitionContent>,
  ctx: VisitContext,
): Element[] {
  // TODO: replace this fallback with the partition described above.
  return nestSections(nodes, ctx);
}

/**
 * Partition a flat list of mdast nodes into divisions, recursively nesting
 * deeper headings inside each one.
 *
 * Subdivisions split at the shallowest heading that opens a real division.
 * A heading that opens a `<paragraphs>` (see `resolveDivisionType`) takes no
 * part in that: a `<paragraphs>` holds only blocks, so its body runs just to
 * the next heading of any depth, and a deeper heading after it becomes a
 * sibling `<paragraphs>` rather than nesting inside it.
 * @param wrapOrphanedLists If true, wrap orphaned lists in <p> elements (for division content)
 */
function nestSections(
  nodes: Array<BlockContent | DefinitionContent>,
  ctx: VisitContext,
  wrapOrphanedLists = false,
): Element[] {
  let hasHeading = false;
  let minDepth = 7;
  for (const node of nodes) {
    if (node.type !== "heading") continue;
    hasHeading = true;
    if (!opensParagraphs(node, ctx))
      minDepth = Math.min(minDepth, (node as Heading).depth);
  }
  if (!hasHeading) {
    return convertBlockSequence(nodes, ctx, wrapOrphanedLists);
  }

  const result: Element[] = [];
  let loose: Array<BlockContent | DefinitionContent> = [];
  let current: {
    heading: Heading;
    body: Array<BlockContent | DefinitionContent>;
    isParagraphs: boolean;
  } | null = null;

  // Nodes outside any division at this level are flushed before the next
  // division opens (and at the end), which keeps document order.
  const flushLoose = () => {
    if (loose.length === 0) return;
    result.push(...convertBlockSequence(loose, ctx, wrapOrphanedLists));
    loose = [];
  };
  const closeCurrent = () => {
    if (!current) return;
    result.push(buildDivision(current.heading, current.body, ctx));
    current = null;
  };

  for (const node of nodes) {
    if (node.type === "heading") {
      const heading = node as Heading;
      const isParagraphs = opensParagraphs(heading, ctx);
      // A deeper heading inside an open subdivision is that subdivision's
      // own content, resolved again against its heading.
      const belongsToCurrent =
        current !== null &&
        !current.isParagraphs &&
        heading.depth > current.heading.depth;
      if ((isParagraphs || heading.depth === minDepth) && !belongsToCurrent) {
        closeCurrent();
        flushLoose();
        current = { heading, body: [], isParagraphs };
        continue;
      }
      // A `<paragraphs>` can't hold a heading.
      if (current?.isParagraphs) closeCurrent();
    }
    if (current) current.body.push(node);
    else loose.push(node);
  }
  closeCurrent();
  flushLoose();
  return result;
}

/**
 * The division a heading opens. That's normally fixed by its depth — relative
 * to `topLevelDivision`, or inside a document root by that root's own
 * hierarchy — but a heading that skips a level below the heading enclosing it
 * (`###` straight under `#`) has no subdivision level to be, and opens a
 * `<paragraphs>` instead. A document's outermost headings have no enclosing
 * heading, so they always go by depth.
 */
function resolveDivisionType(
  heading: Heading,
  ctx: VisitContext,
): DivisionType | ExtraDivisionType {
  if (
    ctx.parentHeadingDepth !== undefined &&
    heading.depth >= ctx.parentHeadingDepth + 2
  ) {
    return "paragraphs";
  }
  const effectiveDepth = heading.depth + (ctx.headingDepthOffset ?? 0);
  return ctx.documentRoot
    ? divisionTypeAtRootDepth(ctx.documentRoot, effectiveDepth)
    : divisionTypeAtRelativeDepth(ctx.topLevelDivision, effectiveDepth);
}

/** True for a heading that opens a `<paragraphs>` (see `resolveDivisionType`). */
function opensParagraphs(
  node: BlockContent | DefinitionContent,
  ctx: VisitContext,
): boolean {
  return (
    node.type === "heading" &&
    resolveDivisionType(node as Heading, ctx) === "paragraphs"
  );
}

function convertBlockSequence(
  nodes: Array<BlockContent | DefinitionContent>,
  ctx: VisitContext,
  wrapOrphanedLists = false,
): Element[] {
  const result: Element[] = [];

  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];

    const converted = convertBlock(node, ctx);
    if (converted === null) continue;

    // Fold display-math-only paragraphs into paragraph flow.
    if (
      converted.name === "p" &&
      converted.children.length === 1 &&
      (converted.children[0] as Element).name === "md"
    ) {
      const md = converted.children[0] as Element;
      const prev = result[result.length - 1];
      const nextConverted =
        i + 1 < nodes.length ? convertBlock(nodes[i + 1], ctx) : null;
      const nextParagraphChildren =
        nextConverted?.name === "p" ? nextConverted.children : null;

      if (prev?.name === "p") {
        (prev.children as XastChild[]).push(md);
        if (nextParagraphChildren) {
          (prev.children as XastChild[]).push(
            ...(nextParagraphChildren as XastChild[]),
          );
          i += 1;
        }
      } else {
        const children: XastChild[] = [md];
        if (nextParagraphChildren) {
          children.push(...(nextParagraphChildren as XastChild[]));
          i += 1;
        }
        result.push(el("p", children));
      }

      continue;
    }

    // Nest lists inside preceding paragraphs (PreTeXt spec requires lists in <p> tags)
    if (LIST_ELEMENTS.has(converted.name) && result.length > 0) {
      const prev = result[result.length - 1];
      if (prev?.name === "p") {
        // Append list to preceding paragraph
        (prev.children as XastChild[]).push(converted);
        continue;
      }
    }

    result.push(converted);
  }

  // Wrap any remaining orphaned lists only if requested (inside divisions/directives)
  return wrapOrphanedLists ? nestListsInParagraphs(result) : result;
}

function buildDivision(
  heading: Heading,
  body: Array<BlockContent | DefinitionContent>,
  ctx: VisitContext,
): Element {
  const divType = resolveDivisionType(heading, ctx);
  const titleEl = el("title", convertInlineNodes(heading.children, ctx));
  const attrs = getDivisionAttrs(heading, ctx);
  const childCtx: VisitContext = {
    ...ctx,
    depth: ctx.depth + 1,
    parentHeadingDepth: heading.depth,
  };

  // A <paragraphs> holds only blocks (`nestSections` ends its body at the
  // next heading), so there's no subdivision to split an introduction off for.
  if (divType === "paragraphs") {
    return el(
      divType,
      [titleEl, ...convertBlockSequence(body, childCtx, true)],
      attrs,
    );
  }

  // Content between the title and the first subdivision (a deeper heading, or
  // a division-typed leaf directive like `::subsection{ref="x"}`) has no
  // division of its own to live in, so the schema requires it inside an
  // <introduction>.
  const { front, rest } = splitDivisionIntroduction(body, childCtx);

  // Inside divisions, orphaned lists need wrapping (wrapOrphanedLists=true)
  const innerChildren = nestSections(rest, childCtx, true);

  // Also wrap orphaned lists that directly follow the title
  const wrappedChildren = nestListsInParagraphs(innerChildren);

  const children = [titleEl, ...front, ...wrappedChildren];

  return el(divType, children, attrs);
}

/** True for a leaf directive whose name is a PreTeXt division type, e.g.
 * `::subsection{ref="x"}` — an included subdivision, not transcluded content. */
function isDivisionLeafDirective(
  node: BlockContent | DefinitionContent,
): boolean {
  return (
    node.type === "leafDirective" &&
    isTopLevelDivisionType((node as LeafDirective).name)
  );
}

/**
 * Split a division's body at the first subdivision boundary (a heading that
 * opens a real division, or a division-typed leaf directive). Content before
 * that boundary is wrapped in an <introduction>; content from the boundary
 * onward is returned unchanged for normal section nesting.
 *
 * A heading that opens a `<paragraphs>` isn't a boundary: like the
 * `:::paragraphs` directive, it sits among the division's blocks, and lands in
 * the introduction only when a real subdivision follows.
 *
 * `front` is what goes between the division's title and its first
 * subdivision: the `<introduction>`, with any `:::objectives` that
 * `placeObjectives` lifts out of it on either side.
 */
function splitDivisionIntroduction(
  body: Array<BlockContent | DefinitionContent>,
  ctx: VisitContext,
): {
  front: Element[];
  rest: Array<BlockContent | DefinitionContent>;
} {
  const boundary = body.findIndex(
    (node) =>
      (node.type === "heading" && !opensParagraphs(node, ctx)) ||
      isDivisionLeafDirective(node),
  );
  if (boundary <= 0) {
    return { front: [], rest: body };
  }

  const rest = body.slice(boundary);
  const { before, intro, after } = placeObjectives(body.slice(0, boundary));
  const introChildren = nestSections(intro, ctx, true);
  const front = [
    ...nestSections(before, ctx, true),
    ...(introChildren.length > 0 ? [el("introduction", introChildren)] : []),
    ...nestSections(after, ctx, true),
  ];
  return { front, rest };
}

/** True for a `:::objectives` directive (or its indented `Objectives:` form). */
function isObjectivesDirective(
  node: BlockContent | DefinitionContent,
): boolean {
  return (
    node.type === "containerDirective" &&
    (node as ContainerDirective).name.toLowerCase() === "objectives"
  );
}

/**
 * Decide where the `:::objectives` among a division's opening blocks (those
 * before its first subdivision) go. Those blocks become the division's
 * `<introduction>`, but `<objectives>` can't go inside one: in a division with
 * subdivisions the schema has
 *
 *     title, (objectives? & introduction?), subdivisions…, (outcomes? & conclusion?)
 *
 * so an `<objectives>` is the introduction's *sibling*, and the `&` (interleave)
 * lets it come either before or after the introduction. Return the blocks to
 * emit before the `<introduction>` (`before`), the blocks that make it up
 * (`intro`), and the blocks to emit after it (`after`), each in source order.
 *
 * The first `:::objectives` is lifted out. When text leads up to it and it
 * comes right before the first subdivision, it follows the introduction, as
 * the author wrote it; anywhere else (first, or among the text) it comes
 * before the introduction. A division has at most one `<objectives>`, so any
 * further one stays in `intro`, where schema validation flags it.
 */
function placeObjectives(blocks: Array<BlockContent | DefinitionContent>): {
  before: Array<BlockContent | DefinitionContent>;
  intro: Array<BlockContent | DefinitionContent>;
  after: Array<BlockContent | DefinitionContent>;
} {
  const at = blocks.findIndex(isObjectivesDirective);
  if (at < 0) {
    return { before: [], intro: blocks, after: [] };
  }
  const objectives = [blocks[at]];
  const intro = [...blocks.slice(0, at), ...blocks.slice(at + 1)];
  const textLeadsUp = at > 0 && at === blocks.length - 1;
  return textLeadsUp
    ? { before: [], intro, after: objectives }
    : { before: objectives, intro, after: [] };
}

function getHeadingAttrs(heading: {
  data?: unknown;
}): Record<string, string> | undefined {
  const data = heading.data as HeadingAttributes | undefined;
  return data?.id ? { ...data.attributes, "xml:id": data.id } : undefined;
}

/**
 * Combine a heading's own `{#id}` attributes with the document's
 * `topLevelAttributes` (e.g. from frontmatter `xmlid`/`label`/`component`).
 * The frontmatter attributes are consumed at most once, on the first
 * root-level division built from the document; the heading's own attributes
 * take precedence if both set the same one.
 */
function getDivisionAttrs(
  heading: Heading,
  ctx: VisitContext,
): Record<string, string> | undefined {
  const headingAttrs = getHeadingAttrs(heading);
  const frontmatterAttrs = takeTopLevelAttributes(ctx);
  if (!headingAttrs && !frontmatterAttrs) return undefined;
  return { ...frontmatterAttrs, ...headingAttrs };
}

function takeTopLevelAttributes(
  ctx: VisitContext,
): Record<string, string> | undefined {
  if (ctx.depth !== 0) return undefined;
  const tracker = ctx.topLevelAttributesApplied;
  if (!ctx.topLevelAttributes || !tracker || tracker.done) return undefined;
  tracker.done = true;
  return ctx.topLevelAttributes;
}

// ---------------------------------------------------------------------------
// Block converters (using handler dictionary pattern)
// ---------------------------------------------------------------------------

/** Dictionary of block handlers. Maps node type → handler function. */
const blockHandlers: Record<
  string,
  (node: BlockContent | DefinitionContent, ctx: VisitContext) => Element | null
> = {
  paragraph: (node, ctx) => convertParagraph(node as Paragraph, ctx),
  blockquote: (node, ctx) => convertBlockquote(node as MdastBlockquote, ctx),
  list: (node, ctx) => convertList(node as List, ctx),
  defList: (node, ctx) =>
    el("dl", convertDefListItems(node as unknown as DefListNode, ctx)),
  code: (node, ctx) => convertCode(node as Code, ctx),
  table: (node, ctx) => convertTable(node as Table, ctx),
  containerDirective: (node, ctx) =>
    convertContainerDirective(node as ContainerDirective, ctx),
  leafDirective: (node, ctx) =>
    convertLeafDirective(node as LeafDirective, ctx),
  ptxRaw: (node) => (node as unknown as RawBlock).element,
};

function convertBlock(
  node: BlockContent | DefinitionContent,
  ctx: VisitContext,
): Element | null {
  const handler = blockHandlers[node.type];

  if (!handler) {
    if (ctx.messages) {
      ctx.messages.push({
        type: "warning",
        reason: `Unknown block type: ${node.type}`,
        category: "unknown-block-type",
      });
    }
    return todoBlock(
      "unknown-block-type",
      `unknown block type "${node.type}"`,
      nodeSource(node, ctx),
    );
  }

  return handler(node, ctx);
}

function convertParagraph(node: Paragraph, ctx: VisitContext): Element {
  return el("p", convertInlineNodes(node.children, ctx));
}

function convertBlockquote(node: MdastBlockquote, ctx: VisitContext): Element {
  const blocks = (node.children as Array<BlockContent | DefinitionContent>)
    .filter((n) => n.type === "paragraph" || (n.type as string) === "ptxRaw")
    .map((n) => {
      // Pass blockquote as parent context for its paragraph children
      const childCtx = {
        ...ctx,
        ancestors: [...ctx.ancestors, node],
        depth: ctx.depth + 1,
      };
      return convertBlock(n, childCtx) as Element;
    });
  return el("blockquote", blocks);
}

function convertList(node: List, ctx: VisitContext): Element {
  const items = node.children.map((child) => {
    const childCtx = {
      ...ctx,
      ancestors: [...ctx.ancestors, node],
      depth: ctx.depth + 1,
    };
    return convertListItem(child, childCtx);
  });
  return el(node.ordered ? "ol" : "ul", items);
}

function convertListItem(node: ListItem, ctx: VisitContext): Element {
  const children = convertBlockSequence(
    node.children as Array<BlockContent | DefinitionContent>,
    ctx,
  );
  return el("li", children);
}

/**
 * Convert a definition list to the `<li>`s of a PreTeXt `<dl>`:
 *
 * ```markdown
 * Term {#id}
 * : What it means.
 * ```
 *
 * Each term is the `<title>` of an `<li>`, and what follows its `: ` is the
 * rest of that `<li>`. PreTeXt has one title and one body per item, so:
 *
 * - several `: ` under one term are run together, as blocks of the one item;
 * - several terms sharing a `: ` become one title, with a warning.
 *
 * Wrapping the list in `:::dl{width=narrow}` gives the `<dl>` attributes.
 */
function convertDefListItems(node: DefListNode, ctx: VisitContext): Element[] {
  const childCtx = {
    ...ctx,
    ancestors: [...ctx.ancestors, node as never],
    depth: ctx.depth + 1,
  };
  const items: Element[] = [];
  let terms: DefListTermNode[] = [];
  let item: Element | null = null;

  for (const child of node.children) {
    if (child.type === "defListTerm") {
      item = null;
      terms.push(child);
      continue;
    }
    if (!item) {
      item = buildDefListItem(terms, childCtx);
      items.push(item);
      terms = [];
    }
    (item.children as XastChild[]).push(
      ...convertBlockSequence(child.children, childCtx, true),
    );
  }
  return items;
}

/** The `<li>` for a term (or terms), holding only its `<title>` so far. */
function buildDefListItem(
  terms: DefListTermNode[],
  ctx: VisitContext,
): Element {
  if (terms.length > 1 && ctx.messages) {
    ctx.messages.push({
      type: "warning",
      reason: `${terms.length} terms share one description; PreTeXt has one title per item, so they were joined.`,
      category: "definition-list-terms-joined",
      position: terms[0].position?.start,
    });
  }
  const title = terms.flatMap((term, index) => [
    ...(index > 0 ? [text(", ")] : []),
    ...convertInlineNodes(term.children, ctx),
  ]);
  const titled = terms.find((term) => (term.data as HeadingAttributes)?.id);
  return el("li", [el("title", title)], titled && getHeadingAttrs(titled));
}

/**
 * Convert `:::dl{width=narrow}`: the definition list inside, with the
 * directive's attributes on its `<dl>`. Nothing else belongs in one.
 */
function convertDefListDirective(
  node: ContainerDirective,
  ctx: VisitContext,
): Element {
  const childCtx = {
    ...ctx,
    ancestors: [...ctx.ancestors, node],
    depth: ctx.depth + 1,
  };
  const items: Element[] = [];
  let dropped = 0;
  for (const child of node.children) {
    if ((child.type as string) === "defList") {
      items.push(
        ...convertDefListItems(child as unknown as DefListNode, childCtx),
      );
    } else {
      dropped += 1;
    }
  }
  if (dropped > 0 && ctx.messages) {
    ctx.messages.push({
      type: "warning",
      reason: `Dropped ${dropped} node(s) from a dl directive that aren't part of a definition list (a dl has no title or other content).`,
      category: "dropped-content-in-dl",
      position: node.position?.start,
    });
  }
  return el("dl", items, buildDirectiveAttrs(node));
}

function convertCode(node: Code, ctx: VisitContext): Element {
  return valueEl(
    "program",
    node.value,
    node.lang ? { language: node.lang } : undefined,
  );
}

/**
 * Convert a GFM pipe table to a PreTeXt `<tabular>`.
 *
 * - The header row becomes `<row header="yes">`, unless every cell in it is
 *   empty: Markdown can't write a table without a header row, so an empty one
 *   is how a header-less `<tabular>` is written (and how `ptxast-util-to-mdast`
 *   writes one).
 * - Column alignment (`:--`, `:-:`, `--:`) becomes `halign` on the `<tabular>`
 *   when every column agrees, and a `<col halign>` per column otherwise.
 * - Short rows are padded with empty cells to the header's width, as GFM
 *   renders them.
 *
 * Wrapping it in `:::table[Title]{#id}` gives the `<table>` around it.
 */
function convertTable(node: Table, ctx: VisitContext): Element {
  const [head, ...body] = node.children;
  const width = head?.children.length ?? 0;
  const align = Array.from(
    { length: width },
    (_, i): AlignType => node.align?.[i] ?? null,
  );
  const childCtx = {
    ...ctx,
    ancestors: [...ctx.ancestors, node],
    depth: ctx.depth + 1,
  };

  const rows: Element[] = [];
  if (head && !isEmptyTableRow(head)) {
    rows.push(convertTableRow(head, width, childCtx, { header: "yes" }));
  }
  for (const row of body) rows.push(convertTableRow(row, width, childCtx));

  const shared = align.every((a) => a === align[0]) ? align[0] : undefined;
  if (shared) return el("tabular", rows, { halign: shared });
  if (shared === null) return el("tabular", rows);
  const cols = align.map((a) => el("col", [], a ? { halign: a } : undefined));
  return el("tabular", [...cols, ...rows]);
}

function isEmptyTableRow(row: TableRow): boolean {
  return row.children.every((cell) =>
    cell.children.every(
      (child) => child.type === "text" && child.value.trim() === "",
    ),
  );
}

function convertTableRow(
  row: TableRow,
  width: number,
  ctx: VisitContext,
  attributes?: Record<string, string>,
): Element {
  const cells = row.children.map((cell) =>
    el("cell", convertInlineNodes(cell.children, ctx)),
  );
  while (cells.length < width) cells.push(el("cell", []));
  return el("row", cells, attributes);
}

function convertDisplayMath(node: CustomMath, ctx: VisitContext): Element {
  const rows = node.value
    .split(/\\\\|[\r\n]+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (rows.length > 1) {
    return el(
      "md",
      rows.map((line) => valueEl("mrow", line)),
    );
  }
  return valueEl("md", rows[0] ?? "");
}

function convertMathNode(node: CustomMath, ctx: VisitContext): Element | null {
  if (node.meta === "inline") {
    return valueEl("m", node.value);
  }
  return convertDisplayMath(node, ctx);
}

/**
 * Convert a markdown link (`[text](url)`) to a PreTeXt `<url href="...">text</url>`.
 * A link to an id (`[text](#id)`) is a cross-reference, `<xref ref="id">text</xref>`,
 * and with no text (`[](#id)`) PreTeXt fills in the target's own name.
 */
function convertLink(node: Link, ctx: VisitContext): Element {
  const children = convertInlineNodes(node.children, ctx);
  return /^#./.test(node.url)
    ? el("xref", children, { ref: node.url.slice(1) })
    : el("url", children, { href: node.url });
}

// ---------------------------------------------------------------------------
// Leaf directive converters
// ---------------------------------------------------------------------------

/**
 * Convert a leaf directive (`::KIND{ref="id" key=value}`) into a PreTeXt Plus
 * include element (`<plus:KIND ref="id" key=value/>`). Leaf directives are the
 * include syntax for this markdown dialect — a reference to a modular section
 * or asset, expanded by a later assembly step rather than transcluded here.
 *
 * Falls back to the unknown-block placeholder when the directive has no usable
 * name (so nothing is silently dropped).
 */
function convertLeafDirective(
  node: LeafDirective,
  ctx: VisitContext,
): Element | null {
  const include = directiveToPlusInclude(node);
  if (include) return include;
  if (ctx.messages) {
    ctx.messages.push({
      type: "warning",
      reason: `Unnamed leaf directive`,
      category: "unknown-directive",
    });
  }
  return todoBlock(
    "unknown-directive",
    `unnamed leaf directive`,
    nodeSource(node, ctx),
  );
}

// ---------------------------------------------------------------------------
// Container directive converters
// ---------------------------------------------------------------------------

function convertContainerDirective(
  node: ContainerDirective,
  ctx: VisitContext,
): Element | null {
  const spec = getDirectiveSpec(node.name);

  if (!spec) {
    if (ctx.messages) {
      ctx.messages.push({
        type: "warning",
        reason: `Unknown directive: ${node.name}`,
        category: "unknown-directive",
      });
    }
    return todoBlock(
      "unknown-directive",
      `unknown directive "${node.name}"`,
      nodeSource(node, ctx),
    );
  }

  if (spec.category === "list-like") return convertDefListDirective(node, ctx);

  // A division belongs to a division, not to a block: `<paragraphs>` can hold
  // a `<remark>`, but nothing `*-like` can hold a `<paragraphs>`. It's still
  // converted, so nothing is lost, and the schema flags where it ended up.
  const enclosing = ctx.ancestors.find(
    (ancestor) => ancestor.type === "containerDirective",
  ) as ContainerDirective | undefined;
  if (spec.category === "division-like" && enclosing && ctx.messages) {
    ctx.messages.push({
      type: "warning",
      reason: `A ${node.name} can't go inside a ${enclosing.name}; it belongs directly in a division.`,
      category: "misplaced-division",
      position: node.position?.start,
    });
  }

  const attrs = buildDirectiveAttrs(node);
  const directiveChildren = node.children as Array<
    BlockContent | DefinitionContent
  >;
  const { title: titleEl, body } = extractDirectiveLabel(
    directiveChildren,
    ctx,
  );

  const childCtx = {
    ...ctx,
    ancestors: [...ctx.ancestors, node],
    depth: ctx.depth + 1,
  };

  // Phase 2: Use factory pattern - single function applies semantic rules from spec
  return buildDirectiveWithSpec(
    spec,
    attrs,
    titleEl,
    body,
    childCtx,
    (child, ctx) => convertBlock(child, ctx),
    (directive, ctx) => convertContainerDirective(directive, ctx),
  );
}

function extractDirectiveLabel(
  children: Array<BlockContent | DefinitionContent>,
  ctx: VisitContext,
): {
  title: Element | null;
  body: Array<BlockContent | DefinitionContent>;
} {
  const first = children[0];
  if (
    first?.type === "paragraph" &&
    (first as Paragraph & { data?: { directiveLabel?: boolean } }).data
      ?.directiveLabel === true
  ) {
    return {
      title: el(
        "title",
        convertInlineNodes((first as Paragraph).children, ctx),
      ),
      body: children.slice(1),
    };
  }
  return { title: null, body: children };
}

function buildDirectiveAttrs(
  node: ContainerDirective,
): Record<string, string> | undefined {
  const raw = node.attributes ?? {};
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v == null) continue;
    result[k === "id" ? "xml:id" : k] = v;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

// ---------------------------------------------------------------------------
// Inline converters (using handler dictionary pattern)
// ---------------------------------------------------------------------------

/**
 * Determine if an emphasis node uses underscore (_) or asterisk (*) delimiter.
 * Returns 'underscore' or 'asterisk' based on the source text at the node's position.
 * If source is unavailable, defaults to 'asterisk' for backwards compatibility.
 */
function getEmphasisDelimiter(
  node: Emphasis,
  source?: string,
): "underscore" | "asterisk" {
  if (
    !source ||
    node.position?.start?.offset === null ||
    node.position?.start?.offset === undefined
  ) {
    return "asterisk"; // default
  }
  const delimiter = source.charAt(node.position.start.offset);
  return delimiter === "_" ? "underscore" : "asterisk";
}

/** Dictionary of inline handlers. Maps node type → handler function. */
const inlineHandlers: Record<
  string,
  (node: PhrasingContent, ctx: VisitContext) => XastChild | null
> = {
  text: (node, ctx) => text((node as Text).value),
  emphasis: (node, ctx) => {
    const delim = getEmphasisDelimiter(node as Emphasis, ctx.source);
    const tag = delim === "underscore" ? "term" : "em";
    return el(tag, convertInlineNodes((node as Emphasis).children, ctx));
  },
  strong: (node, ctx) =>
    el("alert", convertInlineNodes((node as Strong).children, ctx)),
  inlineCode: (node, ctx) => valueEl("c", (node as InlineCode).value),
  math: (node, ctx) => convertMathNode(node as unknown as CustomMath, ctx),
  link: (node, ctx) => convertLink(node as Link, ctx),
};

function convertInlineNodes(
  nodes: PhrasingContent[],
  ctx: VisitContext,
): XastChild[] {
  const result: XastChild[] = [];

  for (let i = 0; i < nodes.length; i += 1) {
    const raw = convertRawInline(nodes, i, ctx);
    if (raw) {
      result.push(...raw.children);
      i = raw.end;
      continue;
    }
    const converted = convertInline(nodes[i], ctx);
    if (converted !== null) result.push(converted);
  }

  return result;
}

/**
 * Convert the raw PreTeXt tag at `nodes[start]`, along with everything up to
 * its closing tag, returning the index of the last node used. Returns null if
 * it's not a tag or has nothing to close it, leaving it to be flagged.
 */
function convertRawInline(
  nodes: PhrasingContent[],
  start: number,
  ctx: VisitContext,
): { children: XastChild[]; end: number } | null {
  const node = nodes[start];
  if (node.type !== "html") return null;
  const tag = parseRawInlineTag((node as Html).value);
  if (!tag) return null;
  const { opens } = tag;
  if (!opens) {
    return { children: tag.children as XastChild[], end: start };
  }

  const end = findClosingTag(nodes, start, opens.name);
  if (end === -1) return null;

  if (VERBATIM_ELEMENTS.has(opens.name)) {
    const position = {
      start: node.position?.start,
      end: (nodes[end] as Html).position?.end,
    };
    const children = parseRawXml(nodeSource({ position }, ctx));
    return children && { children: children as XastChild[], end };
  }

  const children = convertInlineNodes(nodes.slice(start + 1, end), ctx);
  const element = { ...opens, children: children as Element["children"] };
  return { children: [element], end };
}

function convertInline(
  node: PhrasingContent,
  ctx: VisitContext,
): XastChild | null {
  const handler = inlineHandlers[node.type];

  if (!handler) {
    if (ctx.messages) {
      ctx.messages.push({
        type: "warning",
        reason: `Unknown inline type: ${node.type}`,
        category: "unknown-inline-type",
      });
    }
    return todoInline(
      "unknown-inline-type",
      `unknown inline type "${node.type}"`,
      nodeSource(node, ctx),
    );
  }

  // Pass context with this node added to ancestors, but parent unchanged
  const childCtx = { ...ctx, ancestors: [...ctx.ancestors, node] };
  return handler(node, childCtx);
}
