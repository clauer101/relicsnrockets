// Write a generated page only when its content changed.
//
// The generated pages carry a JSON-LD "dateModified" stamp. That stamp changes
// on every build, so comparing raw output would always report a change. Both
// the new and the existing HTML are compared with the stamp normalized away;
// when only the stamp would differ, the file is left untouched and keeps its
// old date.

import { readFile, writeFile } from 'fs/promises';

const DATE_MODIFIED = /"dateModified":\s*"\d{4}-\d{2}-\d{2}"/g;

/**
 * @param {string} outPath  file to write
 * @param {string} html     freshly generated page
 * @returns {Promise<boolean>} true if the file was written
 */
export async function writeIfChanged(outPath, html) {
  let existing = null;
  try {
    existing = await readFile(outPath, 'utf-8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  if (existing !== null) {
    const same =
      existing.replace(DATE_MODIFIED, '"dateModified": ""') ===
      html.replace(DATE_MODIFIED, '"dateModified": ""');
    if (same) {
      console.log(`unchanged ${outPath} (skipped)`);
      return false;
    }
  }

  await writeFile(outPath, html, 'utf-8');
  console.log(`wrote ${outPath} (${html.length.toLocaleString()} bytes)`);
  return true;
}
