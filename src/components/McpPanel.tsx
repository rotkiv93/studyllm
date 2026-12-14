import { CURATED_META, curatedByName, matchesSearch, mcpServerIcon } from "../lib/curatedMcp";
import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import type { McpServerRow } from "../lib/db";
import {
  getToolPermission,
  isMcpServerRunning,
  onMcpRuntimeLog,
  onMcpServerLog,
  onMcpServerStatusChanged,
  parseToolPermissions,
  stopMcpServer,
  type McpServerStatusEvent,
  type McpToolInfo,
  type ToolPermissionMode,
} from "../lib/mcp";
import { ToolPermissionRow } from "./ToolPermissionRow";
import { McpMarketplace, type ResolvedInstall } from "./McpMarketplace";
import { PluginsBody, type PluginsBodyProps } from "./PluginsPanel";
import { trustTierLabelKey, type TrustTier } from "../lib/mcpCatalog";
import { useT, type MessageKey } from "../lib/i18n";
import { useEscapeClose } from "../lib/useEscapeClose";
import { IconCompass, IconKey, IconPlug, IconSearch, IconTool, IconX } from "./icons";

const MAX_LOG_LINES_PER_SERVER = 300;

interface Props {
  servers: McpServerRow[];
  toolsByServer: Record<string, McpToolInfo[]>;
  onAddFilesystem: (scopedPath: string) => Promise<void>;
  onStart: (server: McpServerRow) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onUpdateServer: (
    id: string,
    patch: Partial<
      Pick<
        McpServerRow,
        | "name"
        | "args_json"
        | "scoped_path"
        | "url"
        | "env_refs_json"
        | "tool_permissions_json"
        | "autostart"
        | "cached_tools_json"
      >
    >,
  ) => Promise<void>;
  onUpdateEnv: (
    server: McpServerRow,
    updates: Record<string, { isSecret: boolean; value: string }>,
    removedKeys?: string[],
  ) => Promise<void>;
  onEditFilesystemPath: (server: McpServerRow, newPath: string) => Promise<void>;
  onInstall: (resolved: ResolvedInstall) => Promise<void>;
  onClose: () => void;
  /** Which tab to open on. */
  initialTab?: ConnectionsTab;
  /** What the Accounts tab needs (the OAuth "plugins"). */
  accounts: PluginsBodyProps;
}

export type ConnectionsTab = "installed" | "discover" | "accounts";

const TABS: { id: ConnectionsTab; key: MessageKey; icon: typeof IconPlug }[] = [
  { id: "installed", key: "mcp.tab.installed", icon: IconTool },
  { id: "discover", key: "mcp.tab.discover", icon: IconCompass },
  { id: "accounts", key: "mcp.tab.accounts", icon: IconKey },
];

type Status = "stopped" | "starting" | "running" | "error";

