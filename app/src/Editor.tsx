// The note: CodeMirror to write (Markdown highlighted, autosave) and a sanitized preview to read, with live
// [[wikilinks]]. Notes may contain HTML from anywhere, and this webview can call the backend: always sanitize.
import { useEffect, useRef, useState } from "react";
import { EditorView, basicSetup } from "codemirror";
import { markdown } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { api } from "./api";
import { splitFrontMatter, title, wikilinksToMarkdown } from "./notes";

// Black and white: weight, slant and grey tell the syntax apart, in both themes.
const ink = HighlightStyle.define([
  { tag: [tags.heading, tags.strong, tags.keyword], fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: [tags.link, tags.url], textDecoration: "underline" },
  { tag: [tags.meta, tags.comment, tags.processingInstruction, tags.quote], color: "var(--muted)" },
]);

export function Editor({ path, notes, open, create, onSaved }: {
  path: string;
  notes: string[];
  open: (p: string) => void;
  create: (name: string) => void;
  onSaved: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [mode, setMode] = useState<"read" | "write">("read");
  const [state, setState] = useState("");
  const host = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(undefined);
  const pending = useRef<string | null>(null);

  const flush = async () => {
    window.clearTimeout(timer.current);
    const t = pending.current;
    if (t === null) return;
    pending.current = null;
    try {
      await api.writeNote(path, t);
      setState("Saved");
      onSaved();
    } catch (e) {
      setState(`Not saved: ${e}`);
    }
  };

  useEffect(() => {
    setText(null);
    api.readNote(path).then((t) => {
      setText(t);
      setMode(splitFrontMatter(t).body.trim() ? "read" : "write");
    });
    return () => void flush();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  useEffect(() => {
    if (mode !== "write" || text === null || !host.current) return;
    const view = new EditorView({
      doc: text,
      parent: host.current,
      extensions: [
        basicSetup,
        markdown({ codeLanguages: languages }),
        syntaxHighlighting(ink),
        EditorView.lineWrapping,
        EditorView.updateListener.of((u) => {
          if (!u.docChanged) return;
          const t = u.state.doc.toString();
          pending.current = t;
          setText(t);
          setState("Saving...");
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(flush, 600);
        }),
      ],
    });
    view.focus();
    return () => view.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, path, text === null]);

  const html =
    text === null
      ? ""
      : DOMPurify.sanitize(marked.parse(wikilinksToMarkdown(splitFrontMatter(text).body, notes), { async: false }) as string, {
          // Only web, mail and the internal note links survive; javascript: and friends are dropped.
          ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|farol:|farol-new:|#)/i,
        });

  const click = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute("href") ?? "";
    if (href.startsWith("farol:")) open(decodeURIComponent(href.slice(6)));
    else if (href.startsWith("farol-new:")) create(decodeURIComponent(href.slice(10)));
  };

  return (
    <section className="note">
      <header className="note-bar">
        <div className="note-title">
          {path.includes("/") && <span className="crumb">{path.split("/").slice(0, -1).join(" / ")}</span>}
          <h1>{title(path)}</h1>
        </div>
        <span className="save-state">{state}</span>
        <div className="segmented" role="group" aria-label="Mode">
          <button className={mode === "read" ? "on" : ""} onClick={() => (flush(), setMode("read"))}>Read</button>
          <button className={mode === "write" ? "on" : ""} onClick={() => setMode("write")}>Write</button>
        </div>
      </header>
      {text === null ? (
        <p className="muted pad">Opening...</p>
      ) : mode === "write" ? (
        <div className="cm-host" ref={host} />
      ) : (
        <article className="preview" onClick={click} onDoubleClick={() => setMode("write")} dangerouslySetInnerHTML={{ __html: html }} />
      )}
    </section>
  );
}
