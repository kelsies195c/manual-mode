"use client";
// The number of players, shared by the whole app: the turn tracker sets it when players are added,
// and tables with a row (or column) per player count show only the row for that count.

import { usePersisted } from "@/lib/persist";

/** 0 = show every player count. */
export const usePlayerCount = () => usePersisted<number>("app:players", undefined, 0);

/** "3", "3 players", "2–3", "4-5 players", "5P" → the counts it covers. */
export function countsOf(label: string): number[] | null {
  const m = label.trim().match(/^(\d{1,2})(?:\s*(?:[-–—]|to)\s*(\d{1,2}))?\s*(?:p|players?|player game)?\.?$/i);
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] ? Number(m[2]) : a;
  if (a < 1 || b > 12 || b < a) return null;
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

export interface PlayerAxis {
  kind: "rows" | "cols";
  /** row or column index → counts it covers */
  counts: Map<number, number[]>;
  /** every count the table covers, sorted */
  all: number[];
}

/** Is this a table by player count: a "Players" first column of counts, or one column per count? */
export function playerAxis(headers: string[], rows: string[][]): PlayerAxis | null {
  const byRow = new Map<number, number[]>();
  rows.forEach((r, i) => {
    const c = countsOf(r[0] ?? "");
    if (c) byRow.set(i, c);
  });
  const headed = /player/i.test(headers[0] ?? "");
  if (byRow.size >= 2 && (headed || byRow.size === rows.length)) return axis("rows", byRow);
  const byCol = new Map<number, number[]>();
  headers.forEach((h, i) => {
    if (i === 0) return;
    const c = countsOf(h);
    if (c) byCol.set(i, c);
  });
  if (byCol.size >= 2 && byCol.size >= headers.length - 2) return axis("cols", byCol);
  return null;
}

function axis(kind: "rows" | "cols", counts: Map<number, number[]>): PlayerAxis {
  return { kind, counts, all: [...new Set([...counts.values()].flat())].sort((a, b) => a - b) };
}

export function PlayerPicker({ counts, value, onPick }: { counts: number[]; value: number; onPick: (n: number) => void }) {
  return (
    <div className="mm-playerpick" role="radiogroup" aria-label="Number of players">
      <span className="mm-meta">Players</span>
      <div className="mm-seg mm-seg--sm">
        <button type="button" role="radio" aria-checked={!value} aria-pressed={!value} onClick={() => onPick(0)}>
          All
        </button>
        {counts.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={value === c} aria-pressed={value === c} onClick={() => onPick(c)}>
            {c}
          </button>
        ))}
      </div>
    </div>
  );
}
