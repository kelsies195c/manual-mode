"use client";
// "Fill once": the person's own details, kept in this browser only (localStorage), never sent
// anywhere. When a fillable PDF is filled, a box whose printed label asks for one of them ("First
// name and middle initial", "Last name", "Address", "Name of company") gets it too. Matching reads
// the label's words, never a table per form, and a detail that two boxes could both take (yours and
// another party's address) fills neither. Nothing is ever made up: an empty detail fills nothing.

import { useSyncExternalStore } from "react";
import type { FormField } from "./form-fields";
import type { PageInfo } from "./pdf";

export interface Profile {
  name: string;
  address: string;
  city: string;
  postcode: string;
  email: string;
  phone: string;
  /** YYYY-MM-DD */
  dob: string;
  company: string;
}

export type ProfileKey = keyof Profile;

export const PROFILE_FIELDS: { key: ProfileKey; label: string; hint?: string; type?: string; autoComplete: string; wide?: boolean }[] = [
  { key: "name", label: "Full name", hint: "As you sign it, e.g. Alex J. Morgan", autoComplete: "name", wide: true },
  { key: "address", label: "Street address", autoComplete: "street-address", wide: true },
  { key: "city", label: "Town or city", hint: "With the state, if your forms ask for one", autoComplete: "address-level2" },
  { key: "postcode", label: "Postcode or ZIP", autoComplete: "postal-code" },
  { key: "email", label: "Email", type: "email", autoComplete: "email" },
  { key: "phone", label: "Phone", type: "tel", autoComplete: "tel" },
  { key: "dob", label: "Date of birth", type: "date", autoComplete: "bday" },
  { key: "company", label: "Company name", autoComplete: "organization" },
];

const KEY = "mm-profile";
const EVENT = "mm-profile-change";
export const EMPTY: Profile = { name: "", address: "", city: "", postcode: "", email: "", phone: "", dob: "", company: "" };

let cache: { raw: string | null; value: Profile } | null = null;

export function loadProfile(): Profile {
  if (typeof window === "undefined") return EMPTY;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    raw = null;
  }
  if (cache && cache.raw === raw) return cache.value;
  let value = EMPTY;
  try {
    value = raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<Profile>) } : EMPTY;
  } catch {
    value = EMPTY;
  }
  cache = { raw, value };
  return value;
}

export function saveProfile(p: Profile) {
  const clean = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v ?? "").trim()])) as unknown as Profile;
  try {
    if (Object.values(clean).some(Boolean)) localStorage.setItem(KEY, JSON.stringify(clean));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: nothing is kept */
  }
  window.dispatchEvent(new Event(EVENT));
}

export function clearProfile() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing kept */
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(fn: () => void) {
  const onStorage = (e: StorageEvent) => e.key === KEY && fn();
  window.addEventListener(EVENT, fn);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, fn);
    window.removeEventListener("storage", onStorage);
  };
}

/** The saved details; re-renders when they change (in this tab or another). */
export const useProfile = (): Profile => useSyncExternalStore(subscribe, loadProfile, () => EMPTY);

export const hasProfile = (p: Profile) => Object.values(p).some((v) => v.trim());

// ── which box asks for which detail ──

/** What a box's printed label asks for, or null. */
export type Wants = "first" | "firstMiddle" | "last" | "name" | "address" | "addressFull" | "cityPost" | "city" | "postcode" | "email" | "phone" | "dob" | "company";

/** Boxes about someone or something else: another party, an office, a signature. */
const OTHER =
  /\b(employer'?s?|spouse|partner'?s|child|children|dependent|landlord|tenant'?s|agent|representative|solicitor|council|authority|court|bank|witness'?s|vehicle|owner'?s|driver'?s|registered keeper|provider|vendor|supplier|signature|signed|office|official|parent|guardian|doctor|school|beneficiar\w*|payee|preparer)\b/i;

