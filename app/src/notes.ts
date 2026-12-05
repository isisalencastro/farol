// Pure helpers for the UI (tested with node --test): titles, folder tree, wikilinks for the preview, free names.

export const title = (path: string) => (path.split("/").pop() ?? path).replace(/\.md$/, "");
export const folder = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

export interface TreeNode {
  name: string;
  path: string;
  dir: boolean;
  children: TreeNode[];
}

/** Folders first, then notes, both alphabetical. */
export function tree(paths: string[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", dir: true, children: [] };
  for (const p of paths) {
    let node = root;
    const parts = p.split("/");
    parts.forEach((part, i) => {
      const dir = i < parts.length - 1;
      const path = parts.slice(0, i + 1).join("/");
      let child = node.children.find((c) => c.name === part && c.dir === dir);
      if (!child) node.children.push((child = { name: part, path, dir, children: [] }));
      node = child;
    });
  }
  const sort = (n: TreeNode) => {
    n.children.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
    n.children.forEach(sort);
  };
  sort(root);
  return root.children;
}

/** Resolves `[[Name]]` to a note path: same name, shallowest path wins (Obsidian's rule). */
export function resolve(target: string, notes: string[]): string | undefined {
  const t = target.split("#")[0].trim().toLowerCase();
  return notes.filter((n) => title(n).toLowerCase() === t).sort((a, b) => a.split("/").length - b.split("/").length)[0];
}

/** Wikilinks become Markdown links with a `farol:` scheme the preview intercepts; missing targets are marked. */
export function wikilinksToMarkdown(body: string, notes: string[]): string {
  return body.replace(/\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|([^\]\n]+))?\]\]/g, (_, target: string, alias?: string) => {
    const found = resolve(target, notes);
    const label = (alias ?? target).trim();
    return found ? `[${label}](farol:${encodeURIComponent(found)})` : `[${label}](farol-new:${encodeURIComponent(target.trim())})`;
  });
}

/** Front matter and body. */
export function splitFrontMatter(text: string): { yaml: string; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  return m ? { yaml: m[1], body: text.slice(m[0].length) } : { yaml: "", body: text };
}

/** "Untitled.md", "Untitled 2.md"... inside a folder. */
export function freePath(dir: string, name: string, existing: string[]): string {
  const base = (dir ? dir + "/" : "") + name.replace(/[\\/:*?"<>|]/g, "-").trim();
  let p = `${base}.md`;
  for (let n = 2; existing.includes(p); n++) p = `${base} ${n}.md`;
  return p;
}
