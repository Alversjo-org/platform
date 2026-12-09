import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { SessionRefresh } from "@/components/session-refresh";
import "./globals.css";

// Fonts are in the repo (src/app/fonts), so a build never downloads them.
const inter = localFont({
  variable: "--font-sans",
  src: "./fonts/inter-latin-wght-normal.woff2",
  weight: "100 900",
});

// Stand-in for Iowan Old Style (Apple-only), which the design was drawn in.
const newsreader = localFont({
  variable: "--font-newsreader",
  src: [
    { path: "./fonts/newsreader-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "./fonts/newsreader-latin-600-italic.woff2", weight: "600", style: "italic" },
    { path: "./fonts/newsreader-latin-700-normal.woff2", weight: "700", style: "normal" },
    { path: "./fonts/newsreader-latin-700-italic.woff2", weight: "700", style: "italic" },
  ],
});

const geistMono = localFont({
  variable: "--font-mono",
  src: "./fonts/geist-mono-latin-wght-normal.woff2",
  weight: "100 900",
});

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const description =
  "Alversjö is a place for co-creation and exploration, in close collaboration with nature and wildlife.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "Alversjö",
  description,
  openGraph: {
    title: "Alversjö",
    description,
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Alversjö",
    description,
  },
  // iPhone home-screen app: open without Safari's bars and label the icon "Alversjö".
  // The icon itself is app/apple-icon.png (opaque: iOS paints transparent corners black).
  appleWebApp: {
    capable: true,
    title: "Alversjö",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  themeColor: "#f4f0e6",
  // Lets env(safe-area-inset-*) report the home indicator, so the bottom bars clear it.
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${newsreader.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <SessionRefresh />
        {children}
      </body>
    </html>
  );
}
