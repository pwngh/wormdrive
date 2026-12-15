// Check the files in the actual build output, including their declared lengths.
import { readFile } from "node:fs/promises";

for (const name of ["space-grotesk-var", "ibm-plex-mono-400", "ibm-plex-mono-500"]) {
  const file = new URL(`../dist/fonts/${name}.woff2`, import.meta.url);
  const bytes = await readFile(file);
  if (bytes.length < 48 || bytes.toString("ascii", 0, 4) !== "wOF2" || bytes.readUInt32BE(8) !== bytes.length) {
    throw new Error(`Invalid WOFF2 asset: ${name}`);
  }
}
