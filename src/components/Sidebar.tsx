import { useEffect, useState } from "react";
import { buildFtsQuery, splitSnippet } from "../lib/chatSearch";
import { searchMessages, type ConversationRow, type MessageSearchHit } from "../lib/db";
import { useT } from "../lib/i18n";
import { ModeSwitch, type ModeSwitchProps } from "./ModeSwitch";
import { IconBook, IconChevronDown, IconChevronsLeft, IconChevronsRight, IconEdit, IconKey, IconMessage, IconPlug, IconPlus, IconSettings, IconTrash } from "./icons";

interface Props extends ModeSwitchProps {
  conversations: ConversationRow[];
  activeConversationId: string | null;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  disabled: boolean;
  /** Running MCP servers and signed-in account services. */
  connectionsRunningCount: number;
  activeProviderCount: number;
  onNewChat: () => void;
  /** `messageId` is set when opened from a search hit, so the chat can scroll to that message. */
  onSelectConversation: (id: string, messageId?: string) => void;
  onDeleteConversation: (id: string) => void;
  onRenameConversation: (id: string, title: string) => void;
  onOpenProviders: () => void;
  onOpenConnections: () => void;
  onOpenLibrary: () => void;
  onOpenAppSettings: () => void;
  /** Number of documents in the RAG library — shown as a badge on the Library button. */
  libraryDocCount: number;
  /** Course mode swaps this whole bar for the lesson list. Hidden (not unmounted) so the open
   *  Settings group and any half-typed rename survive a trip to the Course and back. */
  hidden: boolean;
}

