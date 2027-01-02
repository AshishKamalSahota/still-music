interface StorageAdapter {
  read(
    id: string,
    range: string | null,
    scheduleBg?: (task: Promise<unknown>) => void,
  ): Promise<Response>;
}

interface R2RangeSpec {
  offset?: number;
  length?: number;
  suffix?: number;
}

interface R2ObjectLike {
  body: ReadableStream<Uint8Array>;
  size: number;
  etag?: string;
  httpMetadata?: { contentType?: string };
  range?: { offset: number; length: number };
}

interface R2BucketLike {
  get(
    key: string,
    options?: { range?: R2RangeSpec },
  ): Promise<R2ObjectLike | null>;
  put(
    key: string,
    value: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
}

const copyingToR2 = new Set<string>();
const maxAutoCacheBytes = 50 * 1024 * 1024;

let cachedR2: Promise<R2BucketLike | null> | null = null;
function getR2AudioBucket(): Promise<R2BucketLike | null> {
  if (!cachedR2) {
    cachedR2 = import(/* @vite-ignore */ "cloudflare:workers")
      .then((mod) => {
        const bucket = (mod as { env?: { AUDIO?: R2BucketLike } })?.env?.AUDIO;
        return bucket && typeof bucket.get === "function" ? bucket : null;
      })
      .catch(() => null);
  }
  return cachedR2;
}

function parseByteRange(
  range: string,
): { kind: "suffix"; suffix: number } | { kind: "span"; start: number; end: number | null } | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) {
    const suffix = Number(m[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    return { kind: "suffix", suffix };
  }
  const start = Number(m[1]);
  const end = m[2] ? Number(m[2]) : null;
  if (!Number.isSafeInteger(start) || start < 0) return null;
  if (end !== null && (!Number.isSafeInteger(end) || end < start)) return null;
  return { kind: "span", start, end };
}

async function readFromR2(
  bucket: R2BucketLike,
  id: string,
  range: string | null,
): Promise<Response | null> {
  if (!range) {
    const obj = await bucket.get(id);
    if (!obj) return null;
    const headers = new Headers({
      "Content-Type": obj.httpMetadata?.contentType || "audio/mpeg",
      "Content-Length": String(obj.size),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Audio-Source": "r2",
    });
    if (obj.etag) headers.set("ETag", `"${obj.etag}"`);
    return new Response(obj.body, { status: 200, headers });
  }

  const parsed = parseByteRange(range);
  if (!parsed) return new Response(null, { status: 416 });

  const r2Range: R2RangeSpec =
    parsed.kind === "suffix"
      ? { suffix: parsed.suffix }
      : parsed.end === null
        ? { offset: parsed.start }
        : { offset: parsed.start, length: parsed.end - parsed.start + 1 };

  let obj: R2ObjectLike | null;
  try {
    obj = await bucket.get(id, { range: r2Range });
  } catch {
    return new Response(null, { status: 416 });
  }
  if (!obj) return null;

  const total = obj.size;
  if (total <= 0) return new Response(null, { status: 416 });

  let start = obj.range ? obj.range.offset : 0;
  let length = obj.range ? obj.range.length : total;
  if (!obj.range) {
    if (parsed.kind === "suffix") {
      start = Math.max(0, total - parsed.suffix);
      length = total - start;
    } else {
      start = parsed.start;
      if (start >= total) {
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${total}` },
        });
      }
      const end = parsed.end === null ? total - 1 : Math.min(parsed.end, total - 1);
      length = end - start + 1;
    }
  }
  if (start < 0 || start >= total || length <= 0) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${total}` },
    });
  }
  const end = Math.min(total - 1, start + length - 1);
  const headers = new Headers({
    "Content-Type": obj.httpMetadata?.contentType || "audio/mpeg",
    "Content-Length": String(end - start + 1),
    "Content-Range": `bytes ${start}-${end}/${total}`,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Audio-Source": "r2",
  });
  if (obj.etag) headers.set("ETag", `"${obj.etag}"`);
  return new Response(obj.body, { status: 206, headers });
}

let cachedToken = "";
let cachedTokenExp = 0;
let tokenInflight: Promise<{ token?: string | null }> | null = null;

