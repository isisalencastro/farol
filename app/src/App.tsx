// Farol: a rail of icons on the dark frame, and the "stone" (the rounded panel) holding the notes list, the note and
// its knowledge card. Search palette on Ctrl/Cmd K. Same visual language as the author's RING (Engaste).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { api, trustLabel, type Hit, type Meta, type NoteItem, type VaultInfo } from "./api";
import { Editor } from "./Editor";
import { Graph } from "./Graph";
import { folder, freePath, title, tree, type TreeNode } from "./notes";

type View = { kind: "note"; path: string } | { kind: "graph" } | { kind: "review" } | { kind: "home" };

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
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <path d="M12.5 27 14 12h4l1.5 15z" fill="currentColor" />
      <path d="M13 8.5h6v3h-6zM14.5 6h3l1 2.5h-5z" fill="currentColor" />
      <path d="M19.5 9.5 29 5.5v8z" fill="currentColor" opacity=".35" />
      <path d="M9 27h14" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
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
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [view, setView] = useState<View>({ kind: "home" });
  const [status, setStatus] = useState("");
  const [palette, setPalette] = useState(false);
  const [error, setError] = useState("");
  const paths_ = useMemo(() => notes.map((n) => n.path), [notes]);

  const refresh = useCallback(() => api.listNotes().then(setNotes).catch((e) => setError(String(e))), []);

  const openVault = async (path: string) => {
    try {
      const v = await api.openVault(path);
      setVault(v);
      setView({ kind: "home" });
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
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      un.then((f) => f());
      window.removeEventListener("keydown", key);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openNote = useCallback((path: string) => setView({ kind: "note", path }), []);
  const current = view.kind === "note" ? view.path : "";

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

  if (!vault)
    return (
      <main className="welcome">
        <div className="welcome-card">
          <span className="logo-tile big"><Mark size={40} /></span>
          <h1>Farol</h1>
          <p className="lead">Your notes, trusted by your AI.</p>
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
        <RailButton icon="home" label="Home" on={view.kind === "home"} onClick={() => setView({ kind: "home" })} />
        <RailButton icon="search" label={`Search (${KEY})`} on={palette} onClick={() => setPalette(true)} />
        <RailButton icon="graph" label="Graph" on={view.kind === "graph"} onClick={() => setView({ kind: "graph" })} />
        <RailButton icon="review" label="Review" on={view.kind === "review"} onClick={() => setView({ kind: "review" })} badge={queue.length} />
        <RailButton icon="plus" label="New note" onClick={() => create()} />
        <span className="rail-gap" />
        <RailButton icon={theme === "dark" ? "sun" : "moon"} label={theme === "dark" ? "Light theme" : "Dark theme"} onClick={toggleTheme} />
      </nav>

      <div className="stone">
        <aside className="notes-col">
          <header className="vault-head">
            <button className="vault-name" onClick={chooseVault} title={`${vault.root} · click to switch`}>
              {vaultName}
            </button>
            <span className="vault-sub">{notes.length} notes</span>
          </header>
          <button className="search-field" onClick={() => setPalette(true)}>
            <Icon name="search" size={16} /> Search <kbd>{KEY}</kbd>
          </button>
          <ul className="tree">{tree(paths_).map((n) => <Branch key={n.path} node={n} current={current} open={openNote} notes={notes} />)}</ul>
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
              <Inspector path={view.path} open={openNote} onChange={refresh} />
            </div>
          ) : view.kind === "graph" ? (
            <Graph open={openNote} />
          ) : view.kind === "review" ? (
            <section className="pad">
              <p className="eyebrow">Review</p>
              <h1 className="display">What agents wrote</h1>
              <p className="muted lead-sm">Open a proposal, fix it if needed and mark it reviewed. Until then search trusts it less.</p>
              {queue.length ? (
                <ul className="cards">
                  {queue.map((n, i) => (
                    <li key={n.path}>
                      <button className={`card ${i % 2 ? "" : "tinted"}`} onClick={() => openNote(n.path)}>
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
            <Home vault={vault} notes={notes} queue={queue.length} openSearch={() => setPalette(true)} review={() => setView({ kind: "review" })} />
          )}
        </main>
      </div>
      {palette && <Palette close={() => setPalette(false)} open={(p) => { setPalette(false); openNote(p); }} />}
    </div>
  );
}

function Home({ vault, notes, queue, openSearch, review }: { vault: VaultInfo; notes: NoteItem[]; queue: number; openSearch: () => void; review: () => void }) {
  const reviewed = notes.filter((n) => n.trust === "human").length;
  const pct = notes.length ? Math.round((reviewed / notes.length) * 100) : 0;
  const [copied, setCopied] = useState(false);
  const mcp = `claude mcp add farol -- farol mcp "${vault.root}"`;
  return (
    <section className="pad home">
      <p className="eyebrow">{vault.root.split(/[\\/]/).pop()}</p>
      <h1 className="display">Ask your notes anything.</h1>
      <button className="ask" onClick={openSearch}>
        <Icon name="search" size={20} />
        <span>Search by words or meaning</span>
        <kbd>{KEY}</kbd>
      </button>
      <div className="stats">
        <div className="card solid">
          <span className="stat">{pct}%</span>
          <span>reviewed by a person</span>
        </div>
        <div className="card tinted">
          <span className="stat">{notes.length}</span>
          <span>notes</span>
        </div>
        <button className="card" onClick={review}>
          <span className="stat">{queue}</span>
          <span>waiting for review</span>
        </button>
      </div>
      <div className="card connect">
        <div>
          <strong>Connect an agent</strong>
          <p className="muted small">Claude Code, or any MCP client, reads and proposes notes. Proposals arrive as drafts for you to review.</p>
        </div>
        <code>{mcp}</code>
        <button className="ghost" onClick={() => navigator.clipboard.writeText(mcp).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</button>
      </div>
      <p className="hint">Writing as <code>{vault.author}</code></p>
    </section>
  );
}

function Branch({ node, current, open, notes }: { node: TreeNode; current: string; open: (p: string) => void; notes: NoteItem[] }) {
  const [unfolded, setUnfolded] = useState(current.startsWith(node.path + "/"));
  if (!node.dir) {
    const n = notes.find((x) => x.path === node.path);
    return (
      <li>
        <button className={`leaf ${current === node.path ? "on" : ""}`} onClick={() => open(node.path)}>
          <i className={`dot ${n?.trust ?? "none"}`} title={trustLabel[n?.trust ?? "none"]} />
          {title(node.path)}
        </button>
      </li>
    );
  }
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

function Inspector({ path, open, onChange }: { path: string; open: (p: string) => void; onChange: () => void }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const load = useCallback(() => api.meta(path).then(setMeta).catch(() => setMeta(null)), [path]);
  useEffect(() => void load(), [load]);
  if (!meta) return <aside className="inspector" />;
  const o = meta.okf;
  const needsReview = meta.trust !== "human" || meta.stale;
  return (
    <aside className="inspector">
      <div className={`card trust ${meta.trust}`}>
        <span className="eyebrow">Trust</span>
        <strong className="trust-label">{meta.stale ? "Needs a new look" : trustLabel[meta.trust]}</strong>
        <span className="small">{o.status || "stable"}{meta.stale && " · past its review date"}</span>
        {needsReview && (
          <button className="action block" onClick={async () => { await api.verify(path); await load(); onChange(); }}>
            I reviewed this
          </button>
        )}
      </div>
      <div className="card">
        <dl>
          <dt>Type</dt><dd>{o.type || "—"}</dd>
          {o.generated_by && (<><dt>Written by</dt><dd>{o.generated_by}</dd></>)}
          {o.generated_at && (<><dt>On</dt><dd>{o.generated_at}</dd></>)}
          {o.tags.length > 0 && (<><dt>Tags</dt><dd>{o.tags.join(", ")}</dd></>)}
        </dl>
        {meta.problems.length > 0 && <p className="warn small">OKF: {meta.problems.join("; ")}</p>}
      </div>
      <div className="card">
        <span className="eyebrow">Links</span>
        {meta.links.length ? <div className="chips">{meta.links.map((l) => <button key={l} className="chip" onClick={() => open(l)}>{title(l)}</button>)}</div> : <p className="muted small">None</p>}
        <span className="eyebrow">Mentioned in</span>
        {meta.backlinks.length ? <div className="chips">{meta.backlinks.map((l) => <button key={l} className="chip" onClick={() => open(l)}>{title(l)}</button>)}</div> : <p className="muted small">None</p>}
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
                <strong>{h.title}</strong>
                {h.heading && <span className="muted"> › {h.heading}</span>}
              </div>
              <p className="snippet">{h.snippet.replace(/(^|\s)#{1,6}\s/g, "$1")}</p>
              <div className="why">
                {h.why.words_rank && <span className="tag">words</span>}
                {h.why.vector_rank && <span className="tag">meaning</span>}
                {h.status && h.status !== "stable" && <span className="tag">{h.status}</span>}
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
