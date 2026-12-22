const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const t = JSON.parse(document.getElementById('texts').textContent);
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
if (!calm) document.documentElement.classList.add('motion');

/* Hero: a beam sweeps the titles of the example vault. It crosses out the notes that no longer hold. */
const beam = (() => {
  const canvas = $('.hero canvas'), ctx = canvas.getContext('2d'), WIDTH = 0.2;
  const names = JSON.parse(canvas.dataset.notes);
  let w, h, ox, oy, spots = [], angle = -2.6, aim = null, on = !calm, seen = true, last = 0, clock = 0;

  function place() {
    const dpr = Math.min(devicePixelRatio, 2), box = canvas.getBoundingClientRect(), small = box.width < 820;
    w = box.width; h = box.height; canvas.width = w * dpr; canvas.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ox = w * (small ? 0.92 : 0.88); oy = $('h1').getBoundingClientRect().top - box.top + (small ? -10 : 60);
    const size = small ? 16 : clamp(w / 72, 17, 26), side = small ? 20 : clamp(w * 0.06, 20, 104);
    ctx.font = `600 ${size}px Outfit, sans-serif`;
    const top = small ? 142 : 156, rows = Math.max(3, Math.floor((oy - top - 20) / (size * 2.3))), cols = small ? 2 : 4;
    spots = names.slice(0, rows * cols).map(([name, old], i) => {
      const c = i % cols, r = Math.floor(i / cols), len = ctx.measureText(name).width, step = (w - side * 2) / cols;
      return { name, old, len, x: side + c * step + ((r * 0.37 + c * 0.21) % 1) * Math.max(0, step - len - 16), y: top + r * size * 2.3 + ((c * 7) % 3) * 6 };
    }).filter((s) => s.x + s.len < w - 8 && (!small || s.len < (w - side * 2) / 2 - 8));
    paint();
  }

  function paint() {
    ctx.clearRect(0, 0, w, h);
    const far = Math.hypot(w, h), light = ctx.createRadialGradient(ox, oy, 0, ox, oy, far);
    light.addColorStop(0, 'rgb(255 255 255 / .55)'); light.addColorStop(0.35, 'rgb(255 255 255 / .16)'); light.addColorStop(1, 'rgb(255 255 255 / .02)');
    ctx.fillStyle = light; ctx.beginPath(); ctx.moveTo(ox, oy); ctx.arc(ox, oy, far, angle - WIDTH, angle + WIDTH); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(ox, oy, 7, 0, 7); ctx.fill();
    for (const s of spots) {
      const off = Math.abs(Math.atan2(s.y - oy, s.x + s.len / 2 - ox) - angle), lit = calm ? 0.7 : clamp(1.35 - off / (WIDTH * 1.25));
      ctx.globalAlpha = 0.2 + 0.8 * lit; ctx.fillText(s.name, s.x, s.y);
      if (s.old && lit > 0) ctx.fillRect(s.x, s.y - 7, s.len * clamp(lit * 1.5), 2.5);
    }
    ctx.globalAlpha = 1;
  }

  function frame(now) {
    if (!on || !seen) return;
    const dt = Math.min(now - last, 50); last = now;
    if (aim == null) clock += dt / 1000;
    const goal = aim ?? -2.35 + Math.sin(clock * 0.55 - 1.2) * 0.72;
    angle += (goal - angle) * (1 - Math.exp(-dt / (aim == null ? 420 : 130)));
    paint(); requestAnimationFrame(frame);
  }
  const run = () => { last = performance.now(); requestAnimationFrame(frame); };

  const hero = $('.hero');
  hero.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const b = canvas.getBoundingClientRect(), a = Math.atan2(e.clientY - b.top - oy, e.clientX - b.left - ox);
    aim = a > 0 ? (a > Math.PI / 2 ? -Math.PI : 0) : a;
  });
  hero.addEventListener('pointerleave', () => { aim = null; });
  new IntersectionObserver(([e]) => { const was = seen; seen = e.isIntersecting; if (seen && !was) run(); }).observe(hero);
  new ResizeObserver(place).observe(canvas);
  document.fonts.load('600 20px Outfit').then(place);
  const still = $('.still');
  if (calm) still.remove();
  else still.onclick = () => { on = !on; still.textContent = on ? t.pause : t.play; if (on) run(); };
  place(); run();
})();

