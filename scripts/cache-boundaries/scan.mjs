// Finds source files and runs the analyzer over them.
//
// Fail-closed rules: nothing may be skipped or crash silently.
//  - an unreadable file or directory is an ERROR naming its path,
//  - an analyzer crash is an ERROR naming the file,
//  - a symbolic link is not followed, and is reported as a WARNING.

import fs from "node:fs";
import path from "node:path";

import { analyzeSource } from "./analyze.mjs";
import { defaultPolicy, EXCLUDED, SCANNED_EXTENSIONS } from "./policy.mjs";

function isExcluded(directoryName, relPath) {
  return EXCLUDED.some((entry) =>
    entry.name ? entry.name === directoryName : relPath === entry.path,
  );
}

// Node's file system errors already start with their code ("EACCES: ...").
// Add the code only when the message does not contain it.
function describeError(error) {
  const message = String(error?.message ?? error);
  return error?.code && !message.includes(error.code) ? `${error.code}: ${message}` : message;
}

/** A repository-level finding that is not tied to a position inside a file. */
const fileProblem = (file, severity, ruleId, message, hint) => ({
  ruleId,
  severity,
  file,
  line: 1,
  column: 1,
  message,
  hint,
});

/**
 * Walks the whole repository (not just src/) except the explicit EXCLUDED
 * list, so a newly created directory is scanned automatically.
 * Reads the real file system, so untracked files are included too.
 *
 * @returns {{ files: Array<{abs:string, rel:string}>, problems: Array<object> }}
 */
export function collectSourceFiles(root) {
  const files = [];
  const problems = [];

  const visit = (absoluteDir, relativeDir) => {
    let entries;
    try {
      entries = fs.readdirSync(absoluteDir, { withFileTypes: true });
    } catch (error) {
      problems.push(
        fileProblem(
          relativeDir || ".",
          "error",
          "unreadable-directory",
          `Could not read directory "${absoluteDir}": ${describeError(error)}`,
          "Fix the permissions or remove the directory. Files that cannot be read cannot be checked, so the check fails.",
        ),
      );
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const rel = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      const abs = path.join(absoluteDir, entry.name);

      if (entry.isSymbolicLink()) {
        const note = describeSymlink(abs, rel, entry.name);
        if (note) problems.push(note);
      } else if (entry.isDirectory()) {
        if (!isExcluded(entry.name, rel)) visit(abs, rel);
      } else if (entry.isFile() && SCANNED_EXTENSIONS.has(path.extname(entry.name))) {
        files.push({ abs, rel });
      }
    }
  };

  visit(root, "");
  return { files, problems };
}

/**
 * Symbolic links are not followed (that could loop, or escape the repository).
 * Warn about the ones that could hide code: links to directories, and links
 * with a source-file extension (including broken ones). Links to anything
 * else (images, JSON, ...) and links named like an excluded directory are
 * ignored silently.
 */
function describeSymlink(abs, rel, name) {
  if (isExcluded(name, rel)) return undefined;

  let target;
  try {
    target = fs.statSync(abs);
  } catch {
    target = undefined; // broken link
  }

  const hidesDirectory = target?.isDirectory() === true;
  const hidesSourceFile = (target === undefined || target.isFile()) && SCANNED_EXTENSIONS.has(path.extname(name));
  if (!hidesDirectory && !hidesSourceFile) return undefined;

  return fileProblem(
    rel,
    "warning",
    "skipped-symlink",
    `Symbolic link was not followed${target === undefined ? " (and its target does not exist)" : ""}. ` +
      "If its target is inside this repository it is checked under its real path; if it is outside, it is not checked at all.",
    "Replace the link with the real file or directory, or keep the code inside the repository.",
  );
}

export function checkRepository(root, policy = defaultPolicy) {
  const { files, problems } = collectSourceFiles(root);
  const violations = [...problems];

  for (const { abs, rel } of files) {
    let text;
    try {
      text = fs.readFileSync(abs, "utf8");
    } catch (error) {
      violations.push(
        fileProblem(
          rel,
          "error",
          "unreadable-file",
          `Could not read file "${abs}": ${describeError(error)}`,
          "Fix the permissions or remove the file. A file that cannot be read cannot be checked, so the check fails.",
        ),
      );
      continue;
    }

    try {
      violations.push(...analyzeSource(text, rel, policy));
    } catch (error) {
      violations.push(
        fileProblem(
          rel,
          "error",
          "analysis-failed",
          `The checker crashed while analyzing this file: ${describeError(error)}`,
          "This is a bug in the checker or its policy. The file is treated as failing instead of being skipped.",
        ),
      );
    }
  }

  return { filesScanned: files.length, violations };
}
