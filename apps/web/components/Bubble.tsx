"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** The card element with this id, if it's on screen (a folded board's cards have no size). */
export function visibleCard(id: number): DOMRect | undefined {
  if (typeof document === "undefined") return undefined;
  for (const el of Array.from(document.querySelectorAll(`[data-card-id="${id}"]`))) {
    const b = el.getBoundingClientRect();
    if (b.width && b.bottom > 0 && b.top < window.innerHeight) return b;
  }
  return undefined;
}

type Place = { left: number; top: number; tail: number; below: boolean };

/**
 * A comment bubble pointing at a card: rounded, with a small tail aimed at the card's middle. Sits above the card
 * when there's room, else below; kept inside the window and on its card as the board moves. Renders nothing while
 * the card isn't on screen.
 */
export function CardBubble({
  anchorId,
  width = 280,
  color = "var(--line)",
  className = "",
  style,
  children,
  ...rest
}: {
  anchorId: number;
  width?: number;
  color?: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "children" | "style" | "className" | "color">) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place | null>(null);
  useEffect(() => {
    const update = () => {
      const b = visibleCard(anchorId);
      if (!b) return setPlace(null);
      const h = ref.current?.offsetHeight ?? 150;
      const W = window.innerWidth;
      const H = window.innerHeight;
      const mid = b.left + b.width / 2;
      const left = Math.min(Math.max(mid - width / 2, 8), W - width - 8);
      const above = b.top - 12 - h >= 8;
      const top = above ? b.top - 12 - h : Math.min(b.bottom + 12, H - h - 8);
      // The tail stays on the bubble's edge even when the bubble is pushed sideways by the window.
      const tail = Math.min(Math.max(mid - left, 18), width - 18);
      setPlace((p) => (p && p.left === left && p.top === top && p.tail === tail && p.below === !above ? p : { left, top, tail, below: !above }));
    };
    update();
    const t = setInterval(update, 300);
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      clearInterval(t);
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [anchorId, width]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={ref}
      {...rest}
      className={`fixed z-[70] rounded-2xl border-2 bg-[var(--panel)] shadow-xl ${className}`}
      style={{ width, left: place?.left ?? -9999, top: place?.top ?? -9999, borderColor: color, visibility: place ? "visible" : "hidden", ...style }}
    >
      {children}
      {place && <Tail at={place.tail} below={place.below} color={color} />}
    </div>,
    document.body,
  );
}

/** The little pointer: a square turned 45°, bordered on its two outer sides so it joins the bubble's outline. */
export function Tail({ at, below, color }: { at: number; below: boolean; color: string }) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute h-3.5 w-3.5 rotate-45 bg-[var(--panel)]"
      style={{
        left: at - 7,
        ...(below ? { top: -8, borderLeft: `2px solid ${color}`, borderTop: `2px solid ${color}` } : { bottom: -8, borderRight: `2px solid ${color}`, borderBottom: `2px solid ${color}` }),
      }}
    />
  );
}
