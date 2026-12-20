import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const db = new PGlite();
await db.exec(
  readFileSync("migrations/001.sql", "utf8").replace(/^\uFEFF/, ""),
);
await db.exec("insert into requests(title,artist) values('A','B')");
await assert.rejects(
  db.exec("insert into requests(title,artist) values(' a','b')"),
  { code: "23505" },
);
await db.close();
const { adapter } = await import("./app/storage.ts");
const store = adapter(async () => ({ token: "test-only" }));
process.env.DRIVE_PLAYBACK = "false";
assert.equal((await store.read("file", null)).status, 403);
process.env.DRIVE_PLAYBACK = "true";
globalThis.fetch = async (url, options) => {
  assert.equal(options.headers.Range, "bytes=3-5");
  return new Response("abc", {
    status: 206,
    headers: { "Content-Range": "bytes 3-5/10" },
  });
};
const partial = await store.read("file", "bytes=3-5");
assert.equal(partial.status, 206);
assert.equal(partial.headers.get("content-range"), "bytes 3-5/10");
assert.equal(await partial.text(), "abc");
assert.equal((await store.read("file", "invalid")).status, 416);

const { searchLibrary } = await import("./app/search.ts");
const sampleCatalog = [
  {
    id: "1",
    title: "Chittiyaan Kalaiyaan",
    artist: "Meet Bros Anjjan, Kanika Kapoor",
  },
  {
    id: "2",
    title: "Emosanal Attyachaar (Brass Band Version)",
    artist: "Amit Trivedi",
  },
  {
    id: "3",
    title: "Sheila Ki Jawani",
    artist: "Vishal-Shekhar, Sunidhi Chauhan",
  },
  {
    id: "4",
    title: "The Bollywood Diva Song",
    artist: "AIB feat. Kangana Ranaut",
  },
];
assert.equal(searchLibrary(sampleCatalog, "chitiyan kalaiyan")[0]?.id, "1");
assert.equal(searchLibrary(sampleCatalog, "chitiya klaiya")[0]?.id, "1");
assert.equal(searchLibrary(sampleCatalog, "emotional atyachar")[0]?.id, "2");
assert.equal(searchLibrary(sampleCatalog, "shila ki javani")[0]?.id, "3");
assert.equal(searchLibrary(sampleCatalog, "bollywod dvia")[0]?.id, "4");
assert.equal(searchLibrary(sampleCatalog, "asdfghjkl").length, 0);
