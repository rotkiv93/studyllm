/**
 * Servers the student has switched off "for the chat" in the composer's tools picker. Muting leaves the
 * server process running; its tools are just not offered to the model.
 */

const STORAGE_KEY = "studyllm.tools.muted";

export function parseMutedServers(raw: string | null): Set<string> {
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

export function loadMutedServers(): Set<string> {
  try {
    return parseMutedServers(localStorage.getItem(STORAGE_KEY));
  } catch {
    return new Set();
  }
}

export function saveMutedServers(muted: Set<string>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...muted]));
  } catch {
    /* non-fatal: the choice just isn't remembered */
  }
}

/** `muted` with `ids` switched on or off; returns the same set when nothing changes. */
export function withMuted(muted: Set<string>, ids: string[], mute: boolean): Set<string> {
  if (ids.every((id) => muted.has(id) === mute)) return muted;
  const next = new Set(muted);
  for (const id of ids) {
    if (mute) next.add(id);
    else next.delete(id);
  }
  return next;
}
