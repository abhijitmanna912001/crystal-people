import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

// Inter is a variable font, so no weight list is needed. next/font downloads
// it at build time and self-hosts it: the browser never calls Google.
// The CSS variable is mapped to Tailwind's `font-sans` in globals.css.
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Crystal People",
    template: "%s · Crystal People",
  },
  description: "Lightweight employee performance management.",
};

// Layouts stay synchronous: they must not read cookies, params or
// searchParams at the top level (see docs/folder-conventions.md).
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
