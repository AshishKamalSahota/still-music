import { OAuth2Client } from "google-auth-library";
interface StorageAdapter {
  read(id: string, range: string | null): Promise<Response>;
}
const env = process.env;
export const oauth = new OAuth2Client(
  env.GOOGLE_CLIENT_ID,
  env.GOOGLE_CLIENT_SECRET,
);
oauth.setCredentials({ refresh_token: env.GOOGLE_REFRESH_TOKEN });
export function adapter(
  authorize: () => Promise<{ token?: string | null | undefined }>,
): StorageAdapter {
  // Keep small complete downloads in this server process across page reloads.
  const recent = new Map<
    string,
    { bytes: ArrayBuffer; type: string; until: number }
  >();
  return {
    async read(id, range) {
      if (env.DRIVE_PLAYBACK !== "true")
        return new Response("Playback disabled", { status: 403 });
      if (range && !/^bytes=\d*-\d*$/.test(range))
        return new Response(null, { status: 416 });
      const hit = recent.get(id);
      if (hit && hit.until <= Date.now()) {
        recent.delete(id);
      } else if (hit && range?.startsWith("bytes=0-")) {
        const end = Number(range.slice(8) || Infinity);
        const length = Math.min(end + 1, hit.bytes.byteLength);
        return new Response(hit.bytes.slice(0, length), {
          status: 206,
          headers: {
            "Content-Type": hit.type,
            "Content-Length": String(length),
            "Accept-Ranges": "bytes",
            "Content-Range": `bytes 0-${length - 1}/${hit.bytes.byteLength}`,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
          },
        });
      }
      const { token } = await authorize();
      if (!token) throw Error("No access token");
      const r = await fetch(
        "https://www.googleapis.com/drive/v3/files/" +
          encodeURIComponent(id) +
          "?alt=media",
        {
          headers: {
            Authorization: "Bearer " + token,
            ...(range ? { Range: range } : {}),
          },
          cache: "no-store",
        },
      );
      if (!r.ok) return new Response(null, { status: r.status });
      const headers = new Headers({
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      });
      for (const key of ["content-type", "content-length", "content-range"])
        if (r.headers.has(key)) headers.set(key, r.headers.get(key)!);
      const size = Number(headers.get("content-length"));
      if (
        size > 0 &&
        size <= 12 * 1024 * 1024 &&
        headers.get("content-range") === `bytes 0-${size - 1}/${size}`
      ) {
        const bytes = await r.arrayBuffer();
        if (bytes.byteLength === size) {
          recent.delete(id);
          if (recent.size >= 8) recent.delete(recent.keys().next().value!);
          recent.set(id, {
            bytes,
            type: headers.get("content-type") || "application/octet-stream",
            until: Date.now() + 300000,
          });
        }
        return new Response(bytes, { status: r.status, headers });
      }
      return new Response(r.body, { status: r.status, headers });
    },
  };
}
export const drive = adapter(() => oauth.getAccessToken());
