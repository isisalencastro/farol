// Farol: a black rail of icons, then the notes list and the main view. Home is the map of the vault (the link graph); a note opens with its knowledge card and its own small map.
// Back/forward like a browser (Alt+arrows, mouse side buttons). Search on Ctrl/Cmd K, new note on Ctrl/Cmd N.
// Same visual language as the site (../site): black, white and Outfit; the beam points at the note in focus, and notes
// that no longer hold are crossed out.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { api, trustLabel, type Hit, type Meta, type NoteItem, type VaultInfo } from "./api";
import { Editor } from "./Editor";
import { Graph, neighborhood, type GraphData } from "./Graph";
import { folder, freePath, title, tree, type TreeNode } from "./notes";

type View = { kind: "note"; path: string } | { kind: "review" } | { kind: "home" };
const same = (a: View, b: View) => a.kind === b.kind && (a.kind !== "note" || (b.kind === "note" && a.path === b.path));

function useTheme() {
  const [theme, setTheme] = useState(() => localStorage.getItem("farol:theme") ?? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("farol:theme", theme);
  }, [theme]);
  return [theme, () => setTheme(theme === "dark" ? "light" : "dark")] as const;
}

const isMac = navigator.userAgent.includes("Mac");
const KEY = isMac ? "⌘K" : "Ctrl K";

// Stroke icons (24 grid, 1.75 stroke), drawn for this app.
const paths: Record<string, ReactNode> = {
  home: <path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" />,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>,
  graph: <><circle cx="6" cy="6" r="2.5" /><circle cx="18" cy="8" r="2.5" /><circle cx="9" cy="18" r="2.5" /><path d="m8.2 7.2 7.4.6M7 8.4l1.4 7.2M16.6 10l-5.8 6.4" /></>,
  review: <><path d="M9 11.5 11.2 14 15.5 9" /><rect x="4" y="4" width="16" height="16" rx="4" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>,
  moon: <path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z" />,
  folder: <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />,
  plug: <><path d="M9 3v4M15 3v4M6.5 7h11v3a5.5 5.5 0 0 1-11 0z" /><path d="M12 15.5V21" /></>,
  back: <path d="M14.5 6 8.5 12l6 6" />,
  forward: <path d="m9.5 6 6 6-6 6" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
};
function Icon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg viewBox="8 6 52 52" width={size} height={size} aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M26 52l3-28h6l3 28M22 52h20M28 24v-7h8v7M42 18l10-4M42 23l10 4" />
      </g>
    </svg>
  );
}

function RailButton({ icon, label, on, onClick, badge }: { icon: keyof typeof paths; label: string; on?: boolean; onClick: () => void; badge?: number }) {
  return (
    <button className={`rail-btn ${on ? "on" : ""}`} onClick={onClick} title={label} aria-label={label}>
      <Icon name={icon} />
      {!!badge && <span className="rail-badge">{badge}</span>}
    </button>
  );
}

