// The link graph on a canvas: a force layout computed once (no idle CPU), then pan, zoom, drag and hover.
// Hovering or selecting a note lights it and its neighbors and dims the rest. Used full size on the home screen and
// small, around one note, in the note's knowledge card.
import { useEffect, useMemo, useRef } from "react";
import type { NoteItem } from "./api";
import { title } from "./notes";

export interface GraphData { nodes: NoteItem[]; edges: [string, string][] }
type P = { x: number; y: number; vx: number; vy: number };
type T = { k: number; x: number; y: number };

// The home layout and camera survive leaving and coming back, so the map does not reshuffle under the person.
const kept = { pos: new Map<string, P>(), cam: null as T | null };

const color = (n: NoteItem, css: CSSStyleDeclaration) =>
  css.getPropertyValue(n.trust === "human" ? "--trust-human" : n.trust === "machine" ? "--trust-machine" : "--trust-none");

/** Notes linked to `path` (either direction), plus `path`. */
export function neighborhood(data: GraphData, path: string): GraphData {
  const near = new Set([path]);
  for (const [a, b] of data.edges) if (a === path) near.add(b); else if (b === path) near.add(a);
  return { nodes: data.nodes.filter((n) => near.has(n.path)), edges: data.edges.filter(([a, b]) => near.has(a) && near.has(b)) };
}

function layout(data: GraphData, seed: Map<string, P>): Map<string, P> {
  const pos = new Map<string, P>();
  const fresh: string[] = [];
  data.nodes.forEach((n, i) => {
    const s = seed.get(n.path);
    if (s) pos.set(n.path, { ...s, vx: 0, vy: 0 });
    else {
      fresh.push(n.path);
      const a = i * 2.4, r = 40 + Math.sqrt(i) * 30;
      pos.set(n.path, { x: Math.cos(a) * r, y: Math.sin(a) * r, vx: 0, vy: 0 });
    }
  });
  if (!fresh.length && pos.size) return pos;
  const ps = [...pos.values()];
  // shortcut: O(n²) repulsion; fine to a few thousand notes, Barnes-Hut if vaults get bigger than that.
  const steps = ps.length > 800 ? 120 : 400;
  for (let i = 0; i < steps; i++) {
    for (const a of ps) for (const b of ps) {
      if (a === b) continue;
      const dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy + 0.01;
      const f = 2400 / d2;
      a.vx += dx * f; a.vy += dy * f;
    }
    for (const [s, t] of data.edges) {
      const a = pos.get(s), b = pos.get(t);
      if (!a || !b) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      a.vx += dx * 0.004; a.vy += dy * 0.004; b.vx -= dx * 0.004; b.vy -= dy * 0.004;
    }
    let energy = 0;
    for (const p of ps) {
      p.vx -= p.x * 0.002; p.vy -= p.y * 0.002;
      p.vx *= 0.82; p.vy *= 0.82; p.x += p.vx; p.y += p.vy;
      energy += Math.abs(p.vx) + Math.abs(p.vy);
    }
    if (energy / ps.length < 0.02) break;
  }
  return pos;
}

