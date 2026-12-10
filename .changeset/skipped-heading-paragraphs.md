---
"@pretextbook/remark-pretext": minor
"@pretextbook/ptxast-util-to-mdast": minor
---

In Markdown-style PreTeXt, a heading that skips a level becomes a `<paragraphs>`: `###` straight under `#`, or `####` under `##`, is a titled `<paragraphs>` in that division instead of a subdivision two levels down (which the schema doesn't allow). Under a frontmatter `title:`, `##` straight under it counts as skipping. Text before such a heading stays among the division's blocks instead of going into an `<introduction>`, and a deeper heading after one becomes a sibling `<paragraphs>` rather than nesting inside it, which also fixes the nested `<paragraphs>` produced once the hierarchy ran out.

Converting PreTeXt back to Markdown now writes a `<paragraphs>` in a chapter or section as such a heading when nothing but other `<paragraphs>` follows it, and as a `:::paragraphs` directive otherwise.
