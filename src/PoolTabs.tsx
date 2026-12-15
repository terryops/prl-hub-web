import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { Lang, Overview } from "./types.ts";
import type { TextKey } from "./i18n/index.ts";
import { listedFeeRange, percentRange, poolTabs, type PoolTab } from "./pool-comparison.ts";
import { HelpTip, InfoMark } from "./InfoTip.tsx";

type Translate = (key: TextKey) => string;
// Keyboard focus, not a click. Old Android WebViews (Chrome < 86) do not know the selector and throw: no card there.
const focusVisible = (el: Element) => { try { return el.matches(":focus-visible"); } catch { return false; } };
const tabName = (tab: PoolTab, t: Translate) => tab === "all" ? t("poolTabAll") : tab === "pps" ? "PPS" : "PPLNS / PROP";
const TRAIT: Record<PoolTab, TextKey> = { all: "poolTabAllTrait", pps: "poolTabPpsTrait", pplns: "poolTabPplnsTrait" };
const ROWS: Record<Exclude<PoolTab, "all">, [TextKey, TextKey][]> = {
  pps: [["poolSchemePay", "poolTabPpsPay"], ["poolSchemeRisk", "poolSchemeBearerPool"], ["poolTabDaily", "poolTabPpsDaily"],
    ["poolTabCompare", "poolTabPpsCompare"], ["poolTabSuits", "poolTabPpsSuits"]],
  pplns: [["poolSchemePay", "poolTabPplnsPay"], ["poolSchemeRisk", "poolSchemeBearerMiners"], ["poolTabDaily", "poolTabPplnsDaily"],
    ["poolTabCompare", "poolTabPplnsCompare"], ["poolTabSuits", "poolTabPplnsSuits"], ["poolTabPplnsDiffLabel", "poolTabPplnsDiff"]],
};

/** What a tab is about, in the site's white bubble: label / value rows. "all" sets the two kinds side by side, with their list
 *  fees from the snapshot. It names no pool: which is cheapest is the table's order by Real Cost. */
export function PoolTabCard({ tab, data, lang, t }: { tab: PoolTab; data?: Overview; lang: Lang; t: Translate }) {
  const rows = data?.rows || [];
  const fees = (kind: Exclude<PoolTab, "all">) => { const r = listedFeeRange(rows, kind); return r ? percentRange(r.min, r.max, lang) : "—"; };
  const head = <header className="pool-tab-card-head"><strong>{tabName(tab, t)}</strong><span className={`pool-tab-trait ${tab}`}>{t(TRAIT[tab])}</span></header>;
  if (tab === "all") return <>{head}
    <table className="pool-tab-compare">
      <thead><tr><td /><th scope="col">PPS</th><th scope="col">PPLNS / PROP</th></tr></thead>
      <tbody>
        <tr><th scope="row">{t("poolTabDaily")}</th><td>{t("poolTabSteady")}</td><td>{t("poolTabLuck")}</td></tr>
        <tr><th scope="row">{t("poolSchemeRisk")}</th><td>{t("poolSchemeBearerPool")}</td><td>{t("poolSchemeBearerMiners")}</td></tr>
        <tr><th scope="row">{t("poolFee")}</th><td>{fees("pps")}</td><td>{fees("pplns")}</td></tr>
      </tbody>
    </table></>;
  return <>{head}
    <dl>{ROWS[tab].map(([label, value]) => <Fragment key={label}><dt>{t(label)}</dt><dd>{t(value)}</dd></Fragment>)}</dl>
  </>;
}

/** The pool page's tabs. With a mouse, resting on a tab opens its card below it (moving to the next tab swaps it at once); a
 *  click switches the tab and puts the card away until the pointer leaves. Keyboard focus opens it too. Touch screens have no
 *  hover, so an ⓘ beside the tabs holds the open tab's card. */
export function PoolTabs({ tab, onTab, data, lang, t }: { tab: PoolTab; onTab: (tab: PoolTab) => void; data?: Overview; lang: Lang; t: Translate }) {
  const id = useId(), cardId = `${id}-card`;
  const [hover, setHover] = useState<PoolTab | null>(null);
  const buttons = useRef<Partial<Record<PoolTab, HTMLButtonElement | null>>>({}), card = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), clicked = useRef<PoolTab | null>(null);
  const show = (k: PoolTab, delay: number) => { clearTimeout(timer.current); timer.current = setTimeout(() => setHover(k), delay); };
  const hide = (delay = 0) => { clearTimeout(timer.current); timer.current = setTimeout(() => setHover(null), delay); };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!hover) return;
    const key = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") hide(); };
    const scroll = (event: Event) => { if (!card.current?.contains(event.target as Node)) hide(); };
    const resize = () => hide();
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", resize);
    return () => { document.removeEventListener("keydown", key); window.removeEventListener("scroll", scroll, true); window.removeEventListener("resize", resize); };
  }, [hover]);
  // Below the tab, its left edges lined up, kept on screen; above it when there is no room below.
  useLayoutEffect(() => {
    const anchor = hover && buttons.current[hover], box = card.current;
    if (!anchor || !box) return;
    const a = anchor.getBoundingClientRect(), b = box.getBoundingClientRect();
    const left = Math.max(12, Math.min(a.left, innerWidth - b.width - 12));
    const top = a.bottom + 8 + b.height <= innerHeight - 12 ? a.bottom + 8 : Math.max(12, a.top - b.height - 8);
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
    box.style.visibility = "visible";
  }, [hover, data, lang]);
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const i = poolTabs.indexOf(tab), n = poolTabs.length;
    const next = event.key === "ArrowRight" ? poolTabs[(i + 1) % n] : event.key === "ArrowLeft" ? poolTabs[(i + n - 1) % n]
      : event.key === "Home" ? poolTabs[0] : event.key === "End" ? poolTabs[n - 1] : undefined;
    if (!next) return;
    event.preventDefault(); onTab(next); buttons.current[next]?.focus();
  };
  return <div className="pool-tabs">
    <div className="pool-tab-list" role="tablist" aria-label={t("poolTabs")} onKeyDown={keys}>
      {poolTabs.map((k) => <button key={k} id={`pool-tab-${k}`} type="button" role="tab" aria-selected={tab === k} tabIndex={tab === k ? 0 : -1}
        aria-describedby={hover === k ? cardId : undefined} ref={(el) => { buttons.current[k] = el; }}
        onPointerEnter={(e) => { if (e.pointerType !== "mouse" || clicked.current === k) return; clicked.current = null; show(k, hover ? 0 : 300); }}
        onPointerLeave={(e) => { if (e.pointerType !== "mouse") return; if (clicked.current === k) clicked.current = null; hide(120); }}
        onFocus={(e) => { if (focusVisible(e.currentTarget)) show(k, 0); }}
        onBlur={() => hide()}
        onClick={() => { clicked.current = k; hide(); onTab(k); }}>{tabName(k, t)}</button>)}
    </div>
    <HelpTip label={`${tabName(tab, t)} · ${t("moreInfo")}`} className="info-tip pool-tab-info" bubbleClassName={`pool-cost-tooltip pool-tab-card ${tab}`} mark={<InfoMark />}>
      <PoolTabCard tab={tab} data={data} lang={lang} t={t} />
    </HelpTip>
    {hover && createPortal(<div ref={card} id={cardId} role="tooltip" className={`pool-cost-tooltip pool-tab-card ${hover}`}
      onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={() => hide(120)}>
      <PoolTabCard tab={hover} data={data} lang={lang} t={t} />
    </div>, document.body)}
  </div>;
}
