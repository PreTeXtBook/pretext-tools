import { useState } from "react";
import {
  fetchGithubArchive,
  parseGithubUrl,
  type GithubArchiveOptions,
} from "../lib/github/github-archive";
import type {
  ImportSourceContext,
  ImportSourceProvider,
} from "./import-sources";

export interface GithubArchiveSourceOptions extends Omit<
  GithubArchiveOptions,
  "signal"
> {
  /** Tab text. Defaults to "From GitHub". */
  label?: string;
  /** Source id. Defaults to `"github"`. */
  id?: string;
}

/**
 * A wizard source that imports a public GitHub repository, or one folder of
 * it, from its link. Downloads go through the host's proxy — see
 * `lib/github/github-archive.ts` for the contract it must keep.
 *
 * ```tsx
 * <ImportWizard
 *   sources={[createGithubArchiveSource({ proxyUrl: "/github_archive" })]}
 *   onConfirm={…}
 * />
 * ```
 */
export function createGithubArchiveSource(
  options: GithubArchiveSourceOptions,
): ImportSourceProvider {
  const { label = "From GitHub", id = "github", ...fetchOptions } = options;
  return {
    id,
    label,
    render: (context) => (
      <GithubSourceForm context={context} fetchOptions={fetchOptions} />
    ),
  };
}

function GithubSourceForm({
  context,
  fetchOptions,
}: {
  context: ImportSourceContext;
  fetchOptions: Omit<GithubArchiveOptions, "signal">;
}) {
  // The link lives in the wizard, not here: this form unmounts behind the
  // processing and error screens, and a failed download should come back
  // with the link still in the box, ready to correct.
  const link = typeof context.state === "string" ? context.state : "";
  const setLink = (value: string) => context.setState(value);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = () => {
    let ref;
    try {
      ref = parseGithubUrl(link);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
      return;
    }
    setProblem(null);
    context.run(
      (signal) => fetchGithubArchive(ref, { ...fetchOptions, signal }),
      {
        message: `Downloading ${ref.owner}/${ref.repo}${ref.path ? `/${ref.path}` : ""} from GitHub…`,
      },
    );
  };

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-slate-300 bg-slate-50 p-6"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label className="flex flex-col gap-1 text-sm text-slate-700">
        <span>GitHub repository or folder link</span>
        <input
          // Not type="url": that would reject the owner/repo shorthand.
          type="text"
          inputMode="url"
          value={link}
          placeholder="https://github.com/owner/repo/tree/main/source"
          onChange={(event) => setLink(event.currentTarget.value)}
          aria-invalid={problem ? true : undefined}
          className="rounded border border-slate-300 px-2 py-1.5 font-mono text-sm"
        />
      </label>
      {problem ? (
        <p role="alert" className="text-sm text-red-800">
          {problem}
        </p>
      ) : null}
      <p className="text-xs text-slate-500">
        Public repositories only. A folder link imports just that folder.
      </p>
      <div>
        <button
          type="submit"
          disabled={!link.trim()}
          className="rounded bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-600 disabled:opacity-60"
        >
          Import from GitHub
        </button>
      </div>
    </form>
  );
}
