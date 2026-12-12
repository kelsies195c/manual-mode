"use client";
// Deadline: a time limit the document sets, as a calm date row. "Within 21 days of the notice": the
// due date is the start date plus the document's days. "By the date shown on the order": no days, the
// date itself is the due date. Either date is one the person entered elsewhere in the app (`from`, a
// form's date field) or one they set here; until there is one the row asks for it and shows no date.
// Add to calendar saves an .ics file made in the browser; Copy puts the line on the clipboard.

import { useId, useState } from "react";
import { keysOf, usePersisted } from "@/lib/persist";
import { text } from "@/lib/sub";
import { useEnter, useChrome } from "@/lib/app-chrome";
import { useCite, useDoc } from "@/lib/doc-context";
import { useAppStateValue } from "@/lib/app-state";
import { answerDate, daysUntil, deadlineInfo, downloadIcs, fmtDate, icsFor, relDays, type DeadlineState } from "@/lib/deadline";
import { dateInWords, docLocale } from "@/lib/locale";
import { Icon } from "../Icon";
import { Cite } from "./Cite";
import { DateInput } from "./DateInput";

/** a sentence with one full stop at its end ("… recovery." stays as it is, never "recovery..") */
const stop = (s: string) => s.trim().replace(/[\s.]*$/, ".");

/** "noticeDate" -> "notice date", "date_of_pcn" -> "date of pcn" */
export const fromWords = (from: string) =>
  from
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .toLowerCase()
    .trim();

