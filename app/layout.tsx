import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { cookies } from "next/headers";
import { NavBar } from "@/components/nav";
import { SessionProvider } from "@/components/session";
import { poolReaderIsWired } from "@/lib/quotes";
import { readSessionAddress, SESSION_COOKIE } from "@/lib/session";
import "./globals.css";

const geist = Geist({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-geist",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-geist-mono",
});

export const metadata: Metadata = {
  title: "Stackr",
  description: "Connect a Base wallet and run two agents on the USDC in that wallet.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const initialAddress = readSessionAddress(jar.get(SESSION_COOKIE)?.value);
  const poolUnwired = !poolReaderIsWired();

  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable}`}>
      <body>
        <SessionProvider initialAddress={initialAddress}>
          <NavBar poolUnwired={poolUnwired} />
          {children}
        </SessionProvider>
      </body>
    </html>
  );
}
