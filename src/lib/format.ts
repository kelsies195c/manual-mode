// Numbers with units, the way people write them: "600 brews", "16 weeks", "$0", "€12.50", "45%".
// Locale-aware (the reader's browser locale), with currency symbols in front of the amount.

const SYMBOL = /^(\$|€|£|¥|₺|₹|₩|CHF)$/;
const CODE = /^(USD|EUR|GBP|JPY|TRY|CAD|AUD|CHF|INR|MXN|CNY|SEK|NOK|DKK|PLN)$/i;
/** Units written straight after the number, with no space. */
const TIGHT = /^(%|‰|°|′|″|x|×)$/;

export const isMoney = (unit: string | null | undefined) => !!unit && (SYMBOL.test(unit.trim()) || CODE.test(unit.trim()));
/** A currency symbol goes in front of the amount ("$0"), everything else after it ("600 brews"). */
export const unitLeads = (unit: string | null | undefined) => !!unit && SYMBOL.test(unit.trim());

export function formatNumber(n: number, opts: { money?: boolean } = {}): string {
  const fraction = opts.money && !Number.isInteger(n) ? 2 : 0;
  return n.toLocaleString(undefined, { minimumFractionDigits: fraction, maximumFractionDigits: 2 });
}

/** "600 brews", "$1,250", "1,250 USD" → "$1,250.00" in en-US, "16 weeks", "45%". */
export function formatAmount(n: number, unit?: string | null): string {
  const u = (unit ?? "").trim();
  if (!u) return formatNumber(n);
  if (CODE.test(u)) {
    try {
      return n.toLocaleString(undefined, { style: "currency", currency: u.toUpperCase(), maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
    } catch {
      return `${formatNumber(n, { money: true })} ${u}`;
    }
  }
  if (SYMBOL.test(u)) return `${n < 0 ? "−" : ""}${u}${formatNumber(Math.abs(n), { money: true })}`;
  if (TIGHT.test(u)) return `${formatNumber(n)}${u}`;
  return `${formatNumber(n)} ${u}`;
}

/** The number and its unit as separate pieces, for layouts that set the unit smaller. */
export function amountParts(n: number, unit?: string | null): { lead: string; num: string; tail: string } {
  const u = (unit ?? "").trim();
  if (!u) return { lead: "", num: formatNumber(n), tail: "" };
  if (CODE.test(u) || SYMBOL.test(u)) {
    const full = formatAmount(n, u);
    const digits = formatNumber(Math.abs(n), { money: true });
    const at = full.indexOf(digits);
    if (at >= 0) return { lead: full.slice(0, at), num: digits, tail: full.slice(at + digits.length).trim() };
    return { lead: "", num: full, tail: "" };
  }
  return { lead: "", num: formatNumber(n), tail: TIGHT.test(u) ? u : ` ${u}` };
}

/** Logs a check the app made for the developer, never for the reader (development builds only). */
export function devNote(message: string, detail?: unknown) {
  if (process.env.NODE_ENV !== "production") console.info(`[manual-mode] ${message}`, ...(detail === undefined ? [] : [detail]));
}

/** An app is called by its document: "IRS Form W-4 2026 Helper" -> "IRS Form W-4 2026". */
export const plainTitle = (t: string) => t.replace(/[\s:–—-]+(helper|assistant|companion|app|tool|wizard|guide)$/i, "").trim() || t;