export function DeadlineView({ label, rule, days, from, page, quote, sid }: { label: string; rule?: string; days?: unknown; from?: string; page?: unknown; quote?: unknown; sid?: string }) {
  const enter = useEnter();
  const id = useId();
  const { doc } = useDoc();
  const { appTitle } = useChrome();
  const { weak } = useCite(page, quote, false);
  const [own, setOwn] = usePersisted<DeadlineState>(keysOf("deadline", label, sid), undefined, {});
  const n = typeof days === "number" ? days : typeof days === "string" && /^\d+$/.test(days.trim()) ? Number(days) : null;
  const fromName = text(from);
  const answered = useAppStateValue((s) => (fromName ? answerDate(s, fromName) : ""));
  const info = deadlineInfo(n, answered, own);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const ruleText = text(rule);
  const left = info.due ? daysUntil(info.due) : null;
  const tone = own.done ? "is-done" : left == null ? "is-unset" : left < 0 ? "is-overdue" : left <= 7 ? "is-soon" : "";
  const locale = docLocale(doc?.pages);
  // the due date in words, the way the document's readers write dates ("Friday 11 December 2026")
  const dueWords = info.due ? dateInWords(info.due, locale) || fmtDate(info.due) : "";
  const where = `${doc?.name ?? "the document"}${typeof page === "number" ? `, p. ${page}` : ""}`;
  const counted = info.dueFromAnswer ? "the date you entered in the form" : info.due && !info.dueSet && n != null ? `${n} ${n === 1 ? "day" : "days"} from ${info.startFrom === "answer" ? `the ${fromWords(fromName)} you entered` : dateInWords(info.start ?? "", locale).replace(/^\w+,?\s/, "") || fmtDate(info.start, { weekday: false })}` : info.dueSet ? "the date you set" : "";
  const line = info.due ? `${label}: due ${fmtDate(info.due)}${counted ? ` (${counted})` : ""}. ${ruleText ? `Rule: ${stop(ruleText)} ` : ""}Source: ${where}.` : `${label}: ${stop(ruleText || "no date yet")} Source: ${where}.`;
  const needInput = (!info.due || editing) && !info.dueFromAnswer;
  const setDate = (v: string) => {
    setOwn((s) => (n != null ? { ...s, start: v } : { ...s, due: v }));
    if (v) setEditing(false);
  };

  return (
    <div className={`mm-deadline ${tone}${weak ? " is-unverified" : ""}${enter}`} data-mm-deadline={label}>
      <div className="mm-deadline__leaf" aria-hidden="true">
        {info.due ? (
          <>
            <span className="mm-deadline__mon">{new Date(`${info.due}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", month: "short" })}</span>
            <span className="mm-deadline__day mm-num">{Number(info.due.slice(8, 10))}</span>
          </>
        ) : (
          <span className="mm-deadline__day">?</span>
        )}
      </div>
      <div className="mm-deadline__body">
        <div className="mm-deadline__head">
          <h4 className="mm-deadline__label">{label}</h4>
          <Cite page={page} quote={quote} />
        </div>
        {info.due ? (
          <p className="mm-deadline__when">
            <strong>{own.done ? "Done · was due" : "Due"} {dueWords}</strong>
            {counted ? <span className="mm-deadline__from">{counted}</span> : null}
            {!own.done && left != null ? <span className={`mm-tag ${left < 0 ? "mm-tag--danger" : left <= 7 ? "mm-tag--warning" : "mm-tag--outline"}`}>{left < 0 ? `Overdue, ${relDays(left)}` : relDays(left)}</span> : null}
          </p>
        ) : (
          <p className="mm-deadline__when mm-deadline__when--unset">
            {n != null ? (fromName ? `${n} days from the ${fromWords(fromName)}. Enter it in the form, or set it here.` : `${n} days from the start date. Set it to see the due date.`) : fromName ? "Enter the date in the form, or set it here to see how long is left." : "Set the date to see how long is left."}
          </p>
        )}
        {ruleText ? <p className="mm-deadline__rule">{ruleText}</p> : null}
        {needInput && info.startFrom !== "answer" ? (
          <div className="mm-deadline__set">
            <span className="mm-label" id={`${id}-l`}>{n != null ? (info.start ? "Change the start date" : "Set the start date") : info.due ? "Change the due date" : "Set the due date"}</span>
            <DateInput id={`${id}-d`} labelledBy={`${id}-l`} className="mm-deadline__input" value={(n != null ? own.start : own.due) ?? ""} onChange={(v) => setDate(v)} />
          </div>
        ) : null}
        {info.due ? (
          <div className="mm-deadline__actions">
            <button
              type="button"
              className="mm-btn mm-btn--sm"
              onClick={() =>
                downloadIcs(
                  label,
                  icsFor({
                    title: `${label}${appTitle ? ` (${appTitle})` : ""}`,
                    due: info.due,
                    description: `${counted && !info.dueFromAnswer ? `Due ${counted}. ` : ""}${ruleText ? `${stop(ruleText)} ` : ""}${text(quote) && stop(text(quote)) !== stop(ruleText) ? `The document says: “${text(quote).trim()}”${/[.!?]$/.test(text(quote).trim()) ? "" : "."} ` : ""}Source: ${where}. Made by Manual Mode.`,
                    uid: `${(sid ?? label).replace(/\W+/g, "-")}-${info.due}`,
                  }),
                )
              }
            >
              <Icon name="calendar" className="mm-icon--sm" />
              Add to calendar
            </button>
            <button type="button" className="mm-btn mm-btn--quiet mm-btn--sm" onClick={() => void navigator.clipboard?.writeText(line).then(() => setCopied(true))}>
              <Icon name={copied ? "check" : "copy"} className="mm-icon--sm" />
              {copied ? "Copied" : "Copy"}
            </button>
            {info.startFrom !== "answer" && !info.dueFromAnswer && !editing ? (
              <button type="button" className="mm-btn mm-btn--quiet mm-btn--sm" onClick={() => setEditing(true)}>
                Change date
              </button>
            ) : null}
            <button type="button" className="mm-btn mm-btn--quiet mm-btn--sm mm-deadline__done" aria-pressed={!!own.done} onClick={() => setOwn((s) => ({ ...s, done: !s.done }))}>
              <Icon name="check" className="mm-icon--sm" />
              {own.done ? "Done" : "Mark done"}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
