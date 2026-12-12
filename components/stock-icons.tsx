"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { StockIcon, StockIconMap } from "@/lib/listing";

const IconsContext = createContext<StockIconMap>({});

/** Holds the logo and company name of the stocks the agents trade, so any page can show them beside a symbol. */
export function StockIconsProvider({ icons, children }: { icons: StockIconMap; children: ReactNode }) {
  return <IconsContext.Provider value={icons}>{children}</IconsContext.Provider>;
}

export function useStockIcon(symbol: string): StockIcon | null {
  const icons = useContext(IconsContext);
  return icons[symbol] ?? null;
}

type Size = "sm" | "md" | "lg";

/**
 * A company logo, or a two-letter tile when there is none or it fails to load. Decorative: the symbol is
 * always written beside it, so it carries no text of its own.
 */
export function StockLogo({ symbol, size = "sm", url }: { symbol: string; size?: Size; url?: string | null }) {
  const known = useStockIcon(symbol);
  const src = url === undefined ? (known?.iconUrl ?? null) : url;
  const [failed, setFailed] = useState<string | null>(null);
  const image = useRef<HTMLImageElement>(null);
  // A server-rendered image can fail before React attaches onError, which would leave a broken-image icon.
  useEffect(() => {
    const img = image.current;
    if (src && img && img.complete && img.naturalWidth === 0) setFailed(src);
  }, [src]);
  if (!src || failed === src) {
    return (
      <span className={`stock-logo stock-logo-${size} stock-logo-mono`} aria-hidden="true">
        {symbol.slice(0, 2).toUpperCase()}
      </span>
    );
  }
  const px = size === "lg" ? 48 : size === "md" ? 32 : 20;
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={image} className={`stock-logo stock-logo-${size}`} src={src} alt="" width={px} height={px} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(src)} />;
}

/**
 * The logo and symbol as one unit, so a stock looks the same everywhere. With `href` the whole unit is one
 * link (a bigger target, one stop for a keyboard); with `showName` the company name sits under the symbol.
 */
export function StockTag({
  symbol,
  size = "sm",
  href,
  showName = false,
  strong = false,
}: {
  symbol: string;
  size?: Size;
  href?: string;
  showName?: boolean;
  strong?: boolean;
}) {
  const known = useStockIcon(symbol);
  const text = strong ? <strong>{symbol}</strong> : <span>{symbol}</span>;
  const inner = (
    <>
      <StockLogo symbol={symbol} size={size} />
      <span className="stock-tag-text">
        {text}
        {showName && known?.name ? <span className="stock-tag-name soft">{known.name}</span> : null}
      </span>
    </>
  );
  return href ? (
    <Link href={href} className={`stock-tag stock-tag-${size}`}>
      {inner}
    </Link>
  ) : (
    <span className={`stock-tag stock-tag-${size}`}>{inner}</span>
  );
}

/** The company name for a symbol, as a quiet line. Renders nothing when the list did not carry one. */
export function StockName({ symbol }: { symbol: string }) {
  const known = useStockIcon(symbol);
  return known?.name ? <p className="stock-hero-name soft">{known.name}</p> : null;
}
