/**
 * Fuzzy + Hinglish phonetic search matcher for personal music libraries.
 * Handles variable Romanized Hindi/Punjabi spellings, doubled vowels/consonants,
 * missing/extra silent letters, swapped characters, and common typing mistakes.
 */

export type SearchableTrack = {
  id: string;
  title: string;
  artist: string;
  album?: string;
  genre?: string;
};

/** Normalizes text into clean lowercase space-separated alphanumeric tokens. */
export function cleanSearchText(raw: string): string {
  return (raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Normalizes Romanized Hinglish/English spelling variations while preserving
 * readable syllable structure (e.g. "chittiyaan kalaiyaan" -> "chitiyan kalaiyan").
 */
export function hinglishNormalize(raw: string): string {
  const clean = cleanSearchText(raw);
  if (!clean) return "";
  return clean
    .split(" ")
    .map(normalizeHinglishWord)
    .filter(Boolean)
    .join(" ");
}

function normalizeHinglishWord(word: string): string {
  let w = word;
  // Normalize common vowel pairs and silent/aspirated variants first
  w = w
    .replace(/ee+/g, "i")
    .replace(/oo+/g, "u")
    .replace(/uu+/g, "u")
    .replace(/ii+/g, "i")
    .replace(/aa+/g, "a")
    .replace(/ph/g, "f")
    .replace(/zh/g, "j")
    .replace(/z/g, "j")
    .replace(/q/g, "k")
    .replace(/c(?=[eiy])/g, "s")
    .replace(/c(?!h)/g, "k")
    .replace(/w/g, "v")
    .replace(/x/g, "ks")
    .replace(/sh/g, "s")
    .replace(/chh+/g, "ch")
    .replace(/gh/g, "g")
    .replace(/kh/g, "k")
    .replace(/bh/g, "b")
    .replace(/dh/g, "d")
    .replace(/th/g, "t")
    .replace(/jh/g, "j");

  // Unify common Hinglish diphthongs and trailing nasal spellings
  w = w
    .replace(/(ey|ei|ay|ae)/g, "e")
    .replace(/(iy|ya)(?=$|[aeioun])/g, "ia")
    .replace(/iyan$/g, "ia")
    .replace(/iya$/g, "ia")
    .replace(/on$/g, "o")
    .replace(/([a-z0-9])\1+/g, "$1");

  return w;
}

/**
 * Extracts a vowel-tolerant Hinglish consonant skeleton so queries with arbitrary
 * short vowel spellings ("emosanal" vs "emotional", "chittiya" vs "chitiya") align.
 */
export function hinglishSkeleton(word: string): string {
  let w = cleanSearchText(word).replace(/\s+/g, "");
  if (!w) return "";
  // Normalize English "-ti-"/"-ss-" sh-sounds ("emotional" -> "emosanal")
  w = w
    .replace(/ti(?=[aeiou])/g, "s")
    .replace(/ss+/g, "s");
  w = normalizeHinglishWord(w);
  if (w.length <= 2) return w;
  const first = w[0];
  const rest = w.slice(1).replace(/[aeiou]+/g, "");
  return (first + rest).replace(/([a-z0-9])\1+/g, "$1");
}

/** Bounded Optimal String Alignment (Damerau-Levenshtein) distance with early exit. */
export function editDistance(a: string, b: string, maxDist: number): number {
  const m = a.length;
  const n = b.length;
  if (a === b) return 0;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  if (m === 0) return n <= maxDist ? n : maxDist + 1;
  if (n === 0) return m <= maxDist ? m : maxDist + 1;

  let prevPrev = new Array<number>(n + 1).fill(0);
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a[i - 1];
    for (let j = 1; j <= n; j++) {
      const cb = b[j - 1];
      const cost = ca === cb ? 0 : 1;
      let val = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost,
      );
      if (i > 1 && j > 1 && ca === b[j - 2] && a[i - 2] === cb) {
        val = Math.min(val, prevPrev[j - 2] + 1);
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    [prevPrev, prev, curr] = [prev, curr, prevPrev];
  }
  return prev[n];
}

function allowedEdits(len: number): number {
  if (len <= 2) return 0;
  if (len <= 5) return 1;
  if (len <= 8) return 2;
  return Math.min(3, Math.floor(len * 0.28));
}

function scoreTokenAgainstWords(
  qClean: string,
  qNorm: string,
  qSkel: string,
  tCleanWords: string[],
  tNormWords: string[],
  tSkelWords: string[],
  fieldWeight: number,
): number {
  let best = 0;

  for (let i = 0; i < tCleanWords.length; i++) {
    const tc = tCleanWords[i];
    const tn = tNormWords[i];
    const ts = tSkelWords[i];

    if (tc === qClean) {
      best = Math.max(best, 100 * fieldWeight);
      continue;
    }
    if (tc.startsWith(qClean)) {
      best = Math.max(best, 88 * fieldWeight);
    } else if (qClean.length >= 3 && tc.includes(qClean)) {
      best = Math.max(best, 76 * fieldWeight);
    }

    if (tn === qNorm) {
      best = Math.max(best, 92 * fieldWeight);
    } else if (qNorm.length >= 2 && tn.startsWith(qNorm)) {
      best = Math.max(best, 80 * fieldWeight);
    } else if (qNorm.length >= 3 && tn.includes(qNorm)) {
      best = Math.max(best, 70 * fieldWeight);
    }

    if (qClean.length >= 3) {
      if (ts && qSkel && ts === qSkel) {
        best = Math.max(best, 78 * fieldWeight);
      } else if (ts && qSkel.length >= 3 && ts.startsWith(qSkel)) {
        best = Math.max(best, 66 * fieldWeight);
      }

      // Typo check on clean words & Hinglish-normalized words
      const maxClean = allowedEdits(Math.max(qClean.length, tc.length));
      if (maxClean > 0) {
        const dClean = editDistance(qClean, tc, maxClean);
        if (dClean <= maxClean) {
          best = Math.max(best, (68 - dClean * 14) * fieldWeight);
        }
        // Prefix typo match for partial typed words (e.g. "chitiya" vs "chittiyaan")
        if (tc.length > qClean.length + 1 && qClean.length >= 4) {
          const prefLen = Math.min(tc.length, qClean.length + 1);
          const dPref = editDistance(qClean, tc.slice(0, prefLen), 1);
          if (dPref <= 1) {
            best = Math.max(best, 62 * fieldWeight);
          }
        }
      }

      const maxNorm = allowedEdits(Math.max(qNorm.length, tn.length));
      if (maxNorm > 0) {
        const dNorm = editDistance(qNorm, tn, maxNorm);
        if (dNorm <= maxNorm) {
          best = Math.max(best, (65 - dNorm * 13) * fieldWeight);
        }
      }

      const maxSkel = qSkel.length >= 6 && ts.length >= 6 ? 2 : 1;
      if (qSkel.length >= 4 && ts.length >= 4 && qSkel[0] === ts[0]) {
        const dSkel = editDistance(qSkel, ts, maxSkel);
        if (dSkel <= maxSkel) {
          best = Math.max(best, (56 - dSkel * 12) * fieldWeight);
        }
      }
    }
  }

  return best;
}

/**
 * Searches tracks using exact, Hinglish-phonetic, consonant-skeleton, and
 * Damerau-Levenshtein fuzzy matching, ordered by descending relevance.
 */
export function searchLibrary<T extends SearchableTrack>(
  tracks: T[],
  rawQuery: string,
): T[] {
  const qLower = rawQuery.trim().toLowerCase();
  const qClean = cleanSearchText(rawQuery);
  if (!qLower && !qClean) return [];

  const qNorm = hinglishNormalize(rawQuery);
  const qJoinedClean = qClean.replace(/\s+/g, "");
  const qJoinedNorm = qNorm.replace(/\s+/g, "");
  const qJoinedSkel = hinglishSkeleton(qJoinedClean);

  const qTokens = (qClean ? qClean.split(" ") : []).filter(Boolean);
  const qTokenData = qTokens.map((tok) => ({
    clean: tok,
    norm: normalizeHinglishWord(tok),
    skel: hinglishSkeleton(tok),
  }));

  const scored: { track: T; score: number; index: number }[] = [];

  for (let idx = 0; idx < tracks.length; idx++) {
    const track = tracks[idx];
    const fields: { text: string; weight: number }[] = [
      { text: track.title || "", weight: 1.35 },
      { text: track.artist || "", weight: 1.0 },
      { text: track.album || "", weight: 0.9 },
      { text: track.genre || "", weight: 0.85 },
    ];

    let score = 0;

    // 1. Direct full-string and Hinglish-normalized phrase matching
    for (const f of fields) {
      if (!f.text) continue;
      const fLower = f.text.toLowerCase();
      if (qLower && fLower.includes(qLower)) {
        const startsBonus = fLower.startsWith(qLower) ? 120 : 0;
        score = Math.max(score, (950 + startsBonus) * f.weight);
        continue;
      }
      const fClean = cleanSearchText(f.text);
      if (qClean && fClean.includes(qClean)) {
        const startsBonus = fClean.startsWith(qClean) ? 90 : 0;
        score = Math.max(score, (820 + startsBonus) * f.weight);
        continue;
      }
      const fNorm = hinglishNormalize(f.text);
      if (qNorm.length >= 2 && fNorm.includes(qNorm)) {
        const startsBonus = fNorm.startsWith(qNorm) ? 70 : 0;
        score = Math.max(score, (740 + startsBonus) * f.weight);
        continue;
      }
      const fJoinedClean = fClean.replace(/\s+/g, "");
      const fJoinedNorm = fNorm.replace(/\s+/g, "");
      if (qJoinedClean.length >= 3 && fJoinedClean.includes(qJoinedClean)) {
        score = Math.max(score, 680 * f.weight);
      } else if (qJoinedNorm.length >= 3 && fJoinedNorm.includes(qJoinedNorm)) {
        score = Math.max(score, 640 * f.weight);
      }
    }

    // 2. Per-token fuzzy + Hinglish + skeleton match across combined track metadata
    if (qTokenData.length > 0) {
      const preparedFields = fields
        .filter((f) => f.text)
        .map((f) => {
          const clean = cleanSearchText(f.text);
          const cleanWords = clean ? clean.split(" ") : [];
          return {
            weight: f.weight,
            cleanWords,
            normWords: cleanWords.map(normalizeHinglishWord),
            skelWords: cleanWords.map(hinglishSkeleton),
          };
        });

      let matchedCount = 0;
      let tokenScoreSum = 0;
      let minTokenScore = Infinity;

      for (const qt of qTokenData) {
        let tokenBest = 0;
        for (const pf of preparedFields) {
          tokenBest = Math.max(
            tokenBest,
            scoreTokenAgainstWords(
              qt.clean,
              qt.norm,
              qt.skel,
              pf.cleanWords,
              pf.normWords,
              pf.skelWords,
              pf.weight,
            ),
          );
        }
        if (tokenBest > 0) {
          matchedCount++;
          tokenScoreSum += tokenBest;
          if (tokenBest < minTokenScore) minTokenScore = tokenBest;
        }
      }

      if (matchedCount === qTokenData.length) {
        const avg = tokenScoreSum / qTokenData.length;
        // Preserve multi-token phrases tightly matching title cleanly
        score = Math.max(score, 420 + avg * 2.5 + minTokenScore * 0.5);
      } else if (
        qTokenData.length >= 3 &&
        matchedCount >= qTokenData.length - 1
      ) {
        // Allow 1 noisy/filler token in longer queries ("the chittiya kalaiya song")
        score = Math.max(score, 260 + (tokenScoreSum / qTokenData.length) * 1.8);
      }
    }

    // 3. Space-joined phrase / typo rescue (e.g. "paniwala", "tu miljaaye", "chityan klyan")
    if (score === 0 && qJoinedClean.length >= 5) {
      for (const f of fields.slice(0, 2)) {
        if (!f.text) continue;
        const fJoined = cleanSearchText(f.text).replace(/\s+/g, "");
        const fJoinedNorm = hinglishNormalize(f.text).replace(/\s+/g, "");
        const fJoinedSkel = hinglishSkeleton(f.text);

        const maxFull = Math.min(3, Math.floor(qJoinedNorm.length * 0.28));
        if (maxFull > 0 && Math.abs(qJoinedNorm.length - fJoinedNorm.length) <= maxFull) {
          const d = editDistance(qJoinedNorm, fJoinedNorm, maxFull);
          if (d <= maxFull) {
            score = Math.max(score, (360 - d * 35) * f.weight);
          }
        }
        if (
          qJoinedSkel.length >= 4 &&
          fJoinedSkel.length >= 4 &&
          Math.abs(qJoinedSkel.length - fJoinedSkel.length) <= 2
        ) {
          const ds = editDistance(qJoinedSkel, fJoinedSkel, 2);
          if (ds <= 2) {
            score = Math.max(score, (310 - ds * 40) * f.weight);
          }
        } else if (
          qJoinedClean.length >= 5 &&
          Math.abs(qJoinedClean.length - fJoined.length) <= 2
        ) {
          const df = editDistance(qJoinedClean, fJoined, 2);
          if (df <= 2) {
            score = Math.max(score, (320 - df * 35) * f.weight);
          }
        }
      }
    }

    if (score > 0) {
      scored.push({ track, score, index: idx });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.track);
}
