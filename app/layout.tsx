import type { Metadata } from "next";
import { Geist, Geist_Mono, Instrument_Serif } from "next/font/google";
import { NavBar } from "@/components/nav";
import { SessionProvider } from "@/components/session";
import { poolReaderIsWired } from "@/lib/quotes";
import { getSessionAddress } from "@/lib/auth";
import { loadConfig } from "@/lib/config";
import { modeInfo } from "@/lib/mode";
import { stockIcons } from "@/lib/listing";
import { StockIconsProvider } from "@/components/stock-icons";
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

const displaySerif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  display: "swap",
  variable: "--font-display-serif",
});

export const metadata: Metadata = {
  title: "Stackr",
  description: "Connect a Base wallet and fund two agents, each trading its own wallet to build a stock treasury.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const initialAddress = await getSessionAddress();
  const poolUnwired = !poolReaderIsWired();
  const config = loadConfig();
  const mode = modeInfo(config.network);
  const icons = await stockIcons(config.watchlist);

  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable} ${displaySerif.variable}`}>
      <body data-mode={mode.network}>
        <SessionProvider initialAddress={initialAddress} network={mode.network}>
          <NavBar poolUnwired={poolUnwired} mode={mode} />
          {mode.label === "Testnet" ? (
            <p className="mode-banner" role="note">
              <strong>Testnet.</strong> {mode.detail}
            </p>
          ) : null}
          <StockIconsProvider icons={icons}>{children}</StockIconsProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
