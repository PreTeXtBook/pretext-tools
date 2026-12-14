---
"@pretextbook/remark-pretext": minor
"@pretextbook/ptxast-util-to-mdast": minor
"@pretextbook/markdown-style-pretext": minor
---

`objectives` and `outcomes` directives for Markdown-style PreTeXt. `:::objectives[Title]{#id}` and `:::outcomes` (or the indented `Objectives:`/`Outcomes:`) convert to PreTeXt's structure for them: an optional `<title>`, then text before the first list as the `<introduction>`, the list itself as a direct child, and text after it as the `<conclusion>`. Any Markdown list works as the list, including a definition list or `:::dl`. One with no list keeps its text as the `<introduction>` and gets a warning, since PreTeXt requires the list. In a division with subdivisions, the objectives become a sibling of the division's `<introduction>` instead of going inside it: after it when the introduction text leads up to them just before the first subdivision, and before it otherwise. Before, either directive converted to an "unknown directive" placeholder. Converting PreTeXt back to Markdown now writes `<objectives>` and `<outcomes>` as these directives, where before they were silently dropped. The editor completes both directives.
