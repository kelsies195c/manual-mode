import type { Metadata, Viewport } from "next";
// One stylesheet per area; tokens.css holds the theme variables the others read.
import "@/styles/tokens.css";
import "@/styles/shell.css";
import "@/styles/home.css";
import "@/styles/workspace.css";
import "@/styles/drawer.css";
import "@/styles/blocks.css";
import "@/styles/troubleshoot.css";
import "@/styles/wizard.css";
import "@/styles/checklist.css";
import "@/styles/lookup.css";
import "@/styles/calculator.css";
import "@/styles/form.css";
import "@/styles/turns.css";
import "@/styles/chat.css";

export const metadata: Metadata = {
  title: "Manual Mode · stop reading manuals, use them",
  description: "Drop in a manual, procedure or rulebook and get the interactive app it should have been, with every step citing its page.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f6f2ea",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
