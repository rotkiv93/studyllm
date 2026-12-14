import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import type { McpServerRow } from "../lib/db";
import type { CatalogEntry } from "../lib/mcp";
import {
  CURATED_CATEGORIES,
  CURATED_ENTRIES,
  CURATED_ICONS,
  CURATED_META,
  curatedInDisplayOrder,
  matchesSearch,
  type CuratedCategory,
} from "../lib/curatedMcp";
import {
  clearCatalogCache,
  computeTrustTier,
  getCachedCatalog,
  searchCatalog,
  trustTierLabelKey,
  trustTierTooltipKey,
  type TrustTier,
} from "../lib/mcpCatalog";
import { IconCheck } from "./icons";
import { useT, type MessageKey } from "../lib/i18n";

export interface ResolvedInstall {
  entry: CatalogEntry;
  /** Final npx args (fixed args + resolved positional values). Empty for remote-http. */
  finalArgs: string[];
  /** requiredEnv resolved to concrete values — process env for npx, headers for remote-http. */
  envValues: { name: string; value: string; isSecret: boolean }[];
  trustTier: TrustTier;
}

interface Props {
  servers: McpServerRow[];
  onInstall: (resolved: ResolvedInstall) => Promise<void>;
  /** The panel's search box; also searches the public directory. */
  query: string;
}

const AVATAR_CLASSES = ["avatar-c0", "avatar-c1", "avatar-c2"];

function avatarClass(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash + name.charCodeAt(i)) % AVATAR_CLASSES.length;
  return AVATAR_CLASSES[hash];
}

function looksLikePath(description: string | null): boolean {
  const d = description?.toLowerCase() ?? "";
  return /path|directory|folder/.test(d);
}

function MarketplaceCard({
  entry,
  installed,
  onInstall,
}: {
  entry: CatalogEntry;
  installed: boolean;
  onInstall: () => void;
}) {
  const t = useT();
  const tier = computeTrustTier(entry);
  const unsupported = entry.install.kind === "unsupported";
  const icon = CURATED_ICONS[entry.id];
  // Curated servers get plain-language copy ("what it lets the AI do" + a question to try) and a
  // badge for what they ask of you; registry entries keep the publisher's description.
  const meta = CURATED_META[entry.id];
  return (
    <li className="marketplace-card">
      <div className="marketplace-card-head">
        <span className={`marketplace-card-avatar ${avatarClass(entry.name)}${icon ? " marketplace-card-avatar-icon" : ""}`} aria-hidden="true">
          {icon ?? (entry.name.trim().charAt(0).toUpperCase() || "?")}
        </span>
        <div className="marketplace-card-title">
          <strong>{entry.name}</strong>
          <span className={`trust-badge trust-${tier}`} title={t(trustTierTooltipKey(tier))}>
            {t(trustTierLabelKey(tier))}
          </span>
        </div>
      </div>
      {meta ? (
        <>
          <p className="marketplace-card-desc marketplace-card-desc-full">
            {t(`market.c.${meta.slug}.does` as MessageKey)}
          </p>
          <p className="marketplace-card-try">
            <span>{t("market.tryAsking")}</span>
            “{t(`market.c.${meta.slug}.try` as MessageKey)}”
          </p>
        </>
      ) : (
        <p className="marketplace-card-desc">{entry.description}</p>
      )}
      {entry.install.kind === "unsupported" && (
        <p className="marketplace-unsupported">{entry.install.reason}</p>
      )}
      <div className="marketplace-card-footer">
        {meta ? (
          <span className={`marketplace-needs marketplace-needs-${meta.needs}`}>
            {t(`market.needs.${meta.needs}` as MessageKey)}
          </span>
        ) : (
          <span />
        )}
        {installed ? (
          <span className="marketplace-added">
            <IconCheck size={14} /> {t("market.added")}
          </span>
        ) : (
          <button type="button" className="btn btn-primary btn-sm" disabled={unsupported} onClick={onInstall}>
            {t("market.add")}
          </button>
        )}
      </div>
    </li>
  );
}

