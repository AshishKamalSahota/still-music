import crypto from "crypto";

function makeTrackId(artist: string, title: string): string {
  return crypto
    .createHash("sha256")
    .update(`${artist.toLowerCase().trim()}|${title.toLowerCase().trim()}`)
    .digest("hex")
    .slice(0, 22);
}

async function searchDeezer(q: string) {
  const res = await fetch(
    `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=15`,
    { cache: "no-store" }
  );
  if (!res.ok) return [];
  const data = await res.json();
  return (data.data || []).map((t: any) => {
    const title = t.title || "Unknown";
    const artist = t.artist?.name || "Unknown";
    return {
      trackId: makeTrackId(artist, title),
      title,
      artist,
      album: t.album?.title || "",
      art:
        t.album?.cover_xl ||
        t.album?.cover_big ||
        t.album?.cover_medium ||
        t.album?.cover ||
        "",
      durationMs: (t.duration || 0) * 1000,
    };
  });
}

async function searchItunes(q: string, country?: string) {
  const countryParam = country ? `&country=${encodeURIComponent(country)}` : "";
  const res = await fetch(
    `https://itunes.apple.com/search?term=${encodeURIComponent(q)}${countryParam}&media=music&entity=song&limit=15`,
    { cache: "no-store" }
  );
  if (!res.ok) return [];
  const data = await res.json();
  return (data.results || []).map((t: any) => {
    const title = t.trackName || "Unknown";
    const artist = t.artistName || "Unknown";
    const rawArt = String(t.artworkUrl100 || "");
    const art = rawArt ? rawArt.replace("100x100bb", "1000x1000bb") : "";
    return {
      trackId: makeTrackId(artist, title),
      title,
      artist,
      album: t.collectionName || "",
      art,
      durationMs: Number(t.trackTimeMillis || 0),
    };
  });
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") || "").trim().slice(0, 160);
  if (q.length < 2) return Response.json([]);

  try {
    let items = await searchItunes(q, "IN").catch(() => []);
    if (items.length === 0) {
      items = await searchItunes(q).catch(() => []);
    }
    if (items.length === 0) {
      items = await searchDeezer(q).catch(() => []);
    }
    const seen = new Set<string>();
    items = items.filter((item: { trackId: string }) => {
      if (!item.trackId || seen.has(item.trackId)) return false;
      seen.add(item.trackId);
      return true;
    });

    return Response.json(items, {
      headers: {
        "Cache-Control":
          items.length > 0
            ? "public, max-age=60, s-maxage=300, stale-while-revalidate=600"
            : "no-store",
      },
    });
  } catch {
    return Response.json({ error: "Search unavailable" }, { status: 503 });
  }
}