import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { NavBar } from "@/components/nav";
import { SessionProvider } from "@/components/session";
import { poolReaderIsWired } from "@/lib/quotes";
import { getSessionAddress } from "@/lib/auth";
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
  description: "Connect a Base wallet and fund two agents, each trading its own wallet to build a stock treasury.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const initialAddress = await getSessionAddress();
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
