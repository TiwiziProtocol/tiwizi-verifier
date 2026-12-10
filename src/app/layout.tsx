import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { defaultLocale, getDirection, getMessages } from "@/i18n";
import "./globals.css";

const messages = getMessages();

export const metadata: Metadata = {
  title: messages.meta.title,
  description: messages.meta.description,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light dark",
};

export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  // Reading request headers makes rendering dynamic so each response gets its own CSP nonce.
  await headers();
  return (
    <html lang={defaultLocale} dir={getDirection()}>
      <body>{children}</body>
    </html>
  );
}
