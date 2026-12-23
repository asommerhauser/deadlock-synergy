import { useState, type ReactNode } from "react";
import { cx } from "../workspace/parts";

/** The bar over every screen. */
export function Bar({ children }: { children: ReactNode }) {
  return <header className="flex h-8 shrink-0 items-center gap-1 bg-black px-2 text-[12px] text-white/70" style={{ fontFamily: '"Segoe UI", sans-serif' }}>{children}</header>;
}

export function BarButton({ on, onClick, title, children }: { on?: boolean; onClick: () => void; title?: string; children: ReactNode }) {
  return <button aria-pressed={on} title={title} onClick={onClick} className={cx("rounded px-2.5 py-1 whitespace-nowrap", on ? "bg-white text-black" : "hover:bg-white/15")}>{children}</button>;
}

/** What to type in Deadlock's console to watch a replay. A name with spaces needs quotes. */
export const playDemo = (file: string) => {
  const path = `replays/${file.replace(/\.dem$/i, "")}`;
  return `playdemo ${/\s/.test(path) ? `"${path}"` : path}`;
};

/** The command, copied by a click. */
export function PlayDemo({ file, className }: { file: string; className?: string }) {
  const [said, setSaid] = useState("");
  const copy = async () => {
    const ok = await navigator.clipboard.writeText(playDemo(file)).then(() => true, () => false);
    setSaid(ok ? "Copied" : "Failed");
    setTimeout(() => setSaid(""), 1500);
  };
  return (
    <button onClick={() => void copy()} title="Copy, then paste it in Deadlock's console" className={cx("flex items-center gap-2 rounded px-2 py-1 whitespace-nowrap hover:bg-white/15", className)}>
      <code className="font-mono select-text">{playDemo(file)}</code>
      <span className="w-12 text-left font-semibold text-white" aria-live="polite">{said || "Copy"}</span>
    </button>
  );
}
