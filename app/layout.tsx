import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Stackr",
  description: "One Base wallet. A public record of trades and refusals.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
