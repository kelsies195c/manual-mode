"use client";
// Checklist: ticks persist with the saved app (in the Renderer state, via $binding when given).

import { keyOf, usePersisted } from "@/lib/persist";
import { subs, text } from "@/lib/sub";
import { Cite, useWeak } from "./Cite";

interface ItemP {
  label?: unknown;
  page?: unknown;
  quote?: unknown;
  group?: unknown;
}

const itemKey = (label: string) => label.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 80);

export function ChecklistView({ title, items, done }: { title: string; items: unknown; done?: unknown }) {
  const list = subs<ItemP>(items);
  const [ticked, setTicked] = usePersisted<string[]>(keyOf("check", title), done, []);
  const set = new Set(ticked);
  const groups: { name: string; items: ItemP[] }[] = [];
  for (const it of list) {
    const g = text(it.group);
    const last = groups[groups.length - 1];
    if (last && last.name === g) last.items.push(it);
    else groups.push({ name: g, items: [it] });
  }
  const count = list.filter((it) => set.has(itemKey(text(it.label)))).length;
  const toggle = (label: string) => {
    const k = itemKey(label);
    setTicked((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));
  };

  return (
    <div className="mm-checklist">
      <div className="mm-checklist__bar">
        <h3 className="mm-block-title">{title}</h3>
        <span className="mm-checklist__count" aria-live="polite">
          {count} of {list.length} done
        </span>
        {count ? (
          <button type="button" className="mm-btn mm-btn--ghost" onClick={() => setTicked([])}>
            Clear
          </button>
        ) : null}
      </div>
      <div className="mm-progress" aria-hidden="true">
        <span style={{ width: list.length ? `${(count / list.length) * 100}%` : "0%" }} />
      </div>
      {groups.map((g, gi) => (
        <fieldset key={gi} className="mm-checklist__group">
          {g.name ? <legend>{g.name}</legend> : null}
          <ul>
            {g.items.map((it, i) => (
              <CheckRow key={i} it={it} checked={set.has(itemKey(text(it.label)))} onToggle={() => toggle(text(it.label))} />
            ))}
          </ul>
        </fieldset>
      ))}
    </div>
  );
}

function CheckRow({ it, checked, onToggle }: { it: ItemP; checked: boolean; onToggle: () => void }) {
  const weak = useWeak(it.page, it.quote);
  return (
    <li className={`mm-checklist__item${checked ? " is-checked" : ""}${weak ? " is-weak" : ""}`}>
      <label>
        <input type="checkbox" checked={checked} onChange={onToggle} />
        <span>{text(it.label)}</span>
      </label>
      <Cite page={it.page} quote={it.quote} compact />
    </li>
  );
}
