---
"@pretextbook/import": minor
---

Import from a GitHub link. `ImportWizard` takes `sources`, extra tabs on its upload step beside the drop zone, each with its own `state` that outlives a failed or cancelled attempt; this package ships one: `createGithubArchiveSource({ proxyUrl })` downloads a public repository, or one folder of it, through a host proxy (`POST {url}` returns a ZIP or `{error}` JSON). `ImportWizard` and `ImportUploadPanel` also take `initialFile`, so a host can hand over a `File` without touching the DOM. The download helpers (`parseGithubUrl`, `fetchGithubArchive`, `rerootGithubArchive`) are exported from the main entry.
