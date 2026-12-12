import type { Metadata, Viewport } from "next";
// The design system (tokens, bundled OFL fonts, component classes) straight from design/, then the
// app's own layer: workspace layout and the few component pieces the mockups don't draw.
import "../../design/tokens.css";
import "../../design/components.css";
import "@/styles/app.css";
import "@/styles/tools.css";
import "@/styles/desk.css";

export const metadata: Metadata = {
  title: "Manual Mode · don’t read the paperwork, answer it",
  description: "Drop in a tax form, a contract, a court form or a rulebook: plain questions, the real PDF filled in, and the rules with the page they come from.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#efece4",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="mm-root">{children}</body>
    </html>
  );
}
