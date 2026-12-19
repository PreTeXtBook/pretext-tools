import type { ReactNode } from "react";

/**
 * What a source tab can do with the wizard. Handed to
 * `ImportSourceProvider.render` on every render of the upload step.
 */
export interface ImportSourceContext {
  /** Hand the wizard a file; it is routed and converted as if it were dropped. */
  submitFile: (file: File) => void;
  /**
   * Fetch a file under the wizard's own processing screen, then convert it.
   * The task receives a signal that aborts when the author presses Cancel; a
   * rejection (other than that abort) lands on the wizard's error screen with
   * its message.
   */
  run: (
    task: (signal: AbortSignal) => Promise<File>,
    options?: { message?: string },
  ) => void;
  /**
   * What this source last passed to `setState`; `undefined` until then. The
   * wizard keeps it, by source `id`, for as long as the wizard is mounted —
   * so a form's contents outlive the source's body, which unmounts behind
   * the processing and error screens and when the author switches tabs. The
   * wizard never reads it; narrow it before use.
   */
  state: unknown;
  /** Replace this source's `state`, re-rendering the upload step. */
  setState: (state: unknown) => void;
}

/**
 * Another way to get a file into the wizard besides the upload drop zone — a
 * URL, a GitHub repository, a host's own file store. When `ImportWizardProps`
 * lists any, the upload step shows tabs: "Upload a file" first, then one per
 * source. Sources only appear on the upload step, so whatever they render is
 * gone once the wizard moves on; keep anything that should survive a failed
 * attempt (a typed link, say) in `ImportSourceContext.state`.
 */
export interface ImportSourceProvider {
  /** Stable identifier, used as the tab's key. */
  id: string;
  /** Tab text, e.g. "From GitHub". */
  label: string;
  /** The tab's body. May return a component element that keeps its own state. */
  render: (context: ImportSourceContext) => ReactNode;
}
