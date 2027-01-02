import { upload } from "../upload";
import { runDriveScanOnce } from "../driveScan";
import { after } from "next/server";
export const maxDuration = 90;
import { cookies } from "next/headers";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { drive } from "../storage";
const env = process.env;
const fail = (message: string, status = 400) =>
  new Response(message, { status });
let last = 0;
let cachedAuthKey = "";
let cachedAuthClient: ReturnType<typeof createClient> | null = null;
const refreshLocks = new Map<
  string,
  Promise<{
    accessToken?: string;
    refreshToken?: string;
    expiresIn?: number;
    owner?: boolean;
  }>
>();
const knownTracks = new Map<string, number>();
const artCache = new Map<string, { art: string; exp: number }>();
let directArtCache = new Map<string, string>();
let directArtExp = 0;
const directArtTtlMs = 120_000;
const artCacheControl =
  "private, max-age=604800, stale-while-revalidate=2592000";
const trackSummaryCols =
  "id,title,artist,album,year,genre,duration,created_at" as const;
const userStateCols =
  "app_state,prefs,position,queue_source,updated_at" as const;
const GUEST_COOKIE = "still_guest";
const GUEST_SONG_LIMIT = 2;
const artUpdateBuckets = new Map<string, number[]>();

function isAllowedArtworkUrl(raw: string): boolean {
  if (!raw || raw.length > 500) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      return false;
    }
    const h = parsed.hostname.toLowerCase();
    return (
      h.endsWith(".mzstatic.com") ||
      h === "mzstatic.com" ||
      h.endsWith(".dzcdn.net") ||
      h === "dzcdn.net" ||
      h.endsWith(".saavncdn.com") ||
      h === "saavncdn.com" ||
      h === "i.scdn.co" ||
      h === "coverartarchive.org"
    );
  } catch {
    return false;
  }
}

function allowRate(
  buckets: Map<string, number[]>,
  key: string,
  maxHits: number,
  windowMs: number,
): boolean {
  const now = Date.now();
  if (buckets.size > 2000) buckets.clear();
  const kept = (buckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (kept.length >= maxHits) {
    buckets.set(key, kept);
    return false;
  }
  kept.push(now);
  buckets.set(key, kept);
  return true;
}

function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(b64: string): Uint8Array | null {
  try {
    const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
    const bin = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function getGuestHmacKey(): Promise<CryptoKey | null> {
  const secret =
    env.GUEST_COOKIE_SECRET ||
    env.N8N_WEBHOOK_SECRET ||
    env.SUPABASE_PUBLISHABLE_KEY ||
    "";
  if (!secret) return null;
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode("still-guest-v1:" + secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function readGuestPlayed(rawCookie?: string): Promise<string[]> {
  if (!rawCookie) return [];
  const dot = rawCookie.indexOf(".");
  if (dot <= 0) return [];
  const payloadB64 = rawCookie.slice(0, dot);
  const sigB64 = rawCookie.slice(dot + 1);
  const key = await getGuestHmacKey();
  if (!key) return [];
  const sigBytes = fromBase64Url(sigB64);
  if (!sigBytes) return [];
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    new Uint8Array(sigBytes).buffer,
    new TextEncoder().encode(payloadB64),
  );
  if (!valid) return [];
  const payloadBytes = fromBase64Url(payloadB64);
  if (!payloadBytes) return [];
  try {
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes));
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed
          .map((x) => String(x || ""))
          .filter((x) => x.length > 0 && x.length <= 128),
      ),
    ).slice(0, GUEST_SONG_LIMIT);
  } catch {
    return [];
  }
}

async function signGuestPlayed(ids: string[]): Promise<string | null> {
  const key = await getGuestHmacKey();
  if (!key) return null;
  const clean = Array.from(new Set(ids.filter(Boolean))).slice(
    0,
    GUEST_SONG_LIMIT,
  );
  const payloadB64 = toBase64Url(
    new TextEncoder().encode(JSON.stringify(clean)),
  );
  const sigBuf = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payloadB64),
  );
  return `${payloadB64}.${toBase64Url(new Uint8Array(sigBuf))}`;
}

