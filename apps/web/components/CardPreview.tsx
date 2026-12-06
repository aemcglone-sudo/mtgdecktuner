"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ResolvedEntry } from "@commander-tuner/core";

/** Card name -> image URLs (one per face). Built from cards the app already fetched. */
type ImageMap = Map<string, string[]>;

interface PreviewApi {
  images: ImageMap;
  show: (name: string, x: number, y: number) => void;
  move: (x: number, y: number) => void;
  hide: () => void;
}

const Ctx = createContext<PreviewApi | null>(null);

export function imagesFromEntries(entries: ResolvedEntry[] | undefined): ImageMap {
  const m: ImageMap = new Map();
  for (const e of entries ?? []) {
    const c = e.card;
    if (!c) continue;
    const urls = c.faceImageUris?.length ? c.faceImageUris : c.imageUri ? [c.imageUri] : [];
    if (urls.length) {
      m.set(c.name, urls);
      m.set(e.inputName, urls);
    }
  }
  return m;
}

const CARD_W = 244; // half of Scryfall's 488 px "normal" image
const CARD_H = 340;
const GAP = 18;

/**
 * Hover previews for card names. Wrap a page in this provider, then use <CardName>.
 * One floating preview follows the pointer and flips sides near the viewport edge.
 */
export function CardPreviewProvider({
  entries,
  extra,
  children,
}: {
  entries?: ResolvedEntry[];
  /** Images for cards not in the deck (e.g. suggested adds), by name. */
  extra?: Array<{ name: string; images?: string[] }>;
  children: React.ReactNode;
}) {
  const images = useMemo(() => {
    const m = imagesFromEntries(entries);
    for (const x of extra ?? []) if (x.images?.length && !m.has(x.name)) m.set(x.name, x.images);
    return m;
  }, [entries, extra]);
  const [state, setState] = useState<{ urls: string[]; x: number; y: number } | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback(
    (name: string, x: number, y: number) => {
      const urls = images.get(name);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (urls) setState({ urls, x, y });
    },
    [images],
  );
  const move = useCallback((x: number, y: number) => setState((s) => (s ? { ...s, x, y } : s)), []);
  const hide = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setState(null), 40);
  }, []);
  useEffect(() => {
    const off = () => setState(null);
    window.addEventListener("scroll", off, { passive: true });
    return () => window.removeEventListener("scroll", off);
  }, []);

  const api = useMemo(() => ({ images, show, move, hide }), [images, show, move, hide]);

  let style: React.CSSProperties | undefined;
  if (state && typeof window !== "undefined") {
    const w = CARD_W * state.urls.length + 8 * (state.urls.length - 1);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = state.x + GAP + w > vw - 8 ? Math.max(8, state.x - GAP - w) : state.x + GAP;
    const top = Math.min(Math.max(8, state.y - CARD_H / 2), vh - CARD_H - 8);
    style = { left, top };
  }

  return (
    <Ctx.Provider value={api}>
      {children}
      {state && (
        <div className="pointer-events-none fixed z-[70] flex gap-2" style={style} aria-hidden>
          {state.urls.map((u) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={u}
              src={u}
              alt=""
              width={CARD_W}
              height={CARD_H}
              className="rounded-[12px] shadow-2xl bg-[var(--line)]"
              style={{ width: CARD_W, height: CARD_H }}
            />
          ))}
        </div>
      )}
    </Ctx.Provider>
  );
}

/** A card name that shows its image on hover. Renders plain text outside a provider. */
export function CardName({ name, children, className }: { name: string; children?: React.ReactNode; className?: string }) {
  const api = useContext(Ctx);
  if (!api || !api.images.has(name)) return <span className={className}>{children ?? name}</span>;
  return (
    <span
      className={`cursor-help underline decoration-dotted decoration-[var(--muted)] underline-offset-2 ${className ?? ""}`}
      onMouseEnter={(e) => api.show(name, e.clientX, e.clientY)}
      onMouseMove={(e) => api.move(e.clientX, e.clientY)}
      onMouseLeave={api.hide}
    >
      {children ?? name}
    </span>
  );
}

/** Hover-preview controls and the image map, for custom card visuals (e.g. the game table). */
export function useCardPreview() {
  return useContext(Ctx);
}
