// Typed calls to the Rust side (src-tauri/src/lib.rs).
import { invoke } from "@tauri-apps/api/core";

export type Trust = "human" | "machine" | "none";
export interface NoteItem { path: string; type: string; status: string; trust: Trust }
export interface Hit {
  path: string; title: string; heading: string; start_line: number; end_line: number; snippet: string;
  type: string; status: string; trust: Trust; stale: boolean; generated_by: string; score: number;
  why: { words_rank: number | null; vector_rank: number | null; trust_weight: number };
}
export interface Okf { type: string; title: string; description: string; tags: string[]; status: string; stale_after: string; generated_by: string; generated_at: string; verified: [string, string][] }
export interface Meta { okf: Okf; trust: Trust; stale: boolean; links: string[]; backlinks: string[]; problems: string[] }
export interface VaultInfo { root: string; notes: number; author: string }

export const api = {
  lastVault: () => invoke<string | null>("last_vault"),
  openVault: (path: string) => invoke<VaultInfo>("open_vault", { path }),
  listNotes: () => invoke<NoteItem[]>("list_notes"),
  readNote: (path: string) => invoke<string>("read_note", { path }),
  writeNote: (path: string, text: string, create = false) => invoke<void>("write_note", { path, text, create }),
  search: (query: string, limit = 12) => invoke<Hit[]>("search_notes", { query, limit }),
  meta: (path: string) => invoke<Meta>("note_meta", { path }),
  verify: (path: string) => invoke<string>("verify_note", { path }),
  graph: () => invoke<{ nodes: NoteItem[]; edges: [string, string][] }>("graph"),
  reviewQueue: () => invoke<NoteItem[]>("review_queue"),
};

export const trustLabel: Record<Trust, string> = { human: "Reviewed", machine: "Machine-checked", none: "Unreviewed" };
