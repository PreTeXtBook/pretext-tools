import * as path from "path";
import { TextDocument } from "vscode-languageserver-textdocument";
import { resolveRootSourcesFromManifest } from "../../project-manifest";
import {
  projectFileUris,
  readProjectFile,
  readProjectText,
  uriToPath,
} from "../project-files";
import { isProjectPtx } from "../projectPtx/is-project-ptx";

/**
 * The root source files of every project in the snapshot: each `project.ptx`
 * resolved through the shared manifest resolver (so this agrees with
 * validation and the outline on where a book starts). A workspace with no
 * manifest falls back to every `main.ptx` it contains.
 */
function getRootDocuments(): string[] {
  const roots = new Set<string>();
  const uris = projectFileUris();
  for (const uri of uris) {
    if (!isProjectPtx(uri)) {
      continue;
    }
    const manifest = readProjectText(uri);
    if (manifest === undefined) {
      continue;
    }
    const projectRoot = path.dirname(uriToPath(uri));
    for (const root of resolveRootSourcesFromManifest(manifest, projectRoot)) {
      roots.add(root);
    }
  }
  if (roots.size === 0) {
    for (const uri of uris) {
      if (/\/main\.ptx$/.test(uri)) {
        roots.add(uriToPath(uri));
      }
    }
  }
  return [...roots];
}

// define a type for the array of labels:
type LabelArray = [string, string, string][];

/**
 * Search through a project to find all xml:id's.  Start with each root source
 * file and include any file that is xi:included up to a depth of 5. Reads go
 * through the project snapshot, never the filesystem.
 */
export function getReferences(): LabelArray {
  let references: LabelArray = [];
  let files = getRootDocuments();
  const visited = new Set<string>();
  let depth = 0;
  while (depth < 5 && files.length > 0) {
    let newFiles: string[] = [];
    for (const file of files) {
      if (visited.has(file)) {
        continue;
      }
      visited.add(file);
      const text = readProjectFile(file);
      if (text === undefined) {
        continue;
      }
      let regex = /<xi:include\s+href="([^"]+)"/g;
      let matches = [...text.matchAll(regex)];
      newFiles = newFiles.concat(
        matches.map((match) => path.resolve(path.dirname(file), match[1])),
      );
      regex = /<(\w*?)\s(.*?)xml:id="([^"]+?)"/g;
      matches = [...text.matchAll(regex)];
      const posixFile = file.replace(/\\/g, "/");
      references = references.concat(
        matches.map((match) => [match[3], match[1], posixFile]),
      );
    }
    files = newFiles;
    depth++;
  }
  console.log("Finished collecting references, reached depth of ", depth);
  return references;
}

export function isPublicationPtx(document: TextDocument): boolean {
  // Look for a starting tag of <publication> in the file.
  let fileContents = document.getText();
  let regex = /<publication>/;
  return regex.test(fileContents);
}