function isPinned(server: McpServerRow): boolean {
  return server.kind === "filesystem" || server.oauth_provider != null;
}

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function EditServerForm({
  server,
  onSave,
  onSaveEnv,
  onEditFilesystemPath,
  onCancel,
}: {
  server: McpServerRow;
  onSave: (patch: Partial<Pick<McpServerRow, "name" | "url">>) => Promise<void>;
  onSaveEnv: (
    updates: Record<string, { isSecret: boolean; value: string }>,
    removedKeys?: string[],
  ) => Promise<void>;
  onEditFilesystemPath: (newPath: string) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useT();
  const [name, setName] = useState(server.name);
  const [url, setUrl] = useState(server.url ?? "");
  const envRefs = JSON.parse(server.env_refs_json || "{}") as Record<string, { secret: boolean; value: string }>;
  const [envDrafts, setEnvDrafts] = useState<Record<string, string>>({});
  const [removedKeys, setRemovedKeys] = useState<Set<string>>(new Set());
  const [newVars, setNewVars] = useState<{ name: string; value: string; isSecret: boolean }[]>([]);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  function toggleRemoved(key: string) {
    setRemovedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function addNewVarRow() {
    setNewVars((prev) => [...prev, { name: "", value: "", isSecret: false }]);
  }

  function updateNewVar(index: number, patch: Partial<{ name: string; value: string; isSecret: boolean }>) {
    setNewVars((prev) => prev.map((v, i) => (i === index ? { ...v, ...patch } : v)));
  }

  function removeNewVarRow(index: number) {
    setNewVars((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      if (name.trim() && name.trim() !== server.name) await onSave({ name: name.trim() });
      if (server.transport === "remote-http" && url.trim() && url.trim() !== server.url) {
        await onSave({ url: url.trim() });
      }
      const envUpdates: Record<string, { isSecret: boolean; value: string }> = {};
      for (const [key, value] of Object.entries(envDrafts)) {
        if (!value.trim() || removedKeys.has(key)) continue;
        envUpdates[key] = { isSecret: envRefs[key]?.secret ?? false, value: value.trim() };
      }
      for (const v of newVars) {
        if (!v.name.trim() || !v.value.trim()) continue;
        envUpdates[v.name.trim()] = { isSecret: v.isSecret, value: v.value.trim() };
      }
      if (Object.keys(envUpdates).length > 0 || removedKeys.size > 0) {
        await onSaveEnv(envUpdates, Array.from(removedKeys));
      }
      onCancel();
    } catch (err) {
      setFormError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handlePickFolder() {
    const picked = await open({ directory: true, multiple: false });
    if (!picked) return;
    setBusy(true);
    setFormError(null);
    try {
      await onEditFilesystemPath(picked);
      onCancel();
    } catch (err) {
      setFormError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="provider-edit-row">
      <form onSubmit={handleSave}>
        {formError && <p className="error">{formError}</p>}
        <label>
          {t("mcp.edit.name")}
          <input value={name} onChange={(e) => setName(e.currentTarget.value)} />
        </label>

        {server.kind === "filesystem" && (
          <label>
            {t("mcp.edit.folder")}
            <div className="mcp-path-edit">
              <span className="provider-model">{server.scoped_path}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={handlePickFolder} disabled={busy}>
                {t("mcp.edit.changeFolder")}
              </button>
            </div>
          </label>
        )}

        {server.oauth_provider ? (
          <p className="settings-hint">{t("mcp.edit.oauthHint")}</p>
        ) : (
          <>
            {server.transport === "remote-http" && (
              <label>
                {t("mcp.edit.url")}
                <input value={url} onChange={(e) => setUrl(e.currentTarget.value)} placeholder="https://…" />
              </label>
            )}

            {(Object.keys(envRefs).length > 0 || newVars.length > 0) && (
              <div className="mcp-env-edit">
                <span className="tool-block-section-label">{t("mcp.edit.envVars")}</span>
                {Object.entries(envRefs).map(([key, ref]) => (
                  <div key={key} className="mcp-env-row">
                    <label className={removedKeys.has(key) ? "mcp-env-removed" : ""}>
                      {key}
                      {ref.secret && (
                        <span className="trust-badge trust-community"> {t("mcp.edit.secret")}</span>
                      )}
                      <input
                        type={ref.secret ? "password" : "text"}
                        value={envDrafts[key] ?? ""}
                        onChange={(e) => setEnvDrafts((prev) => ({ ...prev, [key]: e.currentTarget.value }))}
                        placeholder={
                          removedKeys.has(key)
                            ? t("mcp.edit.willRemove")
                            : ref.secret
                              ? t("mcp.edit.keepCurrent")
                              : ref.value
                        }
                        disabled={removedKeys.has(key)}
                      />
                    </label>
                    <button
                      type="button"
                      className={`btn btn-sm ${removedKeys.has(key) ? "btn-secondary" : "btn-danger"}`}
                      onClick={() => toggleRemoved(key)}
                    >
                      {removedKeys.has(key) ? t("common.undo") : t("common.remove")}
                    </button>
                  </div>
                ))}

                {newVars.map((v, i) => (
                  <div key={i} className="mcp-env-row">
                    <label>
                      {t("mcp.edit.name")}
                      <input
                        value={v.name}
                        onChange={(e) => updateNewVar(i, { name: e.currentTarget.value })}
                        placeholder="ENV_VAR_NAME"
                      />
                    </label>
                    <label>
                      {t("mcp.edit.value")}
                      <input
                        type={v.isSecret ? "password" : "text"}
                        value={v.value}
                        onChange={(e) => updateNewVar(i, { value: e.currentTarget.value })}
                      />
                    </label>
                    <label className="mcp-env-secret-toggle">
                      <input
                        type="checkbox"
                        checked={v.isSecret}
                        onChange={(e) => updateNewVar(i, { isSecret: e.currentTarget.checked })}
                      />
                      {t("mcp.edit.secret")}
                    </label>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => removeNewVarRow(i)}>
                      {t("common.remove")}
                    </button>
                  </div>
                ))}
              </div>
            )}

            <button type="button" className="btn btn-secondary btn-sm" onClick={addNewVarRow}>
              {t("mcp.edit.addVariable")}
            </button>
          </>
        )}

        <div className="provider-edit-actions">
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
            {t("common.save")}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel} disabled={busy}>
            {t("common.cancel")}
          </button>
        </div>
      </form>
    </li>
  );
}

export function McpPanel({
  servers,
  toolsByServer,
  onAddFilesystem,
  onStart,
  onRemove,
  onUpdateServer,
  onUpdateEnv,
  onEditFilesystemPath,
  onInstall,
  onClose,
  initialTab = "installed",
  accounts,
}: Props) {
  const t = useT();
  useEscapeClose(onClose);
  const [tab, setTab] = useState<ConnectionsTab>(initialTab);
  const [statuses, setStatuses] = useState<Record<string, Status>>({});
  const [statusMessages, setStatusMessages] = useState<Record<string, string>>({});
  const [runtimeLog, setRuntimeLog] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [managingToolsId, setManagingToolsId] = useState<string | null>(null);
  const [viewingLogsId, setViewingLogsId] = useState<string | null>(null);
  const [logsByServer, setLogsByServer] = useState<Record<string, string[]>>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const entries = await Promise.all(
        servers.map(async (s) => [s.id, (await isMcpServerRunning(s.id)) ? "running" : "stopped"] as const),
      );
      if (!cancelled) {
        setStatuses((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [servers]);

  useEffect(() => {
    const unlistenStatus = onMcpServerStatusChanged((event: McpServerStatusEvent) => {
      setStatuses((prev) => ({ ...prev, [event.id]: event.status }));
      setStatusMessages((prev) => ({ ...prev, [event.id]: event.message ?? "" }));
    });
    const unlistenLog = onMcpRuntimeLog((message) => setRuntimeLog(message));
    const unlistenServerLog = onMcpServerLog(({ id, line }) => {
      setLogsByServer((prev) => {
        const existing = prev[id] ?? [];
        const next = [...existing, line].slice(-MAX_LOG_LINES_PER_SERVER);
        return { ...prev, [id]: next };
      });
    });
    return () => {
      unlistenStatus.then((f) => f());
      unlistenLog.then((f) => f());
      unlistenServerLog.then((f) => f());
    };
  }, []);

  async function handleAddFilesystem() {
    setFormError(null);
    const picked = await open({ directory: true, multiple: false });
    if (!picked) return;
    setBusy(true);
    try {
      await onAddFilesystem(picked);
    } catch (err) {
      setFormError(t("mcp.err.addFilesystem", { error: describeError(err) }));
    } finally {
      setBusy(false);
    }
  }

  async function handleStart(server: McpServerRow) {
    setFormError(null);
    try {
      await onStart(server);
    } catch (err) {
      setFormError(t("mcp.err.start", { name: server.name, error: describeError(err) }));
    }
  }

  async function handleStop(server: McpServerRow) {
    setFormError(null);
    try {
      await stopMcpServer(server.id);
    } catch (err) {
      setFormError(t("mcp.err.stop", { name: server.name, error: describeError(err) }));
    }
  }

  async function handleRemove(server: McpServerRow) {
    setFormError(null);
    try {
      if (statuses[server.id] === "running") {
        await stopMcpServer(server.id);
      }
      await onRemove(server.id);
    } catch (err) {
      setFormError(t("mcp.err.remove", { name: server.name, error: describeError(err) }));
    }
  }

  async function handleToolPermissionChange(server: McpServerRow, toolName: string, mode: ToolPermissionMode) {
    const current = parseToolPermissions(server.tool_permissions_json);
    const next = { ...current, [toolName]: mode };
    await onUpdateServer(server.id, { tool_permissions_json: JSON.stringify(next) });
  }

  const hasFilesystem = servers.some((s) => s.kind === "filesystem");
  /** What the server is for, in plain words when it is one of ours; otherwise where it lives. */
  function describeServer(s: McpServerRow): string {
    const curated = curatedByName(s.name);
    if (curated) return t(`market.c.${CURATED_META[curated.id].slug}.does` as MessageKey);
    return s.url ?? s.command;
  }
  const matchesQuery = (s: McpServerRow) =>
    matchesSearch(search, s.name, describeServer(s), ...(toolsByServer[s.id] ?? []).map((tool) => tool.name));
  const pinned = servers.filter(isPinned).filter(matchesQuery);
  const rest = servers.filter((s) => !isPinned(s)).filter(matchesQuery);

  function switchTab(next: ConnectionsTab) {
    setTab(next);
    setSearch("");
  }

  function renderServerCard(s: McpServerRow) {
    const status = statuses[s.id] ?? "stopped";
    const liveTools = toolsByServer[s.id];
    const cachedTools: McpToolInfo[] = liveTools
      ? []
      : (() => {
          try {
            const parsed = JSON.parse(s.cached_tools_json || "[]");
            return Array.isArray(parsed) ? (parsed as McpToolInfo[]) : [];
          } catch {
            return [];
          }
        })();
    const tools = liveTools ?? (cachedTools.length > 0 ? cachedTools : undefined);
    const isCachedToolList = !liveTools && !!tools;
    const permissions = parseToolPermissions(s.tool_permissions_json);

    if (editingId === s.id) {
      return (
        <EditServerForm
          key={s.id}
          server={s}
          onSave={(patch) => onUpdateServer(s.id, patch)}
          onSaveEnv={(updates) => onUpdateEnv(s, updates)}
          onEditFilesystemPath={(newPath) => onEditFilesystemPath(s, newPath)}
          onCancel={() => setEditingId(null)}
        />
      );
    }

    return (
      <li key={s.id} className={`conn-card conn-card-${status}${managingToolsId === s.id || viewingLogsId === s.id ? " conn-card-open" : ""}`}>
        <div className="conn-card-head">
          <span className="conn-card-icon" aria-hidden="true">{mcpServerIcon(s.name)}</span>
          <div className="conn-card-title">
            <strong title={s.name}>{s.name}</strong>
            <span className="conn-card-meta">
              <span className={`conn-state mcp-status-${status}`}>{t(`mcp.status.${status}` as MessageKey)}</span>
              <span
                className={`trust-badge trust-${s.trust_tier}`}
                title={t(`mcp.legend.${s.trust_tier}` as MessageKey)}
              >
                {t(trustTierLabelKey(s.trust_tier as TrustTier))}
              </span>
            </span>
          </div>
          <details className="mcp-more">
            <summary className="btn btn-ghost btn-sm" aria-label={t("mcp.more")} title={t("mcp.more")}>
              ⋯
            </summary>
            <div className="mcp-more-menu">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setViewingLogsId(viewingLogsId === s.id ? null : s.id)}
                disabled={s.transport !== "stdio"}
                title={s.transport !== "stdio" ? t("mcp.logsDisabledTitle") : t("mcp.logsTitle")}
              >
                {(logsByServer[s.id]?.length ?? 0) > 0
                  ? t("mcp.logsWithCount", { count: logsByServer[s.id].length })
                  : t("mcp.logs")}
              </button>
              <label className="mcp-autostart-toggle" title={t("mcp.autostartTitle")}>
                <input
                  type="checkbox"
                  checked={!!s.autostart}
                  onChange={(e) => onUpdateServer(s.id, { autostart: e.currentTarget.checked ? 1 : 0 })}
                />
                {t("mcp.autostart")}
              </label>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditingId(s.id)}>
                {t("common.edit")}
              </button>
              <button type="button" className="btn btn-danger btn-sm" onClick={() => handleRemove(s)}>
                {t("common.remove")}
              </button>
            </div>
          </details>
        </div>

        <p className="conn-card-desc">{describeServer(s)}</p>
        {s.scoped_path && (
          <p className="conn-card-path" title={s.scoped_path}>
            {s.scoped_path}
          </p>
        )}
        {status === "error" && statusMessages[s.id] && <p className="error">{statusMessages[s.id]}</p>}

        <div className="conn-card-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setManagingToolsId(managingToolsId === s.id ? null : s.id)}
            disabled={!tools || tools.length === 0}
            aria-expanded={managingToolsId === s.id}
            title={!tools || tools.length === 0 ? t("mcp.toolsDisabledTitle") : t("mcp.toolsTitle")}
          >
            {tools ? t("mcp.toolsWithCount", { count: tools.length }) : t("mcp.tools")}
          </button>
          {status === "running" ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleStop(s)}>
              {t("mcp.stop")}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => handleStart(s)}
              disabled={status === "starting"}
            >
              {status === "starting" ? t("mcp.starting") : t("mcp.start")}
            </button>
          )}
        </div>

        {managingToolsId === s.id && tools && tools.length > 0 && (
          <>
            {isCachedToolList && (
              <p className="settings-hint">{t("mcp.cachedToolsHint")}</p>
            )}
            <ul className="tool-perm-list">
              {tools.map((t) => (
                <ToolPermissionRow
                  key={t.name}
                  tool={t}
                  permission={getToolPermission(permissions, t.name)}
                  onChange={(mode) => handleToolPermissionChange(s, t.name, mode)}
                />
              ))}
            </ul>
          </>
        )}

        {viewingLogsId === s.id && (
          <div className="mcp-log-drawer">
            {logsByServer[s.id] && logsByServer[s.id].length > 0 ? (
              <pre className="tool-block-pre">{logsByServer[s.id].join("\n")}</pre>
            ) : (
              <p className="settings-hint">{t("mcp.noLogs")}</p>
            )}
          </div>
        )}
      </li>
    );
  }

  const counts: Record<ConnectionsTab, number | null> = {
    installed: servers.length,
    discover: null,
    accounts: accounts.servers.filter((s) => s.id in accounts.toolsByServer).length,
  };

  return (
    <div className="settings-overlay">
      <div className="settings-panel connections-panel">
        <header className="conn-header">
          <div className="settings-header">
            <h2>
              {t("mcp.title")} <span className="settings-header-term">{t("mcp.titleTerm")}</span>
            </h2>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={onClose}
              title={t("common.close")}
              aria-label={t("common.close")}
            >
              <IconX size={18} />
            </button>
          </div>

          <div className="mcp-tabs" role="tablist">
            {TABS.map(({ id, key, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={`mcp-tab-btn${tab === id ? " mcp-tab-btn-active" : ""}`}
                onClick={() => switchTab(id)}
              >
                <Icon size={16} />
                <span>{t(key)}</span>
                {!!counts[id] && <span className="conn-tab-count">{counts[id]}</span>}
              </button>
            ))}
          </div>

          <div className="conn-toolbar">
            <p className="conn-lead">{t(`mcp.lead.${tab}` as MessageKey)}</p>
            <label className="conn-search">
              <IconSearch size={15} />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.currentTarget.value)}
                // Escape empties the box first; a second press closes the panel.
                onKeyDown={(e) => {
                  if (e.key === "Escape" && search) {
                    e.stopPropagation();
                    setSearch("");
                  }
                }}
                placeholder={t(`mcp.search.${tab}` as MessageKey)}
                aria-label={t(`mcp.search.${tab}` as MessageKey)}
              />
            </label>
          </div>
        </header>

        <div className="conn-body" role="tabpanel">
          {tab === "installed" ? (
            <>
              {formError && <p className="error">{formError}</p>}
              {runtimeLog && <p className="notice">{runtimeLog}</p>}

              {servers.length === 0 && (
                <div className="conn-empty">
                  <p>{t("mcp.empty")}</p>
                  <button type="button" className="btn btn-primary" onClick={() => switchTab("discover")}>
                    <IconCompass size={15} /> {t("mcp.empty.action")}
                  </button>
                </div>
              )}

              <ul className="conn-grid">
                {pinned.map(renderServerCard)}
                {rest.map(renderServerCard)}
                {!hasFilesystem && !search && (
                  <li className="conn-card conn-card-suggested">
                    <div className="conn-card-head">
                      <span className="conn-card-icon" aria-hidden="true">{mcpServerIcon("Filesystem")}</span>
                      <div className="conn-card-title">
                        <strong>{t("mcp.filesystem.name")}</strong>
                      </div>
                    </div>
                    <p className="conn-card-desc">{t("mcp.filesystem.desc")}</p>
                    <div className="conn-card-actions">
                      <span />
                      <button type="button" className="btn btn-secondary btn-sm" onClick={handleAddFilesystem} disabled={busy}>
                        {busy ? t("mcp.adding") : t("mcp.addEllipsis")}
                      </button>
                    </div>
                  </li>
                )}
              </ul>
              {search && pinned.length + rest.length === 0 && (
                <div className="conn-empty">
                  <p>{t("mcp.noServersMatch")}</p>
                </div>
              )}
            </>
          ) : tab === "discover" ? (
            <McpMarketplace servers={servers} onInstall={onInstall} query={search} />
          ) : (
            <PluginsBody {...accounts} query={search} />
          )}
        </div>
      </div>
    </div>
  );
}
