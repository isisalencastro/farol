// Shows recorded results of `farol search` on the example vault (demo-data.json).
const t = JSON.parse(document.getElementById('texts').textContent);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const body = (s) => s.split('\n').slice(1).join(' ').replace(/Related:.*/s, '').replace(/`/g, '').trim();

function list(id, hits, item) {
  const ol = document.getElementById(id);
  ol.replaceChildren(...hits.slice(0, 3).map((h, i) => {
    const li = el('li'); li.append(el('b', '', i + 1));
    const box = el('div');
    if (item.relevant.includes(h.path)) box.append(el('span', 'tag ok', t.right));
    if (item.avoid.includes(h.path)) {
      const why = h.status === 'deprecated' ? t.deprecated : h.stale ? t.stale : t.draft;
      box.append(el('span', 'tag bad', `${t.misleading}: ${why}`));
    }
    box.append(el('p', 't', h.title), el('p', 'p', `${h.path}:${h.start_line}`), el('p', 's', body(h.snippet)));
    li.append(box); return li;
  }));
}

function verdict(item) {
  const rank = (hits, paths) => { const i = hits.findIndex((h) => paths.includes(h.path)); return i < 0 ? Infinity : i; };
  const fooled = (hits) => rank(hits, item.avoid) < rank(hits, item.relevant);
  const farolRank = rank(item.hybrid_trust, item.relevant);
  if (farolRank > 0) return t.second;
  return fooled(item.vector) ? t.fooled : t.both;
}

const data = await (await fetch('demo-data.json')).json();
const chips = document.getElementById('chips');
function show(n) {
  [...chips.children].forEach((b, i) => b.setAttribute('aria-pressed', i === n));
  list('vector', data[n].vector, data[n]);
  list('farol', data[n].hybrid_trust, data[n]);
  document.getElementById('verdict').textContent = verdict(data[n]);
}
data.forEach((item, n) => { const b = el('button', '', item.q); b.type = 'button'; b.onclick = () => show(n); chips.append(b); });
show(0);
