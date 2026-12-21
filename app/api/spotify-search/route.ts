let tokenCache: { token: string; expiresAt: number } | null = null;

async function getSpotifyToken(clientId: string, clientSecret: string) {
  if (tokenCache && Date.now() < tokenCache.expiresAt - 60_000) {
    return tokenCache.token;
  }
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Spotify token failed");
  const data = await res.json();
  tokenCache = {
    token: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
  return data.access_token;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") || "").trim().slice(0, 160);
  if (q.length < 2) return Response.json([]);

  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return Response.json({ error: "Spotify not configured" }, { status: 503 });
  }

  try {
    const token = await getSpotifyToken(clientId, clientSecret);
    const res = await fetch(
      `https://api.spotify.com/v1/search?type=track&limit=12&q=${encodeURIComponent(q)}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      },
    );
    if (!res.ok) throw new Error("Spotify search failed");
    const data = await res.json();

    const items = (data.tracks?.items || []).map((t: any) => ({
      trackId: t.id,
      title: t.name,
      artist: (t.artists || []).map((a: any) => a.name).join(", "),
      album: t.album?.name || "",
      art: t.album?.images?.[0]?.url || t.album?.images?.[1]?.url || "",
      durationMs: t.duration_ms || 0,
    }));

    return Response.json(items, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "Spotify search unavailable" }, { status: 503 });
  }
}