export function McpMarketplace({ servers, onInstall, query }: Props) {
  const t = useT();
  const [category, setCategory] = useState<CuratedCategory | "all">("all");
  const [showDirectory, setShowDirectory] = useState(false);
  const [entries, setEntries] = useState<CatalogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [source, setSource] = useState<"live" | "cache">("live");
  const [cacheAgeMs, setCacheAgeMs] = useState<number | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [installTarget, setInstallTarget] = useState<CatalogEntry | null>(null);
  const [envInputs, setEnvInputs] = useState<Record<string, string>>({});
  const [positionalInputs, setPositionalInputs] = useState<string[]>([]);
  const [acknowledged, setAcknowledged] = useState(false);
  const [installBusy, setInstallBusy] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);

  const installedNames = new Set(servers.map((s) => s.name.toLowerCase()));

  const latestSearch = useRef("");

  async function runSearch(q: string) {
    latestSearch.current = q;
    setLoading(true);
    setSearchError(null);
    // Instant paint: show whatever's cached for this query right away, then revalidate live and
    // swap in the fresh results when they land (stale-while-revalidate). The Popular section
    // (curated) renders independently and doesn't wait on either.
    const cached = await getCachedCatalog(q);
    if (latestSearch.current !== q) return;
    setEntries(cached);
    const result = await searchCatalog(q);
    if (latestSearch.current !== q) return;
    setEntries(result.entries);
    setSource(result.source);
    setCacheAgeMs(result.cacheAgeMs);
    setSearchError(result.error);
    setLoading(false);
  }

  // Curated cards filter instantly; the directory is a network search, so it waits for a pause in typing.
  useEffect(() => {
    const timer = setTimeout(() => void runSearch(query.trim()), query ? 400 : 0);
    return () => clearTimeout(timer);
  }, [query]);

  function openInstall(entry: CatalogEntry) {
    setInstallError(null);
    setInstallTarget(entry);
    setEnvInputs(Object.fromEntries(entry.requiredEnv.map((v) => [v.name, v.default ?? ""])));
    setPositionalInputs(
      entry.install.kind === "npx" || entry.install.kind === "uvx"
        ? entry.install.positionalArgs.map((p) => p.default ?? "")
        : [],
    );
    setAcknowledged(false);
  }

  function closeInstall() {
    setInstallTarget(null);
  }

  async function pickFolder(index: number) {
    const picked = await open({ directory: true, multiple: false });
    if (!picked) return;
    setPositionalInputs((prev) => prev.map((v, i) => (i === index ? picked : v)));
  }

  function missingRequirements(entry: CatalogEntry): boolean {
    const missingEnv = entry.requiredEnv.some((v) => v.isRequired && !envInputs[v.name]?.trim());
    const missingPositional =
      (entry.install.kind === "npx" || entry.install.kind === "uvx") &&
      entry.install.positionalArgs.some((_, i) => !positionalInputs[i]?.trim());
    return missingEnv || missingPositional;
  }

  async function confirmInstall() {
    if (!installTarget) return;
    const entry = installTarget;
    const tier = computeTrustTier(entry);
    if (tier !== "official" && !acknowledged) return;
    if (missingRequirements(entry)) return;

    let finalArgs: string[] = [];
    if (entry.install.kind === "npx" || entry.install.kind === "uvx") {
      finalArgs = [...entry.install.args, ...positionalInputs.map((v) => v.trim()).filter(Boolean)];
    }
    const envValues = entry.requiredEnv.map((v) => ({
      name: v.name,
      value: envInputs[v.name] ?? "",
      isSecret: v.isSecret,
    }));

    setInstallBusy(true);
    setInstallError(null);
    try {
      await onInstall({ entry, finalArgs, envValues, trustTier: tier });
      setInstallTarget(null);
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : String(err));
    } finally {
      setInstallBusy(false);
    }
  }

  const searching = query.trim() !== "";
  // Ours paint instantly (a static import) and are hidden once installed: they are on the first tab.
  const curated = curatedInDisplayOrder()
    .filter((e) => !installedNames.has(e.name.toLowerCase()))
    .filter((e) => {
      const { slug, category: c } = CURATED_META[e.id];
      return (
        (category === "all" || category === c) &&
        matchesSearch(query, e.name, t(`market.c.${slug}.does` as MessageKey), t(`market.category.${c}` as MessageKey))
      );
    });
  const groups = CURATED_CATEGORIES.map((c) => ({
    category: c,
    entries: curated.filter((e) => CURATED_META[e.id].category === c),
  })).filter((g) => g.entries.length > 0);
  const curatedNames = new Set(CURATED_ENTRIES.map((e) => e.name.toLowerCase()));
  const directory = entries.filter((e) => !curatedNames.has(e.name.toLowerCase()));
  const directoryOpen = searching || showDirectory;

  return (
    <>
      <div className="conn-chips" role="group" aria-label={t("market.categories")}>
        {(["all", ...CURATED_CATEGORIES] as const).map((c) => (
          <button
            key={c}
            type="button"
            className={`conn-chip${category === c ? " conn-chip-active" : ""}`}
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
          >
            {t(`market.category.${c}` as MessageKey)}
          </button>
        ))}
      </div>

      {groups.map((group) => (
        <section key={group.category} className="conn-section">
          <h3 className="conn-section-title">{t(`market.category.${group.category}` as MessageKey)}</h3>
          <ul className="marketplace-grid">
            {group.entries.map((entry) => (
              <MarketplaceCard key={entry.id} entry={entry} installed={false} onInstall={() => openInstall(entry)} />
            ))}
          </ul>
        </section>
      ))}

      <section className="conn-section">
        {!directoryOpen ? (
          <div className="conn-empty">
            <p>{t("market.directoryHint")}</p>
            <button type="button" className="btn btn-secondary" onClick={() => setShowDirectory(true)}>
              {t("market.directoryShow")}
            </button>
          </div>
        ) : (
          <>
            <h3 className="conn-section-title">{t("market.section.all")}</h3>
            {source === "cache" && !loading && (
              <p className="notice">
                {t("market.cacheNotice", {
                  error: searchError ? t("market.cacheError", { error: searchError }) : "",
                  age:
                    cacheAgeMs != null
                      ? t("market.cacheAge", { minutes: Math.round(cacheAgeMs / 60000) })
                      : "",
                })}{" "}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={async () => {
                    await clearCatalogCache();
                    void runSearch(query.trim());
                  }}
                >
                  {t("market.clearCache")}
                </button>
              </p>
            )}
            {loading && <p className="settings-hint">{t("market.searching")}</p>}
            <ul className="marketplace-grid">
              {directory.map((entry) => (
                <MarketplaceCard
                  key={entry.id}
                  entry={entry}
                  installed={installedNames.has(entry.name.toLowerCase())}
                  onInstall={() => openInstall(entry)}
                />
              ))}
            </ul>
            {!loading && directory.length === 0 && <p className="settings-hint">{t("market.empty")}</p>}
          </>
        )}
      </section>

      {installTarget && (
        <div className="settings-overlay">
          <div className="settings-panel">
            <div className="settings-header">
              <h2>{t("market.addTitle", { name: installTarget.name })}</h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={closeInstall}>
                {t("common.cancel")}
              </button>
            </div>

            {computeTrustTier(installTarget) !== "official" && (
              <p className={`error marketplace-warning-${computeTrustTier(installTarget)}`}>
                {computeTrustTier(installTarget) === "community"
                  ? t("market.warn.community")
                  : t("market.warn.verified")}
              </p>
            )}

            <div className="add-provider-form">
              {(installTarget.install.kind === "npx" || installTarget.install.kind === "uvx") &&
                installTarget.install.positionalArgs.map((arg, i) => (
                  <label key={i}>
                    {arg.description ?? t("market.argument", { n: i + 1 })}
                    <div className="marketplace-path-row">
                      <input
                        value={positionalInputs[i] ?? ""}
                        onChange={(e) => {
                          // Read the value *before* the updater runs: React resets
                          // `e.currentTarget` to null after event dispatch, but a functional
                          // state updater runs later (render phase), so reading it in there
                          // throws and unmounts the whole app.
                          const value = e.currentTarget.value;
                          setPositionalInputs((prev) =>
                            prev.map((v, idx) => (idx === i ? value : v)),
                          );
                        }}
                      />
                      {looksLikePath(arg.description) && (
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => pickFolder(i)}>
                          {t("market.chooseFolder")}
                        </button>
                      )}
                    </div>
                  </label>
                ))}

              {installTarget.requiredEnv.map((v) => (
                <label key={v.name}>
                  {v.description ?? v.name}
                  {v.isRequired ? " *" : t("market.optional")}
                  <input
                    type={v.isSecret ? "password" : "text"}
                    placeholder={v.name}
                    value={envInputs[v.name] ?? ""}
                    onChange={(e) => {
                      // See note above: capture the value before the functional updater, or
                      // React's nulled-out `e.currentTarget` throws during render.
                      const value = e.currentTarget.value;
                      setEnvInputs((prev) => ({ ...prev, [v.name]: value }));
                    }}
                  />
                </label>
              ))}
            </div>

            {computeTrustTier(installTarget) !== "official" && (
              <label className="marketplace-ack">
                <input
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(e) => setAcknowledged(e.currentTarget.checked)}
                />
                {t("market.ack")}
              </label>
            )}

            {installError && <p className="error">{installError}</p>}

            <button
              type="button"
              className="btn btn-primary"
              disabled={
                installBusy ||
                missingRequirements(installTarget) ||
                (computeTrustTier(installTarget) !== "official" && !acknowledged)
              }
              onClick={confirmInstall}
            >
              {installBusy ? t("market.adding") : t("market.add")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
