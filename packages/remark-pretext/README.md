# @pretextbook/remark-pretext

A [remark](https://github.com/remarkjs/remark) plugin that transforms **markdown-style PreTeXt** into a [`@pretextbook/ptxast`](../ptxast) tree.

## What is markdown-style PreTeXt?

Standard Markdown extended with [generic directives](https://github.com/remarkjs/remark-directive) to express PreTeXt-specific environments:

```markdown
## Pythagorean Theorem

A paragraph with inline $math$ and **important** terms.

::::theorem[Pythagorean Theorem]{#thm-pythagoras}
For a right triangle with legs $a$, $b$ and hypotenuse $c$:

$$
a^2 + b^2 = c^2
$$

:::proof
Left as an exercise.
:::
::::
```

## Usage

```ts
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkDirective from "remark-directive";
import { remarkPretext } from "@pretextbook/remark-pretext";

const processor = unified()
  .use(remarkParse)
  .use(remarkDirective) // enables ::: directives
  .use(remarkPretext);

const mdast = processor.parse(markdownString);
const ptxast = processor.runSync(mdast, { value: markdownString }); // PtxRoot

// Serialize to XML (use @pretextbook/ptxast-util-to-xml)
```

> **Note:** Use `.runSync()` (or `.run()`) rather than `.parse()` — `.parse()` only runs the parser phase; transformers (including `remarkPretext`) run during the transform phase.

## Headings and the top-level division

Headings map to divisions **relative to a configurable top-level division
type** — `#` always means "the title of this document's top-level division",
and each additional `#` moves one level down the hierarchy:

```
part → chapter → section → subsection → subsubsection → paragraphs
```

(`book`/`article` aren't included — they're document roots, never chosen via
heading depth.) By default the top-level division is `chapter` (`#` →
`<chapter>`, `##` → `<section>`, etc.), matching historical behavior.

There are two ways to change it:

1. **Frontmatter** — add a `division:` field to a leading YAML-style block,
   useful for a standalone markdown document that wants to describe its own
   structure:

   ```markdown
   ---
   division: section
   ---

   # Top-level section

   ## A subsection
   ```

2. **Explicit option** — pass `topLevelDivision` to `remarkPretext` or
   `markdownToPretext` when the caller already knows the context. This takes
   precedence over frontmatter when both are present.

   ```ts
   import { markdownToPretext } from "@pretextbook/remark-pretext";

   markdownToPretext("# Title\n\n## Sub", { topLevelDivision: "section" });
   // → '<section><title>Title</title><subsection>...'
   ```

### Title from frontmatter

By default (no `title:` field), `#` supplies the top-level division's own
title, as shown above. Adding a `title:` field to the frontmatter moves the
title there instead — `#` then starts the top-level division's **first
subdivision**, and every heading resolves one level deeper than usual:

```markdown
---
division: section
title: Limits
---

Some introductory text.

# Part A

A `<subsection>` titled "Part A".
```

```xml
<section>
  <title>Limits</title>
  <introduction>
    <p>Some introductory text.</p>
  </introduction>
  <subsection>
    <title>Part A</title>
    ...
  </subsection>
</section>
```

When `division:` names a document root (`book`/`article`/`slideshow`),
`title:` sets the root element's own `<title>` instead, and `#` keeps its
existing meaning (the root's outermost child division — unaffected by this
field, since it was already one level below the root).

Pass `topLevelTitle` to `remarkPretext` or `markdownToPretext` to set this
explicitly instead; like `topLevelDivision`, it overrides frontmatter when
both are present.

### Section-like divisions

`division:` also accepts a set of section-like types that don't belong to
the part/chapter/.../paragraphs hierarchy: `worksheet`, `exercises`,
`references`, `appendix`, `glossary`, `handout`, `solutions`,
`reading-questions`, `introduction`, and `conclusion`.

`appendix` nests like `chapter` (deeper headings become `section`,
`subsection`, etc.), since the PreTeXt schema allows nested sections inside
an appendix. The rest don't support nested sections, so any heading deeper
than the top-level one becomes a `<paragraphs>` division instead:

```markdown
---
division: worksheet
---

# Worksheet on Limits

## Part A

A `<paragraphs>` division, titled "Part A".
```

### Paragraphs

A heading becomes a `<paragraphs>` in two cases: once the hierarchy is used
up, and whenever it skips a level below the heading enclosing it. `###`
straight under `#`, or `####` under `##`, has no subdivision level to be, so
it's a `<paragraphs>` in that division:

```markdown
# Limits

## One-sided limits

#### Notation

A `<paragraphs>` inside the section, titled "Notation".
```

Under a frontmatter `title:`, the title counts as the enclosing heading, so
`##` straight under it is a `<paragraphs>` too. A document's outermost
headings have nothing enclosing them, so they always go by depth.

A `<paragraphs>` holds only blocks: its text runs to the next heading of any
depth, and a deeper heading after it becomes another `<paragraphs>` beside it.
Text before it stays among the division's own blocks rather than going into an
`<introduction>`, unless a real subdivision (`##` under `#`) follows later.

To end a `<paragraphs>` and carry on with the division's own text, use the
`paragraphs` directive instead:

```markdown
## Course Policies

Some opening text.

:::paragraphs[Attendance]{#p-attendance}
Come to class.
:::

More of the section's own text.
```

Unlike a heading, it has an end, so the division carries on after it, and it
doesn't change what deeper headings mean. It can't hold a heading itself, and
it goes directly in a division: it can hold a `remark` or a `theorem`, but
putting it inside one gets a warning.
Converting back to Markdown (`@pretextbook/ptxast-util-to-mdast`) writes a
`<paragraphs>` as a heading where that heading would read back the same: a
heading that skips a level (or one level down, where the hierarchy has run
out), when nothing but other `<paragraphs>` follows it in its division. It
writes all of a division's `<paragraphs>` as this directive otherwise.

### Attributes from frontmatter

`xmlid:`, `label:`, and `component:` frontmatter fields become `xml:id`,
`label`, and `component` attributes on the document's first top-level
division:

```markdown
---
division: section
xmlid: limits-intro
label: sec-limits-intro
component: limits
---

# Introduction to Limits
```

```xml
<section xml:id="limits-intro" label="sec-limits-intro" component="limits">
  <title>Introduction to Limits</title>
  ...
</section>
```

Pass `topLevelAttributes` to `remarkPretext` or `markdownToPretext` to set
these explicitly instead; like `topLevelDivision`, it overrides frontmatter
when both are present.

## Syntax Rules

- `:::name[optional title]{#id attr=val}` opens a block directive
- `:::` alone closes it
- **Nesting**: use one more colon for the outer container when nesting directives:
  - `::::theorem` containing `:::proof` — use `::::` for theorem, `:::` for proof
- All standard PreTeXt block names are recognised (see `DIRECTIVE_MAP`)
- Inline elements:
  - `*text*` → `<em>`
  - `**text**` → `<alert>` (semantic emphasis in PreTeXt)
  - `` `code` `` → `<c>`
  - `$...$` and `\(...\)` → `<m>`
  - `$$...$$` and `\[...\]` → display math (`<md>`), or `<m>` where display
    math can't go (titles, emphasis, link text)
- Titles take the same inline elements, whether they come from a heading, a
  directive label, or frontmatter `title:`.

### Ids and cross-references

A heading takes an id the way a directive does, in braces at the end of the
line. It becomes the division's `xml:id`, and any other attributes follow it:

```markdown
## My Title {#sec-a}

## Another Title {#sec-b label="sec-another"}
```

The braces must come last and start with the `#id`. Write `\{` for a title that
really does end in `{#id}`.

A link to an id is a cross-reference:

- `[](#sec-a)` → `<xref ref="sec-a"/>`, which PreTeXt fills in with the target's
  own name
- `[this section](#sec-a)` → `<xref ref="sec-a">this section</xref>`

Inline directives (`:name[...]`) aren't read, so a colon in prose like `f:X`
stays text.

### Tables

A GFM pipe table becomes a `<tabular>`. Wrap it in a `table` directive to get
a numbered, titled `<table>`:

```markdown
:::table[Values of $f$]{#tbl-values}
| $x$ | $f(x)$ |
| :-: | -----: |
| 0 | 1 |
| -1 | $|e|$ |
:::
```

- The header row becomes `<row header="yes">`. A header row whose cells are
  all empty means the table has no header.
- Column alignment (`:--`, `:-:`, `--:`) becomes `halign` on the `<tabular>`
  when every column agrees, and a `<col halign>` per column otherwise.
- Cells take the same inline elements as a paragraph. Math is read before the
  table, so `$|x|$` stays in one cell; a literal `|` elsewhere is `\|`.
- For anything a pipe table can't say (borders, widths, `colspan`, paragraphs
  in cells), write a raw `<tabular>` (see below). Converting back to Markdown
  (`@pretextbook/ptxast-util-to-mdast`) does the same: a `<tabular>` becomes a
  pipe table only when nothing would be lost, and stays raw PreTeXt otherwise.

Of GFM's other extensions, none are on: `~~text~~`, bare-URL autolinks and
footnotes stay plain text.

### Description lists

A definition list, written as Pandoc, Quarto and MyST write it, becomes a
`<dl>`: a term on a line of its own, then its description on lines starting
with `: `.

```markdown
Office hours
: Tuesdays 2–3, or by appointment.

Textbook {#textbook}
: _Discrete Mathematics: An Open Introduction_.

    A second paragraph, indented, stays in the same item.
```

```xml
<dl>
  <li><title>Office hours</title><p>Tuesdays 2–3, or by appointment.</p></li>
  <li xml:id="textbook"><title>Textbook</title><p>...</p><p>...</p></li>
</dl>
```

- The term is the item's `<title>`, and takes the same inline elements as any
  other title. A trailing `{#id}` gives the `<li>` its `xml:id`, as on a heading.
- A blank line between the term and its `: ` is allowed. Indent further blocks
  (paragraphs, lists) to keep them in the item.
- PreTeXt has one title and one body per item. Several `: ` lines under one
  term are run together as blocks of that item; several terms sharing one
  description are joined into one title, with a warning.
- For attributes on the list itself, wrap it in a `dl` directive. `width`
  (`narrow`, `medium` or `wide`) sets the width of the column of terms:

  ```markdown
  :::dl{width=narrow}
  Homework
  : 30%

  Final
  : 30%
  :::
  ```

- A definition list isn't read inside a bulleted or numbered list item, or a
  blockquote.

### Raw PreTeXt

PreTeXt can be written directly in the Markdown, for anything without Markdown
syntax of its own. It follows CommonMark's rules for HTML:

- **Tags within a paragraph, heading or title** become elements, and what's
  between them is still Markdown: `<fn>about *this* and $x$</fn>`. The exceptions
  are `<m>`, `<c>` and the other elements holding LaTeX or code, which are left
  as written.
- **A block**, meaning a tag that starts a line and stands alone there, or a
  block-level element like `<figure>`, stays PreTeXt through to its closing tag,
  even past blank lines. Markdown and `$` aren't read inside it. Anything that
  can only be in a paragraph, like a lone `<xref>` line, gets a `<p>`.

Comments (`<!-- ... -->`) are dropped. Tags that don't balance, don't parse, or
aren't PreTeXt (`<br>`, `<div>`) come out as a `<TODO>` holding the source.

## Supported Directives

| Category        | Names                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| theorem-like    | `theorem`, `lemma`, `corollary`, `proposition`, `claim`, `fact`, `conjecture`, `axiom`, `principle`, `hypothesis`, `algorithm` |
| definition-like | `definition`, `notation`                                                                                                       |
| remark-like     | `remark`, `note`, `observation`, `warning`, `insight`, `assemblage`                                                            |
| example-like    | `example`, `question`, `problem`, `exercise`, `activity`, `exploration`, `investigation`, `project`                            |
| proof-like      | `proof`, `case`                                                                                                                |
| solution-like   | `solution`, `hint`, `answer`                                                                                                   |
| figure-like     | `table` (around a pipe table; see [Tables](#tables))                                                                           |
| division-like   | `paragraphs` (see [Paragraphs](#paragraphs))                                                                                   |
| list-like       | `dl` (around a definition list; see [Description lists](#description-lists))                                                   |