async function fetchGoogleAccessToken(): Promise<{ token?: string | null }> {
  if (cachedToken && cachedTokenExp > Date.now()) {
    return { token: cachedToken };
  }
  if (tokenInflight) return tokenInflight;
  tokenInflight = (async () => {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const refreshToken = process.env.GOOGLE_REFRESH_TOKEN;
    if (!clientId || !clientSecret || !refreshToken) {
      throw Error("Missing Google Drive OAuth credentials");
    }
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
      cache: "no-store",
    });
    if (!res.ok) throw Error("Google token refresh failed");
    const data = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!data.access_token) throw Error("No access token");
    const ttlMs = Math.max(60, Number(data.expires_in || 3600) - 60) * 1000;
    cachedToken = data.access_token;
    cachedTokenExp = Date.now() + ttlMs;
    return { token: cachedToken };
  })().finally(() => {
    tokenInflight = null;
  });
  return tokenInflight;
}

// Lightweight Web-standard OAuth helper (replaces heavy google-auth-library on Workers).
export const oauth = {
  getAccessToken: fetchGoogleAccessToken,
};

export function adapter(
  authorize: () => Promise<{ token?: string | null | undefined }>,
): StorageAdapter {
  return {
    async read(id, range, scheduleBg) {
      if (process.env.DRIVE_PLAYBACK !== "true")
        return new Response("Playback disabled", { status: 403 });
      if (range && !/^bytes=\d*-\d*$/.test(range))
        return new Response(null, { status: 416 });

      // Primary: Cloudflare R2 binding (zero egress, instant byte-range seeking, no Drive throttles).
      const bucket = await getR2AudioBucket();
      if (bucket) {
        try {
          const r2Res = await readFromR2(bucket, id, range);
          if (r2Res) return r2Res;
        } catch {
          // Fall back cleanly to Google Drive if R2 read fails transiently.
        }
      }

      // Fallback: Google Drive (for any track not yet copied into R2).
      const { token } = await authorize();
      if (!token) throw Error("No access token");
      const driveUrl =
        "https://www.googleapis.com/drive/v3/files/" +
        encodeURIComponent(id) +
        "?alt=media";
      const r = await fetch(driveUrl, {
        headers: {
          Authorization: "Bearer " + token,
          ...(range ? { Range: range } : {}),
        },
        cache: "no-store",
      });
      if (!r.ok) return new Response(null, { status: r.status });
      const headers = new Headers({
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Audio-Source": "drive",
      });
      for (const key of ["content-type", "content-length", "content-range"])
        if (r.headers.has(key)) headers.set(key, r.headers.get(key)!);

      // Auto-cache into R2 in the background on first play so every future play streams from R2.
      const shouldAutoCache =
        !!bucket &&
        !!scheduleBg &&
        typeof bucket.put === "function" &&
        !copyingToR2.has(id) &&
        (!range || /^bytes=0-/.test(range));
      if (shouldAutoCache) {
        copyingToR2.add(id);
        const contentType = headers.get("content-type") || "audio/mpeg";
        const contentLength = Number(headers.get("content-length") || 0);
        const isFullResponse =
          r.status === 200 &&
          !!r.body &&
          contentLength > 0 &&
          contentLength <= maxAutoCacheBytes;
        if (isFullResponse && r.body) {
          const [clientStream, r2Stream] = r.body.tee();
          const task = bucket
            .put(id, r2Stream, { httpMetadata: { contentType } })
            .catch(() => {})
            .finally(() => {
              copyingToR2.delete(id);
            });
          scheduleBg(task);
          return new Response(clientStream, { status: r.status, headers });
        }
        const task = (async () => {
          const full = await fetch(driveUrl, {
            headers: { Authorization: "Bearer " + token },
            cache: "no-store",
          });
          if (!full.ok || !full.body) return;
          const fullSize = Number(full.headers.get("content-length") || 0);
          if (fullSize > maxAutoCacheBytes) return;
          await bucket.put(id, full.body, {
            httpMetadata: {
              contentType: full.headers.get("content-type") || contentType,
            },
          });
        })()
          .catch(() => {})
          .finally(() => {
            copyingToR2.delete(id);
          });
        scheduleBg(task);
      }

      // Stream straight through without buffering up to 96 MB in Worker memory.
      return new Response(r.body, { status: r.status, headers });
    },
  };
}
export const drive = adapter(() => oauth.getAccessToken());
