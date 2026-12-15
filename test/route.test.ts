import assert from "node:assert/strict";
import test from "node:test";
import { connectionPath } from "../src/route.ts";

function report(local: unknown, remote: unknown) {
  return new Map<string, unknown>([
    ["transport", { type: "transport", selectedCandidatePairId: "active" }],
    ["backup", { type: "candidate-pair", state: "succeeded", localCandidateId: "turn", remoteCandidateId: "r" }],
    ["turn", { type: "local-candidate", candidateType: "relay" }],
    ["active", { type: "candidate-pair", state: "succeeded", localCandidateId: "l", remoteCandidateId: "r" }],
    ["l", { type: "local-candidate", candidateType: local, get address() { throw Error("Unexpected address read"); } }],
    ["r", { type: "remote-candidate", candidateType: remote }],
  ]);
}

function path(stats: unknown) {
  return connectionPath({ getStats: async () => stats } as RTCPeerConnection);
}

test("only the selected pair determines the path, without reading addresses", async () => {
  assert.equal(await path(report("host", "host")), "Direct");
  assert.equal(await path(report("prflx", "srflx")), "Direct");
  assert.equal(await path(report("relay", "srflx")), "Relayed");
  assert.equal(await path(report("host", "relay")), "Relayed");
});

test("incomplete, ambiguous or unexpected stats never imply a route", async () => {
  for (const key of ["transport", "active", "l", "r"]) {
    const stats = report("host", "relay");
    stats.delete(key);
    assert.equal(await path(stats), "Unknown");
  }
  assert.equal(await path(report("relay", undefined)), "Unknown");
  assert.equal(await path(report("other", "host")), "Unknown");
  assert.equal(await path(report("host", "host").set("r", { type: "local-candidate", candidateType: "host" })), "Unknown");
  assert.equal(await path(report("host", "host").set("second", { type: "transport", selectedCandidatePairId: "backup" })), "Unknown");
});

test("unavailable or rejected stats return Unknown", async () => {
  assert.equal(await connectionPath({} as RTCPeerConnection), "Unknown");
  const pc = { getStats: async () => { throw Error("Unavailable"); } } as RTCPeerConnection;
  assert.equal(await connectionPath(pc), "Unknown");
});
