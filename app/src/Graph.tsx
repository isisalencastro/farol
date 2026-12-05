// The link graph on a canvas: a small force layout, nodes colored by trust. Settles and stops (no idle CPU).
import { useEffect, useRef } from "react";
import { api, type NoteItem } from "./api";
import { title } from "./notes";

const color = (n: NoteItem, css: CSSStyleDeclaration) =>
  css.getPropertyValue(n.trust === "human" ? "--trust-human" : n.trust === "machine" ? "--trust-machine" : "--trust-none");

export function Graph({ open }: { open: (p: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let stop = false;
    let frame = 0;
    const c = canvas.current!;
    const ctx = c.getContext("2d")!;
    api.graph().then(({ nodes, edges }) => {
      const W = (c.width = c.clientWidth * devicePixelRatio);
      const H = (c.height = c.clientHeight * devicePixelRatio);
      const pos = new Map(nodes.map((n, i) => [n.path, { x: W / 2 + Math.cos(i) * W * 0.3 * Math.random(), y: H / 2 + Math.sin(i) * H * 0.3 * Math.random(), vx: 0, vy: 0 }]));
      const degree = new Map<string, number>();
      edges.forEach(([a, b]) => [a, b].forEach((x) => degree.set(x, (degree.get(x) ?? 0) + 1)));
      const css = getComputedStyle(document.documentElement);
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const step = () => {
        const ps = [...pos.values()];
        for (const a of ps) for (const b of ps) {
          if (a === b) continue;
          const dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy + 0.01;
          const f = (2400 * devicePixelRatio) / d2;
          a.vx += dx * f; a.vy += dy * f;
        }
        for (const [s, t] of edges) {
          const a = pos.get(s)!, b = pos.get(t)!;
          const dx = b.x - a.x, dy = b.y - a.y;
          a.vx += dx * 0.004; a.vy += dy * 0.004; b.vx -= dx * 0.004; b.vy -= dy * 0.004;
        }
        let energy = 0;
        for (const p of ps) {
          p.vx += (W / 2 - p.x) * 0.002; p.vy += (H / 2 - p.y) * 0.002;
          p.vx *= 0.82; p.vy *= 0.82; p.x += p.vx; p.y += p.vy;
          energy += Math.abs(p.vx) + Math.abs(p.vy);
        }
        return energy / Math.max(ps.length, 1);
      };
      const draw = () => {
        ctx.clearRect(0, 0, W, H);
        ctx.strokeStyle = css.getPropertyValue("--line");
        ctx.lineWidth = devicePixelRatio;
        for (const [s, t] of edges) {
          const a = pos.get(s)!, b = pos.get(t)!;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        }
        ctx.font = `${11 * devicePixelRatio}px system-ui`;
        for (const n of nodes) {
          const p = pos.get(n.path)!, r = (4 + Math.sqrt(degree.get(n.path) ?? 0) * 2) * devicePixelRatio;
          ctx.fillStyle = color(n, css);
          ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = css.getPropertyValue("--muted");
          ctx.fillText(title(n.path), p.x + r + 3, p.y + 4);
        }
      };
      if (still) {
        for (let i = 0; i < 300; i++) step();
        draw();
      } else {
        let i = 0;
        const loop = () => {
          if (stop) return;
          const e = step();
          draw();
          if (e > 0.05 * devicePixelRatio && i++ < 600) frame = requestAnimationFrame(loop);
        };
        loop();
      }
      c.onclick = (ev) => {
        const r = c.getBoundingClientRect();
        const x = (ev.clientX - r.left) * devicePixelRatio, y = (ev.clientY - r.top) * devicePixelRatio;
        const hit = nodes.find((n) => { const p = pos.get(n.path)!; return Math.hypot(p.x - x, p.y - y) < 10 * devicePixelRatio; });
        if (hit) open(hit.path);
      };
    });
    return () => { stop = true; cancelAnimationFrame(frame); };
  }, [open]);
  return (
    <section className="graph">
      <canvas ref={canvas} aria-label="Graph of linked notes" />
      <p className="legend"><i className="dot human" /> reviewed <i className="dot machine" /> machine-checked <i className="dot none" /> unreviewed</p>
    </section>
  );
}
