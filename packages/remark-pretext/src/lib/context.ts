/**
 * Context object passed through the conversion pipeline.
 *
 * Provides handlers with awareness of their position in the tree,
 * enabling context-sensitive formatting decisions.
 */

import type { BlockContent, DefinitionContent, PhrasingContent } from "mdast";
import type {
  RootDivisionType,
  TopLevelDivisionType,
} from "@pretextbook/ptxast";

export interface VisitContext {
  /** Parent node, if any. */
  parent?: BlockContent | DefinitionContent | PhrasingContent;
  /** All ancestor nodes in traversal order. */
  ancestors: (BlockContent | DefinitionContent | PhrasingContent)[];
  /** Nesting depth. */
  depth: number;
  /** Accumulated error/warning messages. */
  messages?: ConversionMessage[];
  /** Raw source markdown (optional, used for delimiter detection). */
  source?: string;
  /** Turns a slice of `source` back into what the author wrote. */
  restoreSource: (text: string) => string;
  /** The division type that a depth-1 heading (`#`) maps to. */
  topLevelDivision: TopLevelDivisionType;
  /** When set, the whole document is wrapped in this root element
   * (`book`/`article`/`slideshow`) and `topLevelDivision` is the root's
   * outermost child division. */
  documentRoot?: RootDivisionType;
  /** Attributes (e.g. from frontmatter `xmlid`/`label`/`component`) to apply
   * to the first root-level division built from the document. */
  topLevelAttributes?: Record<string, string>;
  /** Mutable: set once `topLevelAttributes` has been applied to a division,
   * shared by reference across the recursive conversion of this document. */
  topLevelAttributesApplied?: { done: boolean };
  /** The title of the document's top-level division (or document root), e.g.
   * from frontmatter `title`. When set for a non-root document, depth-1
   * headings no longer supply the top-level title — they start the first
   * subdivision instead (see `headingDepthOffset`). */
  topLevelTitle?: string;
  /** Added to a heading's raw depth when resolving its division type. Set to
   * `1` when `topLevelTitle` supplies the top-level division's title itself,
   * so a depth-1 heading (`#`) resolves one level deeper (the first
   * subdivision) instead of the top-level division. */
  headingDepthOffset?: number;
  /** Raw depth (number of `#`s) of the heading whose division encloses the
   * nodes being converted — `0` when frontmatter `title` stands in for that
   * heading, unset at the document's own top level. A heading at least two
   * deeper than this skips a level and opens a `<paragraphs>`. */
  parentHeadingDepth?: number;
}

export interface ConversionMessage {
  type: "warning" | "error";
  reason: string;
  category: string;
  position?: { line?: number; column?: number };
}
