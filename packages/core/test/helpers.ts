import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Card,
  type CustomRule,
  MemoryCardCache,
  ScryfallClient,
  detectCustomRules,
  parseDecklist,
  resolveDecklist,
  validateDeck,
} from "../src/index";

const dir = join(import.meta.dirname, "fixtures");
export const fixtureCards: Card[] = JSON.parse(readFileSync(join(dir, "cards.json"), "utf8"));
export const sampleDeck = (name = "seluma") => readFileSync(join(dir, "decklists", `${name}.txt`), "utf8");

export const fixtureTags: Record<string, string[]> = JSON.parse(readFileSync(join(dir, "tags-seluma.json"), "utf8"));
export const fixtureGameChangers: string[] = JSON.parse(readFileSync(join(dir, "gamechangers.json"), "utf8"));

/** Tag map for resolved entries from the recorded live Tagger data (cards not recorded get no tags). */
export function tagsFor(entries: { card?: Card }[]) {
  return new Map(entries.filter((e) => e.card).map((e) => [e.card!.oracleId, new Set(fixtureTags[e.card!.name] ?? [])]));
}

export function card(name: string): Card {
  const c = fixtureCards.find((x) => x.name === name || x.faces.some((f) => f.name === name));
  if (!c) throw new Error(`fixture missing ${name}`);
  return c;
}

/** A client backed only by fixtures; any network call fails the test. */
export function offlineClient() {
  return new ScryfallClient({
    userAgent: "CommanderTuner/test",
    cache: new MemoryCardCache(fixtureCards),
    maxAgeMs: Number.POSITIVE_INFINITY,
    sleep: async () => {},
    fetch: async (url) => {
      throw new Error(`unexpected network call: ${url}`);
    },
  });
}

export async function resolveText(text: string) {
  const parsed = parseDecklist(text);
  const { entries } = await resolveDecklist(parsed, offlineClient(), { suggest: false });
  return entries;
}

export async function validateText(text: string, rules?: CustomRule[] | "auto") {
  const entries = await resolveText(text);
  const customRules =
    rules === "auto" ? detectCustomRules(entries.filter((e) => e.isCommander && e.card).map((e) => e.card!)) : rules;
  return { entries, result: validateDeck(entries, { customRules }) };
}

/** Swap one card line for another in a decklist. */
export function swap(text: string, cut: string, add: string): string {
  const re = new RegExp(`^1 ${cut.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m");
  if (!re.test(text)) throw new Error(`line "1 ${cut}" not in list`);
  return text.replace(re, `1 ${add}`);
}
