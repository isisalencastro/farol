import { test } from "node:test";
import assert from "node:assert/strict";
import { freePath, resolve, splitFrontMatter, tree, wikilinksToMarkdown } from "./notes.ts";

const notes = ["Ideas/Book.md", "Deep/Down/Book.md", "Plan.md"];

test("tree puts folders first", () => {
  const t = tree(notes);
  assert.deepEqual(t.map((n) => n.name), ["Deep", "Ideas", "Plan.md"]);
  assert.equal(t[0].children[0].children[0].path, "Deep/Down/Book.md");
});

test("wikilinks resolve to the shallowest note and keep aliases", () => {
  assert.equal(resolve("book", notes), "Ideas/Book.md");
  assert.equal(
    wikilinksToMarkdown("see [[Book|the book]] and [[Missing]] and [[Plan#goal]]", notes),
    "see [the book](farol:Ideas%2FBook.md) and [Missing](farol-new:Missing) and [Plan](farol:Plan.md)",
  );
});

test("front matter split and free names", () => {
  assert.deepEqual(splitFrontMatter("---\ntype: X\n---\nbody"), { yaml: "type: X", body: "body" });
  assert.equal(freePath("Ideas", "Book", notes), "Ideas/Book 2.md");
  assert.equal(freePath("", "a/b", []), "a-b.md");
});
