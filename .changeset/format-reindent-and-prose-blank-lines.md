---
"@pretextbook/format": patch
---

Re-indent every line of multi-line text in a block element, such as text-only display math, not just the first; the rest used to keep their old indentation. Leave the unit tests of a `<program>` (`<tests>`) exactly as written, like other code, rather than re-indenting their first line, which broke the indentation of Python tests. And stop adding blank lines inside paragraphs: with `breakLines: "many"` a wrapped line that began with inline markup (`<m>`, `<xref/>`, ...) was taken for an opening tag and set off by blank lines, and with the default `"some"` a line of a raw `<biblio>` beginning with its `<title>` was too.
