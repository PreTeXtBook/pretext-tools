/**
 * @vitest-environment jsdom
 *
 * Getting a file into the wizard without its drop zone: a host-supplied
 * `initialFile`, and `sources` tabs — the shipped GitHub source above all.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { createGithubArchiveSource } from "./github-source";
import { ImportWizard } from "./import-wizard";
import type { ImportSourceProvider } from "./import-sources";

async function repoZipResponse(): Promise<Response> {
  const zip = new JSZip();
  zip.file("notes-main/README.md", "# Unrelated\n");
  zip.file("notes-main/book/notes.md", "# Notes\n\nFrom GitHub.\n");
  return new Response(
    (await zip.generateAsync({ type: "uint8array" })) as BodyInit,
    { headers: { "Content-Type": "application/zip" } },
  );
}

const githubTab = () => screen.getByRole("tab", { name: "From GitHub" });
const linkInput = () =>
  screen.getByLabelText("GitHub repository or folder link");

function importFromGithub(link: string) {
  fireEvent.click(githubTab());
  fireEvent.change(linkInput(), { target: { value: link } });
  fireEvent.click(screen.getByRole("button", { name: "Import from GitHub" }));
}

describe("ImportWizard sources", () => {
  it("shows no tabs when the host adds no sources", () => {
    render(<ImportWizard onConfirm={() => {}} />);
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("offers the drop zone first, then each source", () => {
    const custom: ImportSourceProvider = {
      id: "custom",
      label: "From my drive",
      render: () => <p>Pick from your drive</p>,
    };
    render(
      <ImportWizard
        onConfirm={() => {}}
        sources={[
          custom,
          createGithubArchiveSource({ proxyUrl: "/p", fetchImpl: vi.fn() }),
        ]}
      />,
    );

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Upload a file",
      "From my drive",
      "From GitHub",
    ]);
    expect(
      screen.getByText("Drop a file here, or click to select."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "From my drive" }));
    expect(screen.getByText("Pick from your drive")).toBeTruthy();
    expect(
      screen.queryByText("Drop a file here, or click to select."),
    ).toBeNull();
  });

  it("imports a GitHub folder through the proxy to the review step", async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => repoZipResponse());
    render(
      <ImportWizard
        onConfirm={() => {}}
        sources={[createGithubArchiveSource({ proxyUrl: "/p", fetchImpl })]}
      />,
    );

    importFromGithub("https://github.com/me/notes/tree/main/book");

    await screen.findByText("Import Summary");
    expect(JSON.parse(fetchImpl.mock.calls[0][1]?.body as string)).toEqual({
      url: "https://codeload.github.com/me/notes/zip/main",
    });
    // The source tab is gone with the upload step.
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("shows the proxy's error on the wizard's error screen", async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ error: "GitHub is rate-limiting us." }), {
          status: 502,
          headers: { "Content-Type": "application/json" },
        }),
    );
    render(
      <ImportWizard
        onConfirm={() => {}}
        sources={[createGithubArchiveSource({ proxyUrl: "/p", fetchImpl })]}
      />,
    );

    importFromGithub("me/notes");

    await screen.findByText("Import failed");
    expect(screen.getByText("GitHub is rate-limiting us.")).toBeTruthy();
  });

  it("checks the link before downloading anything", () => {
    const fetchImpl = vi.fn<typeof fetch>();
    render(
      <ImportWizard
        onConfirm={() => {}}
        sources={[createGithubArchiveSource({ proxyUrl: "/p", fetchImpl })]}
      />,
    );

    importFromGithub("https://github.com/me/notes/blob/main/a.md");

    expect(screen.getByRole("alert").textContent).toMatch(/single file/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("cancels a download and returns to the upload step", async () => {
    let aborted = false;
    const fetchImpl = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );
    render(
      <ImportWizard
        onConfirm={() => {}}
        sources={[createGithubArchiveSource({ proxyUrl: "/p", fetchImpl })]}
      />,
    );

    importFromGithub("me/notes");
    expect(
      await screen.findByText("Downloading me/notes from GitHub…"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(aborted).toBe(true));
    expect(screen.getByRole("tablist")).toBeTruthy();
    expect(screen.queryByText("Import failed")).toBeNull();
  });
});

describe("ImportWizard initialFile", () => {
  it("converts a host-supplied file without the drop zone", async () => {
    const file = new File(["# Notes\n\nHanded over.\n"], "notes.md");
    const { rerender } = render(
      <ImportWizard onConfirm={() => {}} initialFile={file} />,
    );

    await screen.findByText("Import Summary");

    // The same File again is not a new import.
    rerender(<ImportWizard onConfirm={() => {}} initialFile={file} />);
    expect(screen.getByText("Import Summary")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
