import type { Sector } from "./api.ts";
import { industryShort, pct } from "./format.ts";

/** Sector flow: each sector's middle stock as a bar either side of zero, plus advancers / decliners. */
export function Sectors({ sectors, active, onPick }: { sectors: Sector[]; active: string | null; onPick: (s: string | null) => void }) {
  const max = Math.max(0.5, ...sectors.map((s) => Math.abs(s.medChg)));
  return (
    <section className="panel sectors" aria-label="Sector flow">
      <header className="panel-head">
        <h2 className="h-label">Sector flow</h2>
        <span className="muted small" title="The change of the sector's middle stock: half its stocks did better, half worse">middle stock · up / down</span>
      </header>
      <ol className="sector-list">
        {sectors.map((s) => {
          const w = (Math.abs(s.medChg) / max) * 50;
          const few = s.count < 3;
          return (
            <li key={s.industry}>
              <button className={`sector ${active === s.industry ? "sel" : ""} ${few ? "few" : ""}`} onClick={() => onPick(active === s.industry ? null : s.industry)} title={`Middle stock ${pct(s.medChg)}, average ${pct(s.avgChg)}. Leader ${s.leader}, laggard ${s.laggard}.${few ? ` Only ${s.count} F&O stock${s.count > 1 ? "s" : ""}, so read it with care.` : ""}`}>
                <span className="sector-name">{industryShort(s.industry)} <small>{s.count}</small></span>
                <span className="sector-bar" aria-hidden="true">
                  <span className={`sector-fill ${s.medChg >= 0 ? "up" : "down"}`} style={s.medChg >= 0 ? { left: "50%", width: `${w}%` } : { right: "50%", width: `${w}%` }} />
                </span>
                <span className="sector-chg">{pct(s.medChg)}</span>
                <span className="sector-breadth"><span className="up">{s.adv}</span>/<span className="down">{s.dec}</span></span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
