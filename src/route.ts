function candidateType(stats: RTCStatsReport, id: unknown, kind: string): RTCIceCandidateType | undefined {
  if (typeof id !== "string" || !id) return;
  const candidate = stats.get(id);
  if (candidate?.type !== kind) return;
  const type: unknown = candidate.candidateType;
  if (type === "host" || type === "srflx" || type === "prflx" || type === "relay") return type;
}

// A succeeded pair can be on standby. Follow only the transport's selection,
// and let the stats snapshot go out of scope without reading any addresses.
export async function connectionPath(pc: RTCPeerConnection): Promise<"Direct" | "Relayed" | "Unknown"> {
  try {
    const stats = await pc.getStats();
    let selected: string | undefined;
    for (const entry of stats.values()) {
      if (entry.type !== "transport") continue;
      const id: unknown = entry.selectedCandidatePairId;
      if (typeof id !== "string" || !id || (selected && selected !== id)) return "Unknown";
      selected = id;
    }
    if (!selected) return "Unknown";
    const pair = stats.get(selected);
    if (pair?.type !== "candidate-pair" || (pair.state !== undefined && pair.state !== "succeeded")) return "Unknown";
    const local = candidateType(stats, pair.localCandidateId, "local-candidate");
    const remote = candidateType(stats, pair.remoteCandidateId, "remote-candidate");
    if (!local || !remote) return "Unknown";
    return local === "relay" || remote === "relay" ? "Relayed" : "Direct";
  } catch {
    return "Unknown";
  }
}
