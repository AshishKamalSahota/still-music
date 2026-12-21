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

// STILL Android 0.11 scoring. Capture passive signals only at page load.
// Pins and exclusions remain live because they explicitly edit the dial.
export function dialScores({ counts, likes }: DialSignals) {
  const scores = new Map(Object.entries(counts).map(([id, n]) => [id, 3 * n]));
  for (const id of new Set(likes)) scores.set(id, (scores.get(id) ?? 0) + 2);
  return scores;
}

export function rankSpeedDial<T extends { id: string }>(
  tracks: readonly T[],
  scores: ReadonlyMap<string, number>,
  controls: DialControls,
) {
  const pins = new Set(controls.pins);
  const excluded = new Set([...controls.dislikes, ...controls.avoid, ...controls.hidden]);
  const score = (id: string) => (scores.get(id) ?? 0) + (pins.has(id) ? 100000 : 0);
  return tracks
    .filter((song) => !excluded.has(song.id))
    .sort((a, b) => score(b.id) - score(a.id))
    .slice(0, 6);
}
