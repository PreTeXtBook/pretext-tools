---
"@pretextbook/remark-pretext": minor
"@pretextbook/ptxast-util-to-mdast": minor
"@pretextbook/markdown-style-pretext": minor
---

Description lists in Markdown-style PreTeXt. A Pandoc-style definition list (a term on its own line, then lines starting with `: `) converts to a `<dl>`, with each term as the `<title>` of its `<li>`; a trailing `{#id}` on the term gives the item its `xml:id`. Wrap the list in `:::dl{width=narrow}` to set attributes on the `<dl>`, such as the width of the column of terms. Converting PreTeXt back to Markdown writes a `<dl>` the same way, and now keeps a list that sits inside a `<p>` instead of dropping it. The editor completes `:::dl` with a `width` choice and a starter list.
