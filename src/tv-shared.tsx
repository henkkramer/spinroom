import { useLayoutEffect, useRef, type ReactNode } from "react";
import { AudioLines, Disc3, Music2, Radio, Waves, Zap } from "lucide-react";
import type { Board, Rules, Session } from "./api";
import { clockCredits } from "./modes";

export type Stage = { b: Board; rules: Rules; s: Session };
export const colors = [
  "#d8481a",
  "#3167e8",
  "#007866",
  "#9054bc",
  "#b23564",
  "#026c88",
  "#975800",
  "#4e588b",
];
const icons = [Zap, Waves, AudioLines, Music2, Radio, Disc3];

export function Emblem({ b, i }: { b: Board; i: number }) {
  const Symbol = icons[i % icons.length];
  return (
    <span className="tvBadge" style={{ background: colors[i % colors.length] }}>
      {b.scores.length > 6 ? i + 1 : <Symbol />}
    </span>
  );
}

// Fit the actual typeface, including wide glyphs and long performer lists.
// Measure only when the text changes, never on a clock tick.
export function Fit({
  children,
  lines = 1,
  className = "",
}: {
  children: ReactNode;
  lines?: number;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = ref.current!;
    const size = () => {
      if (!node.isConnected) return;
      node.style.fontSize = "";
      node.style.maxHeight = "none";
      const max = parseFloat(getComputedStyle(node).fontSize);
      const fits = () =>
        node.offsetHeight <=
          Math.ceil(parseFloat(getComputedStyle(node).lineHeight) * lines) &&
        node.scrollWidth <= node.clientWidth + 1;
      if (fits()) return;
      let lo = Math.min(max, 16),
        hi = max;
      while (hi - lo > 1) {
        const mid = Math.floor((hi + lo) / 2);
        node.style.fontSize = mid + "px";
        if (fits()) lo = mid;
        else hi = mid;
      }
      node.style.fontSize = lo + "px";
      node.style.maxHeight = lines * 1.1 + "em";
    };
    size();
    void document.fonts.ready.then(size);
  }, [children, lines]);
  return (
    <span
      ref={ref}
      className={"tvFit " + className}
      style={{ maxHeight: lines * 1.1 + "em" }}
    >
      {children}
    </span>
  );
}

// Only the public answer from the screen projection can create this card.
export function Credits({
  b,
  rules,
  heading,
  sideYear = false,
}: {
  b: Board;
  rules: Rules;
  heading?: string;
  sideYear?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const title = b.answer?.title,
    artist = b.answer?.artist;
  useLayoutEffect(() => {
    const text = ref.current;
    if (!text) return;
    const fit = () => {
      if (!text.isConnected) return;
      const available = text.parentElement!.clientHeight - 30;
      for (let step = 100; step >= 30; step -= 5) {
        text.style.setProperty("--fit", String(step / 100));
        if (text.offsetHeight <= available) break;
      }
    };
    fit();
    void document.fonts.ready.then(fit);
  }, [
    title,
    artist,
    b.answer?.year,
    rules.credits,
    rules.style,
    heading,
    b.scores.length,
  ]);
  if (!b.answer) return null;
  const { primary, secondary, single, year } = clockCredits(rules, b.answer);
  return (
    <div className={"tvCredits" + (sideYear && year ? " withYear" : "")}>
      <div ref={ref} className="tvCreditsText">
        {heading && (
          <div className="tvKicker">
            <Fit>{heading}</Fit>
          </div>
        )}
        <h1>{primary}</h1>
        <p className={single ? "creditSubtitle" : undefined}>
          {secondary + (!sideYear && year ? " · " + year : "")}
        </p>
      </div>
      {sideYear && year && (
        <div className="tvDate">
          <span>Year</span>
          {year}
        </div>
      )}
    </div>
  );
}

export function Progress({
  count,
  total,
  children,
}: {
  count: number;
  total: number;
  children: ReactNode;
}) {
  return (
    <div className="tvProgress">
      <span aria-hidden="true">
        {Array.from({ length: Math.min(16, total) }, (_, i) => (
          <i key={i} className={i < count ? "filled" : ""} />
        ))}
      </span>
      <strong>{children}</strong>
    </div>
  );
}

export function Prompt({
  cue,
  title,
  help,
}: {
  cue?: string;
  title: string;
  help?: string;
}) {
  return (
    <>
      {cue && (
        <div className="tvCue">
          <Fit>{cue}</Fit>
        </div>
      )}
      <h1 className="tvHeadline">
        <Fit lines={2}>{title}</Fit>
      </h1>
      {help && (
        <p className="tvHelp">
          <Fit lines={2}>{help}</Fit>
        </p>
      )}
    </>
  );
}