export default function App() {
  const [theme, toggleTheme] = useTheme();
  const [vault, setVault] = useState<VaultInfo | null>(null);
  const [graph, setGraph] = useState<GraphData>({ nodes: [], edges: [] });
  const notes = graph.nodes;
  const [hist, setHist] = useState<{ stack: View[]; at: number }>({ stack: [{ kind: "home" }], at: 0 });
  const view = hist.stack[hist.at];
  const [selected, setSelected] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [agent, setAgent] = useState(false);
  const [status, setStatus] = useState("");
  const [palette, setPalette] = useState(false);
  const [error, setError] = useState("");
  const paths_ = useMemo(() => notes.map((n) => n.path), [notes]);

  const refresh = useCallback(() => api.graph().then(setGraph).catch((e) => setError(String(e))), []);
  const go = useCallback((v: View) => setHist((h) => (same(h.stack[h.at], v) ? h : { stack: [...h.stack.slice(0, h.at + 1), v].slice(-100), at: Math.min(h.at + 1, 99) })), []);
  const step = useCallback((d: number) => setHist((h) => ({ ...h, at: Math.min(Math.max(h.at + d, 0), h.stack.length - 1) })), []);

  const openVault = async (path: string) => {
    try {
      const v = await api.openVault(path);
      setVault(v);
      setHist({ stack: [{ kind: "home" }], at: 0 });
      setSelected(null);
      setRecent(JSON.parse(localStorage.getItem(`farol:recent:${v.root}`) ?? "[]"));
      await refresh();
    } catch (e) {
      setError(String(e));
    }
  };
  const chooseVault = async () => {
    const p = await pickFolder({ directory: true });
    if (typeof p === "string") openVault(p);
  };

  useEffect(() => {
    api.lastVault().then((p) => { if (p) openVault(p); });
    const un = listen<string>("index", (e) => setStatus(e.payload));
    const mouse = (e: MouseEvent) => { if (e.button === 3 || e.button === 4) { e.preventDefault(); step(e.button === 3 ? -1 : 1); } };
    window.addEventListener("mouseup", mouse);
    return () => {
      un.then((f) => f());
      window.removeEventListener("mouseup", mouse);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openNote = useCallback((path: string) => go({ kind: "note", path }), [go]);
  const current = view.kind === "note" ? view.path : "";

  // The note being read becomes the selection on the map, and the first of the recent notes.
  useEffect(() => {
    if (!current || !vault) return;
    setSelected(current);
    setRecent((r) => {
      const next = [current, ...r.filter((p) => p !== current)].slice(0, 6);
      localStorage.setItem(`farol:recent:${vault.root}`, JSON.stringify(next));
      return next;
    });
  }, [current, vault]);

  const create = async (name = "Untitled") => {
    const path = freePath(current ? folder(current) : "", name, paths_);
    try {
      await api.writeNote(path, `# ${title(path)}\n`, true);
      await refresh();
      openNote(path);
    } catch (e) {
      setError(String(e));
    }
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); }
      else if (mod && e.key.toLowerCase() === "n" && vault) { e.preventDefault(); create(); }
      else if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); step(e.key === "ArrowLeft" ? -1 : 1); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  if (!vault)
    return (
      <main className="welcome">
        <i className="beam" aria-hidden="true" />
        <div className="welcome-card">
          <p className="brand"><Mark size={34} /> Farol</p>
          <h1><span><span>Your notes,</span></span> <span><span>trusted by your AI.</span></span></h1>
          <ul className="welcome-points">
            <li><strong>Hybrid search.</strong> Words and meaning, on this computer.</li>
            <li><strong>Knows what to trust.</strong> Every note says who wrote it and who reviewed it.</li>
            <li><strong>Ready for agents.</strong> Claude and other AIs read it over MCP.</li>
          </ul>
          <button className="action" onClick={chooseVault}><Icon name="folder" size={18} /> Open a folder of notes</button>
          <p className="hint">Any folder of Markdown files works, including an Obsidian vault. Nothing leaves this computer.</p>
          {error && <p className="error">{error}</p>}
        </div>
      </main>
    );

  const queue = notes.filter((n) => n.status === "draft" && n.trust === "none");
  const vaultName = vault.root.split(/[\\/]/).pop();

  return (
    <div className="frame">
      <nav className="rail" aria-label="Farol">
        <span className="logo-tile" title="Farol"><Mark /></span>
        <RailButton icon="graph" label="Map of notes" on={view.kind === "home"} onClick={() => go({ kind: "home" })} />
        <RailButton icon="search" label={`Search (${KEY})`} on={palette} onClick={() => setPalette(true)} />
        <RailButton icon="review" label="Review" on={view.kind === "review"} onClick={() => go({ kind: "review" })} badge={queue.length} />
        <RailButton icon="plus" label={`New note (${isMac ? "⌘N" : "Ctrl N"})`} onClick={() => create()} />
        <span className="rail-gap" />
        <RailButton icon="plug" label="Connect an agent" on={agent} onClick={() => setAgent(true)} />
        <RailButton icon={theme === "dark" ? "sun" : "moon"} label={theme === "dark" ? "Light theme" : "Dark theme"} onClick={toggleTheme} />
      </nav>

      <div className="stone">
        <aside className="notes-col">
          <header className="vault-head">
            <div className="vault-row">
              <button className="vault-name" onClick={chooseVault} title={`${vault.root} · click to switch`}>
                {vaultName}
              </button>
              <div className="history">
                <button onClick={() => step(-1)} disabled={hist.at === 0} title="Back (Alt ←)" aria-label="Back"><Icon name="back" size={16} /></button>
                <button onClick={() => step(1)} disabled={hist.at === hist.stack.length - 1} title="Forward (Alt →)" aria-label="Forward"><Icon name="forward" size={16} /></button>
              </div>
            </div>
            <span className="vault-sub">{notes.length} notes · {graph.edges.length} links</span>
          </header>
          <button className="search-field" onClick={() => setPalette(true)}>
            <Icon name="search" size={16} /> Search <kbd>{KEY}</kbd>
          </button>
          <div className="tree">
            {recent.some((p) => paths_.includes(p)) && (
              <>
                <span className="eyebrow tree-label">Recent</span>
                <ul className="recent">
                  {recent.filter((p) => paths_.includes(p)).map((p) => (
                    <li key={p}><Leaf path={p} current={current} open={openNote} notes={notes} /></li>
                  ))}
                </ul>
                <span className="eyebrow tree-label">All notes</span>
              </>
            )}
            <ul>{tree(paths_).map((n) => <Branch key={n.path} node={n} current={current} open={openNote} notes={notes} />)}</ul>
          </div>
          <footer className="index-state" title={status}>
            <i className={`pulse ${status.startsWith("ready") ? "ok" : status.startsWith("offline") ? "off" : ""}`} />
            {status || "indexing"}
          </footer>
        </aside>

        <main className="main">
          {error && <p className="error" onClick={() => setError("")}>{error}</p>}
          {view.kind === "note" ? (
            <div className="note-wrap">
              <Editor key={view.path} path={view.path} notes={paths_} open={openNote} create={create} onSaved={refresh} />
              <Inspector path={view.path} graph={graph} open={openNote} onChange={refresh} />
            </div>
          ) : view.kind === "review" ? (
            <section className="pad">
              <p className="eyebrow">Review</p>
              <h1 className="display">What agents wrote</h1>
              <p className="muted lead-sm">Open a proposal, fix it if needed and mark it reviewed. Until then search trusts it less.</p>
              {queue.length ? (
                <ul className="cards">
                  {queue.map((n) => (
                    <li key={n.path}>
                      <button className="card" onClick={() => openNote(n.path)}>
                        <strong>{title(n.path)}</strong>
                        <span className="muted small">{n.path}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="card empty">Nothing waiting. Every note in this vault has a human behind it.</div>
              )}
            </section>
          ) : (
            <Home vault={vault} graph={graph} queue={queue.length} selected={selected} select={setSelected} open={openNote} openSearch={() => setPalette(true)} review={() => go({ kind: "review" })} create={() => create()} />
          )}
        </main>
      </div>
      {agent && <Agent vault={vault} close={() => setAgent(false)} />}
      {palette && <Palette close={() => setPalette(false)} open={(p) => { setPalette(false); openNote(p); }} />}
    </div>
  );
}

function Home({ vault, graph, queue, selected, select, open, openSearch, review, create }: {
  vault: VaultInfo; graph: GraphData; queue: number; selected: string | null; select: (p: string | null) => void;
  open: (p: string) => void; openSearch: () => void; review: () => void; create: () => void;
}) {
  const notes = graph.nodes;
  const reviewed = notes.filter((n) => n.trust === "human").length;
  const pct = notes.length ? Math.round((reviewed / notes.length) * 100) : 0;
  const pick = selected && notes.some((n) => n.path === selected) ? selected : null;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, button, .overlay")) return;
      if (e.key === "Escape") select(null);
      if (e.key === "Enter" && pick) open(pick);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [pick, select, open]);
  return (
    <section className="home">
      {notes.length ? (
        <Graph data={graph} open={open} selected={pick ?? undefined} onSelect={select} />
      ) : (
        <div className="home-empty">
          <h1 className="display">An empty vault.</h1>
          <button className="action" onClick={create}><Icon name="plus" size={18} /> Write the first note</button>
        </div>
      )}
      <div className="home-top">
        <button className="ask" onClick={openSearch}>
          <Icon name="search" size={18} />
          <span>Ask your notes anything</span>
          <kbd>{KEY}</kbd>
        </button>
        <div className="pills">
          <span className="pill"><strong>{notes.length}</strong> notes</span>
          <span className="pill"><strong>{pct}%</strong> reviewed</span>
          <button className={`pill ${queue ? "hot" : ""}`} onClick={review}><strong>{queue}</strong> to review</button>
        </div>
      </div>
      {notes.length > 0 && !graph.edges.length && !pick && (
        <p className="home-hint">No links yet. Write <code>[[Note name]]</code> inside a note to connect it to another one.</p>
      )}
      {notes.length > 0 && graph.edges.length > 0 && !pick && (
        <p className="home-hint">Click a note to preview it, double-click to open. Drag to move, scroll to zoom.</p>
      )}
      {pick && <Peek key={pick} path={pick} graph={graph} open={open} select={select} />}
      <span className="sr-only">Writing as {vault.author}</span>
    </section>
  );
}

/** The selected note on the map: what it is, how far to trust it, what it links to. Chips walk the map. */
function Peek({ path, graph, open, select }: { path: string; graph: GraphData; open: (p: string) => void; select: (p: string | null) => void }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  useEffect(() => void api.meta(path).then(setMeta).catch(() => setMeta(null)), [path]);
  const near = neighborhood(graph, path).nodes.filter((n) => n.path !== path);
  return (
    <aside className="peek card" aria-label={`Preview of ${title(path)}`}>
      <button className="peek-close" onClick={() => select(null)} aria-label="Close preview" title="Close (Esc)"><Icon name="close" size={16} /></button>
      {path.includes("/") && <span className="crumb">{folder(path).split("/").join(" / ")}</span>}
      <h2>{title(path)}</h2>
      {meta && (
        <>
          <span className={`trust-chip ${meta.trust}`}><i className={`dot ${meta.trust}`} /> {meta.stale ? "Needs a new look" : trustLabel[meta.trust]}{meta.okf.type && ` · ${meta.okf.type}`}</span>
          {meta.okf.description && <p className="peek-desc">{meta.okf.description}</p>}
        </>
      )}
      <span className="eyebrow">Connected to {near.length}</span>
      {near.length ? (
        <div className="chips">{near.map((n) => <button key={n.path} className={n.status === "deprecated" ? "chip old" : "chip"} onClick={() => select(n.path)}><i className={`dot ${n.trust}`} /> {title(n.path)}</button>)}</div>
      ) : (
        <p className="muted small">Nothing yet.</p>
      )}
      <button className="action block" onClick={() => open(path)}>Open note <kbd className="on-action">↵</kbd></button>
    </aside>
  );
}

function Agent({ vault, close }: { vault: VaultInfo; close: () => void }) {
  const [copied, setCopied] = useState(false);
  const mcp = `claude mcp add farol -- farol mcp "${vault.root}"`;
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [close]);
  return (
    <div className="overlay" onClick={close}>
      <div className="palette agent" role="dialog" aria-label="Connect an agent" onClick={(e) => e.stopPropagation()}>
        <h2>Connect an agent</h2>
        <p className="muted">Claude Code, or any MCP client, searches this vault and proposes notes. Proposals arrive as drafts in Review, and search trusts them less until you check them.</p>
        <div className="connect">
          <code>{mcp}</code>
          <button className="action" onClick={() => navigator.clipboard.writeText(mcp).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</button>
        </div>
        <p className="hint">You write as <code>{vault.author}</code>.</p>
      </div>
    </div>
  );
}

function Leaf({ path, current, open, notes }: { path: string; current: string; open: (p: string) => void; notes: NoteItem[] }) {
  const n = notes.find((x) => x.path === path);
  return (
    <button className={`leaf ${current === path ? "on" : ""} ${n?.status === "deprecated" ? "old" : ""}`} onClick={() => open(path)} aria-current={current === path ? "page" : undefined}>
      <i className={`dot ${n?.trust ?? "none"}`} title={trustLabel[n?.trust ?? "none"]} />
      <span>{title(path)}</span>
    </button>
  );
}

function Branch({ node, current, open, notes }: { node: TreeNode; current: string; open: (p: string) => void; notes: NoteItem[] }) {
  const inside = current.startsWith(node.path + "/");
  const [unfolded, setUnfolded] = useState(inside);
  // Opening a note from the map, search or a link unfolds the folders down to it.
  useEffect(() => { if (inside) setUnfolded(true); }, [inside]);
  if (!node.dir) return <li><Leaf path={node.path} current={current} open={open} notes={notes} /></li>;
  return (
    <li>
      <button className="dir" onClick={() => setUnfolded(!unfolded)} aria-expanded={unfolded}>
        <span className={unfolded ? "caret open" : "caret"}>›</span>
        {node.name}
      </button>
      {unfolded && <ul>{node.children.map((c) => <Branch key={c.path} node={c} current={current} open={open} notes={notes} />)}</ul>}
    </li>
  );
}

function Inspector({ path, graph, open, onChange }: { path: string; graph: GraphData; open: (p: string) => void; onChange: () => void }) {
  const local = useMemo(() => neighborhood(graph, path), [graph, path]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const load = useCallback(() => api.meta(path).then(setMeta).catch(() => setMeta(null)), [path]);
  useEffect(() => void load(), [load]);
  if (!meta) return <aside className="inspector" />;
  const o = meta.okf;
  const chip = (p: string) => (graph.nodes.find((n) => n.path === p)?.status === "deprecated" ? "chip old" : "chip");
  const needsReview = meta.trust !== "human" || meta.stale;
  return (
    <aside className="inspector">
      <div className={`card trust ${meta.trust}`}>
        <span className="eyebrow">Trust</span>
        <strong className="trust-label"><i className={`dot ${meta.trust}`} /> {meta.stale ? "Needs a new look" : trustLabel[meta.trust]}</strong>
        {meta.stale && <span className="small">Past its review date</span>}
        {needsReview && (
          <button className="action block" onClick={async () => { await api.verify(path); await load(); onChange(); }}>
            I reviewed this
          </button>
        )}
      </div>
      <div className="card">
        <dl>
          <dt>Type</dt><dd>{o.type || "None"}</dd>
          <dt>Status</dt><dd>{o.status || "stable"}</dd>
          {o.generated_by && (<><dt>Written by</dt><dd>{o.generated_by}</dd></>)}
          {o.generated_at && (<><dt>On</dt><dd>{o.generated_at}</dd></>)}
          {o.tags.length > 0 && (<><dt>Tags</dt><dd>{o.tags.join(", ")}</dd></>)}
        </dl>
        {meta.problems.length > 0 && <p className="warn small">OKF: {meta.problems.join("; ")}</p>}
      </div>
      {local.nodes.length > 1 && (
        <div className="card map-card">
          <span className="eyebrow">Around this note</span>
          <Graph key={path} data={local} open={open} selected={path} compact />
        </div>
      )}
      <div className="card">
        <span className="eyebrow">Links</span>
        {meta.links.length ? <div className="chips">{meta.links.map((l) => <button key={l} className={chip(l)} onClick={() => open(l)}>{title(l)}</button>)}</div> : <p className="muted small">None</p>}
        <span className="eyebrow">Mentioned in</span>
        {meta.backlinks.length ? <div className="chips">{meta.backlinks.map((l) => <button key={l} className={chip(l)} onClick={() => open(l)}>{title(l)}</button>)}</div> : <p className="muted small">None</p>}
      </div>
    </aside>
  );
}

function Palette({ close, open }: { close: () => void; open: (p: string) => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    if (q.trim().length < 2) return setHits([]);
    const t = window.setTimeout(() => api.search(q).then((h) => (setHits(h), setSel(0))).catch(() => setHits([])), 200);
    return () => window.clearTimeout(t);
  }, [q]);
  return (
    <div className="overlay" onClick={close}>
      <div className="palette" role="dialog" aria-label="Search" onClick={(e) => e.stopPropagation()}>
        <label className="palette-input">
          <Icon name="search" />
          <input
            ref={input}
            value={q}
            placeholder="Search by words or meaning"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              if (e.key === "ArrowDown") setSel((s) => Math.min(s + 1, hits.length - 1));
              if (e.key === "ArrowUp") setSel((s) => Math.max(s - 1, 0));
              if (e.key === "Enter" && hits[sel]) open(hits[sel].path);
            }}
          />
          <kbd>esc</kbd>
        </label>
        <ul>
          {hits.map((h, i) => (
            <li key={h.path} className={i === sel ? "on" : ""} onMouseEnter={() => setSel(i)} onClick={() => open(h.path)}>
              <div className="hit-head">
                <i className={`dot ${h.trust}`} title={trustLabel[h.trust]} />
                <strong className={h.stale || h.status === "deprecated" ? "old" : undefined}>{h.title}</strong>
                {h.heading && <span className="muted"> › {h.heading}</span>}
              </div>
              <p className="snippet">{h.snippet.replace(/(^|\s)#{1,6}\s/g, "$1")}</p>
              <div className="why">
                {h.why.words_rank && <span className="tag">words</span>}
                {h.why.vector_rank && <span className="tag">meaning</span>}
                {h.status && h.status !== "stable" && <span className="tag warn">{h.status}</span>}
                {h.stale && <span className="tag warn">stale</span>}
                <span className="muted small">{h.path}:{h.start_line}</span>
              </div>
            </li>
          ))}
          {q.trim().length >= 2 && !hits.length && <li className="none muted">No notes match.</li>}
        </ul>
      </div>
    </div>
  );
}