export function Sidebar({
  conversations,
  activeConversationId,
  collapsed,
  onToggleCollapsed,
  disabled,
  connectionsRunningCount,
  activeProviderCount,
  onNewChat,
  onSelectConversation,
  onDeleteConversation,
  onRenameConversation,
  onOpenProviders,
  onOpenConnections,
  onOpenLibrary,
  onOpenAppSettings,
  libraryDocCount,
  hidden,
  mode,
  onModeChange,
  courseProgressPercent,
}: Props) {
  const t = useT();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [hits, setHits] = useState<MessageSearchHit[]>([]);
  const ftsQuery = buildFtsQuery(searchText);

  // Debounced so each keystroke doesn't hit SQLite; a stale response is dropped via `cancelled`.
  useEffect(() => {
    if (!ftsQuery) {
      setHits([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      searchMessages(ftsQuery)
        .then((rows) => !cancelled && setHits(rows))
        .catch(() => !cancelled && setHits([]));
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [ftsQuery]);

  // Config destinations tucked under the "Settings" group (expanded sidebar) or laid out flat on the
  // collapsed icon rail. Providers carries a warning dot when none are active; MCP a running-count badge.
  const configItems = [
    { key: "providers", icon: IconKey, label: t("nav.providers"), onClick: onOpenProviders, dot: activeProviderCount === 0, badge: 0 },
    { key: "connections", icon: IconPlug, label: t("nav.connections"), onClick: onOpenConnections, dot: false, badge: connectionsRunningCount },
    { key: "diagnostics", icon: IconSettings, label: t("nav.diagnostics"), onClick: onOpenAppSettings, dot: false, badge: 0 },
  ];
  // Surface the most important config status on the collapsed group gear so nothing hides.
  const settingsNeedsAttention = activeProviderCount === 0;

  function startRename(c: ConversationRow) {
    setRenamingId(c.id);
    setRenameDraft(c.title);
  }

  function commitRename() {
    if (renamingId) {
      const title = renameDraft.trim();
      if (title) onRenameConversation(renamingId, title);
    }
    setRenamingId(null);
  }
  return (
    <aside className={`sidebar${collapsed ? " sidebar-collapsed" : ""}`} hidden={hidden}>
      <header className="side-head" data-tauri-drag-region>
        <ModeSwitch mode={mode} onModeChange={onModeChange} courseProgressPercent={courseProgressPercent} />
        <button
          type="button"
          className="btn btn-ghost btn-icon sidebar-toggle"
          onClick={onToggleCollapsed}
          title={collapsed ? t("sidebar.expand") : t("sidebar.collapse")}
          aria-label={collapsed ? t("sidebar.expand") : t("sidebar.collapse")}
          aria-expanded={!collapsed}
        >
          {collapsed ? <IconChevronsRight size={16} /> : <IconChevronsLeft size={16} />}
        </button>
      </header>

      <div className="sidebar-body">
        <div className="sidebar-actions">
          <button
            type="button"
            className="sidebar-new-chat"
            onClick={onNewChat}
            disabled={disabled}
            title={t("sidebar.newChat")}
          >
            <IconPlus size={16} />
            {!collapsed && <span>{t("sidebar.newChat")}</span>}
          </button>

          {!collapsed && (
            <div className="conversation-search">
              <input
                type="search"
                value={searchText}
                onChange={(e) => setSearchText(e.currentTarget.value)}
                onKeyDown={(e) => e.key === "Escape" && setSearchText("")}
                placeholder={t("sidebar.search")}
                title={t("sidebar.searchPlaceholder")}
                aria-label={t("sidebar.search")}
              />
            </div>
          )}
        </div>

      {!collapsed && searchText.trim() !== "" && (
        <nav className="conversation-list" aria-label={t("sidebar.searchResults")}>
          {hits.length === 0 && <p className="conversation-empty">{t("sidebar.searchNoResults")}</p>}
          {hits.map((h) => (
            <button
              key={h.message_id}
              type="button"
              className="search-hit"
              onClick={() => {
                onSelectConversation(h.conversation_id, h.message_id);
                setSearchText("");
              }}
              disabled={disabled}
            >
              <span className="search-hit-title">{h.title || t("sidebar.untitled")}</span>
              <span className="search-hit-snippet">
                {splitSnippet(h.snippet).map((p, i) => (p.match ? <mark key={i}>{p.text}</mark> : p.text))}
              </span>
            </button>
          ))}
        </nav>
      )}

      {!collapsed && searchText.trim() === "" && (
        <nav className="conversation-list" aria-label={t("sidebar.conversationHistory")}>
          {conversations.length === 0 && (
            <p className="conversation-empty">{t("sidebar.empty")}</p>
          )}
          {conversations.map((c) =>
            renamingId === c.id ? (
              <div key={c.id} className="conversation-item conversation-item-renaming">
                <input
                  autoFocus
                  className="conversation-rename-input"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.currentTarget.value)}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitRename();
                    if (e.key === "Escape") setRenamingId(null);
                  }}
                />
              </div>
            ) : (
              <div
                key={c.id}
                className={`conversation-item${c.id === activeConversationId ? " conversation-item-active" : ""}`}
              >
                <button
                  type="button"
                  className="conversation-item-main"
                  onClick={() => onSelectConversation(c.id)}
                  onDoubleClick={() => startRename(c)}
                  disabled={disabled}
                  title={c.title}
                >
                  <IconMessage size={14} />
                  <span className="conversation-item-title">{c.title || t("sidebar.untitled")}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost conversation-item-rename"
                  onClick={() => startRename(c)}
                  disabled={disabled}
                  title={t("sidebar.renameConversation")}
                >
                  <IconEdit size={13} />
                </button>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost conversation-item-delete"
                  onClick={() => onDeleteConversation(c.id)}
                  disabled={disabled}
                  title={t("sidebar.deleteConversation")}
                >
                  <IconTrash size={14} />
                </button>
              </div>
            ),
          )}
        </nav>
      )}

      </div>

      <div className="sidebar-footer">
        {/* Library is a workspace surface (your documents), kept prominent above the config group. */}
        <button
          type="button"
          className="sidebar-footer-btn"
          onClick={onOpenLibrary}
          title={t("sidebar.documentLibrary")}
        >
          <IconBook size={17} />
          {!collapsed && <span>{t("sidebar.library")}</span>}
          {libraryDocCount > 0 && <span className="sidebar-footer-badge">{libraryDocCount}</span>}
        </button>

        {collapsed ? (
          // Collapsed icon rail: lay the config destinations out flat — a disclosure is hard to
          // hit on a narrow rail, so every panel stays one click away.
          configItems.map(({ key, icon: Icon, label, onClick, dot, badge }) => (
            <button key={key} type="button" className="sidebar-footer-btn" onClick={onClick} title={label}>
              <Icon size={17} />
              {dot && <span className="sidebar-footer-dot" title={t("sidebar.needsAttention")} />}
              {badge > 0 && <span className="sidebar-footer-badge">{badge}</span>}
            </button>
          ))
        ) : (
          <div className="sidebar-settings-group">
            <button
              type="button"
              className="sidebar-footer-btn sidebar-settings-toggle"
              onClick={() => setSettingsOpen((v) => !v)}
              aria-expanded={settingsOpen}
              title={t("sidebar.settingsSetup")}
            >
              <IconSettings size={17} />
              <span>{t("sidebar.settings")}</span>
              {!settingsOpen && settingsNeedsAttention && (
                <span className="sidebar-footer-dot" title={t("sidebar.noActiveProviders")} />
              )}
              <IconChevronDown
                size={14}
                className={`sidebar-settings-chevron${settingsOpen ? " sidebar-settings-chevron-open" : ""}`}
              />
            </button>
            {settingsOpen && (
              <div className="sidebar-settings-items">
                {configItems.map(({ key, icon: Icon, label, onClick, dot, badge }) => (
                  <button
                    key={key}
                    type="button"
                    className="sidebar-footer-btn sidebar-settings-item"
                    onClick={onClick}
                    title={label}
                  >
                    <Icon size={16} />
                    <span>{label}</span>
                    {dot && <span className="sidebar-footer-dot" title={t("sidebar.noActiveProviders")} />}
                    {badge > 0 && <span className="sidebar-footer-badge">{badge}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
