import crypto from "crypto";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function makeTrackId(artist: string, title: string): string {
  return crypto
    .createHash("sha256")
    .update(`${artist.toLowerCase().trim()}|${title.toLowerCase().trim()}`)
    .digest("hex")
    .slice(0, 22);
}

function decodeHtml(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

type SearchResultItem = {
  trackId: string;
  title: string;
  artist: string;
  album: string;
  art: string;
  durationMs: number;
};

async function searchItunes(
  q: string,
  country?: string,
): Promise<{ ok: boolean; items: SearchResultItem[] }> {
  const countryParam = country ? `&country=${encodeURIComponent(country)}` : "";
  const res = await fetch(
    `https://itunes.apple.com/search?term=${encodeURIComponent(q)}${countryParam}&media=music&entity=song&limit=15`,
    {
      cache: "no-store",
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "application/json, text/javascript, */*;q=0.8",
      },
      signal: AbortSignal.timeout(7000),
    },
  );
  if (!res.ok) return { ok: false, items: [] };
  const data = (await res.json()) as { results?: any[] };
  const items = (data.results || []).map((t: any) => {
    const title = String(t.trackName || "Unknown").trim();
    const artist = String(t.artistName || "Unknown").trim();
    const rawArt = String(t.artworkUrl100 || "");
    const art = rawArt ? rawArt.replace("100x100bb", "1000x1000bb") : "";
    return {
      trackId: makeTrackId(artist, title),
      title,
      artist,
      album: String(t.collectionName || ""),
      art,
      durationMs: Number(t.trackTimeMillis || 0),
    };
  });
  return { ok: true, items };
}

async function searchJioSaavnAutocomplete(
  q: string,
): Promise<{ ok: boolean; items: SearchResultItem[] }> {
  const res = await fetch(
    `https://www.jiosaavn.com/api.php?__call=autocomplete.get&_format=json&_marker=0&ctx=web6dot0&query=${encodeURIComponent(q)}`,
    {
      cache: "no-store",
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "application/json, text/plain, */*",
      },
      signal: AbortSignal.timeout(7000),
    },
  );
  if (!res.ok) return { ok: false, items: [] };
  const data = (await res.json()) as { songs?: { data?: any[] } };
  const items = (data.songs?.data || []).map((t: any) => {
    const title = decodeHtml(String(t.title || "Unknown"));
    const primary = decodeHtml(String(t.more_info?.primary_artists || ""));
    const descArtist = decodeHtml(String(t.description || "")).split(" · ")[0];
    const artist = primary || descArtist.trim() || "Unknown";
    const rawImg = String(t.image || "");
    const art = rawImg
      ? rawImg.replace(/-\d+x\d+\.(jpg|jpeg|png|webp)$/i, "-500x500.$1")
      : "";
    return {
      trackId: makeTrackId(artist, title),
      title,
      artist,
      album: decodeHtml(String(t.album || "")),
      art,
      durationMs: 0,
    };
  });
  return { ok: true, items };
}

