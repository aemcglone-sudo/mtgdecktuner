"use client";

import { useEffect, useMemo, useState } from "react";
import { type AuditReport, type Color, type HandCard, type HandStats, type ResolvedEntry, ROLE_LABELS, chanceToSee, openingHandStats } from "@commander-tuner/core";
import { panel } from "./ui";
import { useCardPreview } from "./CardPreview";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const COLOR_NAME: Record<Color, string> = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green" };
/** Shading for a probability cell: stronger the likelier. */
const cell = (x: number) => ({ background: `color-mix(in srgb, var(--accent) ${Math.round(x * 35)}%, transparent)` });

/** The deck's cards as the hand simulator sees them: lands, mana value, roles and the colors each provides. */
export function handCards(entries: ResolvedEntry[], audit: AuditReport): HandCard[] {
  const roles = new Map(audit.cards.map((c) => [c.name, c.classification.roles]));
  const colors = new Map<string, Color[]>();
  for (const c of audit.colors)
    for (const s of c.sourceCards) if (!/not counted/.test(s.detail ?? "")) colors.set(s.name, [...(colors.get(s.name) ?? []), c.color]);
  return entries
    .filter((e) => !e.isCommander && e.card)
    .map((e) => ({
      name: e.card!.name,
      qty: e.quantity,
      land: /\bLand\b/.test(e.card!.typeLine.split(" // ")[0]!),
      mv: e.card!.cmc,
      roles: roles.get(e.card!.name) ?? [],
      colors: colors.get(e.card!.name) ?? [],
    }));
}

