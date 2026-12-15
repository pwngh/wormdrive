/**
 * @pwngh/wormdrive
 *
 * Copyright (c) Preston Neal
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE.md file in the root directory of this source tree.
 *
 * @license MIT
 */

// Stage the locked Latin subsets and their licenses for Vite. A missing
// input must fail the build instead of silently publishing fallback fonts.
import { copyFile, mkdir } from "node:fs/promises";

const output = new URL("../public/fonts/", import.meta.url);
const space = new URL("../node_modules/@fontsource-variable/space-grotesk/", import.meta.url);
const mono = new URL("../node_modules/@fontsource/ibm-plex-mono/", import.meta.url);
await mkdir(output, { recursive: true });
for (const [pkg, source, target] of [
  [space, "files/space-grotesk-latin-wght-normal.woff2", "space-grotesk-var.woff2"],
  [space, "LICENSE", "space-grotesk-LICENSE.txt"],
  [mono, "files/ibm-plex-mono-latin-400-normal.woff2", "ibm-plex-mono-400.woff2"],
  [mono, "files/ibm-plex-mono-latin-500-normal.woff2", "ibm-plex-mono-500.woff2"],
  [mono, "LICENSE", "ibm-plex-mono-LICENSE.txt"],
]) {
  await copyFile(new URL(source, pkg), new URL(target, output));
}