async function searchJioSaavn(
  q: string,
): Promise<{ ok: boolean; items: SearchResultItem[] }> {
  const [autoRes, listRes] = await Promise.all([
    searchJioSaavnAutocomplete(q).catch(() => ({
      ok: false,
      items: [] as SearchResultItem[],
    })),
    fetch(
      `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&api_version=4&ctx=web6dot0&q=${encodeURIComponent(q)}&p=1&n=15`,
      {
        cache: "no-store",
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "application/json, text/plain, */*",
        },
        signal: AbortSignal.timeout(7000),
      },
    )
      .then(async (res) => {
        if (!res.ok) return { ok: false, items: [] as SearchResultItem[] };
        const data = (await res.json()) as { results?: any[] };
        const items = (data.results || []).map((t: any) => {
          const title = decodeHtml(String(t.title || "Unknown"));
          const primaryArtists = Array.isArray(
            t.more_info?.artistMap?.primary_artists,
          )
            ? t.more_info.artistMap.primary_artists
                .map((a: any) => decodeHtml(String(a?.name || "")))
                .filter(Boolean)
            : [];
          const subtitleArtist = decodeHtml(String(t.subtitle || "")).split(
            " - ",
          )[0];
          const artist =
            primaryArtists.join(", ") || subtitleArtist.trim() || "Unknown";
          const rawImg = String(t.image || "");
          const art = rawImg
            ? rawImg.replace(/-\d+x\d+\.(jpg|jpeg|png|webp)$/i, "-500x500.$1")
            : "";
          return {
            trackId: makeTrackId(artist, title),
            title,
            artist,
            album: decodeHtml(String(t.more_info?.album || "")),
            art,
            durationMs: Number(t.more_info?.duration || 0) * 1000,
          };
        });
        return { ok: true, items };
      })
      .catch(() => ({ ok: false, items: [] as SearchResultItem[] })),
  ]);
  return {
    ok: autoRes.ok || listRes.ok,
    items: [...autoRes.items, ...listRes.items],
  };
}

async function searchDeezer(
  q: string,
): Promise<{ ok: boolean; items: SearchResultItem[] }> {
  const res = await fetch(
    `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=15`,
    {
      cache: "no-store",
      headers: { "User-Agent": BROWSER_UA, Accept: "application/json" },
      signal: AbortSignal.timeout(7000),
    },
  );
  if (!res.ok) return { ok: false, items: [] };
  const data = (await res.json()) as { data?: any[] };
  const items = (data.data || []).map((t: any) => {
    const title = String(t.title || "Unknown").trim();
    const artist = String(t.artist?.name || "Unknown").trim();
    return {
      trackId: makeTrackId(artist, title),
      title,
      artist,
      album: String(t.album?.title || ""),
      art:
        t.album?.cover_xl ||
        t.album?.cover_big ||
        t.album?.cover_medium ||
        t.album?.cover ||
        "",
      durationMs: (Number(t.duration) || 0) * 1000,
    };
  });
  return { ok: true, items };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") || "").trim().slice(0, 160);
  const source = (searchParams.get("source") || "").trim().toLowerCase();
  if (q.length < 2) return Response.json([]);

  try {
    let anyUpstreamOk = false;
    let items: SearchResultItem[] = [];

    if (source === "jiosaavn") {
      const saavnRes = await searchJioSaavn(q).catch(() => ({
        ok: false,
        items: [] as SearchResultItem[],
      }));
      if (saavnRes.ok) anyUpstreamOk = true;
      items = saavnRes.items;
    } else {
      const inRes = await searchItunes(q, "IN").catch(() => ({
        ok: false,
        items: [] as SearchResultItem[],
      }));
      if (inRes.ok) anyUpstreamOk = true;
      items = inRes.items;

      if (items.length === 0) {
        const saavnRes = await searchJioSaavn(q).catch(() => ({
          ok: false,
          items: [] as SearchResultItem[],
        }));
        if (saavnRes.ok) anyUpstreamOk = true;
        items = saavnRes.items;
      }

      if (items.length === 0) {
        const globalRes = await searchItunes(q).catch(() => ({
          ok: false,
          items: [] as SearchResultItem[],
        }));
        if (globalRes.ok) anyUpstreamOk = true;
        items = globalRes.items;
      }

      if (items.length === 0) {
        const deezerRes = await searchDeezer(q).catch(() => ({
          ok: false,
          items: [] as SearchResultItem[],
        }));
        if (deezerRes.ok) anyUpstreamOk = true;
        items = deezerRes.items;
      }
    }

    if (items.length === 0 && !anyUpstreamOk) {
      return Response.json(
        { error: "Search service temporarily unavailable. Please retry." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }

    const seen = new Set<string>();
    items = items.filter((item) => {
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
    return Response.json(
      { error: "Search unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}