import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import type { TextKey } from "./i18n/index.ts";
import type { Lang } from "./types.ts";
import { InfoTip } from "./InfoTip.tsx";
import localized from "./miners-copy.json" with { type: "json" };
import { Skeleton } from "./Skeleton.tsx";
import { BENCHES, MINERS, ago, benchGaps, commonCard, netOf, ranking, readCardRates, readReleases, releasesUrl, sortedMiners, versionOf, type CardRate, type Miner, type Releases } from "./miners.ts";
import "./miners.css";

type Translate = (key: TextKey) => string;
/// Website-only copy (not in the shared dictionaries the Android app ships).
export type MinersCopy = typeof localized.en;
export const minersCopy = (lang: Lang): MinersCopy => (localized as Record<string, MinersCopy>)[lang] ?? localized.en;
const byId = new Map(MINERS.map((m) => [m.id, m]));
const CARD_KEY = "minersCard";
const savedCard = () => { try { return localStorage.getItem(CARD_KEY); } catch { return null; } };

/// 挖矿软件: pick a card, see what each measured program leaves of its hashrate after its fee as tiles, best first; programs not measured on it show only their fee.
export default function MinersPage({ lang, t }: { lang: Lang; t: Translate }) {
  const [releases, setReleases] = useState<Releases | null>(null);
  const [failed, setFailed] = useState(false);
  const [rates, setRates] = useState<CardRate[] | null>(null);
  const [ratesFailed, setRatesFailed] = useState(false);
  /// The pool line each program's tile shows, by program; any pool until switched.
  const [shown, setShown] = useState<Record<string, number>>({});
  const [picked, setPicked] = useState(savedCard);
  useEffect(() => {
    let live = true;
    const get = (path: string) => fetch(path, { signal: AbortSignal.timeout(20000) }).then((r) => r.ok ? r.json() : Promise.reject(new Error(String(r.status))));
    get("/v1/miners").then((body) => { if (live) setReleases(readReleases(body)); }).catch(() => { if (live) setFailed(true); });
    get("/v1/gpu-hashrate").then((body) => { if (live) setRates(readCardRates(body)); }).catch(() => { if (live) setRatesFailed(true); });
    return () => { live = false; };
  }, []);
  const c = minersCopy(lang);
  const list = rates ?? [];
  const rate = list.find((r) => r.model === picked) ?? list.find((r) => r.model === commonCard(list)) ?? null;
  const pick = (model: string) => { setPicked(model); try { localStorage.setItem(CARD_KEY, model); } catch { /* This visit only. */ } };
  const loading = rates === null && !ratesFailed;
  const percent = (fee: number) => new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 1 }).format(fee / 100);
  const one = new Intl.NumberFormat(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const machines = (n: number) => c.machines.replace("{n}", new Intl.NumberFormat(lang).format(n));
  const tip = (text: string) => <InfoTip label={t("moreInfo")} text={text} />;
  const version = (m: Miner) => {
    if (!releases) return failed ? null : <Skeleton label={t("loading")} kind="mini" />;
    return m.repos.map((r) => ({ ...r, release: releases[r.repo] })).filter((r) => r.release).map(({ repo, vendor, release }) =>
      <a key={repo} className="miners-ver" href={`${releasesUrl(repo)}/tag/${encodeURIComponent(release!.tag)}`} target="_blank" rel="noreferrer">
        {vendor && m.repos.length > 1 ? `${vendor} ` : ""}{versionOf(release!.tag)}{release!.at != null && <small>{ago(release!.at, lang)}</small>}
      </a>);
  };
  const name = (m: Miner) => <span className="miners-name"><a href={releasesUrl(m.repos[0].repo)} target="_blank" rel="noreferrer">{m.name}</a></span>;
  const meta = (m: Miner) => <span className="miners-meta">
    {m.gpus.map((g) => <span key={g} className={`miners-vendor miners-v-${g.toLowerCase()}`}>{g}</span>)}
    {m.cards && <span>{m.cards}</span>}
    {version(m)}
  </span>;
  const { ranked, untested } = rate ? ranking(rate.model, rate.th, shown) : { ranked: [], untested: sortedMiners() };
  const best = Math.max(...ranked.map((r) => r.lines[r.at].net));
  // Switching a tile's pool can move it in the ranking: it slides to its new place where the browser can show that.
  const show = (id: string, at: number) => {
    const set = () => flushSync(() => setShown((s) => ({ ...s, [id]: at })));
    if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) document.startViewTransition(set);
    else set();
  };

  return <div className="miners-page">
    <section className="card miners-rank" id="miners-rank">
      {(loading || rate) && <div className="miners-pick">
        <label className="miners-pick-card"><span>{c.gpus}</span>
          {rate ? <select value={rate.model} onChange={(e) => pick(e.target.value)}>
            {[...list].sort((a, b) => a.model.localeCompare(b.model, "en", { numeric: true })).map((r) => <option key={r.model} value={r.model}>{r.model}</option>)}
          </select> : <Skeleton label={t("loading")} kind="mini" />}
        </label>
        {rate && <span className="miners-pick-rate"><b>{one.format(rate.th)}</b> TH/s<small>{machines(rate.machines)}</small></span>}
        {tip(c.cardRatesNote)}
      </div>}
      {ranked.length > 0 && <div className="miners-sec">
        <h2 className="miners-label" id="miners-net-title">{c.net} <small>TH/s</small>{tip(c.netNote)}</h2>
        <ol className="miners-tiles" aria-labelledby="miners-net-title">{ranked.map((r, i) => {
          const line = r.lines[r.at];
          return <li key={r.miner.id} className={line.net === best ? "miners-tile best" : "miners-tile"} style={{ viewTransitionName: `miners-${r.miner.id}` }}>
            <span className="miners-no" aria-hidden="true">{i + 1}</span>
            {name(r.miner)}
            <span className="miners-tile-net"><b>{one.format(line.net)}</b> TH/s</span>
            <span className="miners-tile-calc">{one.format(r.gross)} − {percent(line.fee)}</span>
            {r.lines.length > 1 && <span className="segments miners-pools" role="group" aria-label={c.pool}>{r.lines.map((l, k) =>
              <button key={k} type="button" className={k === r.at ? "selected" : undefined} aria-pressed={k === r.at}
                onClick={() => show(r.miner.id, k)}>{l.pool ?? c.otherPools}</button>)}</span>}
            {meta(r.miner)}
          </li>;
        })}</ol>
      </div>}
      {untested.length > 0 && <div className="miners-sec">
        <h2 className="miners-label" id="miners-fee-title">{rate ? c.untested : c.software} · {c.fee}{tip(c.feeNote)}</h2>
        <ul className="miners-tiles miners-minis" aria-labelledby="miners-fee-title">{untested.map((m) => <li key={m.id} className="miners-tile">
          <span className="miners-who">{name(m)}{meta(m)}</span>
          <span className="miners-tile-fee"><b className={m.fee === 0 ? "zero" : undefined}>{percent(m.fee)}</b>
            {m.ownPool && <small>{c.ownPool.replace("{pool}", m.ownPool.name).replace("{fee}", percent(m.ownPool.fee))}</small>}</span>
        </li>)}</ul>
      </div>}
    </section>
    {list.length > 0 && <CardRates c={c} t={t} lang={lang} rates={list} picked={rate?.model ?? null} onPick={(model) => {
      pick(model);
      document.getElementById("miners-rank")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }} />}
    <Bench c={c} t={t} lang={lang} />
  </div>;
}

