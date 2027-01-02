const addBuckets = new Map<string, number[]>();

function allowPublicAdd(ip: string): boolean {
  const now = Date.now();
  const windowMs = 10 * 60_000;
  if (addBuckets.size > 2000) addBuckets.clear();
  const recent = (addBuckets.get(ip) || []).filter((ts) => now - ts < windowMs);
  if (recent.length >= 6) {
    addBuckets.set(ip, recent);
    return false;
  }
  recent.push(now);
  addBuckets.set(ip, recent);
  return true;
}

const result = (body: Record<string, unknown>, status: number) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });

const fail = (error: string, status: number, retryable = false) =>
  result({ status: "failed", error, retryable, cleanedUp: false }, status);

export async function POST(request: Request) {
  const url = process.env.N8N_WEBHOOK_URL;
  const secret = process.env.N8N_WEBHOOK_SECRET;
  const siteOrigin = process.env.STILL_SITE_ORIGIN;
  if (!url || !secret || !siteOrigin)
    return fail("Music server configuration incomplete", 500);

  let target: URL;
  try {
    target = new URL(url);
    if (
      target.protocol !== "https:" ||
      target.username ||
      target.password ||
      !["/webhook/music-library-add-v2", "/webhook-test/music-library-add-v2"].includes(target.pathname)
    )
      throw new Error("Invalid webhook URL");
  } catch {
    return fail("Music server configuration incomplete", 500);
  }

  if (request.headers.get("origin") !== siteOrigin)
    return fail("Request origin not allowed", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    return fail("JSON required", 415);

  const clientIp =
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "anon";
  if (!allowPublicAdd(clientIp)) {
    return fail("Too many songs added recently. Please wait a few minutes.", 429, true);
  }

  let body: { trackId?: unknown; title?: unknown; artist?: unknown; art?: unknown };
  try {
    const length = Number(request.headers.get("content-length") || 0);
    if (length > 4096) return fail("Request too large", 413);
    const raw = await request.text();
    if (raw.length > 4096) return fail("Request too large", 413);
    body = JSON.parse(raw);
  } catch {
    return fail("Invalid JSON", 400);
  }

  const { trackId, title, artist, art } = body || {};
  const validArt =
    typeof art === "string" &&
    art.trim().startsWith("https://") &&
    art.trim().length <= 500
      ? art.trim()
      : undefined;
  if (
    typeof trackId !== "string" ||
    !/^[A-Za-z0-9]{22}$/.test(trackId) ||
    typeof title !== "string" ||
    !title.trim() ||
    title.length > 300 ||
    typeof artist !== "string" ||
    !artist.trim() ||
    artist.length > 300
  )
    return fail("Invalid track metadata", 400);

  try {
    const upstream = await fetch(target, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Music-Webhook-Key": secret,
      },
      body: JSON.stringify({
        trackId,
        title: title.trim(),
        artist: artist.trim(),
        ...(validArt ? { art: validArt } : {}),
      }),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(90000),
    });

    const data = await upstream.json().catch(() => null);
    if (
      upstream.ok &&
      ["uploaded", "already_exists"].includes(data?.status) &&
      typeof data.fileId === "string" &&
      data.fileId.length > 0
    ) {
      return result(
        {
          status: data.status,
          fileId: data.fileId,
          cleanedUp: data.cleanedUp === true,
          ...(data.cleanedUp !== true
            ? { warning: "Automatic cleanup not verified" }
            : {}),
        },
        data.status === "uploaded" ? 201 : 200,
      );
    }

    if (data?.status === "failed" && [400, 404, 503].includes(upstream.status))
      return fail(
        typeof data.error === "string"
          ? data.error.slice(0, 300)
          : "Music intake failed",
        upstream.status,
        data.retryable === true,
      );

    if (upstream.status === 401 || upstream.status === 403) {
      console.error("STILL: webhook authentication failed");
      return fail("Music server configuration error", 502);
    }
    throw new Error("Music server unavailable");
  } catch {
    console.error("STILL: music server unavailable or timed out");
    return fail("Music server temporarily unavailable. Please try again.", 503, true);
  }
}
