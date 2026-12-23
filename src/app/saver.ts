import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Saved, Work } from "../workspace/work";
import { saveWork } from "./backend";

// Writes notes and cuts to disk shortly after they change, one write at a time, and the last of them as the app closes.

/** Milliseconds without a change before it is written: typing and dragging change it many times a second. */
const QUIET = 400;
/** The longest closing waits for a write. */
const CLOSING = 3000;

/** What each replay's file should hold, until it does. */
const waiting = new Map<string, () => Saved[]>();
let timer = 0;
let writing: Promise<void> = Promise.resolve();

export function saveSoon(file: string, work: Work, failed: (e: unknown) => void) {
  waiting.set(file, () => work.toSave());
  clearTimeout(timer);
  timer = window.setTimeout(() => void saveNow(failed), QUIET);
}

/** Writes all that is waiting. What can't be written waits for the next change, or for closing. */
export function saveNow(failed: (e: unknown) => void = () => {}): Promise<void> {
  clearTimeout(timer);
  return (writing = writing.then(async () => {
    for (const [file, saved] of [...waiting]) {
      waiting.delete(file);
      try {
        await saveWork(file, JSON.stringify(saved()));
      } catch (e) {
        if (!waiting.has(file)) waiting.set(file, saved);
        failed(e);
      }
    }
  }));
}

/** The window closes once this is done, and `also`. */
export const saveOnClose = (also: () => Promise<void>) => getCurrentWindow().onCloseRequested(() => Promise.race([Promise.all([saveNow(), also()]).then(() => {}), new Promise<void>((r) => setTimeout(r, CLOSING))]));
