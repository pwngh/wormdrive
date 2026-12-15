// Optional Coturn REST credentials. Configure allocation and bandwidth
// quotas on the separate TURN server. Never bundle its shared secret.
import { createHmac, randomBytes } from "node:crypto";
import { budget } from "./admission.mjs";

const stun = process.env.WORMDRIVE_STUN;
const turn = process.env.WORMDRIVE_TURN;
const secret = process.env.WORMDRIVE_TURN_SECRET;
const issue = budget(120, 60_000);
if ((stun && stun !== "off" && !/^stun:[^\s@/]+$/.test(stun)) ||
    (turn && (!/^turns?:[^\s@/]+$/.test(turn) || !secret))) {
  throw new Error("Check the ICE URLs and TURN secret configuration.");
}

// Only an admitted join can trigger issuance. Charge both credentials to
// the joining source so visitors cannot spend the host's own join budget.
export function settingsForJoin(source) {
  if (!stun && !turn) return {};
  const relay = turn && source.turn() && issue();
  const settings = () => {
    const iceServers = stun && stun !== "off" ? [{ urls: stun }] : [];
    if (!relay) return { iceServers };
    const until = Math.floor(Date.now() / 1000) + 3600;
    const username = until + ":" + randomBytes(12).toString("hex");
    const credential = createHmac("sha1", secret).update(username).digest("base64");
    iceServers.push({ urls: turn, username, credential });
    return { iceServers, expiresAt: until * 1000 };
  };
  return { host: settings(), peer: settings() };
}
