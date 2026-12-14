import { IconCompass, IconMessage } from "./icons";
import { useT } from "../lib/i18n";

export type AppMode = "chat" | "course";

export interface ModeSwitchProps {
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
  /** Overall Course completion (0–100); shown beside "Course" once the student has started. */
  courseProgressPercent: number;
}

/**
 * Chat | Course, at the head of whichever left bar is showing. Switching never discards anything — the
 * chat stays mounted underneath, so a reply that is still streaming keeps going while the student reads
 * a lesson. On the collapsed rail the two options stack as icons.
 */
export function ModeSwitch({ mode, onModeChange, courseProgressPercent }: ModeSwitchProps) {
  const t = useT();
  const options: { id: AppMode; label: string; icon: typeof IconMessage }[] = [
    { id: "chat", label: t("mode.chat"), icon: IconMessage },
    { id: "course", label: t("mode.course"), icon: IconCompass },
  ];

  return (
    <div className="mode-switch" role="group" aria-label={t("mode.label")}>
      {options.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          className={`mode-switch-btn${mode === id ? " mode-switch-btn-active" : ""}`}
          aria-pressed={mode === id}
          aria-label={label}
          title={label}
          onClick={() => onModeChange(id)}
        >
          <Icon size={15} />
          <span className="mode-switch-label">{label}</span>
          {id === "course" && courseProgressPercent > 0 && (
            <span className="mode-switch-badge">{courseProgressPercent}%</span>
          )}
        </button>
      ))}
    </div>
  );
}
