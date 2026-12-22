import { createHash } from "node:crypto";
import { parseBuffer } from "music-metadata";
import type { SupabaseClient } from "@supabase/supabase-js";
import { oauth } from "./storage";

type FileInfo = { id: string; name: string; md5Checksum: string; size: string };
const formats: Record<string, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  aac: "audio/aac",
  m4a: "audio/mp4",
  flac: "audio/flac",
};
const root = "https://www.googleapis.com/drive/v3/files";
const maxBytes = 150 * 1024 * 1024;

export async function insertTrack(
  db: SupabaseClient,
  track: Record<string, unknown>,
) {
  const { error } = await db.from("tracks").insert(track);
  if (error && error.code !== "23505") throw Error("Track insert failed");
  return !error;
}

async function scan(db: SupabaseClient) {
  const folder = process.env.DRIVE_FOLDER_ID;
  if (!folder || !/^[-\w]+$/.test(folder)) throw Error("Missing Drive folder");
  const { token } = await oauth.getAccessToken();
  if (!token) throw Error("Missing Drive credentials");
  async function get(url: string) {
    const res = await fetch(url, {
      headers: { Authorization: "Bearer " + token },
      cache: "no-store",
      signal: AbortSignal.timeout(18000),
    });
    if (!res.ok) throw Error("Drive request failed");
    return res;
  }
  const ids = new Set<string>(),
    hashes = new Set<string>();
  const files: FileInfo[] = [];
  await Promise.all([
    (async () => {
      for (let offset = 0; ;) {
        const { data, error } = await db
          .from("tracks")
          .select("id,digest")
          .order("id")
          .range(offset, offset + 499);
        if (error || !data) throw Error("Library read failed");
        for (const row of data) {
          ids.add(row.id);
          hashes.add(row.digest);
        }
        if (data.length < 500) break;
        offset += data.length;
      }
    })(),
    (async () => {
      const params = new URLSearchParams({
        q: "'" + folder + "' in parents and trashed=false",
        pageSize: "1000",
        fields:
          "nextPageToken,incompleteSearch,files(id,name,size,md5Checksum)",
      });
      do {
        const page = await (await get(root + "?" + params)).json();
        if (page.incompleteSearch || !Array.isArray(page.files))
          throw Error("Incomplete Drive listing");
        files.push(...page.files);
        if (!page.nextPageToken) break;
        params.set("pageToken", page.nextPageToken);
      } while (true);
    })(),
  ]);
  const driveIds = new Set(
    files
      .filter((f) => /\.(mp3|aac|wav|flac|m4a)$/i.test(f.name))
      .map((f) => f.id),
  );
  const removedIds =
    driveIds.size > 0 ? [...ids].filter((id) => !driveIds.has(id)) : [];
  let removed = 0;
  for (let i = 0; i < removedIds.length; i += 100) {
    const batch = removedIds.slice(i, i + 100);
    const { error } = await db.from("tracks").delete().in("id", batch);
    if (!error) removed += batch.length;
  }
  const pending = files.filter((f) => {
    if (
      !f.md5Checksum ||
      !/\.(mp3|aac|wav|flac|m4a)$/i.test(f.name) ||
      ids.has(f.id) ||
      hashes.has(f.md5Checksum)
    )
      return false;
    hashes.add(f.md5Checksum);
    return true;
  });
  let added = 0,
    failed = 0;
  const deadline = Date.now() + 30000;
  for (const file of pending) {
    if (Date.now() > deadline) break;
    try {
      const size = Number(file.size);
      if (!(size > 0 && size <= maxBytes)) throw Error("Unsupported size");
      const response = await get(
        root + "/" + encodeURIComponent(file.id) + "?alt=media",
      );
      if (Number(response.headers.get("content-length") ?? size) !== size)
        throw Error("Changed size");
      const bytes = Buffer.from(await response.arrayBuffer());
      if (
        bytes.length !== size ||
        createHash("md5").update(bytes).digest("hex") !== file.md5Checksum
      )
        throw Error("Changed file");
      const ext = file.name.split(".").pop()!.toLowerCase();
      const { common, format } = await parseBuffer(
        bytes,
        { mimeType: formats[ext], size },
        { duration: true },
      );
      if (!format.codec && !format.sampleRate) throw Error("Invalid audio");
      const pic = common.picture?.[0];
      const art =
        pic &&
        pic.data.length < 250000 &&
        /^image\/(jpeg|png|webp)$/i.test(pic.format)
          ? "data:" +
            pic.format +
            ";base64," +
            Buffer.from(pic.data).toString("base64")
          : null;
      const clean = (s?: string) => s?.replaceAll("\0", "").trim() || "";
      if (
        await insertTrack(db, {
          id: file.id,
          digest: file.md5Checksum,
          title: clean(common.title) || file.name.replace(/\.\w+$/, ""),
          artist: clean(common.artist) || "Unknown artist",
          album: clean(common.album),
          genre: clean(common.genres?.[0]),
          year: String(common.year || ""),
          art,
          duration: Number.isFinite(format.duration) ? format.duration : 0,
        })
      )
        added++;
    } catch {
      failed++;
    }
  }
  return { added, removed, failed, discovered: pending.length };
}

// Only the authenticated owner can start a scan. Concurrent refreshes share it.
let active: ReturnType<typeof scan> | undefined;
export function runDriveScanOnce(db: SupabaseClient) {
  return (active ??= scan(db).finally(() => {
    active = undefined;
  }));
}
