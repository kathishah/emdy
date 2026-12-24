// State files are written to a temp file and renamed into place, so a crash
// mid-write can't leave a truncated file that the next launch reads as empty.
import fs from 'node:fs';

export function writeTextAtomic(filePath: string, text: string) {
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

// A document the person edits keeps its permissions: the temp file takes the
// existing file's mode (falling back to 0o644 for a file being recreated after
// deletion), not the locked-down mode state files get.
export function writeDocumentAtomic(filePath: string, text: string) {
  let mode = 0o644;
  try {
    mode = fs.statSync(filePath).mode & 0o777;
  } catch {
    // Recreating a deleted file.
  }
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode });
  fs.renameSync(tmp, filePath);
}

export function writeJsonAtomic(filePath: string, data: unknown) {
  writeTextAtomic(filePath, JSON.stringify(data, null, 2));
}
