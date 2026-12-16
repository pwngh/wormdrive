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

/**
 * App entry point. A single bundle serves both roles: the URL fragment alone decides
 * whether this tab is the sender (no fragment) or the receiver (a `#r=…&t=…` share link).
 * Browsers omit the fragment from the HTTP request. The receiver sends the room ID
 * to signaling and presents the token to the sender over the WebRTC data channel.
 * Anyone with the complete URL can use the link, including a recipient of a QR code.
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
