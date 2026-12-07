import type { Sector } from "./api.ts";
import { industryShort, pct } from "./format.ts";

/** Sector flow: average change per sector as a bar either side of zero, plus advancers / decliners. */
export function Sectors({ sectors, active, onPick }: { sectors: Sector[]; active: string | null; onPick: (s: string | null) => void }) {
  const max = Math.max(0.5, ...sectors.map((s) => Math.abs(s.avgChg)));
  return (
    <section className="panel sectors" aria-label="Sector flow">
      <header className="panel-head">
        <h2 className="h-label">Sector flow</h2>
        <span className="muted small">avg change · up / down</span>
      </header>
      <ol className="sector-list">
        {sectors.map((s) => {
          const w = (Math.abs(s.avgChg) / max) * 50;
          return (
            <li key={s.industry}>
              <button className={`sector ${active === s.industry ? "sel" : ""}`} onClick={() => onPick(active === s.industry ? null : s.industry)} title={`Leader ${s.leader}, laggard ${s.laggard}`}>
                <span className="sector-name">{industryShort(s.industry)} <small>{s.count}</small></span>
                <span className="sector-bar" aria-hidden="true">
                  <span className={`sector-fill ${s.avgChg >= 0 ? "up" : "down"}`} style={s.avgChg >= 0 ? { left: "50%", width: `${w}%` } : { right: "50%", width: `${w}%` }} />
                </span>
                <span className="sector-chg">{pct(s.avgChg)}</span>
                <span className="sector-breadth"><span className="up">{s.adv}</span>/<span className="down">{s.dec}</span></span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
