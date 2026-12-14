import { describe, expect, it } from "vitest";
import { parseMutedServers, withMuted } from "./mutedTools";

describe("parseMutedServers", () => {
  it("reads a stored list and survives junk", () => {
    expect([...parseMutedServers('["a","b"]')]).toEqual(["a", "b"]);
    expect([...parseMutedServers('["a",3]')]).toEqual(["a"]);
    for (const raw of [null, "", "{", '{"a":1}']) expect(parseMutedServers(raw).size).toBe(0);
  });
});

describe("withMuted", () => {
  it("adds and removes ids without touching the original", () => {
    const start = new Set(["a"]);
    expect([...withMuted(start, ["b"], true)]).toEqual(["a", "b"]);
    expect([...withMuted(start, ["a"], false)]).toEqual([]);
    expect([...start]).toEqual(["a"]);
  });

  it("returns the same set when nothing changes", () => {
    const start = new Set(["a"]);
    expect(withMuted(start, ["a"], true)).toBe(start);
    expect(withMuted(start, ["b"], false)).toBe(start);
  });
});