export function Graph({ data, open, selected, onSelect, compact = false }: {
  data: GraphData;
  open: (p: string) => void;
  selected?: string;
  onSelect?: (p: string | null) => void;
  compact?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // Hover and selection only repaint the canvas: no React render, no new canvas, on every mouse move.
  const hover = useRef<string | null>(null);
  const sel = useRef(selected);
  const pos = useMemo(() => {
    const p = layout(data, compact ? new Map() : kept.pos);
    if (!compact) kept.pos = p;
    return p;
  }, [data, compact]);
  const degree = useMemo(() => {
    const d = new Map<string, number>();
    data.edges.forEach(([a, b]) => [a, b].forEach((x) => d.set(x, (d.get(x) ?? 0) + 1)));
    return d;
  }, [data]);
  // Names always shown: the most linked notes (top fifth). Others appear on hover, selection or zoom.
  const hubs = useMemo(() => {
    const ds = [...degree.values()].sort((a, b) => b - a);
    return Math.max(2, ds[Math.floor(ds.length / 5)] ?? 2);
  }, [degree]);
  const cam = useRef<T>(compact ? { k: 1, x: 0, y: 0 } : kept.cam ?? { k: 1, x: 0, y: 0 });
  const fitted = useRef(!compact && !!kept.cam);
  const redraw = useRef<() => void>(() => {});
  const fit = useRef<() => void>(() => {});
  const show = useRef<() => void>(() => {});
  const zoom = (f: number) => {
    const c = canvas.current!, t = cam.current, cx = c.width / 2, cy = c.height / 2;
    const k = Math.min(Math.max(t.k * f, 0.15), 5);
    cam.current = { k, x: cx - ((cx - t.x) * k) / t.k, y: cy - ((cy - t.y) * k) / t.k };
    redraw.current();
  };

  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext("2d")!;
    const css = getComputedStyle(document.documentElement);
    const dpr = devicePixelRatio;
    const screen = (p: P) => ({ x: p.x * cam.current.k + cam.current.x, y: p.y * cam.current.k + cam.current.y });
    const radius = (path: string) => (4 + Math.sqrt(degree.get(path) ?? 0) * 2.2) * dpr * Math.min(Math.max(Math.sqrt(cam.current.k), 0.8), 2) * (compact ? 1.1 : 1);

    fit.current = () => {
      const ps = [...pos.values()];
      if (!ps.length || !c.width) return;
      const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      // Room for the names to the right of the dots, and on the home screen for the search bar and the legend.
      ctx.font = `600 ${(compact ? 11 : 12) * dpr}px ${css.getPropertyValue("--font")}`;
      const label = Math.max(...data.nodes.map((n) => ctx.measureText(title(n.path)).width)) + 10 * dpr;
      const [top, bottom, left, right] = (compact ? [24, 24, 24, 0] : [96, 84, 60, 0]).map((v) => v * dpr);
      const w = c.width - left - right - Math.min(label, c.width * (compact ? 0.7 : 0.4)), h = c.height - top - bottom;
      const k = Math.min(w / Math.max(x1 - x0, 1), h / Math.max(y1 - y0, 1), compact ? 1.6 : 1.8);
      const used = (x1 - x0) * k + Math.min(label, c.width * (compact ? 0.7 : 0.4));
      cam.current = { k, x: left + (c.width - left - right - used) / 2 - x0 * k, y: top + h / 2 - ((y0 + y1) / 2) * k };
      draw();
    };

    let queued = 0;
    const draw = () => {
      cancelAnimationFrame(queued);
      queued = 0;
      if (!compact) kept.cam = cam.current;
      const selected = sel.current, focus = hover.current ?? selected ?? null;
      const near = new Set<string>();
      if (focus) {
        near.add(focus);
        for (const [a, b] of data.edges) if (a === focus) near.add(b); else if (b === focus) near.add(a);
      }
      ctx.clearRect(0, 0, c.width, c.height);
      const line = css.getPropertyValue("--line"), accent = css.getPropertyValue("--accent");
      for (const [s, t] of data.edges) {
        const a = pos.get(s), b = pos.get(t);
        if (!a || !b) continue;
        const lit = focus && (s === focus || t === focus);
        ctx.strokeStyle = lit ? accent : line;
        ctx.globalAlpha = focus && !lit ? 0.35 : 1;
        ctx.lineWidth = (lit ? 1.6 : 1) * dpr;
        const A = screen(a), B = screen(b);
        ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
      }
      const size = (compact ? 11 : 12) * dpr;
      for (const n of data.nodes) {
        const p = pos.get(n.path)!, S = screen(p), r = radius(n.path);
        const dim = focus && !near.has(n.path);
        ctx.globalAlpha = dim ? 0.22 : 1;
        ctx.fillStyle = color(n, css);
        ctx.beginPath(); ctx.arc(S.x, S.y, r, 0, Math.PI * 2); ctx.fill();
        if (n.trust === "none") { ctx.strokeStyle = css.getPropertyValue("--muted"); ctx.lineWidth = dpr; ctx.stroke(); }
        if (n.path === selected) {
          ctx.strokeStyle = accent; ctx.lineWidth = 2.5 * dpr;
          ctx.beginPath(); ctx.arc(S.x, S.y, r + 4 * dpr, 0, Math.PI * 2); ctx.stroke();
        }
        const named = compact || near.has(n.path) || cam.current.k > 1.5 || (degree.get(n.path) ?? 0) >= hubs;
        if (!named) continue;
        const strong = n.path === focus;
        ctx.font = `${strong ? 650 : 500} ${size}px ${css.getPropertyValue("--font")}`;
        ctx.fillStyle = css.getPropertyValue(strong || near.has(n.path) ? "--text" : "--muted");
        ctx.fillText(title(n.path), S.x + r + 5 * dpr, S.y + size / 3);
      }
      ctx.globalAlpha = 1;
    };
    // Wheel and pointer moves come faster than the screen refreshes: paint once per frame.
    const later = () => { if (!queued) queued = requestAnimationFrame(draw); };
    redraw.current = later;

    const size = () => {
      c.width = c.clientWidth * dpr;
      c.height = c.clientHeight * dpr;
      if (!fitted.current) { fitted.current = true; fit.current(); } else draw();
    };
    size();
    // A note selected off screen (coming back home, or picked in the preview card): bring it to the middle.
    show.current = () => {
      const p = sel.current && pos.get(sel.current);
      if (p) {
        const S = screen(p);
        if (S.x < 0 || S.y < 0 || S.x > c.width || S.y > c.height)
          cam.current = { ...cam.current, x: cam.current.x + c.width / 2 - S.x, y: cam.current.y + c.height / 2 - S.y };
      }
      later();
    };
    show.current();
    const ro = new ResizeObserver(size);
    ro.observe(c);

    const at = (ev: { clientX: number; clientY: number }) => {
      const b = c.getBoundingClientRect();
      const x = (ev.clientX - b.left) * dpr, y = (ev.clientY - b.top) * dpr;
      let best: string | null = null, bd = Infinity;
      for (const n of data.nodes) {
        const S = screen(pos.get(n.path)!), d = Math.hypot(S.x - x, S.y - y);
        if (d < radius(n.path) + 6 * dpr && d < bd) { best = n.path; bd = d; }
      }
      return { x, y, node: best };
    };
    let drag: { node: string | null; x: number; y: number; moved: boolean } | null = null;
    const down = (ev: PointerEvent) => {
      const h = at(ev);
      drag = { node: h.node, x: h.x, y: h.y, moved: false };
      c.setPointerCapture(ev.pointerId);
    };
    const move = (ev: PointerEvent) => {
      const h = at(ev);
      if (!drag) {
        if (h.node !== hover.current) { hover.current = h.node; later(); }
        c.style.cursor = h.node ? "pointer" : "grab";
        return;
      }
      const dx = h.x - drag.x, dy = h.y - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4 * dpr) return;
      drag.moved = true;
      c.style.cursor = "grabbing";
      if (drag.node) { const p = pos.get(drag.node)!; p.x += dx / cam.current.k; p.y += dy / cam.current.k; }
      else cam.current = { ...cam.current, x: cam.current.x + dx, y: cam.current.y + dy };
      drag.x = h.x; drag.y = h.y;
      later();
    };
    const up = () => {
      const d = drag;
      drag = null;
      if (!d || d.moved) return;
      if (compact) { if (d.node) open(d.node); }
      else onSelect?.(d.node);
    };
    const dbl = (ev: MouseEvent) => { const h = at(ev); if (h.node) open(h.node); };
    // Vertical wheel and pinch zoom around the pointer (as in Obsidian); a sideways scroll pans. Lines and pages are
    // turned into pixels and each step is capped, so mice and touchpads move at a similar speed.
    const wheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? c.clientHeight : 1;
      const dx = ev.deltaX * unit, dy = ev.deltaY * unit;
      const sideways = !ev.ctrlKey && Math.abs(dx) > Math.abs(dy);
      const t = cam.current;
      if (sideways) cam.current = { ...t, x: t.x - dx * dpr, y: t.y - dy * dpr };
      else {
        const h = at(ev);
        const k = Math.min(Math.max(t.k * Math.exp(-Math.max(Math.min(dy, 120), -120) * (ev.ctrlKey ? 0.01 : 0.0015)), 0.15), 5);
        cam.current = { k, x: h.x - ((h.x - t.x) * k) / t.k, y: h.y - ((h.y - t.y) * k) / t.k };
      }
      later();
    };
    const leave = () => { if (!drag && hover.current) { hover.current = null; later(); } };
    c.addEventListener("pointerdown", down);
    c.addEventListener("pointermove", move);
    c.addEventListener("pointerup", up);
    c.addEventListener("pointerleave", leave);
    c.addEventListener("dblclick", dbl);
    c.addEventListener("wheel", wheel, { passive: false });
    const theme = new MutationObserver(draw);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      cancelAnimationFrame(queued);
      ro.disconnect();
      theme.disconnect();
      c.removeEventListener("pointerdown", down);
      c.removeEventListener("pointermove", move);
      c.removeEventListener("pointerup", up);
      c.removeEventListener("pointerleave", leave);
      c.removeEventListener("dblclick", dbl);
      c.removeEventListener("wheel", wheel);
    };
  }, [data, pos, degree, hubs, compact, open, onSelect]);

  useEffect(() => { sel.current = selected; show.current(); }, [selected]);

  return (
    <div className={compact ? "graph mini" : "graph"}>
      <canvas ref={canvas} aria-label="Map of linked notes" />
      {!compact && (
        <>
          <p className="legend"><i className="dot human" /> reviewed <i className="dot machine" /> machine-checked <i className="dot none" /> unreviewed</p>
          <div className="zoom" role="group" aria-label="Zoom">
            <button onClick={() => zoom(1.25)} aria-label="Zoom in" title="Zoom in">+</button>
            <button onClick={() => zoom(0.8)} aria-label="Zoom out" title="Zoom out">−</button>
            <button onClick={() => fit.current()} aria-label="Fit all notes" title="Fit all notes">⤢</button>
          </div>
        </>
      )}
    </div>
  );
}
