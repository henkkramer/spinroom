import {
  createContext,
  useContext,
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  type ReactNode,
} from "react";
import type { AdminPage } from "./admin-pages";
import { message } from "./api";

type Draft = { save: () => Promise<boolean>; discard: () => void };
type Editor = { current: Draft };
const registry = createContext<{
  register: (id: AdminPage, ref: Editor) => () => void;
  pending: AdminPage[];
  leave: (back: () => void) => void;
}>({ register: () => () => {}, pending: [], leave: (back) => back() });
export const useEdits = () => useContext(registry);
export function useDraft(
  id: AdminPage,
  dirty: boolean,
  save: Draft["save"],
  discard: Draft["discard"],
) {
  const { register } = useEdits();
  const ref = useRef({ save, discard });
  useLayoutEffect(() => {
    ref.current = { save, discard };
  });
  useLayoutEffect(() => {
    if (dirty) return register(id, ref);
  }, [id, dirty, register]);
}
const names: Partial<Record<AdminPage, string>> = {
  selection: "Selection",
  years: "Card years",
  packs: "Packs",
  playlists: "Playlists",
  recordings: "Recordings",
};
export function DraftProvider({ children }: { children: ReactNode }) {
  const [pending, update] = useState<AdminPage[]>([]);
  const [back, ask] = useState<() => void>();
  const [saving, setSaving] = useState(false),
    [error, warn] = useState("");
  const modal = useRef<HTMLDialogElement>(null);
  const [drafts] = useState(() => new Map<AdminPage, Editor>());
  const [register] = useState(() => (id: AdminPage, ref: Editor) => {
    drafts.set(id, ref);
    update([...drafts.keys()]);
    return () => {
      drafts.delete(id);
      update([...drafts.keys()]);
    };
  });
  const leaving = useRef(false);
  useEffect(() => {
    if (!pending.length) return;
    function guard(e: BeforeUnloadEvent) {
      if (!leaving.current && drafts.size) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [pending]);
  useEffect(() => {
    if (back) modal.current?.showModal();
  }, [back]);
  function leave(fn: () => void) {
    if (!drafts.size) return fn();
    warn("");
    ask(() => fn);
  }
  async function finish(save: boolean) {
    if (saving || !back) return;
    setSaving(true);
    try {
      // Save individual edits before inventory changes can remove their cards.
      for (const id of [
        "recordings",
        "years",
        "playlists",
        "packs",
        "selection",
      ] as const) {
        const ref = drafts.get(id);
        if (!ref) continue;
        if (!save) ref.current.discard();
        else if (!(await ref.current.save())) {
          warn(
            "Check " +
              names[id] +
              " before leaving. Other saved changes are kept.",
          );
          return;
        }
      }
      leaving.current = true;
      ask(undefined);
      back();
    } catch (e) {
      warn(message(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <registry.Provider value={{ register, pending, leave }}>
      {children}
      {back && (
        <dialog
          className="draftDialog"
          ref={modal}
          onCancel={(e) => {
            e.preventDefault();
            if (!saving) ask(undefined);
          }}
        >
          <h2>Save changes before leaving?</h2>
          <p>{pending.map((p) => names[p]).join(" · ")}</p>
          {pending.includes("recordings") && (
            <p>
              Saving will override matches for the alternatives you selected.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          <div>
            <button
              className="primary"
              disabled={saving}
              onClick={() => finish(true)}
            >
              Save changes
            </button>
            <button
              className="soft"
              disabled={saving}
              onClick={() => finish(false)}
            >
              Discard
            </button>
            <button
              className="soft"
              disabled={saving}
              onClick={() => ask(undefined)}
            >
              Stay
            </button>
          </div>
        </dialog>
      )}
    </registry.Provider>
  );
}
export function SaveBar({
  saved,
  total,
  label,
  dirty,
  busy,
  disabled,
  save,
  discard,
  children,
}: {
  saved: number;
  total: number;
  label: string;
  dirty: boolean;
  busy: boolean;
  disabled?: boolean;
  save: () => unknown;
  discard: () => unknown;
  children?: ReactNode;
}) {
  return (
    <div className="saveBar">
      <span aria-live="polite">
        {saved} saved
        {dirty && (
          <>
            {" "}
            → <b>{total} proposed</b>
          </>
        )}
        {children}
      </span>
      {dirty && (
        <button
          type="button"
          className="soft"
          onClick={discard}
          disabled={busy}
        >
          Discard
        </button>
      )}
      <button
        type="button"
        className="primary"
        onClick={save}
        disabled={!dirty || busy || disabled}
      >
        {label}
      </button>
    </div>
  );
}
export function Bulk({
  total,
  size,
  change,
  disabled,
}: {
  total: number;
  size: number;
  change: (on: boolean) => void;
  disabled?: boolean;
}) {
  if (total < 2) return null;
  const n = Math.ceil(total / size);
  return (
    <div className="bulk">
      <button
        className="textBtn"
        type="button"
        disabled={disabled}
        onClick={() => change(true)}
      >
        Select all {total}
        {n > 1 ? " across " + n + " pages" : ""}
      </button>
      <button
        className="textBtn"
        type="button"
        disabled={disabled}
        onClick={() => change(false)}
      >
        Clear {total}
      </button>
    </div>
  );
}
export function reconcile(
  old: string[],
  draft: string[],
  saved: string[],
  available: string[],
) {
  const a = new Set(old),
    b = new Set(draft),
    c = new Set(saved);
  return available.filter((k) => (a.has(k) !== b.has(k) ? b.has(k) : c.has(k)));
}
export function same(a: string[], b: string[]) {
  const keys = new Set(b);
  return a.length === b.length && a.every((k) => keys.has(k));
}
