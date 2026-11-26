import { NextResponse } from "next/server";
import {
  type CustomRule,
  detectCustomRules,
  isVerified,
  parseDecklist,
  resolveDecklist,
  validateDeck,
  withCommanders,
  withFirstLineCommander,
} from "@commander-tuner/core";
import { getScryfall } from "@/lib/scryfall";

export const runtime = "nodejs";

interface Body {
  text: string;
  /** Explicit commander choice from the UI; overrides detection. */
  commanders?: string[];
  /** If nothing was detected, treat the first line as the commander. Default true. */
  firstLineFallback?: boolean;
  /** Per-deck rules. Omit to auto-detect from the commander's oracle text. */
  rules?: CustomRule[];
}

export async function POST(req: Request) {
  const body = (await req.json()) as Body;
  if (typeof body.text !== "string" || !body.text.trim()) {
    return NextResponse.json({ error: "Paste a decklist first." }, { status: 400 });
  }
  let parsed = parseDecklist(body.text);
  if (body.commanders?.length) parsed = withCommanders(parsed, body.commanders);
  else if (body.firstLineFallback ?? true) parsed = withFirstLineCommander(parsed);

  const client = getScryfall();
  let resolved;
  try {
    resolved = await resolveDecklist(parsed, client);
  } catch (err) {
    return NextResponse.json({ error: `Scryfall lookup failed: ${(err as Error).message}` }, { status: 502 });
  }
  const commanders = resolved.entries.filter((e) => e.isCommander).filter(isVerified).map((e) => e.card);
  const detected = detectCustomRules(commanders);
  // Keep the user's toggles for rules that still apply; add newly detected ones.
  const rules = body.rules
    ? [...body.rules, ...detected.filter((d) => !body.rules!.some((r) => r.id === d.id))]
    : detected;
  const validation = validateDeck(resolved.entries, { customRules: rules });

  return NextResponse.json({
    parse: {
      commanders: parsed.commanders,
      commanderSource: parsed.commanderSource,
      errors: parsed.errors,
      ignored: parsed.ignored.map((l) => `${l.quantity} ${l.name}`),
    },
    entries: resolved.entries,
    rules,
    validation,
    warnings: resolved.warnings,
  });
}