/** Opening hand odds by simulation: 10,000 shuffles, a keep-or-mulligan rule, then the first turns' draws. */
export function OpeningHands({ entries, audit, identity }: { entries: ResolvedEntry[]; audit: AuditReport; identity: Color[] }) {
  const cards = useMemo(() => handCards(entries, audit), [entries, audit]);
  const commanderMv = useMemo(() => entries.filter((e) => e.isCommander && e.card).map((e) => e.card!.cmc), [entries]);
  // 10,000 shuffles take a few hundred milliseconds: run them just after the page paints.
  const [stats, setStats] = useState<HandStats | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setStats(openingHandStats(cards, { trials: 10000, seed: 1, commanderMv, identity })), 50);
    return () => clearTimeout(t);
  }, [cards, commanderMv, identity]);
  const [dealSeed, setDealSeed] = useState(2);
  const samples = useMemo(() => openingHandStats(cards, { trials: 6, seed: dealSeed }).samples, [cards, dealSeed]);
  // One option per card name: a deck can list a card twice (basics, "any number" cards, or a duplicate added while editing).
  const spells = useMemo(
    () => [...new Map(cards.filter((c) => !c.land).map((c) => [c.name, c])).values()].sort((a, b) => a.name.localeCompare(b.name)),
    [cards],
  );
  const [pick, setPick] = useState("");
  const picked = cards.find((c) => c.name === pick);
  const preview = useCardPreview();
  const hover = (name: string) =>
    preview?.images.has(name)
      ? { onMouseEnter: (e: React.MouseEvent) => preview.show(name, e.clientX, e.clientY, e.currentTarget as Element), onMouseMove: (e: React.MouseEvent) => preview.move(e.clientX, e.clientY), onMouseLeave: preview.hide }
      : {};

  if (cards.reduce((n, c) => n + c.qty, 0) < 40) return null;
  if (!stats)
    return (
      <section className={`${panel} p-4`} aria-label="Opening hands">
        <h2 className="font-semibold">Opening hands</h2>
        <p className="text-sm text-[var(--muted)]">Shuffling 10,000 hands…</p>
      </section>
    );
  const maxLand = Math.max(...stats.landsInSeven);
  const turnsShown = [0, 2, 4, 6];
  const kept7 = stats.keptSize.find((k) => k.size === 7)?.share ?? 0;
  const stat = (label: string, value: string, sub?: string) => (
    <div className="rounded bg-[var(--bg)] px-3 py-2">
      <div className="text-xs text-[var(--muted)]">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-xs text-[var(--muted)]">{sub}</div>}
    </div>
  );

  return (
    <section className={`${panel} space-y-4 p-4`} aria-label="Opening hands">
      <div>
        <h2 className="font-semibold">Opening hands</h2>
        <p className="text-sm text-[var(--muted)]">
          {stats.trials.toLocaleString()} shuffles of your {stats.library}-card library ({stats.lands} lands). A hand is kept with 3–5 lands, 2 lands plus
          cheap ramp or two spells costing 2 or less, or 6 lands with ramp or draw; otherwise it&apos;s a London mulligan (the first one is free, as in
          multiplayer Commander). &quot;By turn N&quot; counts the cards you&apos;ve drawn by then, on the play unless it says otherwise.
        </p>
      </div>

      <div className="grid gap-2 sm:grid-cols-4">
        {stat("Keep your first 7", pct(stats.keepSeven), `${pct(kept7)} still keep 7 (free mulligan)`)}
        {stat("Mulligans per game", String(stats.avgMulligans))}
        {stats.commanderOnCurve
          ? stat(`Commander on turn ${stats.commanderOnCurve.mv}`, pct(stats.commanderOnCurve.play), `on the draw ${pct(stats.commanderOnCurve.draw)} · lands + cheap ramp`)
          : stat("Commander on curve", "—")}
        {stat("Land drops through turn 4", pct(stats.landDrops[3]?.play ?? 0), `on the draw ${pct(stats.landDrops[3]?.draw ?? 0)}`)}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <div className="mb-1 text-sm font-medium">Lands in your opening 7</div>
          <div className="flex items-end gap-1.5">
            {stats.landsInSeven.map((s, k) => (
              <div key={k} className="flex w-9 flex-col items-center gap-0.5 text-[11px] tabular-nums">
                <span>{pct(s)}</span>
                <div className="w-6 rounded-t" style={{ height: `${Math.max(2, (s / (maxLand || 1)) * 64)}px`, background: k >= 3 && k <= 5 ? "var(--accent)" : k === 2 ? "var(--warn)" : "var(--line)" }} />
                <span className="text-[var(--muted)]">{k}</span>
              </div>
            ))}
          </div>
          <p className="mt-1 text-xs text-[var(--muted)]">Purple: 3–5 lands (keep). Amber: 2 lands (keep only with cheap plays).</p>
        </div>
        <div>
          <div className="mb-1 text-sm font-medium">Hitting every land drop</div>
          <table className="w-full text-sm tabular-nums">
            <thead className="text-left text-xs text-[var(--muted)]">
              <tr><th className="font-normal">By turn</th>{stats.landDrops.map((d) => <th key={d.turn} className="font-normal">{d.turn}</th>)}</tr>
            </thead>
            <tbody>
              <tr><td className="text-xs text-[var(--muted)]">On the play</td>{stats.landDrops.map((d) => <td key={d.turn} className="px-1 py-0.5" style={cell(d.play)}>{pct(d.play)}</td>)}</tr>
              <tr><td className="text-xs text-[var(--muted)]">On the draw</td>{stats.landDrops.map((d) => <td key={d.turn} className="px-1 py-0.5" style={cell(d.draw)}>{pct(d.draw)}</td>)}</tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <div className="mb-1 text-sm font-medium">At least one card of each kind</div>
          <table className="w-full text-sm tabular-nums">
            <thead className="text-left text-xs text-[var(--muted)]">
              <tr><th className="font-normal">Kind (cards)</th>{turnsShown.map((t) => <th key={t} className="font-normal">{t === 0 ? "In hand" : `By turn ${t}`}</th>)}</tr>
            </thead>
            <tbody>
              {stats.roles.map((r) => (
                <tr key={r.role}>
                  <td className="py-0.5">{ROLE_LABELS[r.role]} <span className="text-xs text-[var(--muted)]">({r.cards})</span></td>
                  {turnsShown.map((t) => <td key={t} className="px-1" style={cell(r.byTurn[t] ?? 0)}>{pct(r.byTurn[t] ?? 0)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {stats.colors.length > 0 && (
          <div>
            <div className="mb-1 text-sm font-medium">A source of each color</div>
            <table className="w-full text-sm tabular-nums">
              <thead className="text-left text-xs text-[var(--muted)]">
                <tr><th className="font-normal">Color (sources)</th>{[1, 2, 3, 4].map((t) => <th key={t} className="font-normal">Turn {t}</th>)}</tr>
              </thead>
              <tbody>
                {stats.colors.map((c) => (
                  <tr key={c.color}>
                    <td className="py-0.5">{COLOR_NAME[c.color]} <span className="text-xs text-[var(--muted)]">({c.sources})</span></td>
                    {[1, 2, 3, 4].map((t) => <td key={t} className="px-1" style={cell(c.byTurn[t - 1] ?? 0)}>{pct(c.byTurn[t - 1] ?? 0)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-xs text-[var(--muted)]">Lands count right away; rocks and other ramp count from the turn after you could cast them.</p>
          </div>
        )}
      </div>

      <div>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">Odds of drawing a card</span>
          <select value={pick} onChange={(e) => setPick(e.target.value)} className="max-w-full rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5" aria-label="Card">
            <option value="">Choose a card…</option>
            {spells.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
          </select>
        </label>
        {picked && (
          <table className="mt-1 text-sm tabular-nums">
            <thead className="text-left text-xs text-[var(--muted)]">
              <tr><th className="pr-2 font-normal" />{[1, 2, 3, 4, 5, 6, 8, 10].map((t) => <th key={t} className="px-1 font-normal">T{t}</th>)}</tr>
            </thead>
            <tbody>
              {(["play", "draw"] as const).map((side) => (
                <tr key={side}>
                  <td className="pr-2 text-xs text-[var(--muted)]">On the {side}</td>
                  {[1, 2, 3, 4, 5, 6, 8, 10].map((t) => {
                    const x = chanceToSee(picked.qty, 7 + t - (side === "play" ? 1 : 0), stats.library);
                    return <td key={t} className="px-1" style={cell(x)}>{pct(x)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {picked && <p className="mt-1 text-xs text-[var(--muted)]">Natural draws only (no tutors or extra card draw), counting your opening 7.</p>}
      </div>

      <div>
        <div className="mb-1 flex items-center gap-3">
          <span className="text-sm font-medium">Sample hands</span>
          <button onClick={() => setDealSeed((s) => s + 1)} className="rounded border border-[var(--line)] px-2 py-0.5 text-xs hover:border-[var(--accent)]">Deal new hands</button>
        </div>
        <ul className="space-y-1">
          {samples.map((h, i) => (
            <li key={`${dealSeed}-${i}`} className="flex flex-wrap items-baseline gap-x-2 rounded border border-[var(--line)] px-3 py-1.5 text-sm">
              <span className="shrink-0 text-xs font-semibold" style={{ color: h.keep ? "var(--ok)" : "var(--bad)" }}>{h.keep ? "Keep" : "Mulligan"} <span className="font-normal text-[var(--muted)]">· {h.why}</span></span>
              <span className="min-w-0 flex-1">
                {h.cards.map((n, k) => (
                  <span key={k}>
                    {k > 0 && ", "}
                    <span {...hover(n)} className={cards.find((c) => c.name === n)?.land ? "text-[var(--muted)]" : ""}>{n}</span>
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
