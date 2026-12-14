import { describe, expect, it } from "vitest";
import {
  CURATED_ASK_TOOLS,
  CURATED_CATEGORIES,
  curatedByName,
  matchesSearch,
  mcpServerIcon,
  CURATED_ENTRIES,
  CURATED_META,
  curatedInDisplayOrder,
  initialToolPermissions,
  isSeededAskTool,
  repairCuratedArgs,
} from "./curatedMcp";
import { RESEARCH_TOOL_CATALOG_IDS } from "./researchModes";

describe("repairCuratedArgs", () => {
  it("pins the mcp SDK below 2.0 for a Web Reader row installed without the pin", () => {
    expect(repairCuratedArgs("uvx", ["mcp-server-fetch"])).toEqual([
      "--with",
      "mcp<2",
      "mcp-server-fetch",
    ]);
  });

  it("leaves an already-pinned row untouched", () => {
    expect(repairCuratedArgs("uvx", ["--with", "mcp<2", "mcp-server-fetch"])).toBeNull();
  });

  it("ignores other uvx servers and every npx server", () => {
    expect(repairCuratedArgs("uvx", ["wikipedia-mcp"])).toBeNull();
    expect(repairCuratedArgs("npx", ["-y", "openalex-mcp"])).toBeNull();
  });

  it("keeps the curated Web Reader entry in sync with the repair", () => {
    const fetchEntry = CURATED_ENTRIES.find((e) => e.id === "curated:fetch");
    if (fetchEntry?.install.kind !== "uvx") throw new Error("Web Reader must stay a uvx install");
    expect(repairCuratedArgs("uvx", fetchEntry.install.args)).toBeNull();
  });
});

describe("initial tool permissions", () => {
  it("asks before MarkItDown converts anything, since it can read local files", () => {
    expect(initialToolPermissions("curated:markitdown")).toEqual({ convert_to_markdown: "ask" });
    expect(initialToolPermissions("curated:calculator")).toEqual({});
  });

  it("tells an install default apart from the student's own choice", () => {
    expect(isSeededAskTool("MarkItDown", "convert_to_markdown")).toBe(true);
    expect(isSeededAskTool("Filesystem", "write_file")).toBe(false);
  });

  it("only seeds tools for servers that are in the catalog", () => {
    for (const id of Object.keys(CURATED_ASK_TOOLS)) expect(CURATED_META[id]).toBeDefined();
  });
});

describe("server icons", () => {
  it("gives every Google service its own icon", () => {
    const names = ["Gmail", "Google Calendar", "Google Tasks", "Google Drive", "Google Docs", "Google Sheets"];
    expect(new Set(names.map(mcpServerIcon)).size).toBe(names.length);
  });
});

describe("searching the catalog", () => {
  it("ignores case and accents, and needs every word", () => {
    expect(matchesSearch("musica PDF", "Convierte Música y pdf")).toBe(true);
    expect(matchesSearch("pdf slides", "Reads PDF files")).toBe(false);
    expect(matchesSearch("  ", "anything")).toBe(true);
  });

  it("finds the curated entry behind an installed server", () => {
    expect(curatedByName("pubmed")?.id).toBe("curated:pubmed");
    expect(curatedByName("My own server")).toBeUndefined();
  });

  it("files every curated server under a known category", () => {
    for (const meta of Object.values(CURATED_META)) expect(CURATED_CATEGORIES).toContain(meta.category);
  });
});

describe("Discover ordering", () => {
  it("describes every curated server, and only those", () => {
    expect(Object.keys(CURATED_META).sort()).toEqual(CURATED_ENTRIES.map((e) => e.id).sort());
  });

  it("puts the no-account servers before the ones that need a key", () => {
    const all = curatedInDisplayOrder();
    expect(all).toHaveLength(CURATED_ENTRIES.length);
    const firstAccount = all.findIndex((e) => CURATED_META[e.id].group === "account");
    expect(all.slice(0, firstAccount).every((e) => CURATED_META[e.id].group === "start")).toBe(true);
    expect(all.slice(firstAccount).every((e) => CURATED_META[e.id].group === "account")).toBe(true);
  });

  it("only calls a server 'start here' when it asks for no key", () => {
    for (const e of curatedInDisplayOrder("start")) {
      expect(e.requiredEnv.filter((v) => v.isRequired)).toEqual([]);
      expect(CURATED_META[e.id].needs).not.toBe("key");
    }
  });

  it("keeps the research toolset keyless and curated", () => {
    for (const id of RESEARCH_TOOL_CATALOG_IDS) expect(CURATED_META[id]?.group).toBe("start");
  });
});
