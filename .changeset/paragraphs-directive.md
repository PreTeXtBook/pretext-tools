---
"@pretextbook/remark-pretext": minor
"@pretextbook/ptxast-util-to-mdast": minor
"@pretextbook/markdown-style-pretext": minor
---

A `paragraphs` directive for Markdown-style PreTeXt. `:::paragraphs[Title]{#id}` (or the indented `Paragraphs[Title]:`) puts a `<paragraphs>` anywhere among a division's blocks, where before one could only come from a heading deeper than the hierarchy. Converting PreTeXt back to Markdown now writes a `<paragraphs>` as this directive unless a heading would read back the same, fixing a `<paragraphs>` in a chapter or section coming back as a subdivision. The editor completes `:::paragraphs` with a title placeholder.
