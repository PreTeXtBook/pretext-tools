/**
 * Import a project straight from a GitHub link.
 *
 * GitHub serves repository archives from `codeload.github.com`, which sends no
 * CORS headers, so a page cannot download one itself. Every browser host — the
 * VS Code web extension, pretext.plus — needs the same small server-side proxy,
 * and this module fixes its contract so they can share one:
 *
 * ```
 * POST <proxyUrl>
 * Content-Type: application/json
 *
 * { "url": "https://codeload.github.com/<owner>/<repo>/zip/<ref>" }
 * ```
 *
 * answered by either the ZIP bytes (any non-JSON content type) or a JSON body
 * `{ "error": "<message for the author>" }`, with any status. A proxy should
 * refuse every URL that does not start with `https://codeload.github.com/`, so
 * it cannot be used to fetch arbitrary pages.
 *
 * The archive comes back as a `File` named `*.zip`, so it goes through the
 * wizard's ordinary ZIP route — exactly as if the author had downloaded the
 * repository and dropped it in.
 */
import JSZip from "jszip";

/** A GitHub link, reduced to what the archive download needs. */
export interface GithubArchiveRef {
  owner: string;
  repo: string;
  /** Branch, tag or commit. Absent means the default branch. */
  ref?: string;
  /** Folder inside the repository to import, without leading or trailing `/`. */
  path?: string;
}

export interface GithubArchiveOptions {
  /** URL of the host's proxy (see the module comment for its contract). */
  proxyUrl: string;
  /** Extra request headers — a CSRF token, say. `Content-Type` is set already. */
  headers?: Record<string, string>;
  /** Passed to `fetch`; `"same-origin"` when the proxy needs the session cookie. */
  credentials?: RequestCredentials;
  /** Give up after this long. Defaults to `DEFAULT_GITHUB_ARCHIVE_TIMEOUT_MS`. */
  timeoutMs?: number;
  /** For environments without a global `fetch`, and for tests. */
  fetchImpl?: typeof fetch;
  /** Aborts the download (the wizard's Cancel button). */
  signal?: AbortSignal;
}

/** A large repository can take a while to pack and send. */
export const DEFAULT_GITHUB_ARCHIVE_TIMEOUT_MS = 60_000;

const GITHUB_HOSTS = new Set(["github.com", "www.github.com"]);
const CODELOAD_HOST = "codeload.github.com";

/** Throw a message fit to show the author as-is. */
function invalid(reason: string): never {
  throw new Error(`Not a GitHub repository link: ${reason}`);
}

function cleanPath(segments: string[]): string | undefined {
  const path = segments.filter(Boolean).join("/");
  return path || undefined;
}

/**
 * Read a GitHub link. Accepts
 *
 * - `https://github.com/<owner>/<repo>` (with or without `.git`, or the scheme)
 * - `…/tree/<ref>` and `…/tree/<ref>/<folder>` — the URL of a folder as GitHub
 *   shows it, which imports only that folder
 * - `…/archive/<ref>.zip` and `…/archive/refs/heads/<branch>.zip`
 * - `https://codeload.github.com/<owner>/<repo>/zip/<ref>`
 * - the shorthand `<owner>/<repo>`
 *
 * In a `/tree/` link the first segment after `tree` is taken as the ref, so a
 * branch whose name contains `/` (`feature/x`) cannot be reached that way: the
 * rest of its name reads as a folder. Its archive link
 * (`…/archive/refs/heads/feature/x.zip`) works, for the whole branch.
 *
 * Throws with a message for the author when the link is none of these.
 */
export function parseGithubUrl(input: string): GithubArchiveRef {
  const text = input.trim();
  if (!text) {
    invalid("the link is empty.");
  }

  // `owner/repo` shorthand. GitHub account names cannot contain a dot, which
  // keeps `gitlab.com/foo` from reading as an owner called `gitlab.com`.
  if (/^[\w-]+\/[\w.-]+$/.test(text)) {
    const [owner, repo] = text.split("/");
    return { owner, repo: repo.replace(/\.git$/, "") };
  }

  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    invalid(`could not read “${text}”.`);
  }

  const host = url.hostname.toLowerCase();
  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => decodeURIComponent(segment));

  if (host === CODELOAD_HOST) {
    // /<owner>/<repo>/zip/<ref…>
    const [owner, repo, kind, ...rest] = segments;
    if (!owner || !repo || kind !== "zip" || rest.length === 0) {
      invalid("expected codeload.github.com/<owner>/<repo>/zip/<ref>.");
    }
    return { owner, repo, ref: stripRefsPrefix(rest.join("/")) };
  }

  if (!GITHUB_HOSTS.has(host)) {
    invalid(`${host} is not github.com.`);
  }

  const [owner, rawRepo, kind, ...rest] = segments;
  if (!owner || !rawRepo) {
    invalid("expected github.com/<owner>/<repo>.");
  }
  const repo = rawRepo.replace(/\.git$/, "");

  if (kind === undefined) {
    return { owner, repo };
  }
  if (kind === "tree") {
    const [ref, ...folder] = rest;
    if (!ref) {
      return { owner, repo };
    }
    const path = cleanPath(folder);
    return path ? { owner, repo, ref, path } : { owner, repo, ref };
  }
  if (kind === "archive") {
    const archive = rest.join("/");
    const match = /^(.+)\.(zip|tar\.gz)$/.exec(archive);
    if (!match) {
      invalid("expected …/archive/<ref>.zip.");
    }
    return { owner, repo, ref: stripRefsPrefix(match[1]) };
  }
  if (kind === "blob") {
    invalid(
      "this links to a single file. Link to the repository or to a folder instead.",
    );
  }
  invalid(`GitHub pages under /${kind}/ are not repositories or folders.`);
}

