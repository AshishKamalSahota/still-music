import { upload } from "../upload";
import { runDriveScanOnce } from "../workerBridge";
import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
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
const trackSummaryCols =
  "id,title,artist,album,year,genre,duration,created_at" as const;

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

function toTrackSummary(row: Record<string, unknown>) {
  return {
    ...row,
    art: "/api?art=" + encodeURIComponent(String(row.id)),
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
  if (p.has("session") || (post && p.has("login"))) return Response.json(ok);
  const db = ok
    ? createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
        accessToken: async () => token!,
      })
    : null;
  if (p.has("init")) {
    if (!ok || !db) {
      return Response.json(
        { signedIn: false, tracks: [] },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const { data, error } = await db
      .from("tracks")
      .select(trackSummaryCols)
      .order("created_at", { ascending: false })
      .order("id")
      .range(0, 499);
    if (error) return fail("Library unavailable", 503);
    const rows = data || [];
    rememberTrackIds(rows.map((x) => String(x.id)));
    return Response.json(
      {
        signedIn: true,
        tracks: rows.map((row) =>
          toTrackSummary(row as Record<string, unknown>),
        ),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }
  if (!ok || !db) return fail("Sign in under Settings", 401);
  if (uploading) return upload(r);
  if (post && p.has("scan")) {
    const scanned = await runDriveScanOnce();
    return Response.json({ ok: true, scanned });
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
    return error
      ? fail(error.code === "23505" ? "Already requested" : "Save failed")
      : Response.json(true);
  }
  if (p.has("art")) {
    const id = p.get("art") || "";
    const { data } = await db.from("tracks").select("art").eq("id", id).single();
    if (!data) return fail("Unknown track", 404);
    const art = typeof data.art === "string" ? data.art.trim() : "";
    if (!art) return Response.redirect(new URL("/dusk.jpg", u), 302);
    if (/^https:\/\/.+/i.test(art)) return Response.redirect(art, 302);
    const m = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(
      art,
    );
    if (m) {
      return new Response(Buffer.from(m[2], "base64"), {
        headers: {
          "Content-Type": m[1],
          "Cache-Control":
            "private, max-age=86400, stale-while-revalidate=604800",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    return Response.redirect(new URL("/dusk.jpg", u), 302);
  }
  if (p.has("audio")) {
    const id = p.get("audio")!;
    const expires = knownTracks.get(id) || 0;
    if (expires <= Date.now()) {
      const { data } = await db
        .from("tracks")
        .select("id")
        .eq("id", id)
        .single();
      if (!data) return fail("Unknown track", 404);
      knownTracks.set(id, Date.now() + 300_000);
    }
    return drive.read(id, r.headers.get("range"));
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
      : Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
  }
  const { data, error } = await db
    .from("tracks")
    .select(trackSummaryCols)
    .order("created_at", { ascending: false })
    .order("id")
    .range(offset, offset + pageSize - 1);
  if (error) return fail("Library unavailable", 503);
  const rows = data || [];
  rememberTrackIds(rows.map((x) => String(x.id)));
  return Response.json(
    rows.map((row) => toTrackSummary(row as Record<string, unknown>)),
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
