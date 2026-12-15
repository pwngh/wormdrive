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

/**
 * App entry point. A single bundle serves both roles: the URL fragment alone decides
 * whether this tab is the sender (no fragment) or the receiver (a `#r=…&t=…` share link).
 * Routing lives in the hash so the id and token stay out of HTTP requests, referrers, and
 * server access logs when a link is opened. The token then never leaves the client except
 * peer-to-peer over the DTLS data channel — the relay never sees it. The share id, by
 * contrast, is sent to the signaling server as the room key (it must be, to introduce the
 * two browsers); the privacy boundary that matters is keeping the token off every server.
 *
 */

import "./styles.css";
import "./drive.css";
import { initBlackhole } from "./fx/blackhole";
import { mountTools } from "./shell";
import { mountReceiver } from "./receiver";
import { mountSender } from "./sender";

const root = document.getElementById("app");
if (!root) throw new Error("Missing #app root element.");

mountTools();
const params = new URLSearchParams(location.hash.slice(1));
const shareId = params.get("r");
const token = params.get("t");
if (shareId && token) {
  mountReceiver(root, shareId, token);
} else {
  mountSender(root);
}
initBlackhole();

// Never carry a previous receiver or share across a navigation.
window.addEventListener("hashchange", () => location.reload());
