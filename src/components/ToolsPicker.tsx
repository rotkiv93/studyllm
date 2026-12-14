import { useState } from "react";
import { mcpServerIcon } from "../lib/curatedMcp";
import type { McpServerRow } from "../lib/db";
import { useT } from "../lib/i18n";
import { getToolPermission, parseToolPermissions, type McpToolInfo } from "../lib/mcp";
import { RESEARCH_MODES, researchModeKeys, type ResearchMode } from "../lib/researchModes";
import { useEscapeClose } from "../lib/useEscapeClose";
import { IconBook, IconLoader, IconSearch, IconTool } from "./icons";

export interface ToolsPickerProps {
  servers: McpServerRow[];
  /** Tools of the servers that are running; a server missing here is stopped. */
  toolsByServer: Record<string, McpToolInfo[]>;
  mutedServers: Set<string>;
  onMuteServer: (id: string, mute: boolean) => void;
  onStart: (server: McpServerRow) => Promise<void>;
  researchMode: ResearchMode | null;
  onResearchMode: (mode: ResearchMode | null) => void;
  hasResearchTools: boolean;
  installingResearchTools: boolean;
  onInstallResearchTools: () => void;
  useLibrary: boolean;
  onUseLibrary: (on: boolean) => void;
  documentCount: number;
  onOpenLibrary: () => void;
  onOpenConnections: () => void;
  /** A reply is streaming — the switches wait until it ends. */
  busy: boolean;
}

function Switch({
  on,
  disabled,
  onToggle,
  label,
}: {
  on: boolean;
  disabled?: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`play-switch${on ? " play-switch-on" : ""}`}
      onClick={onToggle}
      disabled={disabled}
    >
      <span className="play-switch-knob" />
    </button>
  );
}

/**
 * The composer's tools button: everything the next reply may use, in one place — Deep Research, your
 * documents, and each connected server or account — without opening Settings.
 */
export function ToolsPicker(props: ToolsPickerProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { servers, toolsByServer, mutedServers, researchMode, useLibrary, documentCount } = props;
  const activeCount =
    servers.filter((s) => s.id in toolsByServer && !mutedServers.has(s.id)).length +
    (researchMode ? 1 : 0) +
    (useLibrary && documentCount > 0 ? 1 : 0);

  return (
    <div className="tools-picker">
      <button
        type="button"
        className={`btn btn-ghost btn-icon composer-attach${activeCount > 0 ? " tools-picker-on" : ""}`}
        onClick={() => setOpen((v) => !v)}
        title={t("tools.button")}
        aria-label={t("tools.button")}
        aria-expanded={open}
      >
        <IconTool size={16} />
        {activeCount > 0 && <span className="tools-picker-count">{activeCount}</span>}
      </button>
      {open && <Popover {...props} onClose={() => setOpen(false)} />}
    </div>
  );
}

function Popover({
  servers,
  toolsByServer,
  mutedServers,
  onMuteServer,
  onStart,
  researchMode,
  onResearchMode,
  hasResearchTools,
  installingResearchTools,
  onInstallResearchTools,
  useLibrary,
  onUseLibrary,
  documentCount,
  onOpenLibrary,
  onOpenConnections,
  busy,
  onClose,
}: ToolsPickerProps & { onClose: () => void }) {
  const t = useT();
  useEscapeClose(onClose);
  const [startingIds, setStartingIds] = useState<Set<string>>(new Set());
  const [startError, setStartError] = useState<string | null>(null);

  async function start(server: McpServerRow) {
    setStartError(null);
    setStartingIds((prev) => new Set(prev).add(server.id));
    try {
      await onStart(server);
    } catch (err) {
      setStartError(`${server.name}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStartingIds((prev) => {
        const next = new Set(prev);
        next.delete(server.id);
        return next;
      });
    }
  }

  return (
    <>
      <div className="export-backdrop" onClick={onClose} />
      <div className="tools-popover" role="dialog" aria-label={t("tools.button")}>
        <div className="play-row" title={t("composer.deepResearchTitle")}>
          <span className="play-row-name">
            <IconSearch size={14} /> {t("composer.deepResearch")}
          </span>
          <Switch
            on={!!researchMode}
            disabled={busy}
            label={t("composer.deepResearch")}
            onToggle={() => onResearchMode(researchMode ? null : RESEARCH_MODES[0])}
          />
        </div>
        {researchMode && (
          <div className="play-sub-row">
            <select
              className="composer-mode-select"
              value={researchMode.id}
              onChange={(e) => onResearchMode(RESEARCH_MODES.find((r) => r.id === e.currentTarget.value) ?? null)}
              disabled={busy}
              title={t(researchModeKeys(researchMode.id).description)}
            >
              {RESEARCH_MODES.map((r) => (
                <option key={r.id} value={r.id}>
                  {t(researchModeKeys(r.id).label)}
                </option>
              ))}
            </select>
            {!hasResearchTools && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onInstallResearchTools}
                disabled={installingResearchTools}
              >
                {installingResearchTools && <IconLoader size={12} />} {t("composer.setUpResearchTools")}
              </button>
            )}
          </div>
        )}

        <div
          className="play-row"
          title={documentCount > 0 ? t("composer.chatWithDocsOn") : t("composer.chatWithDocsOff")}
        >
          <span className="play-row-name">
            <IconBook size={14} /> {t("lab.docs")} <span className="play-term">(RAG)</span>
            {documentCount > 0 && <span className="composer-mode-count">{documentCount}</span>}
          </span>
          {documentCount > 0 ? (
            <Switch on={useLibrary} disabled={busy} label={t("lab.docs")} onToggle={() => onUseLibrary(!useLibrary)} />
          ) : (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                onClose();
                onOpenLibrary();
              }}
            >
              {t("lab.addDocs")}
            </button>
          )}
        </div>

        <div className="tools-popover-servers">
          {servers.length === 0 && <p className="settings-hint">{t("tools.none")}</p>}
          {servers.map((server) => {
            const tools = toolsByServer[server.id];
            const permissions = parseToolPermissions(server.tool_permissions_json);
            const usable = tools?.filter((tool) => getToolPermission(permissions, tool.name) !== "deny").length;
            const starting = startingIds.has(server.id);
            return (
              <div key={server.id} className="play-row">
                <span className="play-row-name">
                  <span aria-hidden="true">{mcpServerIcon(server.name)}</span>
                  <span className="tools-popover-name" title={server.name}>
                    {server.name}
                  </span>
                  <span className="play-term">
                    {tools ? t("tools.count", { count: usable ?? 0 }) : t("tools.stopped")}
                  </span>
                </span>
                {tools ? (
                  <Switch
                    on={!mutedServers.has(server.id)}
                    disabled={busy}
                    label={t("tools.useInChat", { name: server.name })}
                    onToggle={() => onMuteServer(server.id, !mutedServers.has(server.id))}
                  />
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void start(server)}
                    disabled={starting}
                  >
                    {starting && <IconLoader size={12} />} {t("tools.start")}
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {startError && <p className="error">{startError}</p>}

        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            onClose();
            onOpenConnections();
          }}
        >
          {t("tools.manage")}
        </button>
      </div>
    </>
  );
}
