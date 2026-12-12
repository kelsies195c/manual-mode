"use client";
// A date typed the way the document's readers write it: Day / Month / Year boxes on a UK form,
// Month / Day / Year on a US one (the browser's own date box follows the browser's language, so a
// UK court form showed mm/dd/yyyy). A calendar button opens the browser's picker, and the date is
// read back in words ("Friday 20 November 2026") so there is no doubt which day it is.

import { useEffect, useId, useRef, useState } from "react";
import { useDoc } from "@/lib/doc-context";
import { dateInWords, dateOrder, docLocale } from "@/lib/locale";
import { Icon } from "../Icon";

const split = (iso: string) => {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? { y: m[1], m: String(Number(m[2])), d: String(Number(m[3])) } : { y: "", m: "", d: "" };
};

const LABEL = { d: "Day", m: "Month", y: "Year" } as const;
const PH = { d: "DD", m: "MM", y: "YYYY" } as const;

export function DateInput({ value, onChange, labelledBy, id: given, className }: { value: string; onChange: (iso: string) => void; labelledBy?: string; id?: string; className?: string }) {
  const { doc } = useDoc();
  const locale = docLocale(doc?.pages);
  const order = dateOrder(locale);
  const auto = useId();
  const id = given ?? auto;
  const [parts, setParts] = useState(() => split(value));
  const picker = useRef<HTMLInputElement>(null);
  // a value set from outside (the picker, Start again) replaces what is typed
  useEffect(() => {
    const now = parts.y && parts.m && parts.d ? iso(parts) : "";
    if (value !== now) setParts(split(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const set = (k: "d" | "m" | "y", v: string) => {
    const next = { ...parts, [k]: v.replace(/\D/g, "").slice(0, k === "y" ? 4 : 2) };
    setParts(next);
    const out = next.y.length === 4 && next.m && next.d ? iso(next) : "";
    if (out !== value && (out || value)) onChange(out);
  };
  const words = dateInWords(value, locale);
  const typed = parts.y.length === 4 && parts.m && parts.d;
  return (
    <div className={`mm-date${className ? ` ${className}` : ""}`}>
      <div className="mm-date__row" role="group" aria-labelledby={labelledBy}>
        {order.map((k, i) => (
          <label key={k} className={`mm-date__part mm-date__part--${k}`} htmlFor={i === 0 ? id : `${id}-${k}`}>
            <span className="mm-date__label">{LABEL[k]}</span>
            <input
              id={i === 0 ? id : `${id}-${k}`}
              className="mm-input mm-date__in"
              inputMode="numeric"
              autoComplete="off"
              placeholder={PH[k]}
              value={parts[k]}
              onChange={(e) => set(k, e.target.value)}
            />
          </label>
        ))}
        <span className="mm-date__pick">
          <button
            type="button"
            className="mm-btn mm-btn--quiet mm-btn--icon"
            aria-label="Pick from a calendar"
            title="Pick from a calendar"
            onClick={() => {
              const el = picker.current;
              if (!el) return;
              try {
                el.showPicker();
              } catch {
                el.focus();
              }
            }}
          >
            <Icon name="calendar" />
          </button>
          <input ref={picker} className="mm-date__native" type="date" tabIndex={-1} aria-hidden="true" value={value} onChange={(e) => onChange(e.target.value)} />
        </span>
      </div>
      <p className={`mm-date__words${words ? "" : typed ? " is-bad" : " is-empty"}`} aria-live="polite">
        {words ? words : typed ? "That isn’t a date on the calendar." : " "}
      </p>
    </div>
  );
}

function iso(p: { y: string; m: string; d: string }): string {
  const s = `${p.y}-${p.m.padStart(2, "0")}-${p.d.padStart(2, "0")}`;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.getUTCDate() === Number(p.d) && d.getUTCMonth() + 1 === Number(p.m) ? s : "";
}
