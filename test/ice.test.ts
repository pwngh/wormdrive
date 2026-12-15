import test from "node:test";
import assert from "node:assert/strict";
import { configuredIce } from "../src/ice.ts";

test("accept explicit host-only, STUN and unexpired ephemeral TURN config", () => {
  assert.deepEqual(configuredIce({ iceServers: [] }, 1000), []);
  const server = { urls: ["turns:example.test:5349?transport=tcp"], username: "fixture", credential: "fixture" };
  const iceServers = [{ urls: ["stun:example.test:3478"] }, server];
  assert.deepEqual(configuredIce({ iceServers, expiresAt: 2000 }, 1000), iceServers);
  for (const expiresAt of [0, 1000, undefined]) assert.equal(configuredIce({ iceServers, expiresAt }, 1000), null);
});

test("reject malformed ICE server objects and unsupported URL schemes", () => {
  for (const server of [null, {}, { urls: "https://example.test" }, { urls: "turn:example.test" }]) {
    assert.equal(configuredIce({ iceServers: [server], expiresAt: 2000 }, 1000), null);
  }
});
