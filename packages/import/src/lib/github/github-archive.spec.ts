import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import {
  fetchGithubArchive,
  githubArchiveFileName,
  githubArchiveUrl,
  parseGithubUrl,
  rerootGithubArchive,
} from "./github-archive";

const PROXY = "https://host.example/github_archive";

/** A ZIP laid out the way GitHub packs a repository. */
async function repoZip(files: Record<string, string>): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [path, content] of Object.entries(files)) {
    zip.file(`book-main/${path}`, content);
  }
  return zip.generateAsync({ type: "uint8array" });
}

async function zipPaths(bytes: Uint8Array | Blob): Promise<string[]> {
  const zip = await new JSZip().loadAsync(bytes);
  return Object.values(zip.files)
    .filter((entry) => !entry.dir)
    .map((entry) => entry.name)
    .sort();
}

const respond = (
  body: BodyInit | null,
  init: ResponseInit & { contentType?: string } = {},
) =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(body, {
        status: init.status ?? 200,
        headers: { "Content-Type": init.contentType ?? "application/zip" },
      }),
  );

describe("parseGithubUrl", () => {
  it.each([
    ["https://github.com/o/r", { owner: "o", repo: "r" }],
    ["github.com/o/r.git", { owner: "o", repo: "r" }],
    ["https://www.github.com/o/r/", { owner: "o", repo: "r" }],
    ["o/r", { owner: "o", repo: "r" }],
    ["https://github.com/o/r/tree/dev", { owner: "o", repo: "r", ref: "dev" }],
    [
      "https://github.com/o/r/tree/main/books/calc?x=1#top",
      { owner: "o", repo: "r", ref: "main", path: "books/calc" },
    ],
    [
      "https://github.com/o/r/archive/refs/heads/main.zip",
      { owner: "o", repo: "r", ref: "main" },
    ],
    [
      "https://github.com/o/r/archive/v1.2.zip",
      { owner: "o", repo: "r", ref: "v1.2" },
    ],
    [
      "https://codeload.github.com/o/r/zip/refs/heads/feature/x",
      { owner: "o", repo: "r", ref: "feature/x" },
    ],
  ])("reads %s", (input, expected) => {
    expect(parseGithubUrl(input)).toEqual(expected);
  });

  it.each([
    ["", /empty/],
    ["https://gitlab.com/o/r", /gitlab\.com is not github\.com/],
    ["gitlab.com/o", /gitlab\.com is not github\.com/],
    ["https://github.com/o", /github\.com\/<owner>\/<repo>/],
    ["https://github.com/o/r/blob/main/a.ptx", /single file/],
    ["https://github.com/o/r/issues", /\/issues\//],
  ])("rejects %s", (input, message) => {
    expect(() => parseGithubUrl(input)).toThrow(message);
  });
});

describe("githubArchiveUrl and githubArchiveFileName", () => {
  it("asks codeload for the default branch when no ref is given", () => {
    expect(githubArchiveUrl({ owner: "o", repo: "r" })).toBe(
      "https://codeload.github.com/o/r/zip/HEAD",
    );
  });

  it("keeps slashes in a ref but encodes the rest", () => {
    expect(githubArchiveUrl({ owner: "o", repo: "r", ref: "feat/a b" })).toBe(
      "https://codeload.github.com/o/r/zip/feat/a%20b",
    );
  });

  it("names the file after the repository and folder", () => {
    expect(githubArchiveFileName({ owner: "o", repo: "r" })).toBe("r.zip");
    expect(
      githubArchiveFileName({ owner: "o", repo: "r", path: "books/calc" }),
    ).toBe("r-calc.zip");
  });
});

describe("rerootGithubArchive", () => {
  it("drops GitHub's wrapper folder", async () => {
    const bytes = await repoZip({ "project.ptx": "<p/>", "src/a.ptx": "<a/>" });
    expect(await zipPaths(await rerootGithubArchive(bytes))).toEqual([
      "project.ptx",
      "src/a.ptx",
    ]);
  });

  it("keeps only the requested folder", async () => {
    const bytes = await repoZip({
      "README.md": "# Repo",
      "books/calc/main.tex": "x",
      "books/calc/img/a.png": "y",
      "books/calculus/other.tex": "z",
    });
    expect(
      await zipPaths(await rerootGithubArchive(bytes, "books/calc/")),
    ).toEqual(["img/a.png", "main.tex"]);
  });

  it("says so when the folder holds nothing", async () => {
    const bytes = await repoZip({ "README.md": "# Repo" });
    await expect(rerootGithubArchive(bytes, "nope")).rejects.toThrow(
      /no files under “nope”/,
    );
  });
});

describe("fetchGithubArchive", () => {
  it("posts the codeload URL to the proxy and returns a re-rooted ZIP", async () => {
    const fetchImpl = respond(
      (await repoZip({ "doc/main.md": "# Hi" })) as BodyInit,
    );
    const file = await fetchGithubArchive(
      "https://github.com/o/r/tree/main/doc",
      { proxyUrl: PROXY, headers: { "X-CSRF-Token": "t" }, fetchImpl },
    );

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(PROXY);
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      "X-CSRF-Token": "t",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(init?.body as string)).toEqual({
      url: "https://codeload.github.com/o/r/zip/main",
    });
    expect(file.name).toBe("r-doc.zip");
    expect(await zipPaths(file)).toEqual(["main.md"]);
  });

  it("surfaces the proxy's {error} message", async () => {
    const fetchImpl = respond(
      JSON.stringify({ error: "Repository too big." }),
      {
        status: 413,
        contentType: "application/json",
      },
    );
    await expect(
      fetchGithubArchive("o/r", { proxyUrl: PROXY, fetchImpl }),
    ).rejects.toThrow("Repository too big.");
  });

  it("explains a 404 without an {error} body", async () => {
    const fetchImpl = respond("Not Found", {
      status: 404,
      contentType: "text/plain",
    });
    await expect(
      fetchGithubArchive("o/r", { proxyUrl: PROXY, fetchImpl }),
    ).rejects.toThrow(/no repository o\/r, or it is private\.$/);
  });

  it("points a folder link's 404 at the archive link, for a branch with “/”", async () => {
    const fetchImpl = respond("Not Found", {
      status: 404,
      contentType: "text/plain",
    });
    // Really branch `feature/x`, folder `book` — read as branch `feature`.
    await expect(
      fetchGithubArchive("https://github.com/o/r/tree/feature/x/book", {
        proxyUrl: PROXY,
        fetchImpl,
      }),
    ).rejects.toThrow(
      /at “feature”, or it is private\. If the branch name contains “\/”.*github\.com\/o\/r\/archive\/refs\/heads\/<branch>\.zip/,
    );
  });

  it("rejects a successful response that is not a ZIP", async () => {
    const fetchImpl = respond("<html>", { contentType: "text/html" });
    await expect(
      fetchGithubArchive("o/r", { proxyUrl: PROXY, fetchImpl }),
    ).rejects.toThrow(/did not return a ZIP/);
  });

  it("reports an unreachable proxy", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(
      fetchGithubArchive("o/r", { proxyUrl: PROXY, fetchImpl }),
    ).rejects.toThrow(
      "Could not reach the GitHub download service: Failed to fetch",
    );
  });

  /** A fetch that never answers, but rejects when its signal aborts. */
  const hanging = () =>
    vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );

  it("times out", async () => {
    await expect(
      fetchGithubArchive("o/r", {
        proxyUrl: PROXY,
        fetchImpl: hanging(),
        timeoutMs: 10,
      }),
    ).rejects.toThrow(/timed out/);
  });

  it("rejects with the abort when the caller cancels", async () => {
    const controller = new AbortController();
    const pending = fetchGithubArchive("o/r", {
      proxyUrl: PROXY,
      fetchImpl: hanging(),
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("does not call the proxy for a bad link", async () => {
    const fetchImpl = respond(null);
    await expect(
      fetchGithubArchive("https://example.com/x", {
        proxyUrl: PROXY,
        fetchImpl,
      }),
    ).rejects.toThrow(/Not a GitHub repository link/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
