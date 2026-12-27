type DialSignals = {
  counts: Record<string, number>;
  likes: string[];
};

type DialControls = {
  pins: string[];
  dislikes: string[];
  avoid: string[];
  hidden: string[];
};

function seededHash(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

function primaryArtist(artist?: string): string {
  return (artist || "")
    .toLowerCase()
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b/i)[0]
    .trim();
}

// Capture passive signals only at page load so Speed Dial stays stable during a session.
// Logarithmic scoring + session rotation prevents the same top-played songs from freezing forever.
export function dialScores({ counts, likes }: DialSignals) {
  const scores = new Map<string, number>();
  for (const [id, n] of Object.entries(counts)) {
    if (n > 0) scores.set(id, Math.log1p(n) * 2.2);
  }
  for (const id of new Set(likes)) {
    scores.set(id, (scores.get(id) ?? 0) + 2.4);
  }
  return scores;
}

export function rankSpeedDial<T extends { id: string; artist?: string }>(
  tracks: readonly T[],
  scores: ReadonlyMap<string, number>,
  controls: DialControls,
  options: { sessionSeed?: number; limit?: number } = {},
) {
  const limit = options.limit ?? 27;
  const seed = options.sessionSeed ?? 0;
  const uniquePins = Array.from(new Set(controls.pins));
  const pinOrder = new Map(uniquePins.map((id, idx) => [id, idx]));
  const pins = new Set(uniquePins);
  const excluded = new Set([
    ...controls.dislikes,
    ...controls.avoid,
    ...controls.hidden,
  ]);
  const ranked = tracks
    .filter((song) => !excluded.has(song.id))
    .map((song) => {
      const base = scores.get(song.id) ?? 0;
      const rotation = seed ? seededHash(`${seed}:dial:${song.id}`) * 2.6 : 0;
      const pinIdx = pinOrder.get(song.id);
      const pinBoost =
        pinIdx !== undefined ? 100000 + (uniquePins.length - pinIdx) * 100 : 0;
      return { song, score: pinBoost + base + rotation };
    })
    .sort((a, b) => b.score - a.score);

  // Artist diversity pass: avoid packing the same artist repeatedly at the top.
  const picked: T[] = [];
  const artistCounts = new Map<string, number>();
  const deferred: typeof ranked = [];

  for (const item of ranked) {
    if (picked.length >= limit) break;
    const artist = primaryArtist(item.song.artist);
    const maxForArtist = picked.length < 9 ? 2 : 3;
    if (
      !pins.has(item.song.id) &&
      artist &&
      (artistCounts.get(artist) ?? 0) >= maxForArtist
    ) {
      deferred.push(item);
      continue;
    }
    picked.push(item.song);
    if (artist) artistCounts.set(artist, (artistCounts.get(artist) ?? 0) + 1);
  }

  for (const item of deferred) {
    if (picked.length >= limit) break;
    picked.push(item.song);
  }

  return picked;
}
