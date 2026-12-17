"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { CustomRule, ResolvedEntry, ValidationResult } from "@commander-tuner/core";
import { type MoxfieldDeck, composeDecklist, describePredicate, moxfieldDeckId } from "@commander-tuner/core";
import { Badge } from "@/components/ui";
import { CardNameInput } from "@/components/CardNameInput";
import { DeckNameInput, deckNameProblem, useDeckNames } from "@/components/DeckNameInput";
import { CardName, CardPreviewProvider } from "@/components/CardPreview";

interface ValidateResponse {
  parse: { commanders: string[]; commanderSource: string; errors: { line: number; text: string; message: string }[]; ignored: string[] };
  entries: ResolvedEntry[];
  rules: CustomRule[];
  validation: ValidationResult;
  warnings: string[];
  error?: string;
}

const SOURCE_LABEL: Record<string, string> = {
  section: "from a Commander section",
  tag: "from a commander tag",
  block: "from the separate commander block",
  "first-line": "from the first line",
  none: "not detected",
};

export default function ImportPage() {
  const [commander, setCommander] = useState("");
  const [partner, setPartner] = useState("");
  const [showPartner, setShowPartner] = useState(false);
  const [list, setList] = useState("");
  /** With a commander typed in, the field wins; otherwise detect it from the pasted list. */
  const commanderNames = [commander, showPartner ? partner : ""].map((c) => c.trim()).filter(Boolean);
  const composed = useMemo(() => composeDecklist(commanderNames, list), [commanderNames.join("|"), list]);
  const useField = commanderNames.length > 0;
  const text = useField ? composed.text : list;
  const [data, setData] = useState<ValidateResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deckName, setDeckName] = useState("");
  const [triedSave, setTriedSave] = useState(false);
  const taken = useDeckNames();
  const router = useRouter();
  const [moxUrl, setMoxUrl] = useState("");
  const [moxState, setMoxState] = useState<{ busy?: boolean; error?: string; note?: string }>({});

  /** Fill the form from a public Moxfield deck: commander(s), the other cards, and its name. */
  async function loadMoxfield(link: string) {
    setMoxState({ busy: true });
    try {
      const res = await fetch(`/api/import/moxfield?url=${encodeURIComponent(link.trim())}`);
      const j = (await res.json()) as { deck?: MoxfieldDeck & { url: string }; error?: string };
      if (!j.deck) throw new Error(j.error ?? `HTTP ${res.status}`);
      const d = j.deck;
      setCommander(d.commanders[0] ?? "");
      setPartner(d.commanders[1] ?? "");
      setShowPartner(d.commanders.length > 1);
      setList(d.main.join("\n"));
      if (!deckName.trim()) setDeckName(d.name.slice(0, 80));
      setMoxUrl("");
      const skipped = [
        d.skipped.companions.length ? `companion ${d.skipped.companions.join(", ")}` : "",
        d.skipped.sideboard ? `${d.skipped.sideboard} sideboard cards` : "",
        d.skipped.maybeboard ? `${d.skipped.maybeboard} maybeboard cards` : "",
      ].filter(Boolean);
      setMoxState({
        note: `Loaded “${d.name}” from Moxfield${d.commanders.length ? "" : " (it lists no commander: type it in above)"}.${skipped.length ? ` Not imported: ${skipped.join(", ")}.` : ""}${d.format && d.format !== "commander" ? ` Its Moxfield format is ${d.format}, not Commander.` : ""}`,
      });
    } catch (e) {
      setMoxState({ error: (e as Error).message });
    }
  }

  async function saveAndAudit() {
    setTriedSave(true);
    if (deckNameProblem(deckName, taken)) {
      document.getElementById("deck-name")?.focus();
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/decks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: deckName.trim(),
          text,
          commanders: useField ? commanderNames : data?.validation.commanders.length ? data.validation.commanders : undefined,
        }),
      });
      const json = (await res.json()) as { deck?: { id: number }; error?: string };
      if (!res.ok || !json.deck) throw new Error(json.error ?? `HTTP ${res.status}`);
      router.push(`/decks/${json.deck.id}`);
    } catch (e) {
      setError((e as Error).message);
      setLoading(false);
    }
  }

  async function run(opts: { text?: string; commanders?: string[]; rules?: CustomRule[] } = {}) {
    if (useField && !opts.commanders) opts = { ...opts, commanders: commanderNames };
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: opts.text ?? text, commanders: opts.commanders, rules: opts.rules ?? data?.rules }),
      });
      const json = (await res.json()) as ValidateResponse;
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      setData(json);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  function replaceName(from: string, to: string) {
    if (commander.trim() === from) {
      setCommander(to);
      return;
    }
    if (partner.trim() === from) {
      setPartner(to);
      return;
    }
    const lines = list.split("\n").map((l) => {
      const m = /^(\s*\d+\s*x?\s+)(.*)$/i.exec(l);
      return m && m[2]!.trim().startsWith(from) ? `${m[1]}${to}` : l;
    });
    const next = lines.join("\n");
    setList(next);
    void run({ text: useField ? composeDecklist(commanderNames, next).text : next });
  }

  function toggleRule(id: string) {
    if (!data) return;
    const rules = data.rules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r));
    void run({ rules, commanders: data.validation.commanders });
  }

  const v = data?.validation;
  const exempt = new Set(v?.ruleExemptions.map((e) => e.card));
  const flagged = new Map<string, string[]>();
  for (const i of v?.issues ?? []) for (const c of i.cards) flagged.set(c, [...(flagged.get(c) ?? []), i.code]);
  const unresolved = data?.entries.filter((e) => !e.card) ?? [];

  return (
    <CardPreviewProvider entries={data?.entries}>
    <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <section className="space-y-3">
        <h1 className="text-lg font-semibold">Import a deck</h1>

        <DeckNameInput
          value={deckName}
          onChange={setDeckName}
          taken={taken}
          showEmptyError={triedSave}
          suggestion={`${(commander.trim() || "Hei Bai, Forest Guardian").split(",")[0]} – Shrines`}
        />

        <div className="space-y-1">
          <label className="text-sm font-medium" htmlFor="mox-url">From a Moxfield link</label>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (moxfieldDeckId(moxUrl)) void loadMoxfield(moxUrl);
            }}
          >
            <input
              id="mox-url"
              value={moxUrl}
              onChange={(e) => setMoxUrl(e.target.value)}
              placeholder="https://moxfield.com/decks/…"
              spellCheck={false}
              className="w-full rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
            />
            <button type="submit" disabled={!moxfieldDeckId(moxUrl) || moxState.busy} className="shrink-0 rounded-md border border-[var(--accent)] px-3 py-2 text-sm font-medium text-[var(--accent)] disabled:opacity-50">
              {moxState.busy ? "Loading…" : "Load deck"}
            </button>
          </form>
          {moxUrl.trim() && !moxfieldDeckId(moxUrl) && <p className="text-xs text-[var(--muted)]">Paste a link like moxfield.com/decks/K1JOBXUJCEK8OYPkMBiIrw (the deck must be public).</p>}
          {moxState.error && <p className="text-xs text-[var(--bad)]">{moxState.error}</p>}
          {moxState.note && <p className="text-xs text-[var(--muted)]">{moxState.note}</p>}
        </div>

        <div className="space-y-1">
          <label className="text-sm font-medium">Commander</label>
          <CardNameInput value={commander} onChange={setCommander} placeholder="Start typing, e.g. Seluma, Light of Aysen" />
          {showPartner ? (
            <div className="space-y-1 pt-1">
              <label className="text-sm font-medium">Partner or background</label>
              <div className="flex gap-2 items-center">
                <CardNameInput value={partner} onChange={setPartner} placeholder="Second commander" />
                <button className="text-sm text-[var(--muted)] hover:underline shrink-0" onClick={() => { setPartner(""); setShowPartner(false); }}>
                  Remove
                </button>
              </div>
            </div>
          ) : (
            <button className="text-sm text-[var(--accent)] hover:underline" onClick={() => setShowPartner(true)}>
              + Add partner / background
            </button>
          )}
        </div>

        <div className="space-y-1">
          <div className="flex items-baseline justify-between">
            <label className="text-sm font-medium">{useField ? `The other ${100 - commanderNames.length}` : "Decklist"}</label>
            {list.trim() && (
              <span className="text-sm tabular-nums" style={{ color: useField && composed.listCount !== 100 - commanderNames.length ? "var(--warn)" : "var(--muted)" }}>
                {useField ? `${composed.listCount} / ${100 - commanderNames.length} cards` : `${composed.listCount} cards`}
              </span>
            )}
          </div>
          <textarea
            value={list}
            onChange={(e) => {
              const v = e.target.value;
              if (moxfieldDeckId(v) && v.trim().split(/\s+/).length === 1) {
                setList("");
                void loadMoxfield(v);
              } else setList(v);
            }}
            spellCheck={false}
            placeholder={"28 Plains\n1 Sol Ring\n1x Swords to Plowshares\n..."}
            className="h-[24rem] w-full rounded-md border border-[var(--line)] bg-[var(--panel)] p-3 font-mono text-sm outline-none focus:border-[var(--accent)]"
          />
          <p className="text-xs text-[var(--muted)]">
            Paste <code>1 Card Name</code> or <code>1x Card Name</code> lines, or a whole Moxfield/Archidekt export. If the export
            includes the commander, it is removed from this list automatically. Leave the commander box empty to detect it from the list.
          </p>
          {useField && composed.removedCommanderLines.length > 0 && (
            <p className="text-xs text-[var(--muted)]">Removed from the list because it is your commander: {composed.removedCommanderLines.join(", ")}.</p>
          )}
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => run({ rules: undefined })}
            disabled={loading || !text.trim()}
            className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50"
          >
            {loading ? "Checking with Scryfall…" : "Check deck"}
          </button>
          <button
            onClick={saveAndAudit}
            disabled={loading || !text.trim()}
            className="rounded-md border border-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent)] disabled:opacity-50"
          >
            {loading ? "Saving…" : "Save & audit"}
          </button>
          <label className="text-sm text-[var(--muted)] cursor-pointer">
            or upload a .txt
            <input
              type="file"
              accept=".txt,text/plain"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setList(await f.text());
              }}
            />
          </label>
        </div>
        <p className="text-xs text-[var(--muted)]">
          <strong>Check deck</strong> confirms the list is legal. <strong>Save &amp; audit</strong> saves the deck and opens its full
          Bracket report: role counts, mana curve, color sources and pass/fail checks.
        </p>
        {error && <p className="text-sm text-[var(--bad)]">{error}</p>}
      </section>

      <section className="space-y-4 min-w-0">
        {!data && <p className="text-sm text-[var(--muted)] pt-9">Results appear here once you check a deck.</p>}
        {data && v && (
          <>
            <div className="rounded-md border border-[var(--line)] bg-[var(--panel)] p-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-lg font-semibold" style={{ color: v.valid ? "var(--ok)" : "var(--bad)" }}>
                  {v.valid ? "Valid Commander deck" : "Not valid yet"}
                </span>
                <span className="text-sm">
                  {v.totalCards} / {v.expectedSize} cards
                  {v.sizeDelta !== 0 && (
                    <span style={{ color: "var(--bad)" }}> ({v.sizeDelta > 0 ? `+${v.sizeDelta}` : v.sizeDelta})</span>
                  )}
                </span>
                <span className="text-sm text-[var(--muted)]">identity {"{"}{v.commanderIdentity.join("") || "C"}{"}"}</span>
              </div>
              <div className="mt-2 text-sm">
                Commander:{" "}
                {useField ? (
                  <span className="font-medium">{v.commanders.join(" + ")}</span>
                ) : (
                <select
                  className="rounded border border-[var(--line)] bg-transparent px-1 py-0.5"
                  value={v.commanders[0] ?? ""}
                  onChange={(e) => run({ commanders: [e.target.value], rules: undefined })}
                >
                  {!v.commanders.length && <option value="">choose…</option>}
                  {data.entries.filter((e, i, xs) => xs.findIndex((x) => x.inputName === e.inputName) === i).map((e) => (
                    <option key={e.inputName} value={e.inputName}>
                      {e.card?.name ?? e.inputName}
                    </option>
                  ))}
                </select>
                )}
                {!useField && v.commanders.length > 1 && <span> + {v.commanders.slice(1).join(", ")}</span>}
                {!useField && <span className="ml-2 text-[var(--muted)]">({SOURCE_LABEL[data.parse.commanderSource]})</span>}
              </div>
              {data.warnings.length > 0 && (
                <ul className="mt-2 text-sm text-[var(--warn)] list-disc pl-5">
                  {data.warnings.map((w, i) => (
                    <li key={`w${i}`}>{w}</li>
                  ))}
                </ul>
              )}
            </div>

            {data.rules.length > 0 && (
              <div className="rounded-md border border-[var(--line)] bg-[var(--panel)] p-4">
                <h2 className="text-sm font-semibold mb-2">Custom deck rules</h2>
                {data.rules.map((r) => (
                  <label key={r.id} className="flex gap-2 text-sm items-start">
                    <input type="checkbox" checked={r.enabled} onChange={() => toggleRule(r.id)} className="mt-1" />
                    <span>
                      <span className="font-medium">{r.label}</span>
                      <span className="text-[var(--muted)]"> · exempts {describePredicate(r.match)} from color identity</span>
                      {r.description && <span className="block text-[var(--muted)] italic">“{r.description}”</span>}
                    </span>
                  </label>
                ))}
              </div>
            )}

            {v.issues.length > 0 && (
              <div className="rounded-md border border-[var(--line)] bg-[var(--panel)] p-4 space-y-3">
                <h2 className="text-sm font-semibold">Problems</h2>
                {v.issues.map((i) => (
                  <div key={i.code} className="text-sm">
                    <div style={{ color: i.severity === "error" ? "var(--bad)" : "var(--warn)" }}>{i.message}</div>
                  </div>
                ))}
              </div>
            )}

            {unresolved.length > 0 && (
              <div className="rounded-md border border-[var(--line)] bg-[var(--panel)] p-4">
                <h2 className="text-sm font-semibold mb-2">Names Scryfall could not find</h2>
                <ul className="space-y-1 text-sm">
                  {unresolved.map((e, i) => (
                    <li key={`${i}-${e.inputName}`}>
                      <span className="font-mono">{e.inputName}</span>
                      {e.suggestions?.length ? (
                        <span className="text-[var(--muted)]">
                          {" "}
                          → did you mean{" "}
                          {e.suggestions.map((s, i) => (
                            <span key={s}>
                              {i > 0 && ", "}
                              <button className="underline text-[var(--accent)]" onClick={() => replaceName(e.inputName, s)}>
                                {s}
                              </button>
                            </span>
                          ))}
                        </span>
                      ) : (
                        <span className="text-[var(--muted)]"> (no close matches)</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {(data.parse.errors.length > 0 || data.parse.ignored.length > 0) && (
              <div className="text-sm text-[var(--muted)]">
                {data.parse.errors.map((e) => (
                  <div key={e.line}>
                    Line {e.line}: {e.message} — <code>{e.text}</code>
                  </div>
                ))}
                {data.parse.ignored.length > 0 && <div>Not counted (sideboard/maybeboard): {data.parse.ignored.join(", ")}</div>}
              </div>
            )}

            <div className="rounded-md border border-[var(--line)] bg-[var(--panel)] overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-[var(--muted)]">
                  <tr className="border-b border-[var(--line)]">
                    <th className="p-2 w-10">Qty</th>
                    <th className="p-2">Card</th>
                    <th className="p-2">Type</th>
                    <th className="p-2 text-right">MV</th>
                    <th className="p-2">Identity</th>
                    <th className="p-2">Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {data.entries.map((e, i) => {
                    const name = e.card?.name ?? e.inputName;
                    const codes = flagged.get(name) ?? [];
                    return (
                      <tr key={`${i}-${e.inputName}`} className="border-b border-[var(--line)] last:border-0 align-top">
                        <td className="p-2 tabular-nums">{e.quantity}</td>
                        <td className="p-2">
                          {e.card ? (
                            <a href={e.card.scryfallUri} target="_blank" rel="noreferrer">
                              <CardName name={name} />
                            </a>
                          ) : (
                            <span>{name}</span>
                          )}
                          {e.isCommander && <span className="ml-1"><Badge tone="accent">commander</Badge></span>}
                        </td>
                        <td className="p-2 text-[var(--muted)]">{e.card?.typeLine ?? "—"}</td>
                        <td className="p-2 text-right tabular-nums">{e.card ? e.card.cmc : "—"}</td>
                        <td className="p-2 font-mono">{e.card ? e.card.colorIdentity.join("") || "C" : "—"}</td>
                        <td className="p-2 space-x-1 whitespace-nowrap">
                          {!e.card && <Badge tone="warn">unverified</Badge>}
                          {e.card?.gameChanger && <Badge tone="accent">game changer</Badge>}
                          {exempt.has(name) && <Badge tone="ok">allowed by rule</Badge>}
                          {codes.includes("color-identity") && <Badge tone="bad">off-color</Badge>}
                          {codes.includes("banned") && <Badge tone="bad">banned</Badge>}
                          {codes.includes("not-legal") && <Badge tone="bad">not legal</Badge>}
                          {codes.includes("singleton") && <Badge tone="bad">duplicate</Badge>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
    </CardPreviewProvider>
  );
}
