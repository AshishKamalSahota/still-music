interface StorageAdapter {
  read(id: string, range: string | null): Promise<Response>;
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
    async read(id, range) {
      if (process.env.DRIVE_PLAYBACK !== "true")
        return new Response("Playback disabled", { status: 403 });
      if (range && !/^bytes=\d*-\d*$/.test(range))
        return new Response(null, { status: 416 });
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
      // Stream straight through without buffering up to 96 MB in Worker memory.
      return new Response(r.body, { status: r.status, headers });
    },
  };
}
export const drive = adapter(() => oauth.getAccessToken());
