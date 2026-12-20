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
      } else if (hit) {
        const total = hit.bytes.byteLength;
        if (!range) {
          return new Response(hit.bytes.slice(0), {
            status: 200,
            headers: {
              "Content-Type": hit.type,
              "Content-Length": String(total),
              "Accept-Ranges": "bytes",
              "Cache-Control": "private, no-store",
              "X-Content-Type-Options": "nosniff",
              "Content-Security-Policy": "default-src 'none'; sandbox",
            },
          });
        }
        const m = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (m) {
          let start = m[1] ? Number(m[1]) : 0;
          let end = m[2] ? Number(m[2]) : total - 1;
          if (!m[1] && m[2]) {
            // Suffix range: bytes=-N
            const suffix = Number(m[2]);
            start = Math.max(0, total - suffix);
            end = total - 1;
          }
          if (start >= 0 && start < total && end >= start) {
            end = Math.min(end, total - 1);
            const slice = hit.bytes.slice(start, end + 1);
            return new Response(slice, {
              status: 206,
              headers: {
                "Content-Type": hit.type,
                "Content-Length": String(slice.byteLength),
                "Accept-Ranges": "bytes",
                "Content-Range": `bytes ${start}-${end}/${total}`,
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff",
                "Content-Security-Policy": "default-src 'none'; sandbox",
              },
            });
          }
          return new Response(null, { status: 416 });
        }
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
      const contentRange = headers.get("content-range");
      const isComplete =
        size > 0 &&
        size <= 12 * 1024 * 1024 &&
        (!contentRange || contentRange === `bytes 0-${size - 1}/${size}`);
      if (isComplete && r.body) {
        // Stream to the browser immediately while filling the server cache in parallel.
        const [clientStream, cacheStream] = r.body.tee();
        const type = headers.get("content-type") || "application/octet-stream";
        void new Response(cacheStream)
          .arrayBuffer()
          .then((bytes) => {
            if (bytes.byteLength === size) {
              recent.delete(id);
              if (recent.size >= 8) recent.delete(recent.keys().next().value!);
              recent.set(id, {
                bytes,
                type,
                until: Date.now() + 300000,
              });
            }
          })
          .catch(() => {});
        return new Response(clientStream, { status: r.status, headers });
      }
      return new Response(r.body, { status: r.status, headers });
    },
  };
}
export const drive = adapter(() => oauth.getAccessToken());