function stripLocalIds(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((x) => String(x || ""))
    .filter((id) => id && !id.startsWith("local:"))
    .slice(0, 500);
}

function sanitizeUserStateBody(body: Record<string, unknown>, userId: string) {
  const rawApp =
    body.app_state && typeof body.app_state === "object"
      ? (body.app_state as Record<string, unknown>)
      : {};
  const rawLists =
    rawApp.lists && typeof rawApp.lists === "object"
      ? (rawApp.lists as Record<string, unknown>)
      : {};
  const lists: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(rawLists)) {
    const name = k.trim();
    if (
      !name ||
      name === "__proto__" ||
      name === "constructor" ||
      name === "prototype"
    )
      continue;
    lists[name] = stripLocalIds(v);
  }
  const rawId = typeof rawApp.id === "string" ? rawApp.id : "";
  const app_state = {
    id: rawId && !rawId.startsWith("local:") ? rawId : "",
    queue: stripLocalIds(rawApp.queue),
    history: stripLocalIds(rawApp.history).slice(0, 200),
    lists,
    auto: typeof rawApp.auto === "boolean" ? rawApp.auto : true,
    repeat:
      typeof rawApp.repeat === "number" && [0, 1, 2].includes(rawApp.repeat)
        ? rawApp.repeat
        : 0,
    shuffle: typeof rawApp.shuffle === "boolean" ? rawApp.shuffle : false,
    volume:
      typeof rawApp.volume === "number" && Number.isFinite(rawApp.volume)
        ? Math.min(1, Math.max(0, rawApp.volume))
        : 0.8,
  };
  const rawPrefs =
    body.prefs && typeof body.prefs === "object"
      ? (body.prefs as Record<string, unknown>)
      : {};
  const rawCounts =
    rawPrefs.counts && typeof rawPrefs.counts === "object"
      ? (rawPrefs.counts as Record<string, unknown>)
      : {};
  const counts: Record<string, number> = {};
  for (const [k, v] of Object.entries(rawCounts)) {
    if (!k || k.startsWith("local:")) continue;
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) counts[k] = Math.floor(n);
  }
  const rawMonthly =
    rawPrefs.monthlyCounts && typeof rawPrefs.monthlyCounts === "object"
      ? (rawPrefs.monthlyCounts as Record<string, unknown>)
      : {};
  const monthlyKeys = Object.keys(rawMonthly)
    .filter((k) => /^\d{4}-(0[1-9]|1[0-2])$/.test(k))
    .sort()
    .slice(-18);
  const monthlyCounts: Record<string, Record<string, number>> = {};
  for (const mk of monthlyKeys) {
    const bucket = rawMonthly[mk];
    if (!bucket || typeof bucket !== "object") continue;
    const cleanBucket: Record<string, number> = {};
    for (const [id, v] of Object.entries(bucket as Record<string, unknown>).slice(0, 500)) {
      if (!id || id.startsWith("local:")) continue;
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) cleanBucket[id] = Math.floor(n);
    }
    if (Object.keys(cleanBucket).length) monthlyCounts[mk] = cleanBucket;
  }
  const monthlyMixKey =
    typeof rawPrefs.monthlyMixKey === "string" &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(rawPrefs.monthlyMixKey)
      ? rawPrefs.monthlyMixKey
      : "";
  const monthlyMixName =
    typeof rawPrefs.monthlyMixName === "string"
      ? rawPrefs.monthlyMixName.trim().slice(0, 60)
      : "";
  const yearlyMixes = Array.isArray(rawPrefs.yearlyMixes)
    ? Array.from(
        new Set(
          rawPrefs.yearlyMixes
            .map((y) => String(y || "").trim())
            .filter((y) => /^\d{4}$/.test(y)),
        ),
      ).slice(0, 30)
    : [];
  const dismissedAutoMixes = Array.isArray(rawPrefs.dismissedAutoMixes)
    ? Array.from(
        new Set(
          rawPrefs.dismissedAutoMixes
            .map((n) => String(n || "").trim().slice(0, 80))
            .filter(Boolean),
        ),
      ).slice(0, 50)
    : [];
  const rawDescs =
    rawPrefs.playlistDescriptions &&
    typeof rawPrefs.playlistDescriptions === "object"
      ? (rawPrefs.playlistDescriptions as Record<string, unknown>)
      : {};
  const playlistDescriptions: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawDescs).slice(0, 60)) {
    const name = k.trim().slice(0, 80);
    if (
      !name ||
      name === "__proto__" ||
      name === "constructor" ||
      name === "prototype"
    )
      continue;
    if (typeof v === "string" && v.trim()) {
      playlistDescriptions[name] = v.trim().slice(0, 300);
    }
  }
  const prefs = {
    likes: stripLocalIds(rawPrefs.likes),
    dislikes: stripLocalIds(rawPrefs.dislikes),
    counts,
    pins: stripLocalIds(rawPrefs.pins).slice(0, 12),
    hidden: stripLocalIds(rawPrefs.hidden),
    avoid: stripLocalIds(rawPrefs.avoid),
    monthlyCounts,
    monthlyMixKey,
    monthlyMixName,
    yearlyMixes,
    dismissedAutoMixes,
    playlistDescriptions,
  };
  const rawPos = Number(body.position);
  const position = Number.isFinite(rawPos) && rawPos >= 0 ? rawPos : 0;
  const queue_source =
    typeof body.queue_source === "string" && body.queue_source.trim()
      ? body.queue_source.trim().slice(0, 120)
      : "Auto-play mix";
  return {
    user_id: userId,
    app_state,
    prefs,
    position,
    queue_source,
    updated_at: new Date().toISOString(),
  };
}