/** `refs/heads/main` and `refs/tags/v1` name the same thing as `main`/`v1`. */
function stripRefsPrefix(ref: string): string {
  return ref.replace(/^refs\/(heads|tags)\//, "");
}

/** The codeload URL the proxy is asked to fetch. */
export function githubArchiveUrl(ref: GithubArchiveRef): string {
  const encode = (part: string) =>
    part.split("/").map(encodeURIComponent).join("/");
  return `https://${CODELOAD_HOST}/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/zip/${encode(ref.ref ?? "HEAD")}`;
}

/** The name the downloaded archive is given: `<repo>.zip` or `<repo>-<folder>.zip`. */
export function githubArchiveFileName(ref: GithubArchiveRef): string {
  const folder = ref.path?.split("/").pop();
  return `${folder ? `${ref.repo}-${folder}` : ref.repo}.zip`;
}

/**
 * Re-root a GitHub archive: drop the `<repo>-<ref>/` folder GitHub wraps every
 * archive in and, when `path` is given, keep only that folder's contents.
 *
 * Throws when `path` holds no files, which is what a mistyped folder or a
 * branch name containing `/` looks like from here.
 */
export async function rerootGithubArchive(
  bytes: Uint8Array | ArrayBuffer,
  path?: string,
): Promise<Uint8Array> {
  const source = await new JSZip().loadAsync(bytes);
  const entries = Object.values(source.files).filter((entry) => !entry.dir);

  const tops = new Set(entries.map((entry) => entry.name.split("/")[0]));
  const wrapper =
    tops.size === 1 && entries.every((entry) => entry.name.includes("/"))
      ? `${[...tops][0]}/`
      : "";
  const prefix = `${wrapper}${path ? `${path.replace(/^\/+|\/+$/g, "")}/` : ""}`;

  const target = new JSZip();
  let kept = 0;
  for (const entry of entries) {
    if (!entry.name.startsWith(prefix)) {
      continue;
    }
    target.file(
      entry.name.slice(prefix.length),
      await entry.async("uint8array"),
    );
    kept += 1;
  }

  if (kept === 0) {
    throw new Error(
      path
        ? `The repository has no files under “${path}”. Check the folder name. A branch whose name contains “/” cannot be reached from a /tree/ link; use its …/archive/refs/heads/<branch>.zip link instead.`
        : "The repository archive is empty.",
    );
  }
  return target.generateAsync({ type: "uint8array" });
}

/** Does the response body start like a ZIP file (`PK\x03\x04`)? */
function looksLikeZip(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

function errorFromJson(text: string): string | undefined {
  try {
    const body = JSON.parse(text) as { error?: unknown };
    return typeof body.error === "string" && body.error
      ? body.error
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Download a GitHub repository (or one folder of it) through the host's proxy,
 * as a `.zip` `File` ready for the import wizard.
 *
 * Rejects with a message for the author on a bad link, a proxy `{error}`, an
 * HTTP failure, a timeout, or a response that is not a ZIP. Rejects with an
 * `AbortError` when `signal` aborts.
 */
export async function fetchGithubArchive(
  link: string | GithubArchiveRef,
  options: GithubArchiveOptions,
): Promise<File> {
  const {
    proxyUrl,
    headers,
    credentials,
    timeoutMs = DEFAULT_GITHUB_ARCHIVE_TIMEOUT_MS,
    fetchImpl,
    signal,
  } = options;
  const ref = typeof link === "string" ? parseGithubUrl(link) : link;
  const doFetch = fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== "function") {
    throw new Error(
      "This environment has no fetch; pass fetchImpl to fetchGithubArchive.",
    );
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const forwardAbort = () => controller.abort();
  if (signal?.aborted) {
    controller.abort();
  }
  signal?.addEventListener("abort", forwardAbort);

  const repoName = `${ref.owner}/${ref.repo}`;
  let response: Response;
  let bytes: Uint8Array;
  try {
    response = await doFetch(proxyUrl, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      credentials,
      body: JSON.stringify({ url: githubArchiveUrl(ref) }),
      signal: controller.signal,
    });
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    if (timedOut) {
      throw new Error(
        `Downloading ${repoName} from GitHub timed out after ${Math.round(timeoutMs / 1000)}s.`,
      );
    }
    if (signal?.aborted) {
      throw error;
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not reach the GitHub download service: ${detail}`);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forwardAbort);
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("json") || !response.ok || !looksLikeZip(bytes)) {
    const text = new TextDecoder().decode(bytes);
    const message = errorFromJson(text);
    if (message) {
      throw new Error(message);
    }
    if (!response.ok) {
      throw new Error(
        response.status === 404
          ? `GitHub has no repository ${repoName}${ref.ref ? ` at “${ref.ref}”` : ""}, or it is private.${
              // Only a `/tree/<ref>/<folder>` link carries a path, and that is
              // where a branch like `feature/x` gets cut down to `feature`.
              ref.path
                ? ` If the branch name contains “/”, a /tree/ link cannot reach it: use github.com/${repoName}/archive/refs/heads/<branch>.zip instead, which imports the whole branch.`
                : ""
            }`
          : `Downloading ${repoName} from GitHub failed (HTTP ${response.status}).`,
      );
    }
    throw new Error(
      `Downloading ${repoName} from GitHub did not return a ZIP archive.`,
    );
  }

  const zip = await rerootGithubArchive(bytes, ref.path);
  return new File([zip as BlobPart], githubArchiveFileName(ref), {
    type: "application/zip",
  });
}
