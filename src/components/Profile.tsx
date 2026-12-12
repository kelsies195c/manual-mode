"use client";
// "Your details": the few things every form asks for, typed once and kept in this browser only.
// Saved as you type; one button deletes them all. Used on the desk and, as a dialog, from a filled
// form's done screen ("Edit your details").

import { useEffect, useId, useRef, useState } from "react";
import { clearProfile, hasProfile, PROFILE_FIELDS, saveProfile, useProfile, type Profile } from "@/lib/profile";
import { Icon } from "./Icon";

export function ProfileForm({ compact, onDone }: { compact?: boolean; onDone?: () => void }) {
  const saved = useProfile();
  const [draft, setDraft] = useState<Profile>(saved);
  const [note, setNote] = useState<"" | "saved" | "deleted">("");
  const id = useId();
  // Another tab (or the dialog) changed them: take the new values.
  const last = useRef(saved);
  useEffect(() => {
    if (last.current !== saved) {
      last.current = saved;
      setDraft(saved);
    }
  }, [saved]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const set = (k: keyof Profile, v: string) => {
    const next = { ...draft, [k]: v };
    setDraft(next);
    setNote("");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      saveProfile(next);
      setNote("saved");
    }, 400);
  };
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const any = hasProfile(draft);
  return (
    <form
      className={`mm-profile${compact ? " mm-profile--compact" : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (timer.current) clearTimeout(timer.current);
        saveProfile(draft);
        setNote("saved");
        onDone?.();
      }}
      aria-describedby={`${id}-private`}
    >
      <div className="mm-profile__grid">
        {PROFILE_FIELDS.map((f) => (
          <label key={f.key} className={`mm-field${f.wide ? " mm-profile__wide" : ""}`}>
            <span className="mm-field__label">{f.label}</span>
            <input className="mm-input" type={f.type ?? "text"} autoComplete={f.autoComplete} value={draft[f.key]} onChange={(e) => set(f.key, e.target.value)} />
            {f.hint && !compact ? <span className="mm-field__hint">{f.hint}</span> : null}
          </label>
        ))}
      </div>
      <p className="mm-profile__private" id={`${id}-private`}>
        <Icon name="lock" className="mm-icon--sm" />
        Kept only in this browser. Used to fill the boxes that ask for them; never sent anywhere.
      </p>
      <div className="mm-profile__foot">
        <span className="mm-meta" aria-live="polite">
          {note === "saved" ? "Saved on this device" : note === "deleted" ? "Deleted from this device" : any ? "" : "All optional"}
        </span>
        <span className="mm-row">
          {any ? (
            <button
              type="button"
              className="mm-btn mm-btn--quiet mm-btn--sm mm-profile__delete"
              onClick={() => {
                if (!confirm("Delete your details from this browser?")) return;
                if (timer.current) clearTimeout(timer.current);
                clearProfile();
                setNote("deleted");
              }}
            >
              <Icon name="trash" className="mm-icon--sm" />
              Delete my details
            </button>
          ) : null}
          {onDone ? (
            <button type="submit" className="mm-btn mm-btn--ink mm-btn--sm">
              Done
            </button>
          ) : null}
        </span>
      </div>
    </form>
  );
}

/** The same form in a dialog (opened from a filled form). */
export function ProfileDialog({ open, onClose, intro }: { open: boolean; onClose: () => void; intro?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="mm-dialog" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-labelledby="mm-profile-title">
      {open ? (
        <div className="mm-dialog__sheet">
          <div className="mm-dialog__head">
            <h2 className="mm-h3" id="mm-profile-title">
              Your details
            </h2>
            <button type="button" className="mm-btn mm-btn--quiet mm-btn--icon mm-btn--sm" aria-label="Close" onClick={onClose}>
              <Icon name="x" className="mm-icon--sm" />
            </button>
          </div>
          {intro ? <p className="mm-dialog__intro">{intro}</p> : null}
          <ProfileForm compact onDone={onClose} />
        </div>
      ) : null}
    </dialog>
  );
}