function rememberTrackIds(ids: string[]) {
  const exp = Date.now() + 300_000;
  if (knownTracks.size > 5000) knownTracks.clear();
  for (const id of ids) {
    if (id) knownTracks.set(id, exp);
  }
}

function getAuthClient(url: string, key: string) {
  const cacheKey = url + "|" + key;
  if (!cachedAuthClient || cachedAuthKey !== cacheKey) {
    cachedAuthKey = cacheKey;
    cachedAuthClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cachedAuthClient;
}

async function isOwnerToken(
  auth: ReturnType<typeof createClient>["auth"],
  token?: string,
) {
  if (!token) return false;
  const { data, error } = await auth.getClaims(token);
  if (!error && data?.claims?.sub) {
    return data.claims.sub === env.OWNER_ID;
  }
  const userRes = await auth.getUser(token);
  return userRes.data.user?.id === env.OWNER_ID;
}

async function loadDirectArtMap(
  db: SupabaseClient,
): Promise<Map<string, string>> {
  if (directArtExp > Date.now()) return directArtCache;
  try {
    const next = new Map<string, string>();
    for (let start = 0; ; start += 500) {
      const { data, error } = await db
        .from("tracks")
        .select("id,art")
        .ilike("art", "https://%")
        .order("id")
        .range(start, start + 499);
      if (error || !Array.isArray(data)) return directArtCache;
      for (const row of data) {
        const id = String((row as Record<string, unknown>).id || "");
        const art =
          typeof (row as Record<string, unknown>).art === "string"
            ? String((row as Record<string, unknown>).art).trim()
            : "";
        if (id && /^https:\/\/.+/i.test(art)) next.set(id, art);
      }
      if (data.length < 500) break;
    }
    directArtCache = next;
    directArtExp = Date.now() + directArtTtlMs;
    return directArtCache;
  } catch {
    return directArtCache;
  }
}

function toTrackSummary(
  row: Record<string, unknown>,
  directArtMap?: Map<string, string>,
) {
  const id = String(row.id);
  const direct = directArtMap?.get(id);
  return {
    ...row,
    art: direct || "/api?art=" + encodeURIComponent(id),
  };
}

async function handle(r: Request) {
  const u = new URL(r.url),
    p = u.searchParams,
    post = r.method === "POST";
  const uploading = post && p.has("upload") && p.size === 1;
  if (
    post &&
    (r.headers.get("origin") !== u.origin ||
      !r.headers
        .get("content-type")
        ?.startsWith(
          uploading ? "application/octet-stream" : "application/json",
        ))
  )
    return fail("Forbidden", 403);
  const jar = await cookies();
  if (!env.SUPABASE_URL || !env.OWNER_ID || !env.SUPABASE_PUBLISHABLE_KEY) {
    if (p.has("init")) return Response.json({ signedIn: false, tracks: [] });
    return p.has("session")
      ? Response.json(false)
      : fail("Configure cloud access first", 503);
  }
  const sessionClient = getAuthClient(
      env.SUPABASE_URL,
      env.SUPABASE_PUBLISHABLE_KEY,
    ),
    auth = sessionClient.auth;
  const cookieOpts = {
    httpOnly: true,
    secure: u.protocol === "https:",
    sameSite: "strict" as const,
    path: "/api",
  };
  const b = post && !uploading ? await r.json() : {};
  if (post && p.has("logout")) {
    jar.set("still", "", { ...cookieOpts, maxAge: 0 });
    jar.set("renew", "", { ...cookieOpts, maxAge: 0 });
    return Response.json(true);
  }
  let token = jar.get("still")?.value;
  let ok = false;
  if (post && p.has("login")) {
    const { data } = await auth.signInWithPassword({
      email: b.email,
      password: b.password,
    });
    if (data.user?.id !== env.OWNER_ID || !data.session)
      return fail("Sign in required", 401);
    token = data.session.access_token;
    jar.set("still", token, {
      ...cookieOpts,
      maxAge: data.session.expires_in - 60,
    });
    jar.set("renew", data.session.refresh_token, {
      ...cookieOpts,
      maxAge: 2592000,
    });
    ok = true;
  } else {
    ok = await isOwnerToken(auth, token);
    if (!ok && jar.has("renew")) {
      const refreshVal = jar.get("renew")!.value;
      let pending = refreshLocks.get(refreshVal);
      if (!pending) {
        pending = auth
          .refreshSession({ refresh_token: refreshVal })
          .then(({ data }) => ({
            accessToken: data.session?.access_token,
            refreshToken: data.session?.refresh_token,
            expiresIn: data.session?.expires_in,
            owner: data.user?.id === env.OWNER_ID && !!data.session,
          }))
          .catch(() => ({ owner: false }))
          .finally(() => refreshLocks.delete(refreshVal));
        refreshLocks.set(refreshVal, pending);
      }
      const refreshed = await pending;
      if (
        refreshed.owner &&
        refreshed.accessToken &&
        refreshed.refreshToken &&
        refreshed.expiresIn
      ) {
        token = refreshed.accessToken;
        jar.set("still", token, {
          ...cookieOpts,
          maxAge: refreshed.expiresIn - 60,
        });
        jar.set("renew", refreshed.refreshToken, {
          ...cookieOpts,
          maxAge: 2592000,
        });
        ok = true;
      }
    }
  }
  if (p.has("session") || (post && p.has("login")))
    return Response.json(ok, {
      headers: { "Cache-Control": "private, no-store" },
    });
  const db = ok
    ? createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
        accessToken: async () => token!,
      })
    : null;
  const publicDb =
    db || getAuthClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY);
  const guestPlayed = !ok
    ? await readGuestPlayed(jar.get(GUEST_COOKIE)?.value)
    : [];
  if (p.has("init")) {
    if (!ok || !db) {
      const [tracksRes, directArtMap] = await Promise.all([
        publicDb
          .from("tracks")
          .select(trackSummaryCols)
          .order("created_at", { ascending: false })
          .order("id")
          .range(0, 499),
        loadDirectArtMap(publicDb),
      ]);
      const rows = !tracksRes.error && tracksRes.data ? tracksRes.data : [];
      rememberTrackIds(rows.map((x) => String(x.id)));
      return Response.json(
        {
          signedIn: false,
          tracks: rows.map((row) =>
            toTrackSummary(row as Record<string, unknown>, directArtMap),
          ),
          userState: null,
          guestPlayedIds: guestPlayed,
          guestLimit: GUEST_SONG_LIMIT,
        },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const [tracksRes, stateRes, directArtMap] = await Promise.all([
      db
        .from("tracks")
        .select(trackSummaryCols)
        .order("created_at", { ascending: false })
        .order("id")
        .range(0, 499),
      db
        .from("user_state")
        .select(userStateCols)
        .eq("user_id", env.OWNER_ID)
        .maybeSingle(),
      loadDirectArtMap(db),
    ]);
    if (tracksRes.error) return fail("Library unavailable", 503);
    const rows = tracksRes.data || [];
    rememberTrackIds(rows.map((x) => String(x.id)));
    return Response.json(
      {
        signedIn: true,
        tracks: rows.map((row) =>
          toTrackSummary(row as Record<string, unknown>, directArtMap),
        ),
        userState: stateRes.error ? null : stateRes.data || null,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }
  if (post && p.has("update-art")) {
    const id = typeof b.id === "string" ? b.id.trim() : "";
    const rawArt = typeof b.art === "string" ? b.art.trim() : "";
    if (!id || id.length > 128 || id.startsWith("local:")) {
      return fail("Invalid track id", 400);
    }
    if (!isAllowedArtworkUrl(rawArt)) {
      return fail("Use a valid HTTPS artwork URL from Apple/Deezer/Spotify", 400);
    }
    if (!ok) {
      const ip =
        r.headers.get("cf-connecting-ip") ||
        r.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
        "anon";
      if (!allowRate(artUpdateBuckets, ip, 15, 60_000)) {
        return fail("Too many artwork updates. Please wait a minute.", 429);
      }
    }
    const { data, error } = ok && db
      ? await db
          .from("tracks")
          .update({ art: rawArt, corrected: true })
          .eq("id", id)
          .select("id")
          .maybeSingle()
      : await publicDb.rpc("update_track_art", {
          p_id: id,
          p_art: rawArt,
        });
    if (error) {
      return fail(
        ok ? "Save failed" : "Public artwork updates require setup.",
        ok ? 503 : 503,
      );
    }
    if (!ok && data === false) {
      return fail("Unknown track or invalid artwork", 404);
    }
    if (ok && !data) {
      return fail("Unknown track", 404);
    }
    artCache.delete(id);
    directArtCache.set(id, rawArt);
    return Response.json(true, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  const isPublicRead =
    !post &&
    (p.has("art") ||
      p.has("audio") ||
      (p.has("tracks") && !p.has("requests")));
  if ((!ok || !db) && !isPublicRead) return fail("Sign in under Settings", 401);
  const readDb = db || publicDb;
  if (!post && p.has("avatar")) {
    const { data, error } = await db
      .from("account_photo")
      .select("jpeg_base64")
      .eq("user_id", env.OWNER_ID)
      .maybeSingle();
    if (error || !data)
      return fail("Profile photo unavailable", error ? 503 : 404);
    return new Response(
      new Uint8Array(Buffer.from(data.jpeg_base64, "base64")),
      {
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  }
  if (p.has("state")) {
    if (post) {
      const payload = sanitizeUserStateBody(
        b as Record<string, unknown>,
        env.OWNER_ID,
      );
      const { data, error } = await db
        .from("user_state")
        .upsert(payload, { onConflict: "user_id" })
        .select("updated_at")
        .single();
      if (error) return fail("State sync failed", 503);
      return Response.json(
        { ok: true, updated_at: data?.updated_at || payload.updated_at },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const { data, error } = await db
      .from("user_state")
      .select(userStateCols)
      .eq("user_id", env.OWNER_ID)
      .maybeSingle();
    if (error) return fail("State unavailable", 503);
    return Response.json(
      { userState: data || null },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }
  if (uploading) return upload(r, db);
  if (post && p.has("scan")) {
    const job = runDriveScanOnce(db);
    after(async () => {
      await job.catch(() => console.warn("Drive scan failed"));
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        job,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), 6500);
        }),
      ]);
      if (!result)
        return Response.json(
          { ok: true, scanned: false, processing: true },
          { status: 202 },
        );
      return Response.json({
        ok: true,
        scanned: result.failed === 0 && result.added === result.discovered,
        ...result,
      });
    } catch {
      return fail("Could not sync Google Drive", 502);
    } finally {
      clearTimeout(timer);
    }
  }
  if (post) {
    const title = String(b.title || "").trim();
    const artist = String(b.artist || "").trim();
    const album = b.album ? String(b.album).trim() : null;
    const year = b.year ? String(b.year).trim() : null;
    const genre = b.genre ? String(b.genre).trim() : null;
    const source = b.source ? String(b.source).trim() : null;
    const rawArt = typeof b.art === "string" ? b.art.trim() : "";
    if (
      rawArt &&
      !/^https:\/\/.+/i.test(rawArt) &&
      !/^data:image\/[a-z0-9.+-]+;base64,/i.test(rawArt)
    )
      return fail("Use HTTPS artwork");
    if (!title || !artist) return fail("Artist and title required");
    const editFields: Record<string, unknown> = {
      title,
      artist,
      album,
      year,
      genre,
      corrected: true,
    };
    if (b.clearArt === true) editFields.art = null;
    else if (rawArt) editFields.art = rawArt;
    const { error } = p.has("edit")
      ? await db.from("tracks").update(editFields).eq("id", b.id)
      : await db.from("requests").insert({ title, artist, album, source });
    if (p.has("edit") && !error && b.id) {
      const editId = String(b.id);
      artCache.delete(editId);
      if (b.clearArt === true) directArtCache.delete(editId);
      else if (rawArt) {
        if (/^https:\/\/.+/i.test(rawArt)) directArtCache.set(editId, rawArt);
        else directArtCache.delete(editId);
      }
    }
    return error
      ? fail(error.code === "23505" ? "Already requested" : "Save failed")
      : Response.json(true);
  }
  if (p.has("art")) {
    const id = p.get("art") || "";
    const cached = artCache.get(id);
    let art = "";
    if (cached && cached.exp > Date.now()) {
      art = cached.art;
    } else {
      const { data } = await readDb
        .from("tracks")
        .select("art")
        .eq("id", id)
        .single();
      if (!data) return fail("Unknown track", 404);
      art = typeof data.art === "string" ? data.art.trim() : "";
      if (artCache.size > 1000) artCache.clear();
      artCache.set(id, { art, exp: Date.now() + 600_000 });
    }
    if (!art) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: new URL("/dusk.jpg", u).toString(),
          "Cache-Control": "private, max-age=3600",
        },
      });
    }
    if (/^https:\/\/.+/i.test(art)) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: art,
          "Cache-Control": artCacheControl,
        },
      });
    }
    const m = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(
      art,
    );
    if (m) {
      return new Response(Buffer.from(m[2], "base64"), {
        headers: {
          "Content-Type": m[1],
          "Cache-Control": artCacheControl,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    return new Response(null, {
      status: 302,
      headers: {
        Location: new URL("/dusk.jpg", u).toString(),
        "Cache-Control": "private, max-age=3600",
      },
    });
  }
  if (p.has("audio")) {
    const id = p.get("audio")!;
    const expires = knownTracks.get(id) || 0;
    if (expires <= Date.now()) {
      const { data } = await readDb
        .from("tracks")
        .select("id")
        .eq("id", id)
        .single();
      if (!data) return fail("Unknown track", 404);
      knownTracks.set(id, Date.now() + 300_000);
    }
    let nextGuestCookie: string | null = null;
    if (!ok) {
      if (!guestPlayed.includes(id)) {
        if (guestPlayed.length >= GUEST_SONG_LIMIT) {
          return fail(
            "Free preview limit reached (2 songs). Sign in to keep listening.",
            402,
          );
        }
        nextGuestCookie = await signGuestPlayed([...guestPlayed, id]);
      }
    }
    const audioRes = await drive.read(id, r.headers.get("range"), (task) => {
      after(async () => {
        await task;
      });
    });
    if (nextGuestCookie) {
      const h = new Headers(audioRes.headers);
      const attrs = [
        `${GUEST_COOKIE}=${nextGuestCookie}`,
        "Path=/api",
        "HttpOnly",
        "SameSite=Lax",
        "Max-Age=2592000",
      ];
      if (u.protocol === "https:") attrs.push("Secure");
      h.append("Set-Cookie", attrs.join("; "));
      return new Response(audioRes.body, {
        status: audioRes.status,
        statusText: audioRes.statusText,
        headers: h,
      });
    }
    return audioRes;
  }
  if (p.has("search")) {
    const query = (p.get("search") || "").trim().slice(0, 160);
    if (query.length < 2) return Response.json([]);
    const contact = env.CONTACT_EMAIL?.trim();
    if (!contact)
      return fail(
        "MusicBrainz search requires CONTACT_EMAIL to be configured on the server.",
        503,
      );
    if (Date.now() - last < 1100) return fail("Please retry shortly", 429);
    last = Date.now();
    const res = await fetch(
      "https://musicbrainz.org/ws/2/recording/?fmt=json&limit=12&query=" +
        encodeURIComponent(query),
      {
        headers: { "User-Agent": "STILL/1.0 (" + contact + ")" },
        next: { revalidate: 86400 },
      },
    );
    if (!res.ok) return fail("Catalogue unavailable", 503);
    const body = await res.json();
    return Response.json(
      (body.recordings || []).map((x: any) => ({
        title: x.title,
        id: x.id,
        source: "musicbrainz:" + x.id,
        artist: x["artist-credit"]?.[0]?.name || "Unknown",
        album: x.releases?.[0]?.title,
        art: x.releases?.length
          ? "https://coverartarchive.org/release/" +
            x.releases[0].id +
            "/front-250"
          : undefined,
      })),
    );
  }
  if (p.has("inventory")) {
    const ids: string[] = [];
    for (let start = 0; ; start += 500) {
      const { data, error } = await db
        .from("tracks")
        .select("id,created_at")
        .order("created_at", { ascending: false })
        .order("id")
        .range(start, start + 499);
      if (error) return fail("Library unavailable", 503);
      ids.push(...data.map((x) => x.id));
      if (data.length < 500) break;
    }
    rememberTrackIds(ids);
    return Response.json(ids, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  const rawOffset = Number(p.get("tracks"));
  const offset =
    Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;
  const rawLimit = Number(p.get("limit"));
  const pageSize =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(500, Math.floor(rawLimit))
      : 50;
  if (p.has("requests")) {
    const { data, error } = await db
      .from("requests")
      .select("*")
      .order("created_at", { ascending: false })
      .order("id")
      .range(offset, offset + pageSize - 1);
    return error
      ? fail("Library unavailable", 503)
      : Response.json(data, {
          headers: { "Cache-Control": "private, no-store" },
        });
  }
  const [{ data, error }, directArtMap] = await Promise.all([
    readDb
      .from("tracks")
      .select(trackSummaryCols)
      .order("created_at", { ascending: false })
      .order("id")
      .range(offset, offset + pageSize - 1),
    loadDirectArtMap(readDb),
  ]);
  if (error) return fail("Library unavailable", 503);
  const rows = data || [];
  rememberTrackIds(rows.map((x) => String(x.id)));
  return Response.json(
    rows.map((row) =>
      toTrackSummary(row as Record<string, unknown>, directArtMap),
    ),
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
export async function GET(r: Request) {
  try {
    return await handle(r);
  } catch {
    return fail("Service unavailable", 503);
  }
}
export const POST = GET;