/* Video: plays by itself, muted, the first time it is mostly in view. */
const video = $('video');
if (!calm && !navigator.connection?.saveData) {
  const watch = new IntersectionObserver(([e]) => { if (e.isIntersecting) { video.play().catch(() => {}); watch.disconnect(); } }, { threshold: 0.6 });
  watch.observe(video);
}
document.querySelector('[href="#video"]').addEventListener('click', () => video.play().catch(() => {}));

const traps = $('.traps');
new IntersectionObserver(([e], o) => { if (e.isIntersecting) { traps.classList.add('seen'); o.disconnect(); } }, { threshold: 0.35 }).observe(traps);

/* Ranking: recorded results of `farol search` on the example vault. The same list moves from one order to the other. */
const data = await (await fetch('demo-data.json')).json();
const chips = $('#chips'), list = $('.ranking'), sw = $('.switch'), rows = new Map();
let item, timer, touched = false;
const body = (s) => s.split('\n').slice(1).join(' ').replace(/Related:.*/s, '').replace(/`/g, '').trim();

function row(h) {
  const right = item.relevant.includes(h.path), wrong = item.avoid.includes(h.path);
  const li = el('li', right ? 'right' : wrong ? 'wrong' : ''), text = el('div');
  text.append(el('h3', '', h.title), el('p', 'p', `${h.path}:${h.start_line}`), el('p', 's', body(h.snippet)));
  li.append(el('b'), text);
  if (right || wrong) li.append(el('span', 'tag', right ? t.right : h.status === 'deprecated' ? t.deprecated : h.stale ? t.stale : t.draft));
  return li;
}

function order(mode) {
  const before = new Map([...rows].filter(([, li]) => li.isConnected).map(([p, li]) => [p, li.getBoundingClientRect().top]));
  const hits = item[mode === 'farol' ? 'hybrid_trust' : 'vector'].slice(0, 3);
  hits.forEach((h) => { if (!rows.has(h.path)) rows.set(h.path, row(h)); });
  list.replaceChildren(...hits.map((h, i) => { const li = rows.get(h.path); li.firstChild.textContent = i + 1; return li; }));
  sw.dataset.mode = mode;
  sw.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.value === mode));
  const at = (paths) => { const i = item[mode === 'farol' ? 'hybrid_trust' : 'vector'].findIndex((h) => paths.includes(h.path)); return i < 0 ? 99 : i; };
  const right = at(item.relevant), wrong = at(item.avoid);
  $('.verdict').textContent = wrong < right ? t.fooled : right === 0 ? t.first : right < 3 ? t.second : t.missed;
  if (calm) return;
  hits.forEach((h, i) => {
    const li = rows.get(h.path), from = before.get(h.path);
    const start = from == null ? { transform: 'translateY(48px)', opacity: 0 } : { transform: `translateY(${from - li.getBoundingClientRect().top}px)` };
    li.animate([start, { transform: 'none', opacity: 1 }], { duration: 800, delay: from == null ? i * 90 : 0, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' });
  });
}

function ask(n, auto = true) {
  clearTimeout(timer); item = data[n]; rows.clear(); list.replaceChildren();
  [...chips.children].forEach((b, i) => b.setAttribute('aria-pressed', i === n));
  order('vector');
  if (auto) timer = setTimeout(() => order('farol'), 2200);
}
data.forEach((d, n) => { const b = el('button', '', d.q); b.type = 'button'; b.onclick = () => { touched = true; ask(n); }; chips.append(b); });
sw.onclick = (e) => { const b = e.target.closest('button'); if (b) { touched = true; clearTimeout(timer); order(b.value); } };
ask(0, false);
new IntersectionObserver(([e], o) => { if (e.isIntersecting) { if (!touched) ask(0); o.disconnect(); } }, { threshold: 0.7 }).observe(list);
