import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "QuantDeck — in-browser strategy backtesting",
  description:
    "Professional strategy backtesting in the browser: Python strategies on real market data, Indian charges & taxes, zero backend compute.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="dark">
      <body className="bg-canvas font-sans text-ink antialiased">{children}</body>
    </html>
  );
}
