// Farol: vault picker, sidebar (tree, review queue), the note, an OKF inspector and the search palette (Ctrl/Cmd K).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

function Mark() {
  return (
    <svg viewBox="0 0 32 32" width="22" height="22" aria-hidden="true">
      <path d="M12 28 14 11h4l2 17z" fill="currentColor" />
      <path d="M13 8h6v3h-6z" fill="currentColor" />
      <path d="M19 9.5 30 5v9z" fill="currentColor" opacity=".35" />
      <path d="M8 28h16" stroke="currentColor" strokeWidth="2" />
    </svg>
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
  const paths = useMemo(() => notes.map((n) => n.path), [notes]);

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
    const path = freePath(current ? folder(current) : "", name, paths);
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
        <Mark />
        <h1>Farol</h1>
        <p>Your notes, trusted by your AI.</p>
        <button className="primary" onClick={async () => { const p = await pickFolder({ directory: true }); if (typeof p === "string") openVault(p); }}>
          Open a folder of notes
        </button>
        <p className="muted small">Any folder of Markdown files works, including an Obsidian vault. Nothing leaves this computer.</p>
        {error && <p className="error">{error}</p>}
      </main>
    );

  const queue = notes.filter((n) => n.status === "draft" && n.trust === "none");

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          <Mark />
          <strong>Farol</strong>
          <button className="icon" onClick={toggleTheme} title="Light or dark" aria-label="Toggle theme">{theme === "dark" ? "☀" : "☾"}</button>
        </div>
        <button className="search-btn" onClick={() => setPalette(true)}>Search <kbd>Ctrl K</kbd></button>
        <nav className="actions">
          <button onClick={() => create()}>New note</button>
          <button className={view.kind === "graph" ? "on" : ""} onClick={() => setView({ kind: "graph" })}>Graph</button>
          <button className={view.kind === "review" ? "on" : ""} onClick={() => setView({ kind: "review" })}>
            Review {queue.length > 0 && <span className="badge">{queue.length}</span>}
          </button>
        </nav>
        <ul className="tree">{tree(paths).map((n) => <Branch key={n.path} node={n} current={current} open={openNote} notes={notes} />)}</ul>
        <footer className="vault-foot" title={vault.root}>
          <span>{vault.root.split(/[\\/]/).pop()}</span>
          <span className="muted small">{status || `${notes.length} notes`}</span>
          <button className="link" onClick={async () => { const p = await pickFolder({ directory: true }); if (typeof p === "string") openVault(p); }}>Switch</button>
        </footer>
      </aside>
      <main className="main">
        {error && <p className="error" onClick={() => setError("")}>{error}</p>}
        {view.kind === "note" ? (
          <div className="note-wrap">
            <Editor key={view.path} path={view.path} notes={paths} open={openNote} create={create} onSaved={refresh} />
            <Inspector path={view.path} open={openNote} onChange={refresh} />
          </div>
        ) : view.kind === "graph" ? (
          <Graph open={openNote} />
        ) : view.kind === "review" ? (
          <section className="pad">
            <h1>Review</h1>
            <p className="muted">Notes agents proposed. Open one, edit if needed, then mark it as reviewed: until then search trusts it less.</p>
            {queue.length ? (
              <ul className="list">{queue.map((n) => <li key={n.path}><button onClick={() => openNote(n.path)}>{title(n.path)} <span className="muted small">{n.path}</span></button></li>)}</ul>
            ) : (
              <p>Nothing waiting.</p>
            )}
          </section>
        ) : (
          <section className="pad home">
            <h1>{vault.root.split(/[\\/]/).pop()}</h1>
            <p className="muted">{notes.length} notes · writing as <code>{vault.author}</code></p>
            <p>Press <kbd>Ctrl K</kbd> to search by words and meaning, or pick a note on the left.</p>
            <p className="muted small">Agents connect with <code>farol mcp "{vault.root}"</code>.</p>
          </section>
        )}
      </main>
      {palette && <Palette close={() => setPalette(false)} open={(p) => { setPalette(false); openNote(p); }} />}
    </div>
  );
}

function Branch({ node, current, open, notes }: { node: TreeNode; current: string; open: (p: string) => void; notes: NoteItem[] }) {
  const [unfolded, setUnfolded] = useState(current.startsWith(node.path + "/"));
  if (!node.dir) {
    const n = notes.find((x) => x.path === node.path);
    return (
      <li>
        <button className={`leaf ${current === node.path ? "on" : ""}`} onClick={() => open(node.path)}>
          <i className={`dot ${n?.trust ?? "none"}`} />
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
  return (
    <aside className="inspector">
      <h2>Knowledge</h2>
      <dl>
        <dt>Type</dt><dd>{o.type || "—"}</dd>
        <dt>Status</dt><dd>{o.status || "stable"}{meta.stale && <span className="warn"> · stale</span>}</dd>
        <dt>Trust</dt><dd><i className={`dot ${meta.trust}`} /> {trustLabel[meta.trust]}</dd>
        {o.generated_by && (<><dt>Written by</dt><dd>{o.generated_by}{o.generated_at && <span className="muted"> · {o.generated_at}</span>}</dd></>)}
        {o.tags.length > 0 && (<><dt>Tags</dt><dd>{o.tags.join(", ")}</dd></>)}
      </dl>
      {(meta.trust !== "human" || meta.stale) && (
        <button className="primary block" onClick={async () => { await api.verify(path); await load(); onChange(); }}>
          I reviewed this
        </button>
      )}
      {meta.problems.length > 0 && <p className="warn small">OKF: {meta.problems.join("; ")}</p>}
      <h2>Links</h2>
      {meta.links.length ? meta.links.map((l) => <button key={l} className="chip" onClick={() => open(l)}>{title(l)}</button>) : <p className="muted small">None</p>}
      <h2>Mentioned in</h2>
      {meta.backlinks.length ? meta.backlinks.map((l) => <button key={l} className="chip" onClick={() => open(l)}>{title(l)}</button>) : <p className="muted small">None</p>}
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
  const why = (h: Hit) => [h.why.words_rank && "words", h.why.vector_rank && "meaning"].filter(Boolean).join(" + ");
  return (
    <div className="overlay" onClick={close}>
      <div className="palette" role="dialog" aria-label="Search" onClick={(e) => e.stopPropagation()}>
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
        <ul>
          {hits.map((h, i) => (
            <li key={h.path} className={i === sel ? "on" : ""} onMouseEnter={() => setSel(i)} onClick={() => open(h.path)}>
              <div className="hit-head">
                <strong>{h.title}</strong>
                {h.heading && <span className="muted"> › {h.heading}</span>}
                <span className="hit-tags">
                  <i className={`dot ${h.trust}`} title={trustLabel[h.trust]} />
                  {h.status && h.status !== "stable" && <span className="tag">{h.status}</span>}
                  {h.stale && <span className="tag warn">stale</span>}
                </span>
              </div>
              <p className="snippet">{h.snippet}</p>
              <p className="muted small">{h.path}:{h.start_line} · found by {why(h)}</p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
