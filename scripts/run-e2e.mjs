/**
 * @pwngh/wormdrive
 *
 * Copyright (c) Preston Neal
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @license MIT
 */

// Retry the entire scenario with a fresh signaling server, port and browser.
// A successful exit means at least one full run passed.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const script = join(dirname(fileURLToPath(import.meta.url)), "smoke-e2e.mjs");
const ATTEMPTS = 3;
// Each retry runs on BASE_PORT + i rather than reusing one port, so a previous
// attempt that wedged its signaling server or left a socket in TIME_WAIT can't
// collide with or poison the next attempt.
const BASE_PORT = 8802;

for (let i = 0; i < ATTEMPTS; i++) {
  const port = String(BASE_PORT + i);
  const res = spawnSync(process.execPath, [script], {
    stdio: "inherit",
    env: { ...process.env, E2E_PORT: port },
  });
  if (res.status === 0) process.exit(0);
  if (i < ATTEMPTS - 1) {
    console.error(`\n[run-e2e] attempt ${i + 1} failed (exit ${res.status}); retrying on a fresh port…\n`);
  }
}
console.error("[run-e2e] e2e failed after all attempts");
process.exit(1);
