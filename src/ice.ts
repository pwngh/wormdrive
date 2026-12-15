// Provisioning is optional. Only this origin may supply connection settings.
// Do not persist or log the response: TURN credentials expire.
export function configuredIce(value: unknown, now: number): RTCIceServer[] | null {
  if (!value || typeof value !== "object") return null;
  const { iceServers, expiresAt } = value as { iceServers?: unknown; expiresAt?: number };
  if (!Array.isArray(iceServers) || iceServers.length > 8) return null;
  if (expiresAt !== undefined && (!Number.isSafeInteger(expiresAt) || expiresAt <= now)) return null;
  const result: RTCIceServer[] = [];
  for (const server of iceServers) {
    if (!server || typeof server !== "object") return null;
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    if (!urls.length || urls.length > 8) return null;
    const entry: RTCIceServer = { urls };
    for (const url of urls) {
      if (typeof url !== "string" || url.length > 512 || !/^(?:stun|turn|turns):[^\s@/]+$/.test(url)) return null;
      if (url.startsWith("turn")) {
        if (!expiresAt || typeof server.username !== "string" || !server.username ||
            typeof server.credential !== "string" || !server.credential) return null;
        entry.username = server.username;
        entry.credential = server.credential;
      }
    }
    result.push(entry);
  }
  return result;
}
