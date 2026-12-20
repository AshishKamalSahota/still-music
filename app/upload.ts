import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { parseBuffer } from "music-metadata";
import { oauth } from "./storage";
import { upsertUploadedTrack } from "./workerBridge";
const active = new Set<string>();
const types: Record<string, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  wav: "audio/wav",
  flac: "audio/flac",
};
const limit = 150 * 1024 * 1024;
export async function upload(r: Request) {
  const folder = process.env.DRIVE_FOLDER_ID;
  if (
    !folder ||
    !/^[-\w]+$/.test(folder) ||
    process.env.DRIVE_UPLOAD !== "true"
  )
    return new Response("Google Drive upload authorization required.", {
      status: 403,
    });
  const size = Number(r.headers.get("content-length") || 0);
  if (size > limit)
    return new Response("Choose a file up to 150 MB.", { status: 413 });
  const name = decodeURIComponent(r.headers.get("x-file-name") || "");
  const ext = name.split(".").pop()?.toLowerCase() || "";
  if (!Object.hasOwn(types, ext) || /[\\/\x00-\x1f]/.test(name))
    return new Response("Unsupported filename", { status: 400 });
  const bytes = Buffer.from(await r.arrayBuffer());
  if (!bytes.byteLength || bytes.byteLength > limit)
    return new Response("Choose a file up to 150 MB.", { status: 413 });
  let parsedMeta: Awaited<ReturnType<typeof parseBuffer>>;
  try {
    parsedMeta = await parseBuffer(bytes, { mimeType: types[ext] });
    if (!parsedMeta.format.codec && !parsedMeta.format.sampleRate) throw Error();
  } catch {
    return new Response("Cannot read audio file", { status: 400 });
  }
  const digest = createHash("md5").update(bytes).digest("hex");
  if (active.has(digest))
    return new Response("Already uploading", { status: 409 });
  active.add(digest);
  try {
    const { token } = await oauth.getAccessToken();
    const headers = { Authorization: "Bearer " + token };
    const params = new URLSearchParams({
      q: "'" + folder + "' in parents and trashed=false",
      fields: "nextPageToken,files(md5Checksum)",
      pageSize: "1000",
    });
    do {
      const res = await fetch(
        "https://www.googleapis.com/drive/v3/files?" + params,
        { headers, cache: "no-store" },
      );
      if (!res.ok)
        return new Response("Could not check Drive for duplicates", {
          status: 502,
        });
      const page = await res.json();
      if (
        page.files.some(
          (x: { md5Checksum?: string }) => x.md5Checksum === digest,
        )
      )
        return new Response("Already in Drive", { status: 409 });
      if (!page.nextPageToken) break;
      params.set("pageToken", page.nextPageToken);
    } while (true);
    const boundary = randomUUID();
    const body = new Blob([
      "--" +
        boundary +
        "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
        JSON.stringify({ name, parents: [folder] }) +
        "\r\n--" +
        boundary +
        "\r\nContent-Type: " +
        types[ext] +
        "\r\n\r\n",
      bytes,
      "\r\n--" + boundary + "--\r\n",
    ]);
    const result = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,md5Checksum,parents",
      {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "multipart/related; boundary=" + boundary,
        },
        body,
      },
    );
    if (!result.ok)
      return new Response(
        "Drive rejected the upload. Check folder access and storage.",
        { status: result.status },
      );
    const file = await result.json();
    if (file.md5Checksum !== digest || !file.parents?.includes(folder))
      return new Response(
        "Check Drive before retrying. Upload could not be verified.",
        { status: 502 },
      );
    await writeFile(".still-scan", "1").catch(() => {});
    const pic = parsedMeta.common.picture?.[0];
    const artData =
      pic && pic.data.length < 250000
        ? `data:${pic.format || "image/jpeg"};base64,${Buffer.from(pic.data).toString("base64")}`
        : null;
    const title = parsedMeta.common.title?.trim() || name.replace(/\.\w+$/, "");
    const artist = parsedMeta.common.artist?.trim() || "Unknown artist";
    const album = parsedMeta.common.album?.trim() || "";
    const genre = parsedMeta.common.genres?.[0]?.trim() || "";
    const year = parsedMeta.common.year ? String(parsedMeta.common.year) : "";
    const duration =
      typeof parsedMeta.format.duration === "number" &&
      Number.isFinite(parsedMeta.format.duration)
        ? parsedMeta.format.duration
        : 0;
    const indexed = await upsertUploadedTrack({
      id: file.id,
      digest,
      title,
      artist,
      album,
      genre,
      year,
      art: artData,
      duration,
    });
    return Response.json({
      id: file.id,
      indexed,
      track: {
        id: file.id,
        title,
        artist,
        album: album || undefined,
        genre: genre || undefined,
        year: year || undefined,
        duration: duration || undefined,
        art: artData ? "/api?art=" + encodeURIComponent(file.id) : undefined,
      },
    });
  } finally {
    active.delete(digest);
  }
}
