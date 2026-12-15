import { detectLanguage, langs } from "./preferences.ts";
import type { Lang, State } from "./types.ts";

export type EmbedAppearance = {
  lang?: Lang;
  theme?: State["theme"];
  palette?: State["palette"];
};

export type UsePoolFeeMessage = {
  pool: string;
  fee: number | null;
  rawFee: number | null;
  devFee: number | null;
};

export type WebKitBridge = {
  messageHandlers?: {
    usePoolFee?: { postMessage: (body: UsePoolFeeMessage) => void };
    poolsRefreshed?: { postMessage: (body: { ok: boolean }) => void };
    poolRoute?: { postMessage: (body: { detail: boolean }) => void };
  };
};

declare global {
  interface Window {
    webkit?: WebKitBridge;
    __pearlEmbed?: {
      setAppearance: (opts: { lang?: unknown; theme?: unknown; palette?: unknown }) => void;
      refresh: () => void;
      back: () => boolean;
    };
  }
}

/** Chrome-free Pools view embedded inside the iOS / macOS app (?embed=pools). */
export function isPoolEmbed(search = typeof location === "undefined" ? "" : location.search): boolean {
  return new URLSearchParams(search).get("embed") === "pools";
}

export function parseEmbedLang(raw: unknown): Lang | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if ((langs as readonly string[]).includes(trimmed)) return trimmed as Lang;
  return detectLanguage([trimmed]);
}

export function parseEmbedTheme(raw: unknown): State["theme"] | undefined {
  return raw === "light" || raw === "dark" || raw === "system" ? raw : undefined;
}

export function parseEmbedPalette(raw: unknown): State["palette"] | undefined {
  return raw === "mono" || raw === "classic" ? raw : undefined;
}

export function parseEmbedAppearance(search = typeof location === "undefined" ? "" : location.search): EmbedAppearance {
  const q = new URLSearchParams(search);
  const lang = parseEmbedLang(q.get("lang"));
  const theme = parseEmbedTheme(q.get("theme"));
  const palette = parseEmbedPalette(q.get("palette"));
  return {
    ...(lang ? { lang } : {}),
    ...(theme ? { theme } : {}),
    ...(palette ? { palette } : {}),
  };
}

/** Combine nominal/real pool fee (%) and optional dev fee (%) the same way FleetCalculator does. */
export function combinedPoolFeePercent(fee: number | null, devFee: number | null | undefined): number | null {
  if (fee == null || !Number.isFinite(fee) || fee < 0 || fee > 100) return null;
  const dev = devFee ?? 0;
  if (!Number.isFinite(dev) || dev < 0 || dev > 100) return null;
  return Number(((1 - (1 - fee / 100) * (1 - dev / 100)) * 100).toFixed(6));
}

export function postUsePoolFee(
  pool: string,
  rawFee: number | null,
  devFee: number | null | undefined,
  webkit: WebKitBridge | undefined = typeof window === "undefined" ? undefined : window.webkit,
): boolean {
  const handler = webkit?.messageHandlers?.usePoolFee;
  if (!handler) return false;
  handler.postMessage({
    pool,
    fee: combinedPoolFeePercent(rawFee, devFee),
    rawFee: rawFee != null && Number.isFinite(rawFee) ? rawFee : null,
    devFee: devFee != null && Number.isFinite(devFee) ? devFee : null,
  });
  return true;
}

export function postPoolsRefreshed(
  ok: boolean,
  webkit: WebKitBridge | undefined = typeof window === "undefined" ? undefined : window.webkit,
): void {
  webkit?.messageHandlers?.poolsRefreshed?.postMessage({ ok });
}

export function postPoolRoute(
  detail: boolean,
  webkit: WebKitBridge | undefined = typeof window === "undefined" ? undefined : window.webkit,
): void {
  webkit?.messageHandlers?.poolRoute?.postMessage({ detail });
}
