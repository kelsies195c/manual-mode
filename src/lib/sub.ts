// Helpers for reading sub-component props inside a parent component (e.g. Step inside StepWizard).

export type Sub<P> = { type: "element"; typeName: string; props: P; partial?: boolean };

/** Props of the element children of an array prop, skipping nulls and unresolved references. */
export function subs<P>(value: unknown, typeName?: string | string[]): (P & { __type: string })[] {
  if (!Array.isArray(value)) return [];
  const names = typeName == null ? null : Array.isArray(typeName) ? typeName : [typeName];
  return value
    .filter((v): v is Sub<P> => !!v && typeof v === "object" && (v as Sub<P>).type === "element")
    .filter((v) => !names || names.includes(v.typeName))
    .map((v) => ({ ...(v.props as P), __type: v.typeName }));
}

export const text = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : typeof v === "number" ? String(v) : "");
export const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(text).filter(Boolean) : typeof v === "string" && v ? [v] : []);
export const numOr = (v: unknown, d: number | null = null): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && !Number.isNaN(Number(v)) ? Number(v) : d);
