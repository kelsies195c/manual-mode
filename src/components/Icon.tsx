// Line icons from the design system's sprite (24px grid, stroke drawn in currentColor).

const PATHS: Record<string, string[]> = {
  search: ["M4.5 11a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0", "m16 16 4.5 4.5"],
  check: ["m5 12.5 4.5 4.5L19 7.5"],
  left: ["m14.5 6-6 6 6 6"],
  right: ["m9.5 6 6 6-6 6"],
  back: ["M19 12H5m6-6-6 6 6 6"],
  download: ["M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15"],
  lock: ["M6.5 11h11v9h-11V11Z", "M8.5 11V8a3.5 3.5 0 0 1 7 0v3"],
  pen: ["M4 20l1-4L16 5l3 3L8 19l-4 1Z", "M14 7l3 3"],
  upload: ["M12 15V4m-4.5 4.5L12 4l4.5 4.5M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15"],
  warn: ["M12 4 2.8 19.5h18.4L12 4Z", "M12 10v4.5m0 2.6v.1"],
  stop: ["M8.2 3h7.6L21 8.2v7.6L15.8 21H8.2L3 15.8V8.2L8.2 3Z", "M12 7.5v5.5m0 3v.1"],
  info: ["M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0", "M12 11v5.5m0-9v.1"],
  tip: ["M9 18h6m-5 3h4M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3Z"],
  x: ["m6 6 12 12M18 6 6 18"],
  page: ["M6 3h8l4 4v14H6V3Z", "M14 3v4h4M9 12h6m-6 4h6"],
  open: ["M14 4h6v6m0-6-9 9M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"],
  save: ["M6.5 3.5h11v17L12 16.5l-5.5 4v-17Z"],
  undo: ["M9 7 4.5 11.5 9 16M5 11.5h9.5a5 5 0 0 1 0 10H12"],
  send: ["M12 19V5m-6 6 6-6 6 6"],
  plus: ["M12 5v14M5 12h14"],
  minus: ["M5 12h14"],
  chat: ["M4.5 5.5h15v10h-9l-4.5 4v-4h-1.5v-10Z"],
  more: ["M5 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0M17 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0"],
  steps: ["M9 6h11M9 12h11M9 18h11", "M4 6h.01M4 12h.01M4 18h.01"],
  expand: ["M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"],
  calendar: ["M4.5 6.5h15v13h-15v-13Z", "M4.5 10.5h15M8.5 4v4M15.5 4v4"],
  copy: ["M9 9h10.5v10.5H9V9Z", "M15 9V4.5H4.5V15H9"],
  print: ["M7 9V4h10v5", "M7 17H4.5V9h15v8H17", "M7 14h10v6H7v-6Z"],
  user: ["M8 8a4 4 0 1 0 8 0a4 4 0 1 0-8 0", "M4.5 20.5c.8-3.6 3.8-6 7.5-6s6.7 2.4 7.5 6"],
  trash: ["M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"],
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg className={`mm-icon${className ? ` ${className}` : ""}`} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {PATHS[name].map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}
