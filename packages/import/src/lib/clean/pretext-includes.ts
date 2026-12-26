// Inlines <xi:include href="..."/> references within a PreTeXt document.
// Modeled on expandTexInputs in upload.ts.

import { dirname, joinPath, normalizePath } from "../project/paths";

// Matches a whole self-closing tag. Other attributes' quoted values are skipped
// whole, so an XPointer that mentions `@href` cannot supply the href and one
// containing `>` cannot end the tag.
const XI_INCLUDE_SOURCE = String.raw`<xi:include(?=\s)(?:[^<>"']|"[^"<]*"|'[^'<]*')*?\shref\s*=\s*(?:"([^"]+)"|'([^']+)')(?:[^<>"']|"[^"<]*"|'[^'<]*')*?\/>`;

const XI_INCLUDE_RE = new RegExp(XI_INCLUDE_SOURCE, "g");

export function resolveIncludeTarget(
  requested: string,
  baseFile: string,
  files: Record<string, string>,
): string | null {
  const baseDir = dirname(baseFile);
  const candidates = [
    requested,
    `${requested}.ptx`,
    `${requested}.xml`,
    baseDir ? joinPath(baseDir, requested) : null,
    baseDir ? joinPath(baseDir, `${requested}.ptx`) : `${requested}.ptx`,
    baseDir ? joinPath(baseDir, `${requested}.xml`) : `${requested}.xml`,
  ].filter((c): c is string => c !== null);

  for (const candidate of candidates) {
    const normalized = normalizePath(candidate);
    if (normalized in files) {
      return normalized;
    }
  }
  return null;
}

// Strip the XML prolog (`<?xml ...?>`) and any leading whitespace; included
// fragments should not introduce a second prolog when inlined.
function stripXmlProlog(content: string): string {
  return content.replace(/^\s*<\?xml[^?]*\?>\s*/, "");
}

export interface PretextIncludeExpansion {
  expandedText: string;
  expandedCount: number;
  missingIncludes: string[];
  /** Paths whose contents were inlined — they are parts, not roots. */
  consumedPaths: string[];
}

export function expandPretextIncludes(
  mainContent: string,
  baseFile: string,
  files: Record<string, string>,
  maxDepth = 5,
): PretextIncludeExpansion {
  let expandedCount = 0;
  const missingIncludes: string[] = [];
  // Chain of files currently being expanded, from the root down to the
  // include being processed right now — used both to detect cycles and, via
  // its top element, as the base each include's own href resolves against.
  const visitStack: string[] = [baseFile];
  const consumed = new Set<string>();

  const expand = (text: string, depth: number): string =>
    text.replace(
      new RegExp(XI_INCLUDE_SOURCE, "g"),
      (whole: string, dq?: string, sq?: string) => {
        const requested = dq ?? sq ?? "";
        const currentBase = visitStack[visitStack.length - 1];
        const target = resolveIncludeTarget(requested, currentBase, files);
        if (!target) {
          if (!missingIncludes.includes(requested)) {
            missingIncludes.push(requested);
          }
          return whole;
        }
        if (visitStack.includes(target) || depth >= maxDepth) {
          // Cycle, or nested past maxDepth: leave the include in place.
          return whole;
        }
        expandedCount += 1;
        consumed.add(target);
        visitStack.push(target);
        const inner = expand(stripXmlProlog(files[target]), depth + 1);
        visitStack.pop();
        return inner;
      },
    );

  const expandedText = expand(mainContent, 1);

  return {
    expandedText,
    expandedCount,
    missingIncludes,
    consumedPaths: [...consumed],
  };
}

/**
 * Every `.ptx`/`.xml` file that some other file `xi:include`s — i.e. the files
 * that are parts of a larger document rather than roots in their own right.
 */
export function collectPretextIncludeTargets(
  files: Record<string, string>,
): Set<string> {
  const included = new Set<string>();
  for (const [path, contents] of Object.entries(files)) {
    XI_INCLUDE_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = XI_INCLUDE_RE.exec(contents)) !== null) {
      const requested = match[1] ?? match[2] ?? "";
      const target = resolveIncludeTarget(requested, path, files);
      if (target && target !== path) {
        included.add(target);
      }
    }
  }
  return included;
}

const PTX_ROOT_RE = /<(pretext|book|article)\b/;

export function findLikelyMainPretextPath(
  files: Record<string, string>,
): string | null {
  const candidates = Object.keys(files)
    .filter((p) => /\.(ptx|xml)$/i.test(p))
    .sort();

  if (candidates.length === 0) {
    return null;
  }

  const withRoot = candidates.find((p) => PTX_ROOT_RE.test(files[p]));
  return withRoot ?? candidates[0];
}
