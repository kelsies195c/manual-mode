"use client";
// Checklist: ticks persist with the saved app (in the Renderer state, via $binding when given).
// When every item of a group cites the same page, the group head carries one chip for all of them.
// A "group" that reads as a sentence ("None are dishwasher-safe.") is a note on its item, shown as
// body text under the label, not a heading.

import { keyOf, keysOf, usePersisted } from "@/lib/persist";
import { subs, text } from "@/lib/sub";
import { useEnter } from "@/lib/app-chrome";
import { useCite } from "@/lib/doc-context";
import { Cite } from "./Cite";
import { countsOf } from "./Players";

interface ItemP {
  label?: unknown;
  page?: unknown;
  quote?: unknown;
  group?: unknown;
  /** the group text, when it is a note on this item rather than a heading */
  note?: string;
}

/** A variant heading: a player count ("3 players") or a level of something ("Tier 2", "Level 3"). */
const isVariant = (g: string) => countsOf(g) != null || /^(tier|level|zone|region|class|grade|size|mode)\s*[\w-]{1,4}$/i.test(g.trim());
/** A heading is a short label; a sentence (ends in a stop, or runs past six words) is a note. */
const isNote = (g: string) => !!g.trim() && !isVariant(g) && (/[.!?;]$/.test(g.trim()) || g.trim().split(/\s+/).length > 6);

const itemKey = (label: string) => label.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 80);
const pageOf = (it: ItemP) => (typeof it.page === "number" ? it.page : Number(it.page) || null);

export function ChecklistView({ title, items, done, sid }: { title: string; items: unknown; done?: unknown; sid?: string }) {
  const list = subs<ItemP>(items).map((it) => (isNote(text(it.group)) ? { ...it, note: text(it.group), group: "" } : it));
  const enter = useEnter();
  const [ticked, setTicked] = usePersisted<string[]>(keysOf("check", title, sid), done, []);
  const set = new Set(ticked);
  const groups: { name: string; items: ItemP[] }[] = [];
  for (const it of list) {
    const g = text(it.group);
    const last = groups[groups.length - 1];
    if (last && last.name === g) last.items.push(it);
    else groups.push({ name: g, items: [it] });
  }
  const isOn = (it: ItemP) => set.has(itemKey(text(it.label)));
  const count = list.filter(isOn).length;
  const toggle = (label: string) => {
    const k = itemKey(label);
    setTicked((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));
  };
  const named = groups.some((g) => g.name);
  const clear = count ? (
    <button type="button" className="mm-btn mm-btn--quiet mm-btn--sm" onClick={() => setTicked([])}>
      Clear ticks
    </button>
  ) : null;

  return (
    <div className={`mm-checklist${enter}`}>
      {named ? (
        <div className="mm-blockhead">
          <h3 className="mm-h3">{title}</h3>
          <span className="mm-blockhead__side">
            <span className="mm-checklist__count" aria-live="polite">
              {count} of {list.length} done
            </span>
            {clear}
          </span>
        </div>
      ) : null}
      {groups.map((g, gi) => (
        <Group key={gi} name={named ? g.name : title} items={g.items} sub={named} isOn={isOn} toggle={toggle} extra={named ? null : clear} />
      ))}
    </div>
  );
}

function Group({ name, items, sub, isOn, toggle, extra }: { name: string; items: ItemP[]; sub: boolean; isOn: (it: ItemP) => boolean; toggle: (label: string) => void; extra: React.ReactNode }) {
  const n = items.filter(isOn).length;
  const first = pageOf(items[0] ?? {});
  const shared = items.length > 1 && first != null && items.every((it) => pageOf(it) === first);
  const headId = `mm-cl-${keyOf("g", name)}`;
  return (
    <div className={`mm-checklist__group${n === items.length && items.length ? " is-complete" : ""}`} role="group" aria-labelledby={headId}>
      <div className="mm-checklist__group-head">
        {sub ? (
          <h4 id={headId} className="mm-checklist__gname">
            {name || "Other"}
          </h4>
        ) : (
          <h3 id={headId} className="mm-h3">
            {name}
          </h3>
        )}
        <span>
          <span className="mm-checklist__count" aria-live="polite">
            {n} of {items.length}
          </span>
          {shared ? <Cite page={items[0].page} quote={items[0].quote} register={false} /> : null}
          {extra}
        </span>
      </div>
      {items.map((it, i) => (
        <CheckRow key={i} it={it} checked={isOn(it)} onToggle={() => toggle(text(it.label))} shared={shared} />
      ))}
    </div>
  );
}

function CheckRow({ it, checked, onToggle, shared }: { it: ItemP; checked: boolean; onToggle: () => void; shared: boolean }) {
  // Registered here (once per item) whether or not the row shows its own chip.
  const c = useCite(it.page, it.quote, shared);
  // Rows in a shared-page group show a chip only when their own quote fails.
  const ownChip = !shared || c.weak;
  return (
    <div className={`mm-check${checked ? " is-checked" : ""}${c.weak ? " is-unverified" : ""}`}>
      <button type="button" role="checkbox" aria-checked={checked} className="mm-check__btn" onClick={onToggle}>
        <span className="mm-check__box" aria-hidden="true" />
        <span className="mm-check__text">
          <span>{text(it.label)}</span>
          {it.note ? <span className="mm-check__detail">{it.note}</span> : null}
        </span>
      </button>
      {ownChip ? <Cite page={it.page} quote={it.quote} register={!shared} /> : null}
    </div>
  );
}