/// Every card's hashrate, fastest first, one bar each against the fastest; a row picks that card for the ranking.
export function CardRates({ c, t, lang, rates, picked, onPick }: { c: MinersCopy; t: Translate; lang: Lang; rates: CardRate[]; picked: string | null; onPick: (model: string) => void }) {
  const one = new Intl.NumberFormat(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const sorted = [...rates].sort((a, b) => b.th - a.th);
  const top = sorted[0].th;
  return <section className="card miners-section" aria-labelledby="miners-rates-title">
    <div className="miners-head">
      <h2 id="miners-rates-title">{c.cardRates}</h2><InfoTip label={t("moreInfo")} text={c.cardRatesNote} />
      <span className="miners-head-unit">TH/s</span>
    </div>
    <div className="miners-rates">{sorted.map((r) => <button key={r.model} type="button" className="miners-rate" aria-pressed={r.model === picked}
      title={c.machines.replace("{n}", String(r.machines))} onClick={() => onPick(r.model)}>
      <span className="miners-rate-model">{r.model}</span>
      <span className="miners-rate-track"><span style={{ width: `${(r.th / top) * 100}%` }} /></span>
      <b>{one.format(r.th)}</b>
    </button>)}</div>
  </section>;
}

/// Our own same-card tests: one line per card, best after fee first.
export function Bench({ c, t, lang }: { c: MinersCopy; t: Translate; lang: Lang }) {
  const th = new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const gap = new Intl.NumberFormat(lang, { maximumFractionDigits: 1, minimumFractionDigits: 1, signDisplay: "exceptZero" });
  const percent = (fee: number) => new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 1 }).format(fee / 100);
  const day = (d: string) => new Intl.DateTimeFormat(lang, { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  return <section id="miners-bench" className="card miners-section" aria-labelledby="miners-bench-title">
    <div className="miners-head">
      <h2 id="miners-bench-title">{c.bench}</h2><InfoTip label={t("moreInfo")} text={c.benchNote} />
      <span className="miners-head-unit">{c.net} · TH/s</span>
    </div>
    {BENCHES.map((b, i) => {
      const gaps = benchGaps(b);
      const order = b.runs.map((r, j) => [r, gaps[j]] as const).sort((x, y) => y[1] - x[1]);
      return <div key={i} className="miners-bench">
        <span className="miners-bench-gpu"><strong>{b.gpu}</strong><small>{day(b.date)}</small></span>
        {order.map(([r, g]) => <span key={r.miner} className={g === 0 ? "miners-bench-run best" : "miners-bench-run"}>
          <span>{byId.get(r.miner)?.name}<small>{r.version} · {th.format(r.th)} − {percent(r.fee)}</small></span>
          <span className="miners-bench-net"><b>{th.format(netOf(r))}</b>{g !== 0 && <small>{gap.format(g)}%</small>}</span>
        </span>)}
      </div>;
    })}
  </section>;
}