export function wantsOf(label: string): Wants | null {
  const l = label.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
  // Someone else's box, or one that only applies sometimes ("Company name (if applicable)").
  if (!l || OTHER.test(l) || /if applicable|if any|if different|previous|former|maiden/.test(l)) return null;
  if (/\be-?mail\b/.test(l)) return "email";
  if (/\b(tele)?phone\b|\btel\b|\bmobile\b/.test(l)) return "phone";
  if (/date of birth|\bdob\b|birth ?date|born on/.test(l)) return "dob";
  if (/\b(company|business|organi[sz]ation|firm)\b/.test(l)) return /\bname\b|^\s*(company|business|organi[sz]ation|firm)\s*$/.test(l) ? "company" : null;
  // A second address line, a county or a country is left to the person.
  if (/\b(second|2nd|third|3rd) line\b|\bline (2|3|two|three)\b|\bcounty\b|\bcountry\b|\bstate\s*$/.test(l)) return null;
  const city = /\b(city|town)\b/.test(l);
  const post = /\b(zip|post ?code|postal code)\b/.test(l);
  if (/\baddress\b|\bstreet\b/.test(l)) return city || post ? "addressFull" : "address";
  if (city && post) return "cityPost";
  if (city) return "city";
  if (post) return "postcode";
  if (/\b(first|given|fore) ?names?\b/.test(l)) return /\bmiddle\b|names\b|name\(s\)/.test(l) ? "firstMiddle" : "first";
  if (/\b(last|family) ?names?\b|\bsurnames?\b/.test(l)) return "last";
  if (/\bmiddle\b|\btitle\b/.test(l)) return null;
  if (/^(your )?(full )?names?\b|\bfull name\b|\b(applicant|claimant|appellant|respondent|defendant|taxpayer)'?s? (full )?name\b|\bname of (the )?(applicant|claimant|appellant|respondent|person making|individual)\b|^names?$/.test(l)) return "name";
  return null;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A date of birth in the style the form asks for (from its label, else its pages), else spelled out. */
function dobText(iso: string, label: string, pages: PageInfo[]): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  const [, y, mo, d] = m;
  const said = `${label} ${pages.map((p) => p.text).join(" ")}`.toUpperCase();
  if (/DD\s*\/\s*MM\s*\/\s*(YYYY|YY)/.test(label.toUpperCase()) || (!/MM\s*\/\s*DD/.test(label.toUpperCase()) && /DD\s*\/\s*MM\s*\/\s*(YYYY|YY)/.test(said))) return `${d}/${mo}/${y}`;
  if (/MM\s*\/\s*DD\s*\/\s*(YYYY|YY)/.test(said)) return `${mo}/${d}/${y}`;
  return `${Number(d)} ${MONTHS[Number(mo) - 1]} ${y}`;
}

/** The text a box gets from the profile, or "" when the detail it asks for is empty. */
export function valueFor(w: Wants, p: Profile, label: string, pages: PageInfo[]): string {
  const words = p.name.trim().split(/\s+/).filter(Boolean);
  const cityPost = [p.city.trim(), p.postcode.trim()].filter(Boolean).join(", ");
  switch (w) {
    case "name":
      return p.name.trim();
    case "first":
      return words.length >= 2 ? words[0] : "";
    case "firstMiddle":
      return words.length >= 2 ? words.slice(0, -1).join(" ") : "";
    case "last":
      return words.length >= 2 ? words[words.length - 1] : "";
    case "address":
      return p.address.trim();
    case "addressFull":
      return p.address.trim() && cityPost ? `${p.address.trim()}, ${cityPost}` : "";
    case "cityPost":
      return p.city.trim() && p.postcode.trim() ? cityPost : "";
    case "city":
      return p.city.trim();
    case "postcode":
      return p.postcode.trim();
    case "email":
      return p.email.trim();
    case "phone":
      return p.phone.trim();
    case "dob":
      return p.dob ? dobText(p.dob, label, pages) : "";
    case "company":
      return p.company.trim();
  }
}

export const WANTS_WORD: Record<Wants, string> = {
  first: "first name",
  firstMiddle: "first name",
  last: "last name",
  name: "name",
  address: "address",
  addressFull: "address",
  cityPost: "town and postcode",
  city: "town",
  postcode: "postcode",
  email: "email",
  phone: "phone",
  dob: "date of birth",
  company: "company name",
};

export interface ProfileFill {
  field: FormField;
  wants: Wants;
  value: string;
}

/**
 * The boxes the profile fills: text boxes no answer took, outside blocks for someone else ("Employers
 * Only"), whose label asks for exactly one detail that no other free box also asks for.
 * `askable` lists the boxes that could be filled once the person adds that detail.
 */
export function profileFills(fields: FormField[], taken: Set<FormField>, p: Profile, pages: PageInfo[]): { fills: ProfileFill[]; askable: { field: FormField; wants: Wants }[] } {
  const cands: { field: FormField; wants: Wants }[] = [];
  for (const f of fields) {
    if (f.type !== "text" || taken.has(f)) continue;
    if (f.section && (/\bonly\b|office use|official use/i.test(f.section) || OTHER.test(f.section))) continue;
    const w = wantsOf(f.label);
    if (w) cands.push({ field: f, wants: w });
  }
  // A detail two boxes on one page ask for (yours and another party's, a row per person) is left to
  // the person; the same detail asked again on another page (a name under the signature) is filled.
  const pagesOf = new Map<Wants, number[]>();
  for (const c of cands) pagesOf.set(c.wants, [...(pagesOf.get(c.wants) ?? []), c.field.page]);
  const single = cands.filter((c) => {
    const ps = pagesOf.get(c.wants) ?? [];
    return new Set(ps).size === ps.length;
  });
  const fills: ProfileFill[] = [];
  for (const c of single) {
    const value = valueFor(c.wants, p, c.field.label, pages);
    if (value) fills.push({ ...c, value });
  }
  return { fills, askable: single };
}
