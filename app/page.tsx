"use client";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  type CSSProperties,
  type ReactNode,
} from "react";
import { get, set, del, keys } from "idb-keyval";
import { searchLibrary } from "./search";
import { dialScores, rankSpeedDial } from "./speedDial";
import {
  House,
  Search,
  Library,
  ListMusic,
  History,
  Inbox,
  Settings,
  Plus,
  Play,
  Pause,
  SkipForward,
  SkipBack,
  Repeat,
  Repeat1,
  Shuffle,
  Volume2,
  VolumeX,
  ListStart,
  ListEnd,
  Music2,
  X,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  Pencil,
  Trash2,
  Check,
  Loader2,
  FolderOpen,
  Menu,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  RefreshCw,
  ThumbsUp,
  ThumbsDown,
  MoreVertical,
  Radio,
  Pin,
  Share2,
  Ban,
  ListPlus,
  MinusCircle,
  ListX,
} from "lucide-react";

type Track = {
  id: string;
  title: string;
  artist: string;
  album?: string;
  year?: string;
  genre?: string;
  art?: string;
  duration?: number;
  status?: string;
  source?: string;
};

type AppState = {
  queue: string[];
  history: string[];
  lists: Record<string, string[]>;
  id: string;
  volume: number;
  auto: boolean;
  shuffle: boolean;
  repeat: number;
};

type ModalState =
  | {
      type: "editTrack";
      track: Track;
      title: string;
      artist: string;
      album: string;
      genre: string;
      year: string;
      art: string;
      clearArt: boolean;
      error: string;
      saving: boolean;
    }
  | {
      type: "addToPlaylist";
      track: Track;
      newName: string;
      error: string;
    }
  | {
      type: "createPlaylist";
      name: string;
      seedIds?: string[];
      error: string;
    }
  | {
      type: "renamePlaylist";
      oldName: string;
      newName: string;
      description: string;
      error: string;
    }
  | {
      type: "deletePlaylist";
      name: string;
    }
  | null;

const pages = [
  "Home",
  "Search",
  "Your Library",
  "Playlists",
  "Recently Played",
  "Song Requests",
  "Settings",
  "Queue",
];
const slugs = [
  "home",
  "search",
  "library",
  "playlists",
  "recent",
  "requests",
  "settings",
  "queue",
] as const;
const icons = [House, Search, Library, ListMusic, History, Inbox, Settings];
const sortOptions = [
  { value: "Newest", label: "Newest" },
  { value: "artist", label: "Artist" },
  { value: "album", label: "Album" },
  { value: "genre", label: "Genre" },
  { value: "title", label: "Title" },
] as const;
const allowedExts = new Set(["mp3", "wav", "m4a", "aac", "flac"]);
const isCleanGenre = (g?: string) => {
  const s = (g || "").trim().toLowerCase();
  return Boolean(
    s && s !== "null" && s !== "undefined" && s !== "none" && s !== "n/a" && s !== "unknown",
  );
};
const isHomeHiddenArtist = (tr: Track) => /\bgauntlet\b/i.test(tr.artist || "");
const MAX_TRACK_BLOB_BYTES = 80 * 1024 * 1024;
const MAX_AUDIO_CACHE_TRACKS = 12;
const MAX_AUDIO_CACHE_BYTES = 220 * 1024 * 1024;

const initial: AppState = {
  queue: [],
  history: [],
  lists: {},
  id: "",
  volume: 0.8,
  auto: true,
  shuffle: false,
  repeat: 0,
};

const clock = (n = 0) => {
  const safe = Number.isFinite(n) && n > 0 ? n : 0;
  return (
    Math.floor(safe / 60) + ":" + String(Math.floor(safe % 60)).padStart(2, "0")
  );
};

function pageFromHash(hash: string) {
  const key = hash.replace(/^#/, "").toLowerCase();
  const idx = slugs.indexOf(key as (typeof slugs)[number]);
  return idx >= 0 ? idx : 0;
}

function safeJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function readState(isCloud: boolean): AppState {
  const key = isCloud ? "still:cloud" : "still";
  const saved = safeJson<Partial<AppState>>(localStorage.getItem(key));
  const prefs = safeJson<Partial<AppState>>(
    localStorage.getItem("still:prefs"),
  );
  return {
    ...initial,
    ...(saved || {}),
    ...(prefs
      ? {
          volume:
            typeof prefs.volume === "number" ? prefs.volume : initial.volume,
          auto: typeof prefs.auto === "boolean" ? prefs.auto : initial.auto,
          shuffle:
            typeof prefs.shuffle === "boolean"
              ? prefs.shuffle
              : initial.shuffle,
          repeat:
            typeof prefs.repeat === "number" ? prefs.repeat : initial.repeat,
        }
      : {}),
    queue: Array.isArray(saved?.queue)
      ? Array.from(new Set(saved.queue))
      : [],
    history: Array.isArray(saved?.history) ? saved.history : [],
    lists: saved?.lists && typeof saved.lists === "object" ? saved.lists : {},
    id: typeof saved?.id === "string" ? saved.id : "",
  };
}

function posKey(isCloud: boolean) {
  return isCloud ? "still:cloud:position" : "position";
}

type PrefsState = {
  likes: string[];
  dislikes: string[];
  counts: Record<string, number>;
  pins: string[];
  hidden: string[];
  avoid: string[];
  monthlyCounts?: Record<string, Record<string, number>>;
  monthlyMixKey?: string;
  monthlyMixName?: string;
  yearlyMixes?: string[];
  dismissedAutoMixes?: string[];
  playlistDescriptions?: Record<string, string>;
};

const emptyPrefs: PrefsState = {
  likes: [],
  dislikes: [],
  counts: {},
  pins: [],
  hidden: [],
  avoid: [],
  monthlyCounts: {},
  monthlyMixKey: "",
  monthlyMixName: "",
  yearlyMixes: [],
  dismissedAutoMixes: [],
  playlistDescriptions: {},
};

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function localMonthKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function prevMonthInfo(d = new Date()): { key: string; name: string } {
  const prev = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return {
    key: localMonthKey(prev),
    name: `${MONTH_NAMES[prev.getMonth()]} Mix`,
  };
}

function isYearlyMixName(name: string, yearlyMixes?: string[]): boolean {
  if (/^\d{4} Mix$/.test(name)) return true;
  return (yearlyMixes || []).some((y) => `${y} Mix` === name);
}

function pruneMonthlyCounts(
  raw?: Record<string, Record<string, number>>,
): Record<string, Record<string, number>> {
  if (!raw || typeof raw !== "object") return {};
  const keys = Object.keys(raw)
    .filter((k) => /^\d{4}-(0[1-9]|1[0-2])$/.test(k))
    .sort()
    .slice(-18);
  const out: Record<string, Record<string, number>> = {};
  for (const mk of keys) {
    const bucket = raw[mk];
    if (!bucket || typeof bucket !== "object") continue;
    const clean: Record<string, number> = {};
    for (const [id, v] of Object.entries(bucket)) {
      if (!id || id.startsWith("local:")) continue;
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) clean[id] = Math.floor(n);
    }
    if (Object.keys(clean).length) out[mk] = clean;
  }
  return out;
}

type CloudUserState = {
  app_state?: Partial<AppState> | null;
  prefs?: Partial<PrefsState> | null;
  position?: number | null;
  queue_source?: string | null;
  updated_at?: string | null;
};

function stripLocal(xs: unknown): string[] {
  if (!Array.isArray(xs)) return [];
  return xs
    .map((x) => String(x || ""))
    .filter((id) => id && !id.startsWith("local:"));
}

function isValidPlaylistName(name: string) {
  return !!name && !(name in Object.prototype);
}

function isValidHttpsUrl(raw: string) {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && !!parsed.hostname;
  } catch {
    return false;
  }
}

async function api(action: string, data?: unknown, signal?: AbortSignal) {
  const r = await fetch(
    "/api?" + action,
    data
      ? {
          method: "POST",
          body: JSON.stringify(data),
          headers: { "Content-Type": "application/json" },
          signal,
        }
      : { signal },
  );
  if (!r.ok) {
    const text = (await r.text()) || "Connection failed";
    const err = new Error(text) as Error & { status?: number };
    err.status = r.status;
    throw err;
  }
  return r.json();
}

export default function App() {
  const [s, S] = useState<AppState>(initial),
    [localTracks, setLocalTracks] = useState<Track[]>([]),
    [cloudTracks, setCloudTracks] = useState<Track[]>([]),
    [showLocal, setShowLocal] = useState(false),
    [page, P] = useState(0),
    [q, Q] = useState(""),
    [list, L] = useState(""),
    [sort, B] = useState("Newest"),
    [limit, D] = useState(40),
    [chip, setChip] = useState("All");
  const [ready, R] = useState(false),
    [cloud, C] = useState(false),
    [sessionVerified, setSessionVerified] = useState(false),
    [msg, M] = useState(""),
    [playing, A] = useState(false),
    [buffering, setBuffering] = useState(false),
    [playTrigger, setPlayTrigger] = useState(0),
    [searching, setSearching] = useState(false),
    [signingIn, setSigningIn] = useState(false),
    [syncing, setSyncing] = useState(false),
    [full, F] = useState(false),
    [menu, N] = useState(false),
    [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [time, H] = useState(0),
    [duration, U] = useState(0),
    [external, E] = useState<Track[]>([]),
    [requests, J] = useState<Track[]>([]),
    [badArt, setBadArt] = useState<Record<string, true>>({}),
    [modal, setModal] = useState<ModalState>(null),
    [queueSource, setQueueSource] = useState("Auto-play mix"),
    [queueChip, setQueueChip] = useState("All"),
    [playerTab, setPlayerTab] = useState<"upnext" | "related">("upnext"),
    [searchTab, setSearchTab] = useState<"library" | "spotify">("library"),
    [addStatus, setAddStatus] = useState<
      Record<
        string,
        "adding" | "uploaded" | "exists" | "updating" | "updated" | "failed"
      >
    >({}),
    [quickPicksPage, setQuickPicksPage] = useState(0),
    [mobileSheet, setMobileSheet] = useState<"player" | "queue">("player"),
    [stageMounted, setStageMounted] = useState(false),
    [stageOpen, setStageOpen] = useState(false),
    [dragX, setDragX] = useState(0),
    [dragY, setDragY] = useState(0),
    [trackAnim, setTrackAnim] = useState<"" | "next" | "prev">(""),
    [draggingId, setDraggingId] = useState(""),
    [sessionSeed] = useState(() => Math.floor(Math.random() * 1e9)),
    dialGridRef = useRef<HTMLDivElement>(null),
    [dialSnapshot, setDialSnapshot] = useState(() => dialScores(emptyPrefs)),
    [prefs, setPrefs] = useState<PrefsState>(emptyPrefs),
    [menuTrack, setMenuTrack] = useState<Track | null>(null),
    [menuAnchor, setMenuAnchor] = useState<{ left: number; top: number } | null>(null),
    [menuFromQueue, setMenuFromQueue] = useState(false),
    [menuFromPlaylist, setMenuFromPlaylist] = useState(""),
    [plSort, setPlSort] = useState<
      "manual" | "newest" | "oldest" | "title" | "artist" | "album"
    >("manual"),
    [plSelected, setPlSelected] = useState<string[]>([]),
    [plSuggestSeed, setPlSuggestSeed] = useState(0),
    [plHeaderMenu, setPlHeaderMenu] = useState<{ left: number; top: number } | null>(null),
    [draggingPlId, setDraggingPlId] = useState("");

  const audio = useRef<HTMLAudioElement>(null),
    input = useRef<HTMLInputElement>(null),
    searchInputRef = useRef<HTMLInputElement>(null),
    mixesShelfRef = useRef<HTMLDivElement>(null),
    swipeStart = useRef<{
      x: number;
      y: number;
      zone: "mini" | "player" | "queue";
      scrollTop: number;
    } | null>(null),
    suppressMiniClick = useRef(false),
    suppressRowClick = useRef(false),
    dragCleanupRef = useRef<(() => void) | null>(null),
    dragRow = useRef<{
      id: string;
      kind: "queue" | "playlist";
      plName?: string;
      startY: number;
      lastY: number;
      offsetY: number;
      grabOffsetCenter: number;
      active: boolean;
      moved: boolean;
      awaitingCommit: boolean;
      listRoot: HTMLElement | null;
      scrollBox: Element | null;
      rowEl: HTMLElement | null;
      gripEl: HTMLElement | null;
      swapTimer: ReturnType<typeof setTimeout> | null;
      rafId: number | null;
    } | null>(null),
    resume = useRef(false),
    pendingSeek = useRef<number | null>(null),
  guestPlayedRef = useRef<Set<string>>(new Set()),
  GUEST_SONG_LIMIT = 2,
    restoredPos = useRef(0),
    lastVol = useRef(0.8),
    prevPage = useRef(0),
    pageRef = useRef(0),
    tracksRef = useRef<Track[]>([]),
    cloudStateReady = useRef(false),
    lastCloudUpdatedAt = useRef(""),
    skipNextCloudPush = useRef(false),
    cloudSyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    lastPosPushAt = useRef(0),
    sRef = useRef<AppState>(initial),
    prefsRef = useRef<PrefsState>(emptyPrefs),
    queueSourceRef = useRef("Auto-play mix"),
    timeRef = useRef(0),
    playingRef = useRef(false),
    cloudRef = useRef(false),
    sessionVerifiedRef = useRef(false);

  sRef.current = s;
  prefsRef.current = prefs;
  queueSourceRef.current = queueSource;
  timeRef.current = time;
  playingRef.current = playing;
  cloudRef.current = cloud;
  sessionVerifiedRef.current = sessionVerified;

  const tracks = useMemo(
    () =>
      cloud
        ? showLocal
          ? [...localTracks, ...cloudTracks]
          : cloudTracks
        : showLocal
          ? [...localTracks, ...cloudTracks]
          : cloudTracks.length
            ? cloudTracks
            : localTracks,
    [cloud, showLocal, localTracks, cloudTracks],
  );
  tracksRef.current = tracks;
  pageRef.current = page;

  const t = tracks.find((x) => x.id === s.id);

  function cover(x?: Track) {
    return x?.art && !badArt[x.art] ? x.art : "/dusk.jpg";
  }

  function markBadArt(src?: string) {
    if (!src || src === "/dusk.jpg") return;
    setBadArt((old) => (old[src] ? old : { ...old, [src]: true }));
  }

  function patch(v: Partial<AppState>) {
    S((old) => ({ ...old, ...v }));
  }

  function go(i: number, push = true, nextList?: string) {
    if (i === 7 && pageRef.current !== 7) prevPage.current = pageRef.current;
    P(i);
    if (i !== 1) Q("");
    L(nextList ?? "");
    D(40);
    N(false);
    F(false);
    M("");
    if (push && typeof window !== "undefined") {
      const targetHash = "#" + slugs[i];
      if (window.location.hash !== targetHash) {
        history.pushState(null, "", targetHash);
      }
    }
  }

  function toggleQueue() {
    if (page === 7) go(prevPage.current === 7 ? 0 : prevPage.current);
    else go(7);
  }

  function toggleGuide() {
    if (typeof window !== "undefined" && window.innerWidth <= 950) {
      N((v) => !v);
    } else {
      setSidebarCollapsed((v) => !v);
    }
  }

  const audioCache = useRef<Map<string, Blob>>(new Map());
  const preloadRun = useRef<{ idsKey: string; abort: AbortController } | null>(
    null,
  );
  const plannedQueue = useRef<{ key: string; ids: string[] } | null>(null);
  const pendingUploads = useRef<Map<string, { track: Track; expires: number }>>(
    new Map(),
  );
  const cloudIds = cloudTracks.map((x) => x.id).join(",");

  function mergePendingUploads(serverTracks: Track[]): Track[] {
    const now = Date.now();
    const serverIds = new Set(serverTracks.map((item) => item.id));
    for (const [id, entry] of pendingUploads.current.entries()) {
      if (serverIds.has(id) || entry.expires <= now) {
        pendingUploads.current.delete(id);
      }
    }
    const extras = Array.from(pendingUploads.current.values()).map(
      (entry) => entry.track,
    );
    return extras.length ? [...extras, ...serverTracks] : serverTracks;
  }

  function getCachedAudio(id: string): Blob | undefined {
    const cache = audioCache.current;
    const hit = cache.get(id);
    if (!hit) return undefined;
    cache.delete(id);
    cache.set(id, hit);
    return hit;
  }

  function setCachedAudio(id: string, blob: Blob, activeId?: string) {
    const cache = audioCache.current;
    cache.delete(id);
    cache.set(id, blob);
    let totalBytes = 0;
    for (const b of cache.values()) totalBytes += b.size;
    for (const key of Array.from(cache.keys())) {
      if (
        cache.size <= MAX_AUDIO_CACHE_TRACKS &&
        totalBytes <= MAX_AUDIO_CACHE_BYTES
      )
        break;
      if (key === id || key === activeId) continue;
      const removed = cache.get(key);
      cache.delete(key);
      if (removed) totalBytes -= removed.size;
    }
  }

  async function fetchTrackBlob(
    id: string,
    signal: AbortSignal,
  ): Promise<Blob | null> {
    const r = await fetch("/api?audio=" + encodeURIComponent(id), {
      signal,
      headers: { Range: "bytes=0-" + (MAX_TRACK_BLOB_BYTES - 1) },
    });
    if (!r.ok) return null;
    const total = Number(
      r.headers.get("content-range")?.split("/")[1] ||
        r.headers.get("content-length") ||
        0,
    );
    if (total > MAX_TRACK_BLOB_BYTES) {
      await r.body?.cancel().catch(() => {});
      return null;
    }
    const blob = await r.blob();
    if (!blob.size || (total > 0 && blob.size !== total)) return null;
    return blob;
  }

  useEffect(() => {
    const onHash = () => {
      P(pageFromHash(window.location.hash));
      Q("");
      L("");
      D(40);
      N(false);
      F(false);
    };
    const onResize = () => {
      if (window.innerWidth > 950) N(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (modal) {
        setModal(null);
      } else if (full) {
        F(false);
      } else if (menu) {
        N(false);
      }
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [modal, full, menu]);

  async function fetchAllCloudTracks(): Promise<Track[]> {
    const all: Track[] = [];
    for (let offset = 0; ; offset += 500) {
      const batch: Track[] = await api("tracks=" + offset + "&limit=500");
      all.push(...batch);
      if (batch.length < 500) break;
    }
    return mergePendingUploads(all);
  }

  async function syncDriveNow() {
    if (!cloud || syncing) return;
    setSyncing(true);
    M("Syncing library with Google Drive…");
    try {
      const scan = await api("scan", {});
      const all = await fetchAllCloudTracks();
      setCloudTracks(all);
      set("cloud:tracks", all).catch(() => {});
      M(scan.processing ? "Drive scan running. Refresh again shortly." : scan.scanned ? "Library synced with Drive (" + all.length + " tracks)." : "Some files are still pending. Sync again to retry.");
    } catch (e) {
      M(e instanceof Error ? e.message : "Could not sync Drive right now.");
    } finally {
      setSyncing(false);
    }
  }

  useEffect(() => {
    if (!ready || !cloud || !sessionVerified) return;
    let busy = false,
      disposed = false;
    async function sync() {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const ids = await api("inventory");
        if (disposed) return;
        const expected = ids.join(",");
        const serverOnlyIds = cloudTracks
          .filter((x) => !pendingUploads.current.has(x.id))
          .map((x) => x.id)
          .join(",");
        if (expected === serverOnlyIds) return;
        const all = await fetchAllCloudTracks();
        if (!disposed) {
          setCloudTracks(all);
          set("cloud:tracks", all).catch(() => {});
        }
      } catch {
        if (!disposed)
          M("Library refresh failed. Check your connection or sign in again.");
      } finally {
        busy = false;
      }
    }
    const timer = setInterval(sync, 45000);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      disposed = true;
      clearInterval(timer);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [cloud, ready, sessionVerified, cloudIds]);

  function sanitizeStateForCloud(st: AppState): AppState {
    const cleanLists: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(st.lists || {})) {
      cleanLists[k] = stripLocal(v);
    }
    return {
      ...st,
      id: st.id && !st.id.startsWith("local:") ? st.id : "",
      queue: Array.from(new Set(stripLocal(st.queue))),
      history: stripLocal(st.history).slice(0, 200),
      lists: cleanLists,
    };
  }

  function sanitizePrefsForCloud(p: PrefsState): PrefsState {
    const cleanCounts: Record<string, number> = {};
    for (const [k, v] of Object.entries(p.counts || {})) {
      if (k && !k.startsWith("local:") && Number.isFinite(v) && v > 0) {
        cleanCounts[k] = Math.floor(v);
      }
    }
    return {
      likes: stripLocal(p.likes),
      dislikes: stripLocal(p.dislikes),
      counts: cleanCounts,
      pins: stripLocal(p.pins).slice(0, 12),
      hidden: stripLocal(p.hidden),
      avoid: stripLocal(p.avoid),
      monthlyCounts: pruneMonthlyCounts(p.monthlyCounts),
      monthlyMixKey:
        typeof p.monthlyMixKey === "string" &&
        /^\d{4}-(0[1-9]|1[0-2])$/.test(p.monthlyMixKey)
          ? p.monthlyMixKey
          : "",
      monthlyMixName:
        typeof p.monthlyMixName === "string"
          ? p.monthlyMixName.trim().slice(0, 60)
          : "",
      yearlyMixes: Array.isArray(p.yearlyMixes)
        ? Array.from(
            new Set(
              p.yearlyMixes
                .map((y) => String(y || "").trim())
                .filter((y) => /^\d{4}$/.test(y)),
            ),
          ).slice(0, 30)
        : [],
      dismissedAutoMixes: Array.isArray(p.dismissedAutoMixes)
        ? Array.from(
            new Set(
              p.dismissedAutoMixes
                .map((n) => String(n || "").trim().slice(0, 80))
                .filter(Boolean),
            ),
          ).slice(0, 50)
        : [],
      playlistDescriptions:
        p.playlistDescriptions && typeof p.playlistDescriptions === "object"
          ? Object.fromEntries(
              Object.entries(p.playlistDescriptions)
                .filter(([k, v]) => !!k.trim() && typeof v === "string" && !!v.trim())
                .slice(0, 60)
                .map(([k, v]) => [k.trim().slice(0, 80), v.trim().slice(0, 300)]),
            )
          : {},
    };
  }

  async function pushCloudState(
    keepalive = false,
    overridePos?: number,
    overrideApp?: AppState,
    overridePrefs?: PrefsState,
  ) {
    if (!cloudRef.current && !overrideApp) return;
    const st = sanitizeStateForCloud(overrideApp || sRef.current);
    const pr = sanitizePrefsForCloud(overridePrefs || prefsRef.current);
    const pos =
      typeof overridePos === "number" && Number.isFinite(overridePos)
        ? Math.max(0, overridePos)
        : Math.max(0, timeRef.current || 0);
    const payload = JSON.stringify({
      app_state: st,
      prefs: pr,
      position: pos,
      queue_source: queueSourceRef.current || "Auto-play mix",
    });
    lastPosPushAt.current = Date.now();
    try {
      const res = await fetch("/api?state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        keepalive,
      });
      if (!res.ok) return;
      const data = (await res.json()) as { updated_at?: string };
      if (data?.updated_at) lastCloudUpdatedAt.current = data.updated_at;
    } catch {
      // Offline or aborted; localStorage keeps local backup and next sync retries.
    }
  }

  function applyCloudUserState(userState: CloudUserState, syncPos = true) {
    const rawApp = userState.app_state || {};
    const nextState: AppState = {
      ...initial,
      ...rawApp,
      queue: Array.isArray(rawApp.queue)
        ? Array.from(new Set(rawApp.queue))
        : [],
      history: Array.isArray(rawApp.history) ? rawApp.history : [],
      lists:
        rawApp.lists && typeof rawApp.lists === "object" ? rawApp.lists : {},
      id: typeof rawApp.id === "string" ? rawApp.id : "",
      auto: typeof rawApp.auto === "boolean" ? rawApp.auto : initial.auto,
      repeat:
        typeof rawApp.repeat === "number" ? rawApp.repeat : initial.repeat,
      shuffle:
        typeof rawApp.shuffle === "boolean" ? rawApp.shuffle : initial.shuffle,
      volume:
        typeof rawApp.volume === "number" ? rawApp.volume : initial.volume,
    };
    const rawPrefs = userState.prefs || {};
    const nextPrefs: PrefsState = {
      likes: Array.isArray(rawPrefs.likes) ? rawPrefs.likes : [],
      dislikes: Array.isArray(rawPrefs.dislikes) ? rawPrefs.dislikes : [],
      counts:
        rawPrefs.counts && typeof rawPrefs.counts === "object"
          ? rawPrefs.counts
          : {},
      pins: Array.isArray(rawPrefs.pins) ? rawPrefs.pins : [],
      hidden: Array.isArray(rawPrefs.hidden) ? rawPrefs.hidden : [],
      avoid: Array.isArray(rawPrefs.avoid) ? rawPrefs.avoid : [],
      monthlyCounts: pruneMonthlyCounts(rawPrefs.monthlyCounts),
      monthlyMixKey:
        typeof rawPrefs.monthlyMixKey === "string" ? rawPrefs.monthlyMixKey : "",
      monthlyMixName:
        typeof rawPrefs.monthlyMixName === "string"
          ? rawPrefs.monthlyMixName
          : "",
      yearlyMixes: Array.isArray(rawPrefs.yearlyMixes)
        ? rawPrefs.yearlyMixes.filter((y): y is string => /^\d{4}$/.test(y))
        : [],
      dismissedAutoMixes: Array.isArray(rawPrefs.dismissedAutoMixes)
        ? rawPrefs.dismissedAutoMixes.filter(
            (n): n is string => typeof n === "string" && !!n.trim(),
          )
        : [],
      playlistDescriptions:
        rawPrefs.playlistDescriptions &&
        typeof rawPrefs.playlistDescriptions === "object"
          ? (rawPrefs.playlistDescriptions as Record<string, string>)
          : {},
    };
    if (nextState.volume > 0) lastVol.current = nextState.volume;
    skipNextCloudPush.current = true;
    S(nextState);
    setPrefs(nextPrefs);

    localStorage.setItem("still:cloud", JSON.stringify(nextState));
    localStorage.setItem("still-dial", JSON.stringify(nextPrefs));
    if (
      typeof userState.queue_source === "string" &&
      userState.queue_source.trim()
    ) {
      setQueueSource(userState.queue_source.trim());
    }
    if (
      syncPos &&
      typeof userState.position === "number" &&
      Number.isFinite(userState.position) &&
      userState.position >= 0 &&
      !playingRef.current
    ) {
      restoredPos.current = userState.position;
      H(userState.position);
      localStorage.setItem(posKey(true), String(userState.position));
    }
    if (userState.updated_at) {
      lastCloudUpdatedAt.current = userState.updated_at;
    }
  }

  async function load() {
    let optimisticApplied = false;
    try {
      const optimisticSignedIn = localStorage.getItem("still:signedIn") === "1";
      const initPromise = api("init") as Promise<{
        signedIn: boolean;
        tracks: Track[];
        userState?: CloudUserState | null;
        guestPlayedIds?: string[];
        guestLimit?: number;
      }>;
      const [idbKeys, cachedCloud, cachedPublic] = await Promise.all([
        keys(),
        optimisticSignedIn
          ? get<Track[]>("cloud:tracks").catch(() => undefined)
          : Promise.resolve(undefined),
        !optimisticSignedIn
          ? get<Track[]>("public:tracks").catch(() => undefined)
          : Promise.resolve(undefined),
      ]);
      const local = await Promise.all(
        idbKeys
          .filter((k) => String(k).startsWith("track:"))
          .map((k) => get<Track>(k)),
      );
      const localList = (local.filter(Boolean).reverse() as Track[]) || [];
      restoredPos.current = Number(
        localStorage.getItem(posKey(optimisticSignedIn)) || 0,
      );
      setLocalTracks(localList);

      if (optimisticSignedIn && cachedCloud?.length) {
        const cachedState = readState(true);
        if (cachedState.volume > 0) lastVol.current = cachedState.volume;
        restoredPos.current = Number(localStorage.getItem(posKey(true)) || 0);
        C(true);
        S(cachedState);
        setCloudTracks(cachedCloud);
        R(true);
        optimisticApplied = true;
      } else if (!optimisticSignedIn && cachedPublic?.length) {
        const savedPrefs = safeJson<Partial<AppState>>(
          localStorage.getItem("still:prefs"),
        );
        const guestVol =
          typeof savedPrefs?.volume === "number" &&
          Number.isFinite(savedPrefs.volume)
            ? Math.min(1, Math.max(0, savedPrefs.volume))
            : 0.8;
        lastVol.current = guestVol || 0.8;
        restoredPos.current = 0;
        C(false);
        setPrefs(emptyPrefs);
        setDialSnapshot({});
        S({ ...initial, volume: guestVol });
        setCloudTracks(cachedPublic);
        R(true);
        optimisticApplied = true;
      }

      const initRes = await initPromise;
      if (initRes.signedIn) {
        localStorage.setItem("still:signedIn", "1");
        const initialRows = [...(initRes.tracks || [])];
        if (initialRows.length === 500) {
          for (let offset = 500; ; offset += 500) {
            const batch: Track[] = await api("tracks=" + offset + "&limit=500");
            initialRows.push(...batch);
            if (batch.length < 500) break;
          }
        }
        const allCloud = mergePendingUploads(initialRows);
        C(true);
        if (initRes.userState) {
          applyCloudUserState(initRes.userState, true);
          const initialPrefs = initRes.userState.prefs;
          setDialSnapshot(dialScores({
            counts: initialPrefs?.counts ?? {},
            likes: Array.isArray(initialPrefs?.likes) ? initialPrefs.likes : [],
          }));
        } else {
          const loadedState = readState(true);
          const localPrefs =
            safeJson<Partial<PrefsState>>(localStorage.getItem("still-dial")) ||
            {};
          const mergedPrefs: PrefsState = { ...emptyPrefs, ...localPrefs };
          const localPos = Number(localStorage.getItem(posKey(true)) || 0);
          if (!optimisticApplied) {
            if (loadedState.volume > 0) lastVol.current = loadedState.volume;
            restoredPos.current = localPos;
            S(loadedState);
          }
          setPrefs(mergedPrefs);
          setDialSnapshot(dialScores(mergedPrefs));
          await pushCloudState(false, localPos, loadedState, mergedPrefs);
        }
        cloudStateReady.current = true;
        setCloudTracks(allCloud);
        set("cloud:tracks", allCloud).catch(() => {});
        setSessionVerified(true);
      } else {
        cloudStateReady.current = false;
        lastCloudUpdatedAt.current = "";
        localStorage.removeItem("still:signedIn");
        del("cloud:tracks").catch(() => {});
        C(false);
        const publicRows = [...(initRes.tracks || [])];
        if (publicRows.length === 500) {
          for (let offset = 500; ; offset += 500) {
            const batch: Track[] = await api("tracks=" + offset + "&limit=500");
            publicRows.push(...batch);
            if (batch.length < 500) break;
          }
        }
        guestPlayedRef.current = new Set(initRes.guestPlayedIds || []);
        setCloudTracks(publicRows);
        if (publicRows.length > 0) {
          set("public:tracks", publicRows).catch(() => {});
        }
        setSessionVerified(false);
        if (publicRows.length > 0) {
          const savedPrefs = safeJson<Partial<AppState>>(
            localStorage.getItem("still:prefs"),
          );
          const guestVol =
            typeof savedPrefs?.volume === "number" &&
            Number.isFinite(savedPrefs.volume)
              ? Math.min(1, Math.max(0, savedPrefs.volume))
              : 0.8;
          lastVol.current = guestVol || 0.8;
          restoredPos.current = 0;
          setPrefs(emptyPrefs);
          setDialSnapshot({});
          S({ ...initial, volume: guestVol });
        } else {
          const loadedState = readState(false);
          if (loadedState.volume > 0) lastVol.current = loadedState.volume;
          restoredPos.current = Number(localStorage.getItem(posKey(false)) || 0);
          S(loadedState);
        }
      }
    } catch (e) {
      if (!optimisticApplied) {
        M(e instanceof Error ? e.message : String(e));
      }
    } finally {
      R(true);
    }
  }

  useEffect(() => {
    const startPage = pageFromHash(window.location.hash);
    P(startPage);
    if (!window.location.hash) {
      history.replaceState(null, "", "#" + slugs[startPage]);
    }
    if (localStorage.getItem("still:signedIn") === "1") {
      S(readState(false));
    }
    load();
    navigator.serviceWorker?.register("/sw.js");
  }, []);

  useEffect(() => {
    if (s.volume > 0) lastVol.current = s.volume;
    if (ready) {
      if (cloud || cloudTracks.length === 0) {
        localStorage.setItem(cloud ? "still:cloud" : "still", JSON.stringify(s));
      }
      localStorage.setItem(
        "still:prefs",
        JSON.stringify({
          volume: s.volume,
          auto: s.auto,
          shuffle: s.shuffle,
          repeat: s.repeat,
        }),
      );
    }
    if (audio.current) audio.current.volume = s.volume;
  }, [s, ready, cloud, cloudTracks.length]);

  useEffect(() => {
    if (!cloud || !sessionVerified || !cloudStateReady.current) return;
    if (skipNextCloudPush.current) {
      skipNextCloudPush.current = false;
      return;
    }
    if (cloudSyncTimer.current) clearTimeout(cloudSyncTimer.current);
    cloudSyncTimer.current = setTimeout(() => {
      pushCloudState(false);
    }, 600);
    return () => {
      if (cloudSyncTimer.current) clearTimeout(cloudSyncTimer.current);
    };
  }, [s, prefs, queueSource, cloud, sessionVerified]);

  useEffect(() => {
    const onVisibility = async () => {
      if (!cloudRef.current || !sessionVerifiedRef.current || !cloudStateReady.current)
        return;
      if (document.visibilityState === "hidden") {
        pushCloudState(true);
        return;
      }
      if (document.visibilityState === "visible" && !playingRef.current) {
        try {
          const res = await fetch("/api?state", { cache: "no-store" });
          if (!res.ok) return;
          const data = (await res.json()) as { userState?: CloudUserState | null };
          const remote = data?.userState;
          if (
            remote?.updated_at &&
            (!lastCloudUpdatedAt.current ||
              remote.updated_at > lastCloudUpdatedAt.current)
          ) {
            applyCloudUserState(remote, true);
          }
        } catch {
          // Ignore transient network errors on tab focus.
        }
      }
    };
    const onPageHide = () => {
      if (cloudRef.current && sessionVerifiedRef.current && cloudStateReady.current) {
        pushCloudState(true);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  useEffect(() => {
    const a = audio.current!;
    if (!t) {
      H(0);
      U(0);
      A(false);
      setBuffering(false);
      pendingSeek.current = null;
      return;
    }
    const id = t.id;
    const shouldPlay = resume.current;
    resume.current = false;
    U(t.duration || 0);

    if (
      !shouldPlay &&
      !id.startsWith("local:") &&
      !audioCache.current.has(id)
    ) {
      const initialPos = Number(localStorage.getItem(posKey(cloud)) || 0);
      restoredPos.current = initialPos;
      H(initialPos);
      pendingSeek.current = initialPos > 0 ? initialPos : null;
      return;
    }

    let stopped = false,
      url = "";
    const ac = new AbortController();

    if (shouldPlay) {
      if (pendingSeek.current === null) {
        H(0);
        restoredPos.current = 0;
      }
      if (!id.startsWith("local:") && !audioCache.current.has(id)) {
        setBuffering(true);
      }
    } else {
      const initialPos = Number(localStorage.getItem(posKey(cloud)) || 0);
      restoredPos.current = initialPos;
      H(initialPos);
    }

    async function start() {
      if (id.startsWith("local:")) {
        const file = await get(id);
        if (stopped || !file) return;
        url = URL.createObjectURL(file);
      } else {
        const cached = getCachedAudio(id);
        if (cached) {
          url = URL.createObjectURL(cached);
        }
        // Uncached tracks stream straight from /api?audio= so playback starts
        // on the first bytes instead of waiting for the full file download.
      }
      if (stopped) return;
      a.src = url || "/api?audio=" + encodeURIComponent(id);
      if (shouldPlay) {
        if (pendingSeek.current === null) {
          localStorage.setItem(posKey(cloud), "0");
        }
        a.play().catch((err) => {
          if (!stopped && err?.name !== "AbortError") {
            setBuffering(false);
            if (
              !cloud &&
              !id.startsWith("local:") &&
              guestPlayedRef.current.size >= GUEST_SONG_LIMIT
            ) {
              go(6);
              M(
                "You've used your 2 free songs. Sign in under Settings to keep listening.",
              );
            } else {
              M("Cannot play this file. Check format or Drive access.");
            }
          }
        });
      } else {
        const savedPos = restoredPos.current;
        if (savedPos > 0) {
          try {
            a.currentTime = savedPos;
          } catch {
            // Applied in onLoadedMetadata once metadata arrives.
          }
        }
      }
    }
    start().catch((e) => {
      if (!stopped) {
        setBuffering(false);
        M(e instanceof Error ? e.message : String(e));
      }
    });
    return () => {
      stopped = true;
      ac.abort();
      setBuffering(false);
      a.pause();
      a.removeAttribute("src");
      a.load();
      if (url) URL.revokeObjectURL(url);
    };
  }, [t?.id, cloud, playTrigger]);

  function play(x: Track, rows?: Track[], sourceLabel?: string) {
    if (!cloud && !x.id.startsWith("local:")) {
      const played = guestPlayedRef.current;
      if (!played.has(x.id) && played.size >= GUEST_SONG_LIMIT) {
        go(6);
        M(
          "You've used your 2 free songs. Sign in under Settings to keep listening.",
        );
        return;
      }
      played.add(x.id);
    }
    M("");
    if (sourceLabel) setQueueSource(sourceLabel);
    else if (rows && rows.length === 1) setQueueSource("Auto-play mix");
    if (rows) {
      setQueueChip("All");
      patch({ queue: Array.from(new Set(rows.map((r) => r.id))) });
    }
    if (x.id === s.id) {
      if (audio.current?.hasAttribute("src")) {
        audio.current.play().catch((err) => {
          if (err?.name !== "AbortError") {
            setBuffering(false);
            M("Playback unavailable");
          }
        });
      } else {
        resume.current = true;
        if (!x.id.startsWith("local:") && !audioCache.current.has(x.id)) {
          setBuffering(true);
        }
        setPlayTrigger((n) => n + 1);
      }
      return;
    }
    resume.current = true;
    H(0);
    U(x.duration || 0);
    pendingSeek.current = null;
    patch({ id: x.id });
  }

  function playNext(x: Track) {
    if (x.source) return;
    if (x.id === s.id && s.queue.includes(x.id)) {
      M('"' + (x.title || "Track") + '" is already playing.');
      return;
    }
    const withoutTarget = s.queue.filter((id) => id !== x.id);
    const activeIdx = s.id ? withoutTarget.indexOf(s.id) : -1;
    const insertAt = activeIdx >= 0 ? activeIdx + 1 : 0;
    const nextQueue = [
      ...withoutTarget.slice(0, insertAt),
      x.id,
      ...withoutTarget.slice(insertAt),
    ];
    if (s.shuffle) {
      const resolvedIds = resolve(nextQueue).map((item) => item.id);
      const preserved = (plannedQueue.current?.ids || []).filter(
        (id) => id !== s.id && id !== x.id && resolvedIds.includes(id),
      );
      const pool = resolvedIds.filter(
        (id) => id !== s.id && id !== x.id && !preserved.includes(id),
      );
      while (pool.length) {
        const pick = Math.floor(Math.random() * pool.length);
        preserved.push(pool.splice(pick, 1)[0]);
      }
      plannedQueue.current = {
        key: JSON.stringify([s.id, resolvedIds]),
        ids: [x.id, ...preserved],
      };
    }
    patch({ queue: nextQueue });
    M('Playing "' + (x.title || "track") + '" next.');
  }

  function toggle() {
    if (playing) {
      const el = audio.current!;
      if (el.hasAttribute("src") && el.currentTime > 0) {
        H(el.currentTime);
        localStorage.setItem(posKey(cloud), String(el.currentTime));
      }
      el.pause();
    } else if (t) {
      play(t);
    } else if (tracks.length) {
      play(tracks[0], tracks);
    }
  }

  const resolve = (ids: string[]) =>
    ids.map((id) => tracks.find((x) => x.id === id)).filter(Boolean) as Track[];

  function remember(next: typeof prefs) {
    prefsRef.current = next;
    setPrefs(next);
    if (cloud || cloudTracks.length === 0) {
      localStorage.setItem("still-dial", JSON.stringify(next));
    }
  }

  function togglePin(track: Track) {
    const cur = prefsRef.current;
    const isPinned = cur.pins.includes(track.id);
    const nextPins = isPinned
      ? cur.pins.filter((id) => id !== track.id)
      : [track.id, ...cur.pins.filter((id) => id !== track.id)].slice(0, 12);
    const next: PrefsState = {
      ...cur,
      hidden: isPinned
        ? cur.hidden
        : cur.hidden.filter((id) => id !== track.id),
      pins: nextPins,
    };
    remember(next);
    if (cloudRef.current && sessionVerifiedRef.current && cloudStateReady.current) {
      void pushCloudState(false, undefined, undefined, next);
    }
    M(
      isPinned
        ? 'Unpinned "' + (track.title || "track") + '" from Speed dial'
        : 'Pinned "' + (track.title || "track") + '" to Speed dial',
    );
  }

  function rate(id: string, kind: "likes" | "dislikes" | "avoid") {
    const clear = (xs: string[]) => xs.filter((v) => v !== id);
    const next = {
      ...prefs,
      likes: clear(prefs.likes),
      dislikes: clear(prefs.dislikes),
      avoid: clear(prefs.avoid),
    };
    if (!prefs[kind].includes(id)) next[kind].push(id);
    remember(next);
  }

  const allowed = (x: Track) =>
    !prefs.dislikes.includes(x.id) && !prefs.avoid.includes(x.id);

  function addToQueue(x: Track) {
    if (x.source) return;
    const base = s.queue.filter((id) => id !== x.id);
    const withCurrent =
      s.id && !base.includes(s.id) ? [s.id, ...base] : base;
    const nextQueue = [...withCurrent, x.id];
    patch({ queue: nextQueue });
    M('Added "' + (x.title || "track") + '" to queue.');
  }

  function startMix(x: Track, sourceLabel?: string) {
    play(x, [x], sourceLabel || "Mix • " + (x.title || "Track"));
  }

  function playFromAutomix(x: Track) {
    const base = resolve(s.queue).filter((item) => item.id !== x.id);
    play(x, [...base, x], queueSource);
  }

  const { automixPool, automixChips, automixTracks, relatedTracks } =
    useMemo(() => {
      const seed = t || tracks[0];
      if (!seed) {
        return {
          automixPool: [] as Track[],
          automixChips: ["All"] as string[],
          automixTracks: [] as Track[],
          relatedTracks: [] as Track[],
        };
      }
      const splitArtists = (artist = "") =>
        artist
          .toLowerCase()
          .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b|\//i)
          .map((part) => part.trim())
          .filter((part) => part.length >= 3);
      const seedArtists = new Set(splitArtists(seed.artist));
      const seedArtistExact = (seed.artist || "").trim().toLowerCase();
      const seedAlbum = (seed.album || "").trim().toLowerCase();
      const seedGenre = (seed.genre || "").trim().toLowerCase();
      const seedYear = Number(seed.year) || 0;
      const recentIds = new Set(s.history.slice(0, 8));
      const olderHistoryIds = new Set(s.history.slice(0, 20));
      const tasteSources = resolve([
        ...s.history.slice(0, 25),
        ...prefs.likes,
        ...prefs.pins,
      ]);
      const tasteArtists = new Set(
        tasteSources.flatMap((tr) => splitArtists(tr.artist)),
      );
      const tasteGenres = new Set(
        tasteSources
          .map((tr) => (tr.genre || "").trim().toLowerCase())
          .filter(Boolean),
      );
      const tieScore = (key: string) => {
        let h = 2166136261;
        for (let i = 0; i < key.length; i++) {
          h ^= key.charCodeAt(i);
          h = Math.imul(h, 16777619);
        }
        return ((h >>> 0) % 1000) / 1000;
      };

      const queuedSet = new Set(s.queue);
      const veryRecentIds = new Set(s.history.slice(0, 10));
      const midRecentIds = new Set(s.history.slice(10, 30));
      const oldRecentIds = new Set(s.history.slice(30, 60));
      const scoreTrack = (x: Track) => {
        const artistLower = (x.artist || "").trim().toLowerCase();
        const xArtists = splitArtists(x.artist);
        const sharedArtists = xArtists.filter((a) =>
          seedArtists.has(a),
        ).length;
        const xAlbum = (x.album || "").trim().toLowerCase();
        const xGenre = (x.genre || "").trim().toLowerCase();
        const xYear = Number(x.year) || 0;
        const playCount = prefs.counts[x.id] || 0;
        const isLiked = prefs.likes.includes(x.id);
        const isUnheard = playCount === 0 && !s.history.includes(x.id);
        // Session-seeded jitter keeps radio fresh on every load instead of looping forever.
        let score = tieScore(`${seed.id}:${sessionSeed}:${x.id}`) * 3.8;
        if (seedArtistExact && artistLower === seedArtistExact) score += 4.0;
        else if (sharedArtists > 0) score += 2.8 * Math.min(2, sharedArtists);
        if (seedAlbum && xAlbum === seedAlbum) score += 2.0;
        if (seedGenre && xGenre === seedGenre) score += 2.8;
        if (seedYear && xYear && Math.abs(seedYear - xYear) <= 5) score += 1.4;
        if (xArtists.some((a) => tasteArtists.has(a))) score += 1.6;
        if (xGenre && tasteGenres.has(xGenre)) score += 1.5;
        if (isLiked) score += 1.8;
        // YT Music-style discovery + overplay fatigue.
        if (isUnheard) score += 3.0;
        if (playCount > 0) score -= Math.min(4, Math.log1p(playCount) * 0.85);
        // Strong recency cooldown so the same songs never repeat back-to-back.
        if (veryRecentIds.has(x.id)) score -= 14;
        else if (midRecentIds.has(x.id)) score -= 7;
        else if (oldRecentIds.has(x.id)) score -= 3.5;
        return score;
      };

      const rankedCandidates = tracks
        .filter((x) => x.id !== s.id && !queuedSet.has(x.id) && allowed(x))
        .map((x) => ({ x, score: scoreTrack(x) }))
        .sort((a, b) => b.score - a.score);

      const diversifyByArtist = (
        pool: { x: Track; score: number }[],
        maxItems: number,
      ) => {
        const out: Track[] = [];
        const waiting = [...pool];
        const recentArtists: string[] = [];
        while (waiting.length && out.length < maxItems) {
          let pickIdx = 0;
          if (recentArtists.length > 0 && waiting.length > 1) {
            const altIdx = waiting.findIndex((entry, idx) => {
              if (idx > 12) return false;
              const a = (entry.x.artist || "").trim().toLowerCase();
              return (
                !recentArtists.includes(a) &&
                waiting[0].score - entry.score <= 5.5
              );
            });
            if (altIdx > 0) pickIdx = altIdx;
          }
          const [picked] = waiting.splice(pickIdx, 1);
          out.push(picked.x);
          recentArtists.push((picked.x.artist || "").trim().toLowerCase());
          if (recentArtists.length > 3) recentArtists.shift();
        }
        return out;
      };

      const diversified = diversifyByArtist(rankedCandidates, 30);

      const genreCounts = new Map<string, number>();
      for (const item of diversified) {
        const g = (item.genre || "").trim();
        if (isCleanGenre(g)) genreCounts.set(g, (genreCounts.get(g) || 0) + 1);
      }
      const topGenres = Array.from(genreCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([g]) => g);

      const hasDiscover = diversified.some(
        (x) => !s.history.includes(x.id) && !(prefs.counts[x.id] > 0),
      );
      const hasFamiliar = diversified.some(
        (x) =>
          prefs.likes.includes(x.id) ||
          (prefs.counts[x.id] || 0) > 0 ||
          s.history.includes(x.id),
      );
      const hasPopular = diversified.some(
        (x) => (prefs.counts[x.id] || 0) > 0 || prefs.likes.includes(x.id),
      );
      const chips = ["All"];
      if (hasFamiliar) chips.push("Familiar");
      if (hasPopular) chips.push("Popular");
      if (hasDiscover) chips.push("Discover");
      if (hasDiscover) chips.push("Deep cuts");
      for (const g of topGenres) {
        if (!chips.includes(g)) chips.push(g);
      }

      const filtered =
        queueChip === "Discover" || queueChip === "Deep cuts"
          ? diversified.filter(
              (x) => !s.history.includes(x.id) && !(prefs.counts[x.id] > 0),
            )
          : queueChip === "Popular"
            ? [...diversified]
                .filter(
                  (x) =>
                    (prefs.counts[x.id] || 0) > 0 || prefs.likes.includes(x.id),
                )
                .sort(
                  (a, b) =>
                    (prefs.counts[b.id] || 0) - (prefs.counts[a.id] || 0) ||
                    Number(prefs.likes.includes(b.id)) -
                      Number(prefs.likes.includes(a.id)),
                )
            : queueChip === "Familiar"
              ? diversified.filter(
                  (x) =>
                    prefs.likes.includes(x.id) ||
                    (prefs.counts[x.id] || 0) > 0 ||
                    s.history.includes(x.id),
                )
              : queueChip !== "All"
                ? diversified.filter(
                    (x) =>
                      (x.genre || "").trim().toLowerCase() ===
                      queueChip.toLowerCase(),
                  )
                : diversified;

      const finalAutomix = (filtered.length ? filtered : diversified).slice(
        0,
        15,
      );

      const related = diversifyByArtist(
        tracks
          .filter((x) => x.id !== s.id && allowed(x))
          .map((x) => ({ x, score: scoreTrack(x) }))
          .sort((a, b) => b.score - a.score),
        12,
      );

      return {
        automixPool: diversified,
        automixChips: chips,
        automixTracks: finalAutomix,
        relatedTracks: related,
      };
    }, [tracks, t, s.id, s.queue, s.history, prefs, queueChip, sessionSeed]);

  const automixIdsKey = automixTracks
    .slice(0, 3)
    .map((x) => x.id)
    .join(",");

  function getManualUpcomingIds(count = 3): string[] {
    const queue = resolve(s.queue);
    if (!queue.length) return [];
    if (!s.shuffle) {
      const i = queue.findIndex((x) => x.id === s.id);
      const upcoming: string[] = [];
      for (let stepOffset = 1; stepOffset <= queue.length; stepOffset++) {
        let candidate: Track | undefined;
        if (i >= 0 && i + stepOffset < queue.length) {
          candidate = queue[i + stepOffset];
        } else if (s.repeat === 2 || i === -1) {
          const base = i < 0 ? 0 : i;
          candidate = queue[(base + stepOffset) % queue.length];
        } else {
          break;
        }
        if (
          candidate &&
          candidate.id !== s.id &&
          !upcoming.includes(candidate.id)
        ) {
          upcoming.push(candidate.id);
          if (upcoming.length >= count) break;
        }
      }
      return upcoming;
    }

    const queueIds = queue.map((x) => x.id);
    const key = JSON.stringify([s.id, queueIds]);
    if (plannedQueue.current?.key === key) {
      return plannedQueue.current.ids.slice(0, count);
    }

    const prevIds = plannedQueue.current?.ids || [];
    if (
      prevIds[0] === s.id &&
      plannedQueue.current &&
      JSON.stringify(JSON.parse(plannedQueue.current.key)[1]) ===
        JSON.stringify(queueIds)
    ) {
      const remaining = prevIds.slice(1);
      if (remaining.length || s.repeat !== 2) {
        plannedQueue.current = { key, ids: remaining };
        return remaining.slice(0, count);
      }
    }
    const preserved =
      prevIds[0] === s.id
        ? prevIds.slice(1).filter((id) => id !== s.id && queueIds.includes(id))
        : [];
    const pool = queueIds.filter(
      (id) => id !== s.id && !preserved.includes(id),
    );
    const picked = [...preserved];
    while (pool.length) {
      const idx = Math.floor(Math.random() * pool.length);
      picked.push(pool.splice(idx, 1)[0]);
    }
    if (!picked.length && queue.length === 1 && s.repeat === 2) {
      picked.push(queue[0].id);
    }
    plannedQueue.current = { key, ids: picked };
    return picked.slice(0, count);
  }

  function getUpcomingIds(count = 3): string[] {
    const upcoming = getManualUpcomingIds(count);
    if (upcoming.length >= count || !s.auto || s.repeat === 1) {
      return upcoming.slice(0, count);
    }
    for (const candidate of automixTracks) {
      if (candidate.id !== s.id && !upcoming.includes(candidate.id)) {
        upcoming.push(candidate.id);
        if (upcoming.length >= count) break;
      }
    }
    return upcoming;
  }

  function nextTrack() {
    const nextId = getUpcomingIds(1)[0];
    if (!nextId) return undefined;
    return tracks.find((x) => x.id === nextId);
  }

  useEffect(() => {
    if (!s.shuffle) plannedQueue.current = null;
    if (!cloud || !playing || buffering) {
      preloadRun.current?.abort.abort();
      preloadRun.current = null;
      return;
    }
    const targets = getUpcomingIds(3).filter(
      (id) => !id.startsWith("local:") && !audioCache.current.has(id),
    );
    const idsKey = targets.join(",");
    if (!targets.length) {
      preloadRun.current?.abort.abort();
      preloadRun.current = null;
      return;
    }
    if (preloadRun.current?.idsKey === idsKey) return;
    preloadRun.current?.abort.abort();
    const ac = new AbortController();
    preloadRun.current = { idsKey, abort: ac };

    (async () => {
      for (const id of targets) {
        if (ac.signal.aborted) break;
        if (audioCache.current.has(id)) continue;
        try {
          const blob = await fetchTrackBlob(id, ac.signal);
          if (ac.signal.aborted) break;
          if (blob) setCachedAudio(id, blob, s.id);
        } catch {
          if (ac.signal.aborted) break;
        }
      }
      if (preloadRun.current?.abort === ac) {
        preloadRun.current = null;
      }
    })();
  }, [
    playing,
    buffering,
    s.auto,
    s.repeat,
    s.shuffle,
    s.id,
    s.queue,
    automixIdsKey,
    cloudTracks,
    localTracks,
    cloud,
    showLocal,
  ]);
  useEffect(() => () => preloadRun.current?.abort.abort(), []);

  function step(dir: number, end = false) {
    const a = audio.current!;
    if (end && s.repeat === 1 && t) {
      H(0);
      a.currentTime = 0;
      play(t);
      return;
    }

    const rows = resolve(s.queue),
      i = rows.findIndex((x) => x.id === s.id);
    if (!rows.length) {
      if (!end && t) {
        H(0);
        a.currentTime = 0;
        play(t);
      }
      return;
    }
    if (dir > 0) {
      if (!end && s.repeat === 1 && rows.length === 1) {
        H(0);
        a.currentTime = 0;
        play(rows[0]);
        return;
      }
      const manualId = getManualUpcomingIds(1)[0];
      const nextManual = manualId
        ? tracks.find((tr) => tr.id === manualId)
        : undefined;
      if (nextManual) {
        if (nextManual.id === s.id) {
          H(0);
          a.currentTime = 0;
        }
        play(nextManual);
        return;
      }
      if (s.auto) {
        const pick = automixTracks[0] || recommend();
        if (pick) {
          patch({ queue: Array.from(new Set([...s.queue, pick.id])) });
          play(pick);
          return;
        }
      }
      if (end) return;
      if (rows[0]) {
        if (rows[0].id === s.id) {
          H(0);
          a.currentTime = 0;
        }
        play(rows[0]);
      }
      return;
    }
    const prevIdx = i <= 0 ? rows.length - 1 : i - 1;
    const x = rows[prevIdx];
    if (!x) return;
    if (x.id === s.id) {
      H(0);
      a.currentTime = 0;
    }
    play(x);
  }

  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session) return;
    if (!t) {
      session.metadata = null;
      return;
    }
    session.metadata = new MediaMetadata({
      title: t.title || "Untitled track",
      artist: t.artist || "Unknown artist",
      album: t.album || "",
      artwork: [{ src: cover(t) }],
    });
  }, [t?.id, t?.title, t?.artist, t?.album, t?.art, badArt]);

  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session) return;
    session.playbackState = !t ? "none" : playing ? "playing" : "paused";
    return () => { session.playbackState = "none"; };
  }, [playing, t?.id]);

  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || !t) return;
    const registered: MediaSessionAction[] = [];
    function bind(action: MediaSessionAction, handler: MediaSessionActionHandler) {
      try {
        session.setActionHandler(action, handler);
        registered.push(action);
      } catch { /* Some browsers expose only the basic transport controls. */ }
    }
    bind("nexttrack", () => step(1));
    bind("previoustrack", () => step(-1));
    bind("play", () => play(t));
    bind("pause", () => audio.current?.pause());
    bind("seekto", ({ seekTime }) => {
      const player = audio.current;
      if (player && seekTime != null && Number.isFinite(player.duration)) {
        player.currentTime = Math.max(0, Math.min(player.duration, seekTime));
      }
    });
    return () => {
      for (const action of registered) session.setActionHandler(action, null);
    };
  }, [s, cloudTracks, localTracks, cloud, showLocal, badArt]);

  async function add(files: File[]) {
    if (!ready) return M("Wait for the library to load.");
    if (!files.length) return;
    if (cloud) {
      if (
        !confirm(
          "Upload " + files.length + " file(s) to STILL Music on Google Drive?",
        )
      )
        return;
      const pending = new Set<string>();
      const notes: string[] = [];
      let addedNow = 0;
      for (const f of files) {
        const ext = f.name.split(".").pop()?.toLowerCase() || "";
        if (!allowedExts.has(ext) || f.size === 0) {
          notes.push(
            f.name + " — Choose a valid MP3, FLAC, AAC, M4A, or WAV file.",
          );
          continue;
        }
        M("Uploading " + f.name + " to Drive…");
        try {
          const response = await fetch("/api?upload", {
            method: "POST",
            headers: {
              "Content-Type": "application/octet-stream",
              "X-File-Name": encodeURIComponent(f.name),
            },
            body: f,
          });
          if (!response.ok) {
            notes.push(f.name + " — " + (await response.text()));
            continue;
          }
          const payload = (await response.json()) as {
            id: string;
            indexed?: boolean;
            track?: Track;
          };
          const uploadedId = payload.id;
          if (f.size <= MAX_TRACK_BLOB_BYTES) {
            setCachedAudio(uploadedId, f, s.id);
          }
          const optimisticTrack: Track = payload.track || {
            id: uploadedId,
            title: f.name.replace(/\.\w+$/, ""),
            artist: "Unknown artist",
          };
          addedNow++;
          if (payload.indexed) {
            pendingUploads.current.delete(uploadedId);
          } else {
            pendingUploads.current.set(uploadedId, {
              track: optimisticTrack,
              expires: Date.now() + 300_000,
            });
            pending.add(uploadedId);
          }
          setCloudTracks((old) => {
            const next = [
              optimisticTrack,
              ...old.filter((item) => item.id !== uploadedId),
            ];
            set("cloud:tracks", next).catch(() => {});
            return next;
          });
        } catch {
          notes.push(f.name + " — check Drive before retrying");
        }
      }
      if (pending.size) {
        M("Uploaded to Drive. Syncing metadata…");
        api("scan", {}).catch(() => {});
        for (let i = 0; i < 6 && pending.size; i++) {
          await new Promise((done) => setTimeout(done, 1500));
          try {
            const rows: Track[] = await api("tracks=0&limit=50");
            const fresh = rows.filter((x) => pending.delete(x.id));
            if (fresh.length) {
              for (const x of fresh) pendingUploads.current.delete(x.id);
              setCloudTracks((old) => {
                const next = [
                  ...fresh,
                  ...old.filter((item) => !fresh.some((x) => x.id === item.id)),
                ];
                set("cloud:tracks", next).catch(() => {});
                return next;
              });
            }
          } catch {
            break;
          }
        }
      }
      if (addedNow) {
        notes.unshift(
          addedNow + (addedNow === 1 ? " track added." : " tracks added."),
        );
      }
      if (notes.length) M(notes.join(" · "));
      return;
    }
    for (const f of files) {
      const ext = f.name.split(".").pop()?.toLowerCase() || "";
      if (!allowedExts.has(ext) && !f.type.startsWith("audio/")) {
        M(
          'Unsupported file "' +
            f.name +
            '". Choose an MP3, FLAC, AAC, M4A, or WAV file.',
        );
        continue;
      }
      if (f.size === 0) {
        M('File "' + f.name + '" is empty.');
        continue;
      }
      try {
        M("Reading " + f.name);
        const id =
          "local:" +
          Array.from(
            new Uint8Array(
              await crypto.subtle.digest("SHA-256", await f.arrayBuffer()),
            ),
          ).join("-");
        if (await get(id)) {
          M("Already imported");
          continue;
        }
        const { parseBlob } = await import("music-metadata");
        const { common: c, format } = await parseBlob(f);
        const pic = c.picture?.[0];
        const row: Track = {
          id,
          title: c.title || f.name.replace(/\.\w+$/, ""),
          artist: c.artist || "Unknown artist",
          genre: c.genres?.[0],
          album: c.album,
          year: c.year?.toString(),
          duration: format.duration,
          art:
            pic && pic.data.length < 2000000
              ? "data:" +
                pic.format +
                ";base64," +
                btoa(
                  Array.from(pic.data, (n) => String.fromCharCode(n)).join(""),
                )
              : undefined,
        };
        await set(id, f);
        await set("track:" + id, row);
        setLocalTracks((old) => [row, ...old]);
        M("");
      } catch {
        M(
          'Could not read "' +
            f.name +
            '". Please choose a valid MP3, FLAC, AAC, M4A, or WAV audio file.',
        );
      }
    }
  }

  function openEditModal(x: Track) {
    setModal({
      type: "editTrack",
      track: x,
      title: x.title || "",
      artist: x.artist || "",
      album: x.album || "",
      genre: x.genre || "",
      year: x.year || "",
      art: x.art && x.art.startsWith("https://") ? x.art : "",
      clearArt: false,
      error: "",
      saving: false,
    });
  }

  async function saveEditModal() {
    if (!modal || modal.type !== "editTrack") return;
    const title = modal.title.trim();
    const artist = modal.artist.trim();
    const album = modal.album.trim();
    const genre = modal.genre.trim();
    const year = modal.year.trim();
    const artInput = modal.art.trim();
    if (!title) {
      setModal({ ...modal, error: "Title is required." });
      return;
    }
    if (!artist) {
      setModal({ ...modal, error: "Artist is required." });
      return;
    }
    if (artInput && !isValidHttpsUrl(artInput)) {
      setModal({
        ...modal,
        error: "Artwork URL must be a valid https:// URL.",
      });
      return;
    }
    const nextArt = modal.clearArt
      ? undefined
      : artInput || modal.track.art || undefined;
    const row: Track = {
      ...modal.track,
      title,
      artist,
      album: album || undefined,
      genre: genre || undefined,
      year: year || undefined,
      art: nextArt,
    };
    setModal({ ...modal, saving: true, error: "" });
    try {
      if (row.id.startsWith("local:")) {
        await set("track:" + row.id, row);
        setLocalTracks((old) => old.map((v) => (v.id === row.id ? row : v)));
      } else {
        await api("edit", {
          ...row,
          art: modal.clearArt ? undefined : artInput || undefined,
          clearArt: modal.clearArt,
        });
        setCloudTracks((old) => {
          const next = old.map((v) => (v.id === row.id ? row : v));
          set("cloud:tracks", next).catch(() => {});
          return next;
        });
        if (artInput || modal.clearArt) {
          fetch("/api?art=" + encodeURIComponent(row.id), {
            cache: "reload",
          }).catch(() => {});
        }
      }
      if (artInput) {
        setBadArt((old) => {
          if (!old[artInput]) return old;
          const next = { ...old };
          delete next[artInput];
          return next;
        });
      }
      setModal(null);
    } catch (e) {
      setModal((cur) =>
        cur && cur.type === "editTrack"
          ? {
              ...cur,
              saving: false,
              error: e instanceof Error ? e.message : String(e),
            }
          : cur,
      );
    }
  }

  function addTrackToPlaylist(name: string, trackId: string) {
    const trimmed = name.trim();
    if (!isValidPlaylistName(trimmed)) return false;
    patch({
      lists: {
        ...s.lists,
        [trimmed]: Array.from(new Set([...(s.lists[trimmed] || []), trackId])),
      },
    });
    return true;
  }

  function createPlaylist(name: string, seedIds?: string[]) {
    const trimmed = name.trim();
    if (!trimmed) return "Enter a playlist name.";
    if (!isValidPlaylistName(trimmed)) return "Invalid playlist name.";
    if (Object.prototype.hasOwnProperty.call(s.lists, trimmed))
      return 'A playlist named "' + trimmed + '" already exists.';
    patch({ lists: { ...s.lists, [trimmed]: seedIds || [] } });
    L(trimmed);
    return "";
  }

  function savePlaylistMeta(oldName: string, newName: string, description: string) {
    if (isYearlyMixName(oldName, prefs.yearlyMixes))
      return "Yearly mixes are permanent and cannot be renamed.";
    const trimmed = newName.trim();
    if (!trimmed) return "Enter a playlist name.";
    if (!isValidPlaylistName(trimmed)) return "Invalid playlist name.";
    if (trimmed !== oldName && Object.prototype.hasOwnProperty.call(s.lists, trimmed))
      return 'A playlist named "' + trimmed + '" already exists.';
    if (trimmed !== oldName) {
      const nextLists: Record<string, string[]> = {};
      for (const [k, v] of Object.entries(s.lists)) {
        nextLists[k === oldName ? trimmed : k] = v;
      }
      patch({ lists: nextLists });
      if (list === oldName) L(trimmed);
    }
    const nextDescs = { ...(prefsRef.current.playlistDescriptions || {}) };
    if (trimmed !== oldName) delete nextDescs[oldName];
    const cleanDesc = description.trim().slice(0, 300);
    if (cleanDesc) nextDescs[trimmed] = cleanDesc;
    else delete nextDescs[trimmed];
    const nextPrefs = { ...prefsRef.current, playlistDescriptions: nextDescs };
    remember(nextPrefs);
    if (cloudRef.current && sessionVerifiedRef.current && cloudStateReady.current) {
      void pushCloudState(false, undefined, undefined, nextPrefs);
    }
    return "";
  }

  function renamePlaylist(oldName: string, newName: string) {
    return savePlaylistMeta(
      oldName,
      newName,
      prefsRef.current.playlistDescriptions?.[oldName] || "",
    );
  }

  function removeFromPlaylist(name: string, trackIds: string[]) {
    if (isYearlyMixName(name, prefs.yearlyMixes)) {
      M(`"${name}" is a permanent yearly playlist.`);
      return;
    }
    const drop = new Set(trackIds);
    const next = (s.lists[name] || []).filter((id) => !drop.has(id));
    patch({ lists: { ...s.lists, [name]: next } });
    setPlSelected((cur) => cur.filter((id) => !drop.has(id)));
    M(
      trackIds.length === 1
        ? "Removed from playlist"
        : `Removed ${trackIds.length} tracks from playlist`,
    );
  }

  function moveInPlaylist(name: string, trackId: string, toTop: boolean) {
    if (isYearlyMixName(name, prefs.yearlyMixes)) return;
    const cur = [...(s.lists[name] || [])];
    const idx = cur.indexOf(trackId);
    if (idx < 0) return;
    cur.splice(idx, 1);
    if (toTop) cur.unshift(trackId);
    else cur.push(trackId);
    patch({ lists: { ...s.lists, [name]: cur } });
  }

  function applyDragTransform(
    drag: NonNullable<typeof dragRow.current>,
  ) {
    if (!drag.listRoot) return;
    const attr = drag.kind === "playlist" ? "data-pl-id" : "data-queue-id";
    const escaped = drag.id.replace(/["\\]/g, "\\$&");
    const el = drag.listRoot.querySelector<HTMLElement>(
      `[${attr}="${escaped}"]`,
    );
    if (!el) return;
    if (drag.rowEl && drag.rowEl !== el) {
      drag.rowEl.style.transform = "";
    }
    const r = el.getBoundingClientRect();
    const layoutCenter = r.top + r.height / 2 - drag.offsetY;
    const nextOffset = drag.lastY - drag.grabOffsetCenter - layoutCenter;
    drag.offsetY = nextOffset;
    const scale = drag.kind === "playlist" ? 1.015 : 1.025;
    el.style.transform = `translate3d(0, ${nextOffset}px, 0) scale(${scale})`;
    drag.rowEl = el;
  }

  function checkDragSwap(drag: NonNullable<typeof dragRow.current>) {
    if (!drag.active || drag.awaitingCommit || !drag.listRoot) return;
    const attr = drag.kind === "playlist" ? "data-pl-id" : "data-queue-id";
    const items = Array.from(
      drag.listRoot.querySelectorAll<HTMLElement>(`[${attr}]`),
    );
    const currentIds =
      drag.kind === "playlist" && drag.plName
        ? Array.from(new Set(sRef.current.lists[drag.plName] || []))
        : Array.from(new Set(sRef.current.queue));
    const fromIdx = currentIds.indexOf(drag.id);
    if (fromIdx < 0) return;

    let targetIdx = -1;
    for (const node of items) {
      const targetId = node.getAttribute(attr);
      if (!targetId || targetId === drag.id) continue;
      const toIdx = currentIds.indexOf(targetId);
      if (toIdx < 0) continue;
      const r = node.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      if (toIdx > fromIdx && drag.lastY > mid) {
        if (toIdx > targetIdx) targetIdx = toIdx;
      } else if (toIdx < fromIdx && drag.lastY < mid) {
        if (targetIdx === -1 || toIdx < targetIdx) targetIdx = toIdx;
      }
    }
    if (targetIdx < 0 || targetIdx === fromIdx) return;

    currentIds.splice(fromIdx, 1);
    currentIds.splice(targetIdx, 0, drag.id);
    drag.awaitingCommit = true;
    drag.moved = true;
    if (drag.swapTimer) clearTimeout(drag.swapTimer);
    drag.swapTimer = setTimeout(() => {
      if (dragRow.current === drag) drag.awaitingCommit = false;
    }, 120);
    if (drag.kind === "playlist" && drag.plName) {
      patch({
        lists: { ...sRef.current.lists, [drag.plName]: currentIds },
      });
    } else {
      patch({ queue: currentIds });
    }
  }

  function beginRowDrag(opts: {
    kind: "queue" | "playlist";
    id: string;
    plName?: string;
    pointerId: number;
    clientY: number;
    pointerType: string;
    listRoot: HTMLElement | null;
    scrollBox: Element | null;
    gripEl: HTMLElement | null;
    immediate: boolean;
  }) {
    const {
      kind,
      id,
      plName,
      clientY,
      listRoot,
      scrollBox,
      gripEl,
      immediate,
    } = opts;
    if (!listRoot) return;
    if (kind === "playlist" && (!plName || isYearlyMixName(plName, prefsRef.current.yearlyMixes))) {
      return;
    }
    dragCleanupRef.current?.();
    stopHold();

    const attr = kind === "playlist" ? "data-pl-id" : "data-queue-id";
    const escaped = id.replace(/["\\]/g, "\\$&");
    const rowEl = listRoot.querySelector<HTMLElement>(`[${attr}="${escaped}"]`);
    if (!rowEl) return;

    const drag: NonNullable<typeof dragRow.current> = {
      id,
      kind,
      plName,
      startY: clientY,
      lastY: clientY,
      offsetY: 0,
      grabOffsetCenter: 0,
      active: false,
      moved: false,
      awaitingCommit: false,
      listRoot,
      scrollBox,
      rowEl,
      gripEl,
      swapTimer: null,
      rafId: null,
    };
    dragRow.current = drag;
    const prevUserSelect = document.body.style.userSelect;
    const prevTouchAction = document.body.style.touchAction;

    const tickScroll = () => {
      if (dragRow.current !== drag || !drag.active) return;
      const box = drag.scrollBox || document.scrollingElement;
      if (box) {
        const isDoc = box === document.scrollingElement;
        const rect = isDoc
          ? { top: 0, bottom: window.innerHeight }
          : box.getBoundingClientRect();
        const edge = isDoc ? 92 : 68;
        let delta = 0;
        if (drag.lastY < rect.top + edge) {
          delta = -Math.max(5, Math.round((rect.top + edge - drag.lastY) * 0.25));
        } else if (drag.lastY > rect.bottom - edge) {
          delta = Math.max(5, Math.round((drag.lastY - (rect.bottom - edge)) * 0.25));
        }
        if (delta !== 0) {
          box.scrollBy(0, delta);
          applyDragTransform(drag);
          checkDragSwap(drag);
        }
      }
      drag.rafId = requestAnimationFrame(tickScroll);
    };

    const activate = () => {
      if (dragRow.current !== drag || drag.active) return;
      const liveEl = drag.listRoot?.querySelector<HTMLElement>(
        `[${attr}="${escaped}"]`,
      );
      if (!liveEl) {
        cleanup();
        return;
      }
      const r = liveEl.getBoundingClientRect();
      drag.rowEl = liveEl;
      drag.grabOffsetCenter = drag.lastY - (r.top + r.height / 2);
      drag.offsetY = 0;
      drag.active = true;
      document.body.style.userSelect = "none";
      if (opts.pointerType !== "mouse") {
        document.body.style.touchAction = "none";
      }
      if (drag.gripEl) drag.gripEl.dataset.active = "yes";
      if (kind === "playlist") setDraggingPlId(id);
      else setDraggingId(id);
      try {
        navigator.vibrate?.(12);
      } catch {
        // Optional haptic feedback.
      }
      applyDragTransform(drag);
      drag.rafId = requestAnimationFrame(tickScroll);
    };

    const onMove = (e: PointerEvent) => {
      if (dragRow.current !== drag) return;
      drag.lastY = e.clientY;
      if (!drag.active) {
        if (Math.abs(e.clientY - drag.startY) > 8) {
          cleanup();
        }
        return;
      }
      e.preventDefault();
      applyDragTransform(drag);
      checkDragSwap(drag);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (dragRow.current === drag && drag.active && e.cancelable) {
        e.preventDefault();
      }
    };

    const cleanup = () => {
      stopHold();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      window.removeEventListener("blur", onEnd);
      if (drag.swapTimer) {
        clearTimeout(drag.swapTimer);
        drag.swapTimer = null;
      }
      if (drag.rafId !== null) {
        cancelAnimationFrame(drag.rafId);
        drag.rafId = null;
      }
      if (drag.rowEl) drag.rowEl.style.transform = "";
      if (drag.gripEl) delete drag.gripEl.dataset.active;
      document.body.style.userSelect = prevUserSelect;
      document.body.style.touchAction = prevTouchAction;
      if (dragRow.current === drag) {
        if (drag.active || drag.moved) {
          suppressRowClick.current = true;
          setTimeout(() => {
            suppressRowClick.current = false;
          }, 180);
        }
        dragRow.current = null;
        setDraggingPlId("");
        setDraggingId("");
      }
      if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null;
    };

    const onEnd = () => cleanup();

    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    window.addEventListener("blur", onEnd);

    if (immediate) {
      activate();
    } else {
      hold.current = setTimeout(activate, 220);
    }
  }

  useLayoutEffect(() => {
    const drag = dragRow.current;
    if (!drag || !drag.active) return;
    drag.awaitingCommit = false;
    if (drag.swapTimer) {
      clearTimeout(drag.swapTimer);
      drag.swapTimer = null;
    }
    applyDragTransform(drag);
  }, [s.lists, s.queue]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  function playlistGrip(plName: string, id: string) {
    return (
      <button
        type="button"
        className="queue-grip ytm-pl-grip"
        title="Drag to reorder"
        aria-label="Drag track to reorder"
        onPointerDown={(e) => {
          if (e.pointerType === "mouse" && e.button !== 0) return;
          e.stopPropagation();
          e.preventDefault();
          const el = e.currentTarget;
          beginRowDrag({
            kind: "playlist",
            id,
            plName,
            pointerId: e.pointerId,
            clientY: e.clientY,
            pointerType: e.pointerType,
            listRoot: el.closest(".ytm-pl-tracklist"),
            scrollBox: document.scrollingElement,
            gripEl: el,
            immediate: true,
          });
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        ⠿
      </button>
    );
  }

  function deletePlaylist(name: string) {
    if (isYearlyMixName(name, prefs.yearlyMixes)) {
      M(`"${name}" is a permanent yearly playlist and cannot be deleted.`);
      return;
    }
    const nextLists = { ...s.lists };
    delete nextLists[name];
    patch({ lists: nextLists });
    if (list === name) L("");
    if (
      autoMixCandidates.some((m) => m.title === name) &&
      !(prefs.dismissedAutoMixes || []).includes(name)
    ) {
      remember({
        ...prefs,
        dismissedAutoMixes: [...(prefs.dismissedAutoMixes || []), name].slice(
          -50,
        ),
      });
    }
  }

  const trimmedQ = q.trim().toLowerCase();
  const matches = useMemo(
    () => (trimmedQ ? searchLibrary(tracks, q) : []),
    [tracks, q, trimmedQ],
  );

  function mapSpotifyItems(items: unknown): Track[] {
    if (!Array.isArray(items)) return [];
    return items
      .filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
      .map((item) => {
        const trackId = String(item.trackId || "");
        const durationMs = Number(item.durationMs || 0);
        return {
          id: trackId,
          title: String(item.title || "Untitled track"),
          artist: String(item.artist || "Unknown artist"),
          album: item.album ? String(item.album) : "",
          art: item.art ? String(item.art) : undefined,
          duration: durationMs > 0 ? Math.round(durationMs / 1000) : undefined,
          source: "spotify:" + trackId,
        };
      })
      .filter((t) => !!t.id);
  }

  async function makeClientTrackId(
    artist: string,
    title: string,
  ): Promise<string> {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return "";
    const bytes = new TextEncoder().encode(
      `${artist.toLowerCase().trim()}|${title.toLowerCase().trim()}`,
    );
    const digest = await subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, 22);
  }

  async function searchItunesDirect(
    query: string,
    country: string | undefined,
    signal?: AbortSignal,
  ): Promise<Track[]> {
    if (!globalThis.crypto?.subtle) return [];
    const countryParam = country ? `&country=${encodeURIComponent(country)}` : "";
    const localAc = new AbortController();
    const onParentAbort = () => localAc.abort();
    if (signal?.aborted) localAc.abort();
    else signal?.addEventListener("abort", onParentAbort, { once: true });
    const timeoutId = setTimeout(() => localAc.abort(), 6000);
    let res: Response;
    try {
      res = await fetch(
        `https://itunes.apple.com/search?term=${encodeURIComponent(query)}${countryParam}&media=music&entity=song&limit=15`,
        { signal: localAc.signal },
      );
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new Error("iTunes search timed out");
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener("abort", onParentAbort);
    }
    if (!res.ok) throw new Error("iTunes search unavailable");
    const data = (await res.json()) as { results?: Record<string, unknown>[] };
    const results = Array.isArray(data?.results) ? data.results : [];
    const mapped = await Promise.all(
      results.map(async (t) => {
        const title = String(t.trackName || "Unknown").trim();
        const artist = String(t.artistName || "Unknown").trim();
        const id = await makeClientTrackId(artist, title);
        const rawArt = String(t.artworkUrl100 || "");
        const art = rawArt
          ? rawArt.replace("100x100bb", "1000x1000bb")
          : undefined;
        const durationMs = Number(t.trackTimeMillis || 0);
        return {
          id,
          title,
          artist,
          album: String(t.collectionName || ""),
          art,
          duration: durationMs > 0 ? Math.round(durationMs / 1000) : undefined,
          source: "spotify:" + id,
        } as Track;
      }),
    );
    const seen = new Set<string>();
    return mapped.filter((t) => {
      if (!t.id || seen.has(t.id)) return false;
      seen.add(t.id);
      return true;
    });
  }

  async function fetchSpotifyTracks(
    query: string,
    signal?: AbortSignal,
  ): Promise<Track[]> {
    let anyOk = false;
    let lastError: string | null = null;

    // 1. iTunes India (direct from browser, 1000x1000bb artwork)
    try {
      const inRows = await searchItunesDirect(query, "IN", signal);
      anyOk = true;
      if (inRows.length > 0) return inRows;
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") throw e;
      lastError = (e as Error)?.message || "iTunes search unavailable";
    }

    // 2. JioSaavn (via Worker proxy since JioSaavn has no CORS headers)
    try {
      const res = await fetch(
        "/api/spotify-search?q=" +
          encodeURIComponent(query) +
          "&source=jiosaavn",
        { cache: "no-store", signal },
      );
      const data = await res.json().catch(() => null);
      if (res.ok) {
        anyOk = true;
        const saavnRows = mapSpotifyItems(data);
        if (saavnRows.length > 0) return saavnRows;
      } else if (data && typeof data.error === "string") {
        lastError = data.error;
      }
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") throw e;
      lastError = (e as Error)?.message || "JioSaavn search unavailable";
    }

    // 3. iTunes Global (direct from browser)
    try {
      const globalRows = await searchItunesDirect(query, undefined, signal);
      anyOk = true;
      if (globalRows.length > 0) return globalRows;
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") throw e;
      lastError = (e as Error)?.message || "iTunes search unavailable";
    }

    if (!anyOk && lastError) {
      throw new Error(lastError);
    }
    return [];
  }

  function searchSpotifyNow() {
    if (trimmedQ.length < 2 || searching) return;
    setSearching(true);
    fetchSpotifyTracks(q.trim())
      .then((rows) => {
        E(rows);
        M("");
      })
      .catch((e: Error) => M(e.message || String(e)))
      .finally(() => setSearching(false));
  }

  function findLibraryMatch(ext: Track, library: Track[]): Track | undefined {
    const VERSION_TAGS = [
      "remix",
      "slowed",
      "reverb",
      "lofi",
      "lo-fi",
      "mashup",
      "live",
      "acoustic",
      "instrumental",
      "karaoke",
      "unplugged",
      "reprise",
      "extended",
      "dance mix",
      "nightcore",
      "8d",
      "sped up",
      "cover",
    ];
    const versionKey = (raw: string) => {
      const s = raw.toLowerCase();
      return VERSION_TAGS.filter((tag) => s.includes(tag)).join("|");
    };
    const normTitle = (raw: string) =>
      raw
        .toLowerCase()
        .replace(/[\(\[][^\)\]]*(from |feat\.?|ft\.?|original|motion picture|soundtrack|ost)[^\)\]]*[\)\]]/gi, " ")
        .replace(/\s+-\s+(single|ep)$/i, "")
        .replace(/\bfrom\s+["']?[^"'\(\)\[\]-]+["']?$/i, "")
        .replace(/[^a-z0-9\u0900-\u097f]+/g, " ")
        .trim();
    const artistTokens = (raw: string) =>
      new Set(
        raw
          .toLowerCase()
          .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b|\band\b|\||\/|;/i)
          .map((part) => part.replace(/[^a-z0-9\u0900-\u097f]+/g, " ").trim())
          .filter(
            (part) =>
              part.length >= 2 &&
              part !== "unknown artist" &&
              part !== "unknown" &&
              part !== "various artists",
          ),
      );

    const extBase = normTitle(ext.title || "");
    if (!extBase) return undefined;
    const extVer = versionKey(ext.title || "");
    const extArtists = artistTokens(ext.artist || "");
    const extFull = (ext.title || "").trim().toLowerCase();

    let best: Track | undefined;
    let bestScore = 0;
    for (const lib of library) {
      if (lib.source) continue;
      if (normTitle(lib.title || "") !== extBase) continue;
      if (versionKey(lib.title || "") !== extVer) continue;
      const libArtists = artistTokens(lib.artist || "");
      const hasOverlap =
        libArtists.size === 0 ||
        Array.from(extArtists).some(
          (a) =>
            libArtists.has(a) ||
            Array.from(libArtists).some((b) => b.includes(a) || a.includes(b)),
        );
      if (!hasOverlap) continue;
      let score = 10;
      if ((lib.title || "").trim().toLowerCase() === extFull) score += 5;
      if (Array.from(extArtists).some((a) => libArtists.has(a))) score += 3;
      if (score > bestScore) {
        bestScore = score;
        best = lib;
      }
    }
    return best;
  }

  async function updateLibraryTrackArt(ext: Track, libTrack: Track) {
    const id = ext.id;
    if (!id || addStatus[id] === "updating") return;
    const newArt = (ext.art || "").trim();
    if (!newArt || !isValidHttpsUrl(newArt)) {
      M("No high-resolution HTTPS artwork available for this result.");
      return;
    }
    setAddStatus((cur) => ({ ...cur, [id]: "updating" }));
    try {
      const updatedRow: Track = {
        ...libTrack,
        art: newArt,
      };
      if (libTrack.id.startsWith("local:")) {
        await set("track:" + libTrack.id, updatedRow);
        setLocalTracks((old) =>
          old.map((v) => (v.id === libTrack.id ? updatedRow : v)),
        );
      } else {
        if (cloud) {
          await api("edit", {
            id: libTrack.id,
            title: libTrack.title,
            artist: libTrack.artist,
            album: libTrack.album,
            year: libTrack.year,
            genre: libTrack.genre,
            duration: libTrack.duration,
            art: newArt,
            clearArt: false,
          });
        } else {
          await api("update-art", {
            id: libTrack.id,
            art: newArt,
          });
        }
        setCloudTracks((old) => {
          const next = old.map((v) => (v.id === libTrack.id ? updatedRow : v));
          if (cloud) set("cloud:tracks", next).catch(() => {});
          else set("public:tracks", next).catch(() => {});
          return next;
        });
      }
      setBadArt((old) => {
        const next = { ...old };
        let changed = false;
        if (libTrack.art && next[libTrack.art]) {
          delete next[libTrack.art];
          changed = true;
        }
        if (next[newArt]) {
          delete next[newArt];
          changed = true;
        }
        return changed ? next : old;
      });
      setAddStatus((cur) => ({ ...cur, [id]: "updated" }));
      M('Updated artwork for "' + (libTrack.title || "track") + '".');
    } catch (e) {
      setAddStatus((cur) => ({ ...cur, [id]: "failed" }));
      M((e as Error)?.message || "Could not update artwork.");
    }
  }

  async function addSpotifyTrack(x: Track) {
    const id = x.id;
    if (!id || addStatus[id] === "adding") return;
    setAddStatus((cur) => ({ ...cur, [id]: "adding" }));
    try {
      const res = await fetch("/api/add-track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          trackId: id,
          title: x.title || "Untitled track",
          artist: x.artist || "Unknown artist",
          ...(x.art ? { art: x.art } : {}),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        status?: string;
        error?: string;
        retryable?: boolean;
      } | null;
      if (res.ok && data?.status === "uploaded") {
        setAddStatus((cur) => ({ ...cur, [id]: "uploaded" }));
        M('Uploaded "' + (x.title || "track") + '" to STILL Music.');
        // Refresh the visible catalog in the background so the newly added song appears.
        api("init")
          .then(async (initRes: { tracks?: Track[] }) => {
            const rows = [...(initRes.tracks || [])];
            if (rows.length === 500) {
              for (let offset = 500; ; offset += 500) {
                const batch: Track[] = await api(
                  "tracks=" + offset + "&limit=500",
                );
                rows.push(...batch);
                if (batch.length < 500) break;
              }
            }
            if (rows.length) {
              setCloudTracks(rows);
              set(cloud ? "cloud:tracks" : "public:tracks", rows).catch(
                () => {},
              );
            }
          })
          .catch(() => {});
      } else if (res.ok && data?.status === "already_exists") {
        setAddStatus((cur) => ({ ...cur, [id]: "exists" }));
        M('"' + (x.title || "Track") + '" is already in your library.');
      } else {
        setAddStatus((cur) => ({ ...cur, [id]: "failed" }));
        M(
          data?.error ||
            (data?.retryable
              ? "Music server temporarily unavailable. Please retry."
              : "Could not add track."),
        );
      }
    } catch {
      setAddStatus((cur) => ({ ...cur, [id]: "failed" }));
      M("Network error while adding track. Please try again.");
    }
  }

  useEffect(() => {
    E([]);
    setSearching(false);
    if (
      page !== 1 ||
      trimmedQ.length < 2 ||
      (searchTab !== "spotify" && matches.length > 0)
    )
      return;
    let active = true;
    const ac = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      fetchSpotifyTracks(q.trim(), ac.signal)
        .then((rows) => {
          if (active) {
            E(rows);
            M("");
            setSearching(false);
          }
        })
        .catch((e: Error & { name?: string }) => {
          if (!active || e.name === "AbortError") return;
          setSearching(false);
          M(e.message || String(e));
        });
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
      ac.abort();
    };
  }, [q, page, searchTab, matches.length, trimmedQ]);

  useEffect(() => {
    if (!cloud || page !== 5) return;
    const refresh = () =>
      api("requests")
        .then((rows) => {
          J(rows);
          if (
            rows.some(
              (x: Track) =>
                x.status === "Available" &&
                !tracksRef.current.some(
                  (t) => t.title === x.title && t.artist === x.artist,
                ),
            )
          )
            M(
              "A requested track is available. Sync Drive or reload to refresh your library.",
            );
        })
        .catch((e) => M(e instanceof Error ? e.message : String(e)));
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => clearInterval(timer);
  }, [page, cloud]);

  // Mood / Genre filter chips derived from actual library metadata
  const isGuestPublic = !cloud && cloudTracks.length > 0;
  const genreCounts = new Map<string, number>();
  for (const item of tracks) {
    if (isHomeHiddenArtist(item)) continue;
    const g = item.genre?.trim();
    if (isCleanGenre(g)) genreCounts.set(g!, (genreCounts.get(g!) || 0) + 1);
  }
  const topGenres = Array.from(genreCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 7)
    .map(([name]) => name);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null),
    origin = useRef([0, 0]),
    suppress = useRef(false);
  const stopHold = () => {
    if (hold.current) clearTimeout(hold.current);
  };
  useEffect(() => {
    if (localStorage.getItem("still:signedIn") === "1") {
      const saved = safeJson<typeof prefs>(localStorage.getItem("still-dial"));
      if (saved) {
        setPrefs((current) => ({ ...current, ...saved }));
        setDialSnapshot(dialScores({ ...emptyPrefs, ...saved }));
      }
    }
    const query = new URLSearchParams(location.search).get("song");
    if (query) {
      go(1);
      Q(query);
    }
  }, []);
  const { speedDialTracks, quickPicks } = useMemo(() => {
    const hashScore = (key: string) => {
      let h = 2166136261;
      for (let i = 0; i < key.length; i++) {
        h ^= key.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return ((h >>> 0) % 10000) / 10000;
    };
    const splitArtists = (artist = "") =>
      artist
        .toLowerCase()
        .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b|\|/i)
        .map((part) => part.trim())
        .filter((part) => part.length >= 3);

    const homePool = tracks.filter((x) => !isHomeHiddenArtist(x));

    // Guests get a purely random Home feed (zero personalization from owner preferences).
    if (!cloud && cloudTracks.length > 0) {
      const shuffled = homePool
        .map((x) => ({ x, score: hashScore(`${sessionSeed}:guest:${x.id}`) }))
        .sort((a, b) => b.score - a.score);
      const diversified: Track[] = [];
      const recentArtists: string[] = [];
      const waiting = [...shuffled];
      while (waiting.length) {
        let pickIdx = 0;
        if (recentArtists.length > 0 && waiting.length > 1) {
          const alt = waiting.findIndex(
            (entry, i) =>
              i <= 12 &&
              !recentArtists.includes(
                (entry.x.artist || "").trim().toLowerCase(),
              ),
          );
          if (alt > 0) pickIdx = alt;
        }
        const [picked] = waiting.splice(pickIdx, 1);
        diversified.push(picked.x);
        recentArtists.push((picked.x.artist || "").trim().toLowerCase());
        if (recentArtists.length > 4) recentArtists.shift();
      }
      return {
        speedDialTracks: diversified.slice(0, 27),
        quickPicks: diversified.slice(27),
      };
    }

    // Build taste profile from liked/pinned/frequently played tracks.
    const tasteArtists = new Set<string>();
    const tasteGenres = new Set<string>();
    for (const x of homePool) {
      if (
        prefs.likes.includes(x.id) ||
        prefs.pins.includes(x.id) ||
        (prefs.counts[x.id] || 0) >= 2
      ) {
        for (const a of splitArtists(x.artist)) tasteArtists.add(a);
        const g = (x.genre || "").trim().toLowerCase();
        if (isCleanGenre(g)) tasteGenres.add(g);
      }
    }

    const veryRecent = new Set(s.history.slice(0, 10));
    const midRecent = new Set(s.history.slice(10, 30));
    const scored = homePool
      .filter(allowed)
      .map((x) => {
        const count = prefs.counts[x.id] || 0;
        const isLiked = prefs.likes.includes(x.id);
        const isUnheard = count === 0 && !s.history.includes(x.id);
        const xArtists = splitArtists(x.artist);
        const xGenre = (x.genre || "").trim().toLowerCase();
        let score = hashScore(`${sessionSeed}:qp:${x.id}`) * 3.8;
        // Logarithmic familiarity instead of raw play-count leaderboard.
        score += Math.log1p(count) * 1.4;
        if (isLiked) score += 2.5;
        // Strong discovery boost for unheard tracks in your library.
        if (isUnheard) score += 3.2;
        if (xArtists.some((a) => tasteArtists.has(a))) score += 2.0;
        if (xGenre && tasteGenres.has(xGenre)) score += 1.6;
        // Recency cooldown so the same songs stop hogging Quick picks.
        if (veryRecent.has(x.id)) score -= 4.5;
        else if (midRecent.has(x.id)) score -= 2.0;
        return { x, score, isFamiliar: isLiked || count > 0 };
      })
      .sort((a, b) => b.score - a.score);

    // Interleave familiar favorites + fresh discovery (~60/40) with artist diversity.
    const familiar = scored.filter((e) => e.isFamiliar);
    const fresh = scored.filter((e) => !e.isFamiliar);
    const speedDialTracks = rankSpeedDial(homePool, dialSnapshot, prefs, {
      sessionSeed,
      limit: 27,
    });
    const dialIds = new Set(speedDialTracks.map((x) => x.id));
    const takeDiverse = (list: typeof scored, exclude: Set<string>) =>
      list.filter((e) => !exclude.has(e.x.id));
    const famPool = takeDiverse(familiar, dialIds);
    const freshPool = takeDiverse(fresh, dialIds);

    const quickPicks: Track[] = [];
    const recentArtists: string[] = [];
    const pullNext = (pool: typeof scored) => {
      if (!pool.length) return null;
      let idx = 0;
      if (recentArtists.length > 0 && pool.length > 1) {
        const alt = pool.findIndex(
          (entry, i) =>
            i <= 10 &&
            !recentArtists.includes(
              (entry.x.artist || "").trim().toLowerCase(),
            ),
        );
        if (alt > 0) idx = alt;
      }
      const [picked] = pool.splice(idx, 1);
      recentArtists.push((picked.x.artist || "").trim().toLowerCase());
      if (recentArtists.length > 4) recentArtists.shift();
      return picked.x;
    };

    let step = 0;
    while (famPool.length || freshPool.length) {
      const wantFresh = step % 5 === 1 || step % 5 === 3;
      const next = wantFresh
        ? pullNext(freshPool) || pullNext(famPool)
        : pullNext(famPool) || pullNext(freshPool);
      if (!next) break;
      quickPicks.push(next);
      step++;
    }

    const fallback = scored.map((e) => e.x);
    return {
      speedDialTracks,
      quickPicks: quickPicks.length >= 4 ? quickPicks : fallback,
    };
  }, [tracks, cloud, cloudTracks.length, prefs, s.history, dialSnapshot, sessionSeed]);
  const listen = useRef({ id: "", pos: 0, seconds: 0, counted: false });
  function recordListen(a: HTMLAudioElement) {
    if (!cloud && cloudTracks.length > 0) return;
    if (!s.id || a.paused || a.seeking) return;
    if (listen.current.id !== s.id)
      listen.current = { id: s.id, pos: 0, seconds: 0, counted: false };
    const run = listen.current,
      delta = a.currentTime - run.pos;
    run.pos = a.currentTime;
    if (delta > 0 && delta <= 2) run.seconds += delta;
    if (!run.counted && run.seconds >= Math.min(30, (a.duration || 60) / 2)) {
      run.counted = true;
      const trackId = s.id;
      const mk = localMonthKey();
      setPrefs((cur) => {
        const curMonthly = cur.monthlyCounts || {};
        const curBucket = curMonthly[mk] || {};
        const next: PrefsState = {
          ...cur,
          counts: { ...cur.counts, [trackId]: (cur.counts[trackId] || 0) + 1 },
          monthlyCounts: pruneMonthlyCounts({
            ...curMonthly,
            [mk]: { ...curBucket, [trackId]: (curBucket[trackId] || 0) + 1 },
          }),
        };
        localStorage.setItem("still-dial", JSON.stringify(next));
        return next;
      });
    }
  }
  const homeFilteredTracks =
    chip === "All"
      ? quickPicks
      : chip === "Recently played" && !isGuestPublic
        ? resolve(s.history)
        : quickPicks.filter(
            (x) => (x.genre || "").trim().toLowerCase() === chip.toLowerCase(),
          );

  const rows =
    page === 7
      ? resolve(s.queue)
      : page === 4
        ? isGuestPublic
          ? []
          : resolve(s.history)
        : page === 3
          ? list && !isGuestPublic
            ? resolve(s.lists[list] || [])
            : []
          : page === 1
            ? searchTab === "spotify"
              ? external
              : matches.length
                ? matches
                : external
            : page === 5
              ? requests
              : page === 2 && sort !== "Newest"
                ? [...tracks].sort((a, b) => {
                    const av = String(a[sort as keyof Track] || "").trim();
                    const bv = String(b[sort as keyof Track] || "").trim();
                    if (!av && bv) return 1;
                    if (av && !bv) return -1;
                    const cmp = av.localeCompare(bv, undefined, {
                      sensitivity: "base",
                    });
                    return cmp !== 0
                      ? cmp
                      : (a.title || "").localeCompare(
                          b.title || "",
                          undefined,
                          {
                            sensitivity: "base",
                          },
                        );
                  })
                : page === 0
                  ? homeFilteredTracks
                  : tracks;

  const autoMixCandidates = useMemo(() => {
    if (tracks.length < 4) return [];
    const out: {
      id: string;
      title: string;
      subtitle: string;
      items: Track[];
    }[] = [];
    const hashScore = (key: string) => {
      let h = 2166136261;
      for (let i = 0; i < key.length; i++) {
        h ^= key.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return ((h >>> 0) % 10000) / 10000;
    };
    const shuffleItems = (arr: Track[], salt: string) =>
      arr
        .map((x) => ({ x, k: hashScore(`${sessionSeed}:${salt}:${x.id}`) }))
        .sort((a, b) => b.k - a.k)
        .map((e) => e.x);

    const eligibleHome = tracks.filter(
      (tr) => !isHomeHiddenArtist(tr) && (isGuestPublic || allowed(tr)),
    );
    if (!isGuestPublic) {
      const likedList = resolve(prefs.likes).filter(
        (tr) => allowed(tr) && !isHomeHiddenArtist(tr),
      );
      if (likedList.length >= 2) {
        out.push({
          id: "mix:liked",
          title: "Liked Mix",
          subtitle:
            likedList
              .slice(0, 3)
              .map((x) => x.artist)
              .filter(Boolean)
              .join(", ") || "Your favorites",
          items: likedList,
        });
      }
    }
    const byGenre = new Map<string, Track[]>();
    const byArtist = new Map<string, Track[]>();
    for (const tr of eligibleHome) {
      const g = (tr.genre || "").trim();
      if (isCleanGenre(g)) byGenre.set(g, [...(byGenre.get(g) || []), tr]);
      const a = (tr.artist || "").trim();
      if (a && a !== "Unknown artist")
        byArtist.set(a, [...(byArtist.get(a) || []), tr]);
    }
    const genreEntries = Array.from(byGenre.entries()).filter(
      ([, arr]) => arr.length >= 2,
    );
    const rankedGenres = isGuestPublic
      ? genreEntries.sort(
          (a, b) =>
            hashScore(`${sessionSeed}:g:${b[0]}`) -
            hashScore(`${sessionSeed}:g:${a[0]}`),
        )
      : genreEntries.sort((a, b) => b[1].length - a[1].length);
    for (const [g, rawList] of rankedGenres.slice(0, 3)) {
      const listTracks = isGuestPublic
        ? shuffleItems(rawList, `genre:${g}`)
        : rawList;
      out.push({
        id: "mix:genre:" + g,
        title: `${g} Mix`,
        subtitle: listTracks
          .slice(0, 3)
          .map((x) => x.artist)
          .filter(Boolean)
          .join(", "),
        items: listTracks,
      });
    }
    const artistEntries = Array.from(byArtist.entries()).filter(
      ([, arr]) => arr.length >= 2,
    );
    const rankedArtists = isGuestPublic
      ? artistEntries.sort(
          (a, b) =>
            hashScore(`${sessionSeed}:a:${b[0]}`) -
            hashScore(`${sessionSeed}:a:${a[0]}`),
        )
      : artistEntries.sort((a, b) => b[1].length - a[1].length);
    for (const [artName, rawList] of rankedArtists.slice(0, 3)) {
      const listTracks = isGuestPublic
        ? shuffleItems(rawList, `artist:${artName}`)
        : rawList;
      out.push({
        id: "mix:artist:" + artName,
        title: `${artName} Radio`,
        subtitle: `${listTracks.length} songs`,
        items: listTracks,
      });
    }
    const discoverPool = isGuestPublic
      ? shuffleItems(eligibleHome, "discover")
      : eligibleHome.filter((x) => !s.history.slice(0, 12).includes(x.id));
    if (discoverPool.length >= 3) {
      out.push({
        id: "mix:discover",
        title: "Discover Mix",
        subtitle: isGuestPublic
          ? "Random picks from the library"
          : "Less-played gems from your library",
        items: discoverPool.slice(0, 15),
      });
    }
    return isGuestPublic
      ? out
          .map((m) => ({ m, k: hashScore(`${sessionSeed}:mix:${m.id}`) }))
          .sort((a, b) => b.k - a.k)
          .map((e) => e.m)
      : out;
  }, [
    tracks,
    isGuestPublic,
    sessionSeed,
    prefs.likes,
    prefs.dislikes,
    prefs.avoid,
    s.history,
  ]);

  // Auto-create (signed-in owner only — never in guest preview mode):
  // 1) Monthly top-25 mix on the 1st of each month (deletes the previous auto-monthly mix).
  // 2) Permanent yearly top-50 mix in December (never auto-deleted or manually deletable).
  // 3) Real playlists for every "Mixes for you" card (unless dismissed by the user).
  useEffect(() => {
    if (!ready || !tracks.length) return;
    if (!cloud || !sessionVerified || !cloudStateReady.current) return;

    const allowedTracks = tracks.filter(allowed);
    if (!allowedTracks.length) return;
    const validIds = new Set(allowedTracks.map((x) => x.id));
    const historyOrder = new Map<string, number>();
    s.history.forEach((id, idx) => {
      if (!historyOrder.has(id)) historyOrder.set(id, idx);
    });
    const likeSet = new Set(prefs.likes);

    const buildTopIds = (primary: Record<string, number>, maxCount = 25) => {
      const picked: string[] = [];
      const seen = new Set<string>();
      const push = (id: string) => {
        if (picked.length < maxCount && validIds.has(id) && !seen.has(id)) {
          seen.add(id);
          picked.push(id);
        }
      };
      // 1) Period-specific plays descending.
      Object.entries(primary)
        .filter(([id, n]) => n > 0 && validIds.has(id))
        .sort((a, b) => b[1] - a[1])
        .forEach(([id]) => push(id));
      // 2) Fallback fill from all-time play counts, likes, then recent history.
      if (picked.length < maxCount) {
        [...allowedTracks]
          .sort(
            (a, b) =>
              (prefs.counts[b.id] || 0) - (prefs.counts[a.id] || 0) ||
              Number(likeSet.has(b.id)) - Number(likeSet.has(a.id)) ||
              (historyOrder.get(a.id) ?? 99999) -
                (historyOrder.get(b.id) ?? 99999),
          )
          .forEach((tr) => push(tr.id));
      }
      return picked;
    };

    const now = new Date();
    const prev = prevMonthInfo(now);
    const currentLists = s.lists;
    let listsChanged = false;
    let prefsChanged = false;
    const nextLists: Record<string, string[]> = { ...currentLists };
    let nextPrefs: PrefsState = { ...prefs };

    // 1) Monthly mix (e.g., on Jan 1 -> creates "December Mix", on Feb 1 -> creates "January Mix" & deletes "December Mix").
    const yearlyList = [...(prefs.yearlyMixes || [])];
    if (prefs.monthlyMixKey !== prev.key) {
      const oldName = prefs.monthlyMixName || "";
      if (
        oldName &&
        oldName !== prev.name &&
        !isYearlyMixName(oldName, yearlyList) &&
        Object.prototype.hasOwnProperty.call(nextLists, oldName)
      ) {
        delete nextLists[oldName];
        listsChanged = true;
        if (list === oldName) L(prev.name);
      }
      const prevCounts = prefs.monthlyCounts?.[prev.key] || {};
      const top25Monthly = buildTopIds(prevCounts, 25);
      if (top25Monthly.length) {
        nextLists[prev.name] = top25Monthly;
        listsChanged = true;
        nextPrefs = {
          ...nextPrefs,
          monthlyMixKey: prev.key,
          monthlyMixName: prev.name,
        };
        prefsChanged = true;
      }
    }

    // 2) Permanent yearly mix (50 songs, created in December, e.g., "2026 Mix", never deleted).
    if (now.getMonth() === 11) {
      const yearStr = String(now.getFullYear());
      const yearlyName = `${yearStr} Mix`;
      const existingYearlyLen = (nextLists[yearlyName] || []).length;
      const desiredYearlyLen = Math.min(50, allowedTracks.length);
      if (
        !Object.prototype.hasOwnProperty.call(nextLists, yearlyName) ||
        existingYearlyLen < desiredYearlyLen
      ) {
        const yearCounts: Record<string, number> = {};
        for (const [mk, bucket] of Object.entries(prefs.monthlyCounts || {})) {
          if (!mk.startsWith(`${yearStr}-`)) continue;
          for (const [id, n] of Object.entries(bucket)) {
            yearCounts[id] = (yearCounts[id] || 0) + n;
          }
        }
        const top50Yearly = buildTopIds(yearCounts, 50);
        if (top50Yearly.length > existingYearlyLen) {
          nextLists[yearlyName] = top50Yearly;
          listsChanged = true;
        }
      }
      if (!yearlyList.includes(yearStr)) {
        yearlyList.push(yearStr);
        nextPrefs = { ...nextPrefs, yearlyMixes: yearlyList };
        prefsChanged = true;
      }
    }

    // 3) Save every "Mixes for you" card as a real playlist (unless user deleted/dismissed it).
    const dismissed = new Set(prefs.dismissedAutoMixes || []);
    for (const mix of autoMixCandidates) {
      if (
        !dismissed.has(mix.title) &&
        !Object.prototype.hasOwnProperty.call(nextLists, mix.title) &&
        mix.items.length > 0
      ) {
        nextLists[mix.title] = mix.items.map((x) => x.id);
        listsChanged = true;
      }
    }

    if (listsChanged) patch({ lists: nextLists });
    if (prefsChanged) remember(nextPrefs);
  }, [
    ready,
    cloud,
    sessionVerified,
    tracks,
    autoMixCandidates,
    prefs.monthlyMixKey,
    prefs.yearlyMixes,
    prefs.dismissedAutoMixes,
  ]);

  const homeMixes = useMemo(() => {
    if (tracks.length < 4) return [];
    if (isGuestPublic) {
      return autoMixCandidates.slice(0, 12).map((mix) => ({
        ...mix,
        playlistName: undefined,
      }));
    }
    const out: {
      id: string;
      title: string;
      subtitle: string;
      items: Track[];
      playlistName?: string;
    }[] = [];
    const seenTitles = new Set<string>();
    const allPlaylistNames = Object.keys(s.lists).sort((a, b) => {
      const rank = (name: string) => {
        if (isYearlyMixName(name, prefs.yearlyMixes)) return 0;
        if (prefs.monthlyMixName && name === prefs.monthlyMixName) return 1;
        return 2;
      };
      return rank(a) - rank(b);
    });
    for (const name of allPlaylistNames) {
      const items = resolve(s.lists[name] || []).filter(
        (tr) => !isHomeHiddenArtist(tr),
      );
      if (items.length) {
        seenTitles.add(name);
        out.push({
          id: "pl:" + name,
          title: name,
          subtitle: isYearlyMixName(name, prefs.yearlyMixes)
            ? `Yearly Mix • ${items.length} songs`
            : prefs.monthlyMixName === name
              ? `Monthly Mix • ${items.length} songs`
              : `Playlist • ${items.length} ${items.length === 1 ? "song" : "songs"}`,
          items,
          playlistName: name,
        });
      }
    }
    for (const mix of autoMixCandidates) {
      if (seenTitles.has(mix.title)) continue;
      if ((prefs.dismissedAutoMixes || []).includes(mix.title)) continue;
      out.push({
        ...mix,
        playlistName: Object.prototype.hasOwnProperty.call(s.lists, mix.title)
          ? mix.title
          : undefined,
      });
    }
    return out.slice(0, 12);
  }, [
    tracks,
    isGuestPublic,
    s.lists,
    autoMixCandidates,
    prefs.yearlyMixes,
    prefs.monthlyMixName,
    prefs.dismissedAutoMixes,
  ]);

  function move(i: number, d: number) {
    const ids = rows.map((r) => r.id);
    const [v] = ids.splice(i, 1);
    if (d) ids.splice(i + d, 0, v);
    if (page === 7) patch({ queue: ids });
    else if (list) patch({ lists: { ...s.lists, [list]: ids } });
  }

  const playlistNames = Object.keys(s.lists);
  const canPaginate =
    page === 2 ||
    (page === 1 && !!trimmedQ) ||
    (page === 3 && !!list) ||
    page === 4 ||
    page === 5 ||
    page === 7;
  const showGroupHeaders =
    page === 2 && (sort === "artist" || sort === "album" || sort === "genre");

  function groupLabel(x: Track) {
    if (sort === "artist") return x.artist?.trim() || "Unknown artist";
    if (sort === "album") return x.album?.trim() || "Unknown album";
    if (sort === "genre") return x.genre?.trim() || "No genre";
    return "";
  }

  const seekProgressPct =
    duration > 0 ? Math.min(100, Math.max(0, (time / duration) * 100)) : 0;
  const seekStyle = {
    "--seek-pct": seekProgressPct + "%",
  } as CSSProperties;

  const shuffleBtn = (
    <button
      className={"sec-ctrl " + (s.shuffle ? "on" : "")}
      title={s.shuffle ? "Shuffle on" : "Shuffle off"}
      aria-label="Shuffle"
      aria-pressed={s.shuffle}
      onClick={() => patch({ shuffle: !s.shuffle })}
    >
      <Shuffle />
    </button>
  );

  const repeatBtn = (
    <button
      className={"sec-ctrl " + (s.repeat ? "on" : "")}
      title={["Repeat off", "Repeat one", "Repeat all"][s.repeat]}
      aria-label={["Repeat off", "Repeat one", "Repeat all"][s.repeat]}
      onClick={() => patch({ repeat: (s.repeat + 1) % 3 })}
    >
      {s.repeat === 1 ? <Repeat1 /> : <Repeat />}
    </button>
  );

  const controls = (
    <div className="controls">
      <button title="Previous" disabled={!t} onClick={() => step(-1)}>
        <SkipBack />
      </button>
      <button
        className="circle"
        disabled={!t && !tracks.length}
        title={playing ? "Pause" : buffering ? "Loading" : "Play"}
        aria-busy={buffering}
        onClick={toggle}
      >
        {playing ? (
          <Pause fill="currentColor" />
        ) : buffering ? (
          <Loader2 className="spin" />
        ) : (
          <Play fill="currentColor" />
        )}
      </button>
      <button title="Next" disabled={!t} onClick={() => step(1)}>
        <SkipForward />
      </button>
    </div>
  );

  let prevGroup = "";
  const quickPicksPageSize = 12;
  const quickPicksTotalPages = Math.max(
    1,
    Math.ceil(rows.length / quickPicksPageSize),
  );
  const activeQuickPicksPage = Math.min(
    quickPicksPage,
    quickPicksTotalPages - 1,
  );
  const visibleRows =
    page === 0
      ? rows.slice(
          activeQuickPicksPage * quickPicksPageSize,
          (activeQuickPicksPage + 1) * quickPicksPageSize,
        )
      : rows.slice(0, limit);

  useEffect(() => {
    setQuickPicksPage(0);
  }, [chip]);

  useEffect(() => {
    if (full) {
      setMobileSheet("player");
      setStageMounted(true);
      const id = requestAnimationFrame(() => setStageOpen(true));
      return () => cancelAnimationFrame(id);
    }
    setStageOpen(false);
    const timer = setTimeout(() => setStageMounted(false), 320);
    return () => clearTimeout(timer);
  }, [full]);

  function animatedStep(dir: number) {
    setTrackAnim(dir > 0 ? "next" : "prev");
    step(dir);
    setTimeout(() => setTrackAnim(""), 320);
  }

  function onPlayerTouchStart(
    e: React.TouchEvent<HTMLElement>,
    zone: "mini" | "player" | "queue",
  ) {
    if (!e.touches.length || !t) return;
    const touch = e.touches[0];
    const target = e.target as HTMLElement | null;
    if (target?.closest('input[type="range"]') || target?.closest(".queue-grip"))
      return;
    const queueList = target?.closest(".ytm-full-queue-list") as HTMLElement | null;
    swipeStart.current = {
      x: touch.clientX,
      y: touch.clientY,
      zone,
      scrollTop: queueList ? queueList.scrollTop : 0,
    };
  }

  function onPlayerTouchMove(e: React.TouchEvent<HTMLElement>) {
    const start = swipeStart.current;
    if (!start || !e.touches.length) return;
    const touch = e.touches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (start.zone === "player") {
      if (Math.abs(dx) > Math.abs(dy)) {
        setDragX(Math.max(-140, Math.min(140, dx)));
        setDragY(0);
      } else {
        setDragX(0);
        setDragY(Math.max(-110, Math.min(140, dy)));
      }
    } else if (start.zone === "mini" && Math.abs(dx) > Math.abs(dy)) {
      setDragX(Math.max(-90, Math.min(90, dx)));
    }
  }

  function onPlayerTouchEnd(e: React.TouchEvent<HTMLElement>) {
    const start = swipeStart.current;
    swipeStart.current = null;
    setDragX(0);
    setDragY(0);
    if (!start || !e.changedTouches.length) return;
    const touch = e.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (start.zone === "mini") {
      if (dy < -42 && absY > absX) {
        suppressMiniClick.current = true;
        setMobileSheet("player");
        F(true);
      } else if (dx < -55 && absX > absY) {
        suppressMiniClick.current = true;
        animatedStep(1);
      } else if (dx > 55 && absX > absY) {
        suppressMiniClick.current = true;
        animatedStep(-1);
      }
      return;
    }

    if (start.zone === "player") {
      if (dx < -60 && absX > absY) {
        animatedStep(1);
      } else if (dx > 60 && absX > absY) {
        animatedStep(-1);
      } else if (dy < -55 && absY > absX) {
        setPlayerTab("upnext");
        setMobileSheet("queue");
      } else if (dy > 65 && absY > absX) {
        F(false);
      }
      return;
    }

    if (start.zone === "queue") {
      if (start.scrollTop <= 2 && dy > 65 && absY > absX) {
        setMobileSheet("player");
      }
    }
  }

  useEffect(() => {
    if (!msg) return;
    const timer = setTimeout(() => M(""), 5000);
    return () => clearTimeout(timer);
  }, [msg]);

  function recommend() {
    const recent = resolve(s.history.slice(0, 40)),
      liked = resolve([
        ...new Set([
          ...prefs.likes,
          ...prefs.pins,
          ...Object.values(s.lists).flat(),
        ]),
      ]);
    const veryRecent = new Set(s.history.slice(0, 12));
    const midRecent = new Set(s.history.slice(12, 35));
    const lastArtist = (
      tracks.find((x) => x.id === s.id)?.artist || ""
    )
      .trim()
      .toLowerCase();
    const candidates = tracks.filter(
      (x) => !s.queue.includes(x.id) && x.id !== s.id && allowed(x),
    );
    return candidates
      .map((x) => {
        const count = prefs.counts[x.id] || 0;
        const isUnheard = count === 0 && !s.history.includes(x.id);
        const sameAsCurrent =
          lastArtist &&
          (x.artist || "").trim().toLowerCase() === lastArtist;
        return {
          x,
          score:
            Math.random() * 4.5 +
            (isUnheard ? 2.8 : -Math.min(3.5, Math.log1p(count) * 0.8)) +
            (sameAsCurrent ? -2.5 : 0) +
            [...recent, ...liked, ...liked].reduce(
              (sum, y, i) =>
                sum +
                ((x.artist === y.artist ? 2.8 : 0) +
                  (x.genre && x.genre === y.genre ? 2.0 : 0)) /
                  (1 + i / 20),
              0,
            ) -
            (veryRecent.has(x.id) ? 14 : midRecent.has(x.id) ? 6.5 : 0),
        };
      })
      .sort((a, b) => b.score - a.score)[0]?.x;
  }
  function grip(id: string) {
    return (
      <button
        type="button"
        className="queue-grip"
        title="Drag to reorder"
        aria-label="Drag track to reorder"
        onPointerDown={(e) => {
          if (e.pointerType === "mouse" && e.button !== 0) return;
          e.stopPropagation();
          e.preventDefault();
          const el = e.currentTarget;
          beginRowDrag({
            kind: "queue",
            id,
            pointerId: e.pointerId,
            clientY: e.clientY,
            pointerType: e.pointerType,
            listRoot:
              el.closest("#contents") || el.closest(".ytm-track-list"),
            scrollBox:
              el.closest(".ytm-full-queue-list") || document.scrollingElement,
            gripEl: el,
            immediate: true,
          });
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        ⠿
      </button>
    );
  }
  function openActions(
    x: Track,
    anchorEl?: HTMLElement | null,
    fromQueue = false,
    fromPlaylist = "",
  ) {
    stopHold();
    setMenuFromQueue(fromQueue);
    setMenuFromPlaylist(fromPlaylist);
    if (anchorEl && typeof window !== "undefined" && window.innerWidth > 680) {
      const rect = anchorEl.getBoundingClientRect();
      const menuW = 240;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const estimatedH = Math.min(vh - 24, 548);
      let left = rect.left - 8 - menuW;
      if (left < 12) {
        left = Math.min(vw - menuW - 12, rect.right + 8);
      }
      left = Math.max(12, Math.min(left, vw - menuW - 12));
      let top = rect.top;
      if (top + estimatedH > vh - 12) {
        top = Math.max(12, vh - estimatedH - 12);
      }
      setMenuAnchor({ left, top });
    } else {
      setMenuAnchor(null);
    }
    setMenuTrack(x);
  }
  function closeMenu() {
    setMenuTrack(null);
    setMenuAnchor(null);
    setMenuFromQueue(false);
    setMenuFromPlaylist("");
  }
  function removeFromQueue(x: Track) {
    const idx = s.queue.indexOf(x.id);
    if (idx < 0) return;
    const nextQueue = s.queue.filter((id) => id !== x.id);
    if (x.id === s.id) {
      const nextId = nextQueue[idx] || nextQueue[idx - 1] || "";
      const nextTrack = nextId ? tracks.find((tr) => tr.id === nextId) : null;
      if (nextTrack) {
        const nextTracks = nextQueue
          .map((id) => tracks.find((tr) => tr.id === id))
          .filter(Boolean) as Track[];
        play(nextTrack, nextTracks, queueSource);
      } else {
        resume.current = false;
        audio.current?.pause();
        patch({ id: "", queue: nextQueue });
      }
    } else {
      patch({ queue: nextQueue });
    }
    M('Removed "' + (x.title || "track") + '" from queue');
  }
  function dismissQueue() {
    resume.current = false;
    audio.current?.pause();
    patch({ queue: [], id: "" });
    setQueueSource("Auto-play mix");
    M("Queue dismissed");
  }
  function action(
    icon: ReactNode,
    label: string,
    fn: () => void,
    active = false,
  ) {
    return (
      <button
        type="button"
        className={active ? "active" : undefined}
        onClick={() => {
          closeMenu();
          fn();
        }}
      >
        {icon}
        <span>{label}</span>
      </button>
    );
  }

  function renderAutomixSection(isFullView: boolean) {
    return (
      <div className="ytm-automix-section">
        <div className="ytm-automix-divider">
          <div className="ytm-automix-copy">
            <span className="ytm-automix-label ytm-automix-status">
              {s.auto ? "Auto-play is on" : "Auto-play is off"}
            </span>
          </div>
          {!isFullView && (
            <button
              type="button"
              role="switch"
              aria-checked={s.auto}
              aria-label="Toggle Auto-play"
              className={"ytm-switch " + (s.auto ? "on" : "")}
              onClick={() => patch({ auto: !s.auto })}
            >
              <span className="ytm-switch-track">
                <span className="ytm-switch-thumb" />
              </span>
            </button>
          )}
        </div>

        {s.auto && (
          <>
            {automixChips.length > 1 && (
              <div className="ytm-queue-chips">
                {automixChips.map((chipLabel) => (
                  <button
                    key={chipLabel}
                    type="button"
                    className={
                      "ytm-chip " + (queueChip === chipLabel ? "on" : "")
                    }
                    onClick={() => setQueueChip(chipLabel)}
                  >
                    {chipLabel}
                  </button>
                ))}
              </div>
            )}

            <div
              id={isFullView || !full ? "automix-contents" : undefined}
              className="ytm-automix-list"
            >
              {automixTracks.length ? (
                automixTracks.map((ax) => (
                  <div className="ytm-automix-row" key={ax.id}>
                    <button
                      type="button"
                      className="ytm-upnext-row"
                      onClick={() => playFromAutomix(ax)}
                    >
                      <span className="thumb-wrap">
                        <img
                          src={cover(ax)}
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.src = "/dusk.jpg";
                            markBadArt(ax.art);
                          }}
                          alt=""
                        />
                        <span className="thumb-play" aria-hidden="true">
                          <Play fill="currentColor" />
                        </span>
                      </span>
                      <span className="ytm-upnext-meta">
                        <strong>{ax.title || "Untitled track"}</strong>
                        <small>{ax.artist || "Unknown artist"}</small>
                      </span>
                      <span className="ytm-upnext-dur">
                        {clock(ax.duration)}
                      </span>
                    </button>
                    <div className="ytm-automix-acts">
                      <button
                        type="button"
                        title="Play next"
                        aria-label={"Play " + (ax.title || "track") + " next"}
                        onClick={() => playNext(ax)}
                      >
                        <ListStart />
                      </button>
                      <button
                        type="button"
                        title="More actions"
                        aria-label={"Song actions for " + (ax.title || "track")}
                        onClick={(e) => openActions(ax, e.currentTarget, false)}
                      >
                        <MoreVertical />
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <p className="ytm-upnext-empty">
                  Add more tracks to generate Auto-play recommendations.
                </p>
              )}
            </div>
          </>
        )}
      </div>
    );
  }

  const upNextRows = resolve(Array.from(new Set(s.queue)));
  const activePlaylistTotalSec =
    page === 3 && list
      ? rows.reduce((sum, item) => sum + (item.duration || 0), 0)
      : 0;

  return (
    <>
      {menuTrack && (
        <div
          className={"dial-overlay" + (menuAnchor ? " is-popover" : " is-sheet")}
          onClick={closeMenu}
          onKeyDown={(e) => {
            if (e.key === "Escape") closeMenu();
          }}
        >
          <section
            className={"dial-actions" + (menuAnchor ? " is-popover" : " is-sheet")}
            style={
              menuAnchor
                ? { left: menuAnchor.left + "px", top: menuAnchor.top + "px" }
                : undefined
            }
            role="menu"
            aria-label="Song actions"
            onClick={(e) => e.stopPropagation()}
          >
            {!menuAnchor && (
              <div className="dial-header">
                <img
                  src={cover(menuTrack)}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.src = "/dusk.jpg";
                    markBadArt(menuTrack.art);
                  }}
                  alt=""
                />
                <div>
                  <strong>{menuTrack.title || "Untitled track"}</strong>
                  <small>{menuTrack.artist || "Unknown artist"}</small>
                </div>
              </div>
            )}
            {action(<Radio />, "Start mix", () => startMix(menuTrack))}
            {action(<ListStart />, "Play next", () => playNext(menuTrack))}
            {action(<ListEnd />, "Add to queue", () => addToQueue(menuTrack))}
            {action(
              <ThumbsUp />,
              prefs.likes.includes(menuTrack.id)
                ? "Remove from liked songs"
                : "Add to liked songs",
              () => rate(menuTrack.id, "likes"),
              prefs.likes.includes(menuTrack.id),
            )}
            {action(<ListPlus />, "Save to playlist", () =>
              setModal({
                type: "addToPlaylist",
                track: menuTrack,
                newName: "",
                error: "",
              }),
            )}
            {menuFromPlaylist &&
              !isYearlyMixName(menuFromPlaylist, prefs.yearlyMixes) && (
                <>
                  {action(<MinusCircle />, "Remove from playlist", () =>
                    removeFromPlaylist(menuFromPlaylist, [menuTrack.id]),
                  )}
                  {plSort === "manual" && (
                    <>
                      {action(<ArrowUp />, "Move to top", () =>
                        moveInPlaylist(menuFromPlaylist, menuTrack.id, true),
                      )}
                      {action(<ArrowDown />, "Move to bottom", () =>
                        moveInPlaylist(menuFromPlaylist, menuTrack.id, false),
                      )}
                    </>
                  )}
                </>
              )}
            {s.queue.includes(menuTrack.id) &&
              action(<MinusCircle />, "Remove from queue", () =>
                removeFromQueue(menuTrack),
              )}
            {action(<Pencil />, "Edit track details", () =>
              openEditModal(menuTrack),
            )}
            {action(<Share2 />, "Share", async () => {
              const u = new URL(location.href);
              u.searchParams.set("song", menuTrack.title);
              u.hash = "search";
              try {
                if (navigator.share)
                  await navigator.share({
                    title: menuTrack.title,
                    url: u.href,
                  });
                else {
                  await navigator.clipboard.writeText(u.href);
                  M("Song search link copied");
                }
              } catch {
                M("Sharing cancelled or unavailable");
              }
            })}
            {action(
              <Pin />,
              prefs.pins.includes(menuTrack.id)
                ? "Unpin from speed dial"
                : "Pin to speed dial",
              () => togglePin(menuTrack),
              prefs.pins.includes(menuTrack.id),
            )}
            {action(
              <ThumbsDown />,
              prefs.dislikes.includes(menuTrack.id)
                ? "Undo dislike"
                : "Dislike song",
              () => rate(menuTrack.id, "dislikes"),
              prefs.dislikes.includes(menuTrack.id),
            )}
            {action(
              <Ban />,
              prefs.avoid.includes(menuTrack.id)
                ? "Undo not interested"
                : "Not interested",
              () => rate(menuTrack.id, "avoid"),
              prefs.avoid.includes(menuTrack.id),
            )}
            {(menuFromQueue || s.queue.length > 0) &&
              action(<ListX />, "Dismiss queue", dismissQueue)}
          </section>
        </div>
      )}
      <audio
        ref={audio}
        onLoadStart={() => {
          if (t && !t.id.startsWith("local:") && resume.current)
            setBuffering(true);
        }}
        onWaiting={() => {
          if (t && !t.id.startsWith("local:")) setBuffering(true);
        }}
        onCanPlay={() => setBuffering(false)}
        onPlaying={() => setBuffering(false)}
        onPlay={() => {
          A(true);
          setBuffering(false);
          if (s.id && (cloud || cloudTracks.length === 0)) {
            patch({
              history: [s.id, ...s.history.filter((v) => v !== s.id)].slice(
                0,
                200,
              ),
            });
          }
        }}
        onPause={(e) => {
          A(false);
          setBuffering(false);
          if (
            e.currentTarget.hasAttribute("src") &&
            restoredPos.current === 0 &&
            e.currentTarget.currentTime > 0
          ) {
            H(e.currentTarget.currentTime);
            localStorage.setItem(
              posKey(cloud),
              String(e.currentTarget.currentTime),
            );
            if (cloud && sessionVerified && cloudStateReady.current) {
              pushCloudState(false, e.currentTarget.currentTime);
            }
          }
        }}
        onTimeUpdate={(e) => {
          recordListen(e.currentTarget);
          if (
            e.currentTarget.hasAttribute("src") &&
            restoredPos.current === 0
          ) {
            H(e.currentTarget.currentTime);
            localStorage.setItem(
              posKey(cloud),
              String(e.currentTarget.currentTime),
            );
            if (
              cloud &&
              sessionVerified &&
              cloudStateReady.current &&
              Date.now() - lastPosPushAt.current >= 5000
            ) {
              pushCloudState(false, e.currentTarget.currentTime);
            }
          }
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration || t?.duration || 0;
          U(d);
          if (pendingSeek.current !== null) {
            const target = Math.min(
              pendingSeek.current,
              d || pendingSeek.current,
            );
            e.currentTarget.currentTime = target;
            H(target);
            localStorage.setItem(posKey(cloud), String(target));
            pendingSeek.current = null;
            restoredPos.current = 0;
          } else if (restoredPos.current > 0) {
            const target = Math.min(
              restoredPos.current,
              d || restoredPos.current,
            );
            e.currentTarget.currentTime = target;
            H(target);
            restoredPos.current = 0;
          }
        }}
        onSeeked={(e) => {
          listen.current.pos = e.currentTarget.currentTime;
        }}
        onEnded={() => {
          listen.current.id = "";
          step(1, true);
        }}
        onError={() => {
          setBuffering(false);
          if (t) M("Audio unavailable. Check browser codec or Drive settings.");
        }}
      />
      <input
        type="file"
        hidden
        multiple
        accept="audio/*,.mp3,.wav,.m4a,.aac,.flac"
        ref={input}
        onChange={(e) => {
          add(Array.from(e.target.files || []));
          e.target.value = "";
        }}
      />

      {/* YouTube Music Top Header Bar */}
      <header className="ytm-topbar">
        <div className="ytm-top-left">
          <button
            className="ytm-icon-btn"
            aria-label={menu ? "Close navigation" : "Open navigation"}
            title="Guide"
            aria-expanded={menu}
            onClick={toggleGuide}
          >
            <Menu />
          </button>
          <button
            className="ytm-brand"
            onClick={() => go(0)}
            aria-label="STILL Home"
          >
            <img className="ytm-brand-logo" src="/192.png" alt="" />
            <span className="ytm-brand-word">STILL</span>
          </button>
        </div>

        <div className="ytm-searchbar">
          <Search />
          <input
            ref={searchInputRef}
            placeholder="Search songs, artists, albums or genres"
            value={q}
            onFocus={() => {
              if (page !== 1) P(1);
            }}
            onChange={(e) => {
              M("");
              setSearchTab("library");
              if (page !== 1) P(1);
              Q(e.target.value);
            }}
          />
          {q && (
            <button
              className="ytm-clear-q"
              aria-label="Clear search"
              onClick={() => Q("")}
            >
              <X />
            </button>
          )}
        </div>

        <div className="ytm-top-right">
          {page !== 1 && (
            <button
              className="ytm-mobile-search"
              aria-label="Search"
              title="Search"
              onClick={() => {
                go(1);
                setTimeout(() => searchInputRef.current?.focus(), 50);
              }}
            >
              <Search />
            </button>
          )}
          <button
            className="pill ytm-upload-btn"
            aria-label={cloud ? "Upload music" : "Add music"}
            title={cloud ? "Upload music" : "Add music"}
            onClick={() => input.current?.click()}
          >
            <Plus />
            <span className="ytm-upload-label">
              {cloud ? "Upload music" : "Add music"}
            </span>
          </button>
          {!isGuestPublic && (
            <button
              className="ytm-icon-btn ytm-hide-mobile"
              aria-label="Recently Played"
              title="Recently Played"
              onClick={() => go(4)}
            >
              <History />
            </button>
          )}
          <button
            className="ytm-avatar-btn" style={{position:"relative",borderRadius:"50%",overflow:"hidden"}}
            aria-label="Open Settings"
            title="Account & Settings"
            onClick={() => go(6)}
          >
            {cloud ? (
              <span style={{display:"block",position:"absolute",inset:0,lineHeight:"30px"}}>
                S
                <img src="/api?avatar" alt="Profile" style={{position:"absolute",inset:0,width:"100%",height:"100%",objectFit:"contain"}} onError={e=>{e.currentTarget.hidden=true}} />
              </span>
            ) : <Settings />}
          </button>
        </div>
      </header>

      {menu && (
        <div className="backdrop" aria-hidden="true" onClick={() => N(false)} />
      )}

      {/* YouTube Music Collapsible Left Guide Sidebar */}
      <aside
        className={
          (menu ? "open " : "") + (sidebarCollapsed ? "collapsed" : "")
        }
      >
        <div className="aside-head">
          <button
            className="ytm-icon-btn close-menu"
            aria-label="Close navigation"
            title="Close menu"
            onClick={() => N(false)}
          >
            <X />
          </button>
          <button className="ytm-brand" onClick={() => go(0)}>
            <img className="ytm-brand-logo" src="/192.png" alt="" />
            <span className="ytm-brand-word">STILL</span>
          </button>
        </div>

        <div className="ytm-nav-group">
          {icons.map((Icon, i) => {
            if (isGuestPublic && (i === 3 || i === 4 || i === 5)) return null;
            return (
              <button
                key={i}
                className={page === i ? "active" : ""}
                title={pages[i]}
                onClick={() => go(i)}
              >
                <Icon />
                <span>{pages[i]}</span>
              </button>
            );
          })}
        </div>

        <div className="ytm-sidebar-playlists">
          {isGuestPublic ? (
            <small className="ytm-side-status" style={{ padding: "8px 12px" }}>
              Sign in under Settings for private playlists & history.
            </small>
          ) : (
            <>
              <button
                className="ytm-new-playlist-btn"
                onClick={() => {
                  N(false);
                  setModal({ type: "createPlaylist", name: "", error: "" });
                }}
              >
                <Plus /> New playlist
              </button>

              {playlistNames.map((k) => {
                const count = resolve(s.lists[k] || []).length;
                const selected = page === 3 && list === k;
                return (
                  <div
                    key={k}
                    className={"ytm-side-pl-row " + (selected ? "on" : "")}
                  >
                    <button
                      className="ytm-side-pl-btn"
                      onClick={() => go(3, true, k)}
                    >
                      <span className="ytm-side-pl-name">{k}</span>
                      <small>
                        Playlist · {count} {count === 1 ? "song" : "songs"}
                      </small>
                    </button>
                    {count > 0 && (
                      <button
                        className="ytm-side-pl-play"
                        title={"Play " + k}
                        aria-label={"Play playlist " + k}
                        onClick={() => {
                          const plRows = resolve(s.lists[k] || []);
                          if (plRows.length) play(plRows[0], plRows);
                        }}
                      >
                        <Play fill="currentColor" />
                      </button>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </div>

        <small className="ytm-side-status">
          {cloud
            ? "●  Cloud signed in"
            : cloudTracks.length
              ? `●  Guest preview (${Math.max(0, GUEST_SONG_LIMIT - guestPlayedRef.current.size)}/${GUEST_SONG_LIMIT} left)`
              : "●  On this device"}
        </small>
      </aside>

      <main
        className={
          (sidebarCollapsed ? "collapsed " : "") +
          (page === 3 && list ? "ytm-pl-view" : "")
        }
      >
        {page !== 0 && !(page === 3 && list) && (
          <div className="ytm-page-header">
            <h1>{pages[page]}</h1>
            {page === 2 && cloud && (
              <button
                className="pill ytm-sync-btn"
                disabled={syncing}
                onClick={syncDriveNow}
              >
                <RefreshCw className={syncing ? "spin" : ""} />
                {syncing ? "Syncing…" : "Sync Drive"}
              </button>
            )}
          </div>
        )}

        {page === 0 && (
          <>
            {tracks.length > 0 && (
              <div className="ytm-chips-row">
                {(isGuestPublic
                  ? ["All", ...topGenres]
                  : ["All", "Recently played", ...topGenres]
                ).map((label) => (
                  <button
                    key={label}
                    className={"ytm-chip " + (chip === label ? "on" : "")}
                    onClick={() => setChip(label)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            {tracks.length === 0 ? (
              !ready ? (
                <div className="ytm-home-skeleton" aria-hidden="true">
                  <div className="ytm-skel-chips">
                    <span />
                    <span />
                    <span />
                    <span />
                  </div>
                  <div className="ytm-skel-title" />
                  <div className="ytm-skel-dial">
                    {Array.from({ length: 12 }).map((_, i) => (
                      <div key={i} className="ytm-skel-card" />
                    ))}
                  </div>
                  <div className="ytm-skel-title ytm-skel-title-sm" />
                  <div className="ytm-skel-picks">
                    {Array.from({ length: 8 }).map((_, i) => (
                      <div key={i} className="ytm-skel-row">
                        <div className="ytm-skel-art" />
                        <div className="ytm-skel-lines">
                          <span />
                          <span />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <section className="ytm-empty-hero">
                  <small>STILL &nbsp; / &nbsp; PERSONAL LIBRARY</small>
                  <h2>Your music,{"\n"}your space.</h2>
                  <button
                    className="pill primary"
                    onClick={() => input.current?.click()}
                  >
                    <FolderOpen />
                    {cloud ? "Upload to Drive" : "Import music"}
                  </button>
                </section>
              )
            ) : (
              <>
                {chip === "All" && speedDialTracks.length > 0 && (
                  <div className="ytm-speed-dial">
                    <div className="ytm-shelf-head">
                      <h2>Speed dial</h2>
                      <div className="ytm-shelf-actions">
                        {!isGuestPublic && (
                          <button className="pill" onClick={() => go(4)}>
                            History
                          </button>
                        )}
                        {speedDialTracks.length > 12 && (
                          <div className="ytm-carousel-arrows ytm-dial-arrows">
                            <button
                              type="button"
                              className="ytm-carousel-btn"
                              title="Previous speed dial"
                              aria-label="Previous speed dial"
                              onClick={() =>
                                dialGridRef.current?.scrollBy({
                                  left: -(dialGridRef.current.clientWidth * 0.9),
                                  behavior: "smooth",
                                })
                              }
                            >
                              <ChevronLeft />
                            </button>
                            <button
                              type="button"
                              className="ytm-carousel-btn"
                              title="Next speed dial"
                              aria-label="Next speed dial"
                              onClick={() =>
                                dialGridRef.current?.scrollBy({
                                  left: dialGridRef.current.clientWidth * 0.9,
                                  behavior: "smooth",
                                })
                              }
                            >
                              <ChevronRight />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="ytm-dial-grid" ref={dialGridRef}>
                      {speedDialTracks.map((x) => (
                        <div className="dial-wrap" key={x.id}>
                          <button
                            key={x.id}
                            className="ytm-dial-card"
                            onContextMenu={(e) => {
                              e.preventDefault();
                              openActions(x);
                            }}
                            onPointerDown={(e) => {
                              suppress.current = false;
                              if (e.pointerType !== "mouse") {
                                origin.current = [e.clientX, e.clientY];
                                stopHold();
                                hold.current = setTimeout(() => {
                                  suppress.current = true;
                                  openActions(x);
                                }, 480);
                              }
                            }}
                            onPointerMove={(e) => {
                              if (
                                Math.hypot(
                                  e.clientX - origin.current[0],
                                  e.clientY - origin.current[1],
                                ) > 10
                              )
                                stopHold();
                            }}
                            onPointerUp={stopHold}
                            onPointerCancel={stopHold}
                            onClick={() => {
                              if (!suppress.current)
                                play(x, [x], "Speed dial mix");
                              suppress.current = false;
                            }}
                          >
                            <img
                              src={cover(x)}
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                e.currentTarget.src = "/dusk.jpg";
                                markBadArt(x.art);
                              }}
                              alt=""
                            />
                            <span className="ytm-dial-scrim" />
                            {prefs.pins.includes(x.id) && (
                              <span
                                className="dial-pin"
                                title="Pinned to Speed dial"
                                aria-label="Pinned"
                              >
                                <Pin />
                              </span>
                            )}
                            <span className="ytm-dial-title">
                              {x.title || "Untitled track"}
                            </span>
                            <span className="ytm-dial-play">
                              <Play fill="currentColor" />
                            </span>
                          </button>
                          <button
                            className="dial-more"
                            aria-label={"Song actions for " + x.title}
                            onClick={(e) => {
                              e.stopPropagation();
                              openActions(x, e.currentTarget, false);
                            }}
                          >
                            <MoreVertical />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="ytm-shelf-head">
                  <h2>{chip === "All" ? "Quick picks" : chip}</h2>
                  <div className="ytm-shelf-actions">
                    <button
                      className="pill ytm-outline-pill"
                      onClick={() =>
                        rows.length
                          ? play(
                              rows[0],
                              rows,
                              chip === "All" ? "Quick picks" : chip,
                            )
                          : input.current?.click()
                      }
                    >
                      Play all
                    </button>
                    <button className="ytm-link-btn" onClick={() => go(2)}>
                      View library <ChevronRight />
                    </button>
                    {rows.length > quickPicksPageSize && (
                      <div className="ytm-carousel-arrows">
                        <button
                          type="button"
                          className="ytm-carousel-btn"
                          title="Previous quick picks"
                          aria-label="Previous quick picks"
                          disabled={activeQuickPicksPage === 0}
                          onClick={() =>
                            setQuickPicksPage((p) => Math.max(0, p - 1))
                          }
                        >
                          <ChevronLeft />
                        </button>
                        <button
                          type="button"
                          className="ytm-carousel-btn"
                          title="Next quick picks"
                          aria-label="Next quick picks"
                          disabled={
                            activeQuickPicksPage >= quickPicksTotalPages - 1
                          }
                          onClick={() =>
                            setQuickPicksPage((p) =>
                              Math.min(quickPicksTotalPages - 1, p + 1),
                            )
                          }
                        >
                          <ChevronRight />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </>
        )}

        {page === 1 && (
          <>
            <div className="ytm-mobile-search-input">
              <input
                autoFocus
                placeholder="Search songs, artists, albums or genres"
                value={q}
                onChange={(e) => {
                  M("");
                  setSearchTab("library");
                  Q(e.target.value);
                }}
              />
              {q && (
                <button
                  type="button"
                  className="ytm-mobile-q-clear"
                  aria-label="Clear search"
                  onClick={() => Q("")}
                >
                  <X />
                </button>
              )}
            </div>
            {trimmedQ && (
              <>
                <div className="ytm-search-tabs">
                  <button
                    className={searchTab === "library" ? "on" : ""}
                    onClick={() => setSearchTab("library")}
                  >
                    LIBRARY {matches.length ? `(${matches.length})` : ""}
                  </button>
                  <button
                    className={searchTab === "spotify" ? "on" : ""}
                    onClick={() => {
                      setSearchTab("spotify");
                      if (!external.length) searchSpotifyNow();
                    }}
                  >
                    SPOTIFY {external.length ? `(${external.length})` : ""}
                  </button>
                </div>

                <div className="ytm-search-meta">
                  <span>
                    {searchTab === "spotify"
                      ? searching
                        ? "Searching Spotify…"
                        : external.length
                          ? `${external.length} Spotify results`
                          : "No Spotify results"
                      : matches.length
                        ? `${matches.length} ${matches.length === 1 ? "match" : "matches"} in library`
                        : searching
                          ? "Searching Spotify…"
                          : external.length
                            ? `${external.length} Spotify results`
                            : "No library matches"}
                  </span>
                </div>

                {searchTab === "library" && matches.length > 0 && (
                  <div className="ytm-top-result-wrap">
                    <span className="ytm-section-kicker">Top result</span>
                    <div
                      className={
                        "ytm-top-result-grid " +
                        (matches.length > 1 ? "split" : "")
                      }
                    >
                      <div className="ytm-top-result">
                        <img
                          src={cover(matches[0])}
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.src = "/dusk.jpg";
                            markBadArt(matches[0].art);
                          }}
                          alt=""
                        />
                        <div className="ytm-top-result-body">
                          <h3>{matches[0].title || "Untitled track"}</h3>
                          <p>
                            {[
                              "Song",
                              matches[0].artist || "Unknown artist",
                              clock(matches[0].duration),
                            ]
                              .filter(Boolean)
                              .join(" • ")}
                          </p>
                          <div className="ytm-top-result-actions">
                            <button
                              className="pill primary"
                              onClick={() =>
                                play(matches[0], [matches[0]], "Search")
                              }
                            >
                              <Play fill="currentColor" /> Play
                            </button>
                            <button
                              className="pill ytm-outline-pill"
                              onClick={() =>
                                setModal({
                                  type: "addToPlaylist",
                                  track: matches[0],
                                  newName: "",
                                  error: "",
                                })
                              }
                            >
                              <ListPlus /> Save
                            </button>
                            <button
                              className="pill ytm-outline-pill"
                              onClick={() => playNext(matches[0])}
                            >
                              <ListStart /> Play next
                            </button>
                          </div>
                        </div>
                        <button
                          className="ytm-top-more ytm-top-more-corner"
                          aria-label={"More actions for " + matches[0].title}
                          onClick={(e) => openActions(matches[0], e.currentTarget, false)}
                        >
                          <MoreVertical />
                        </button>
                      </div>
                      {matches.length > 1 && (
                        <div className="ytm-top-more-col">
                          <span className="ytm-more-label">
                            MORE FROM LIBRARY
                          </span>
                          {matches.slice(1, 4).map((mx) => (
                            <div className="ytm-top-mini-row" key={mx.id}>
                              <button
                                type="button"
                                className="ytm-top-mini-btn"
                                onClick={() => play(mx, [mx], "Search")}
                              >
                                <img
                                  src={cover(mx)}
                                  referrerPolicy="no-referrer"
                                  onError={(e) => {
                                    e.currentTarget.src = "/dusk.jpg";
                                    markBadArt(mx.art);
                                  }}
                                  alt=""
                                />
                                <span>
                                  <strong>{mx.title || "Untitled track"}</strong>
                                  <small>
                                    {[mx.artist || "Unknown artist", clock(mx.duration)]
                                      .filter(Boolean)
                                      .join(" • ")}
                                  </small>
                                </span>
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {page === 2 && (
          <div className="ytm-lib-bar">
            <div className="ytm-lib-tabs">
              <button className="on" onClick={() => go(2)}>
                LIBRARY
              </button>
              {!isGuestPublic && (
                <>
                  <button onClick={() => go(3)}>PLAYLISTS</button>
                  <button onClick={() => go(4)}>HISTORY</button>
                </>
              )}
            </div>
            <div className="ytm-lib-controls">
              <button
                className="pill ytm-outline-pill"
                disabled={!tracks.length}
                onClick={() => {
                  if (!tracks.length) return;
                  patch({ shuffle: true });
                  const idx = Math.floor(Math.random() * tracks.length);
                  play(tracks[idx], tracks);
                }}
              >
                <Shuffle /> Shuffle all
              </button>
              <select
                aria-label="Sort library"
                value={sort}
                onChange={(e) => B(e.target.value)}
              >
                {sortOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {page === 3 && !isGuestPublic && (
          <>
            {!list && (
              <div className="playlist-bar">
                <button
                  className="pill"
                  onClick={() =>
                    setModal({ type: "createPlaylist", name: "", error: "" })
                  }
                >
                  <Plus /> New playlist
                </button>
              </div>
            )}

            {!list && playlistNames.length > 0 && (
              <div className="ytm-pl-cards">
                {playlistNames.map((k) => {
                  const plRows = resolve(s.lists[k] || []);
                  const thumbs = plRows.slice(0, 4);
                  return (
                    <div key={k} className="ytm-pl-card">
                      <button
                        className="ytm-pl-thumb-btn"
                        onClick={() => {
                          D(40);
                          L(k);
                        }}
                      >
                        {thumbs.length >= 4 ? (
                          <div className="ytm-collage">
                            {thumbs.map((tr) => (
                              <img
                                key={tr.id}
                                src={cover(tr)}
                                referrerPolicy="no-referrer"
                                onError={(e) => {
                                  e.currentTarget.src = "/dusk.jpg";
                                  markBadArt(tr.art);
                                }}
                                alt=""
                              />
                            ))}
                          </div>
                        ) : thumbs.length > 0 ? (
                          <img
                            src={cover(thumbs[0])}
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              e.currentTarget.src = "/dusk.jpg";
                              markBadArt(thumbs[0].art);
                            }}
                            alt=""
                          />
                        ) : (
                          <div className="ytm-pl-placeholder">
                            <ListMusic />
                          </div>
                        )}
                      </button>
                      <div className="ytm-pl-card-meta">
                        <button
                          className="ytm-pl-card-name"
                          onClick={() => {
                            D(40);
                            L(k);
                          }}
                        >
                          {k}
                        </button>
                        <small>
                          Playlist · {plRows.length}{" "}
                          {plRows.length === 1 ? "track" : "tracks"}
                        </small>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {list && (() => {
              const isYearly = isYearlyMixName(list, prefs.yearlyMixes);
              const isMonthly = prefs.monthlyMixName === list;
              const plDesc = prefs.playlistDescriptions?.[list] || "";
              const baseIds = new Set(rows.map((x) => x.id));
              const plArtists = new Set(
                rows.map((x) => (x.artist || "").trim().toLowerCase()).filter(Boolean),
              );
              const plGenres = new Set(
                rows.map((x) => (x.genre || "").trim().toLowerCase()).filter(Boolean),
              );
              const sortedPlRows = (() => {
                const copy = [...rows];
                if (plSort === "oldest") return copy.reverse();
                if (plSort === "newest") return copy;
                if (plSort === "title")
                  return copy.sort((a, b) =>
                    (a.title || "").localeCompare(b.title || "", undefined, {
                      sensitivity: "base",
                    }),
                  );
                if (plSort === "artist")
                  return copy.sort((a, b) =>
                    (a.artist || "").localeCompare(b.artist || "", undefined, {
                      sensitivity: "base",
                    }),
                  );
                if (plSort === "album")
                  return copy.sort((a, b) =>
                    (a.album || "").localeCompare(b.album || "", undefined, {
                      sensitivity: "base",
                    }),
                  );
                return copy;
              })();
              const plSuggestions = tracks
                .filter((x) => !baseIds.has(x.id) && allowed(x))
                .map((x, idx) => {
                  const a = (x.artist || "").trim().toLowerCase();
                  const g = (x.genre || "").trim().toLowerCase();
                  let hash = 2166136261;
                  const key = `${plSuggestSeed}:${list}:${x.id}:${idx}`;
                  for (let c = 0; c < key.length; c++) {
                    hash ^= key.charCodeAt(c);
                    hash = Math.imul(hash, 16777619);
                  }
                  const jitter = ((hash >>> 0) % 1000) / 1000;
                  return {
                    x,
                    score:
                      (plArtists.has(a) ? 3 : 0) +
                      (g && plGenres.has(g) ? 2 : 0) +
                      jitter * 2.5,
                  };
                })
                .sort((a, b) => b.score - a.score)
                .slice(0, 7)
                .map((e) => e.x);

              return (
                <div className="ytm-pl-two-col">
                  <div className="ytm-pl-ambient" aria-hidden="true" />
                  <div className="ytm-pl-left">
                    <button
                      type="button"
                      className="ytm-back-all-link ytm-pl-back-top"
                      aria-label="All playlists"
                      onClick={() => {
                        setPlSelected([]);
                        setPlSort("manual");
                        L("");
                      }}
                    >
                      <ArrowLeft /> All playlists
                    </button>
                    <div className="ytm-pl-hero-art">
                      {rows.length >= 4 ? (
                        <div className="ytm-collage">
                          {rows.slice(0, 4).map((tr) => (
                            <img
                              key={tr.id}
                              src={cover(tr)}
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                e.currentTarget.src = "/dusk.jpg";
                                markBadArt(tr.art);
                              }}
                              alt=""
                            />
                          ))}
                        </div>
                      ) : (
                        <img
                          src={cover(rows[0])}
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.src = "/dusk.jpg";
                            markBadArt(rows[0]?.art);
                          }}
                          alt=""
                        />
                      )}
                    </div>
                    <h2 className="ytm-pl-title">{list}</h2>
                    {cloud && (
                      <div className="ytm-pl-owner">
                        <img
                          src="/api?avatar"
                          alt=""
                          onError={(e) => {
                            e.currentTarget.style.display = "none";
                          }}
                        />
                        <span>Ashish kamal</span>
                      </div>
                    )}
                    <p className="ytm-pl-sub">
                      {isYearly
                        ? "Yearly Mix • Permanent"
                        : isMonthly
                          ? "Monthly Mix • Auto"
                          : "Playlist • Private"}
                    </p>
                    <p className="ytm-pl-sub">
                      {rows.length} {rows.length === 1 ? "track" : "tracks"}
                      {activePlaylistTotalSec > 0
                        ? " • " + clock(activePlaylistTotalSec)
                        : ""}
                    </p>
                    {plDesc && <p className="ytm-pl-desc">{plDesc}</p>}

                    {/* Exact YT Music 5-button action bar */}
                    <div className="ytm-pl-actions-row">
                      {!isYearly && (
                        <button
                          type="button"
                          className="ytm-circle-act"
                          title="Edit playlist"
                          aria-label="Edit playlist"
                          onClick={() =>
                            setModal({
                              type: "renamePlaylist",
                              oldName: list,
                              newName: list,
                              description: plDesc,
                              error: "",
                            })
                          }
                        >
                          <Pencil />
                        </button>
                      )}
                      {rows.length > 0 && (
                        <>
                          <button
                            type="button"
                            className="ytm-circle-act"
                            title="Shuffle"
                            aria-label="Shuffle"
                            onClick={() => {
                              patch({ shuffle: true });
                              const idx = Math.floor(Math.random() * rows.length);
                              play(rows[idx], rows, "Playlist • " + list);
                            }}
                          >
                            <Shuffle />
                          </button>
                          <button
                            type="button"
                            className="ytm-pl-play-circle"
                            title={"Play " + list}
                            aria-label={"Play " + list}
                            onClick={() =>
                              play(rows[0], rows, "Playlist • " + list)
                            }
                          >
                            <Play fill="currentColor" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="ytm-circle-act"
                        title="Share"
                        aria-label="Share"
                        onClick={async () => {
                          try {
                            const url = location.href;
                            if (navigator.share)
                              await navigator.share({ title: list, url });
                            else {
                              await navigator.clipboard.writeText(url);
                              M("Playlist link copied");
                            }
                          } catch {
                            M("Sharing cancelled or unavailable");
                          }
                        }}
                      >
                        <Share2 />
                      </button>
                      <button
                        type="button"
                        className="ytm-circle-act"
                        title="Action menu"
                        aria-label="Action menu"
                        onClick={(e) => {
                          const r = e.currentTarget.getBoundingClientRect();
                          setPlHeaderMenu({
                            left: Math.max(12, Math.min(r.left, innerWidth - 252)),
                            top: Math.min(r.bottom + 8, innerHeight - 280),
                          });
                        }}
                      >
                        <MoreVertical />
                      </button>
                    </div>
                  </div>

                  <section className="ytm-pl-right">
                    <div className="ytm-pl-sort-bar">
                      <label className="ytm-pl-sort-label">
                        <span>Sort</span>
                        <select
                          aria-label="Ordering"
                          value={plSort}
                          onChange={(e) =>
                            setPlSort(
                              e.target.value as
                                | "manual"
                                | "newest"
                                | "oldest"
                                | "title"
                                | "artist"
                                | "album",
                            )
                          }
                        >
                          <option value="manual">Manual ordering</option>
                          <option value="newest">Newest first</option>
                          <option value="oldest">Oldest first</option>
                          <option value="title">Title</option>
                          <option value="artist">Artist</option>
                          <option value="album">Album</option>
                        </select>
                      </label>
                    </div>

                    {sortedPlRows.length === 0 ? (
                      <div className="ytm-pl-empty-inline">
                        <Music2 />
                        <h3>This playlist is empty</h3>
                        <p>Add songs from Suggestions below or from any track menu.</p>
                      </div>
                    ) : (
                      <div className="ytm-pl-tracklist">
                        {sortedPlRows.map((x) => {
                          const liked = prefs.likes.includes(x.id);
                          const disliked = prefs.dislikes.includes(x.id);
                          const checked = plSelected.includes(x.id);
                          const isDragging = draggingPlId === x.id;
                          return (
                            <div
                              key={x.id}
                              data-pl-id={x.id}
                              className={
                                "ytm-pl-row " +
                                (s.id === x.id ? "row-active " : "") +
                                (checked ? "is-selected " : "") +
                                (isDragging ? "is-dragging" : "")
                              }
                              onPointerDown={(e) => {
                                if (plSort !== "manual" || isYearly) return;
                                if (e.pointerType === "mouse" && e.button !== 0) return;
                                const tgt = e.target as HTMLElement;
                                if (tgt.closest("button.ytm-pl-grip, .ytm-pl-row-right, input")) return;
                                beginRowDrag({
                                  kind: "playlist",
                                  id: x.id,
                                  plName: list,
                                  pointerId: e.pointerId,
                                  clientY: e.clientY,
                                  pointerType: e.pointerType,
                                  listRoot: e.currentTarget.closest(".ytm-pl-tracklist"),
                                  scrollBox: document.scrollingElement,
                                  gripEl: e.currentTarget.querySelector<HTMLElement>(".ytm-pl-grip"),
                                  immediate: false,
                                });
                              }}
                              onContextMenu={(e) => {
                                if (plSort === "manual" && !isYearly && dragRow.current) {
                                  e.preventDefault();
                                }
                              }}
                            >
                              {plSort === "manual" &&
                                !isYearly &&
                                playlistGrip(list, x.id)}
                              <button
                                type="button"
                                className="ytm-pl-row-main"
                                onClick={() => {
                                  if (suppressRowClick.current) return;
                                  play(x, sortedPlRows, "Playlist • " + list);
                                }}
                              >
                                <span className="thumb-wrap ytm-pl-thumb">
                                  <img
                                    src={cover(x)}
                                    loading="lazy"
                                    decoding="async"
                                    referrerPolicy="no-referrer"
                                    onError={(e) => {
                                      e.currentTarget.src = "/dusk.jpg";
                                      markBadArt(x.art);
                                    }}
                                    alt=""
                                  />
                                  <span className="thumb-play" aria-hidden="true">
                                    <Play fill="currentColor" />
                                  </span>
                                </span>
                                <span className="ytm-pl-row-text">
                                  <strong>{x.title || "Untitled track"}</strong>
                                  <small>
                                    {x.artist || "Unknown artist"}
                                    {x.album ? " • " + x.album : ""}
                                  </small>
                                </span>
                              </button>

                              <div className="ytm-pl-row-right">
                                {liked && (
                                  <span className="ytm-pl-rest-like" aria-hidden="true">
                                    <ThumbsUp fill="currentColor" />
                                  </span>
                                )}
                                <small className="ytm-pl-dur">{clock(x.duration)}</small>
                                <div className="ytm-pl-hover-acts">
                                  <button
                                    type="button"
                                    className={liked ? "active" : undefined}
                                    title={liked ? "Undo like" : "Like"}
                                    aria-label={liked ? "Undo like" : "Like"}
                                    onClick={() => rate(x.id, "likes")}
                                  >
                                    <ThumbsUp fill={liked ? "currentColor" : "none"} />
                                  </button>
                                  <button
                                    type="button"
                                    className={disliked ? "active" : undefined}
                                    title={disliked ? "Undo dislike" : "Dislike"}
                                    aria-label={disliked ? "Undo dislike" : "Dislike"}
                                    onClick={() => rate(x.id, "dislikes")}
                                  >
                                    <ThumbsDown fill={disliked ? "currentColor" : "none"} />
                                  </button>
                                  <button
                                    type="button"
                                    title="Action menu"
                                    aria-label={"Action menu for " + x.title}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openActions(x, e.currentTarget, false, list);
                                    }}
                                  >
                                    <MoreVertical />
                                  </button>
                                </div>
                                {!isYearly && (
                                  <input
                                    type="checkbox"
                                    className="ytm-pl-check"
                                    aria-label={"Select " + (x.title || "track")}
                                    checked={checked}
                                    onChange={() =>
                                      setPlSelected((cur) =>
                                        cur.includes(x.id)
                                          ? cur.filter((id) => id !== x.id)
                                          : [...cur, x.id],
                                      )
                                    }
                                  />
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* YT Music Suggestions section */}
                    {!isYearly && plSuggestions.length > 0 && (
                      <div className="ytm-pl-suggest">
                        <h3>Suggestions</h3>
                        <div className="ytm-pl-tracklist">
                          {plSuggestions.map((sx) => (
                            <div className="ytm-pl-row ytm-pl-suggest-row" key={"sug:" + sx.id}>
                              <button
                                type="button"
                                className="ytm-pl-row-main"
                                onClick={() => play(sx, [sx], "Suggestions")}
                              >
                                <span className="thumb-wrap ytm-pl-thumb">
                                  <img
                                    src={cover(sx)}
                                    loading="lazy"
                                    decoding="async"
                                    referrerPolicy="no-referrer"
                                    onError={(e) => {
                                      e.currentTarget.src = "/dusk.jpg";
                                      markBadArt(sx.art);
                                    }}
                                    alt=""
                                  />
                                  <span className="thumb-play" aria-hidden="true">
                                    <Play fill="currentColor" />
                                  </span>
                                </span>
                                <span className="ytm-pl-row-text">
                                  <strong>{sx.title || "Untitled track"}</strong>
                                  <small>
                                    {sx.artist || "Unknown artist"}
                                    {sx.album ? " • " + sx.album : ""}
                                  </small>
                                </span>
                              </button>
                              <button
                                type="button"
                                className="ytm-pl-add-btn"
                                title={"Add " + sx.title + " to " + list}
                                aria-label={"Add " + sx.title + " to " + list}
                                onClick={() => {
                                  addTrackToPlaylist(list, sx.id);
                                  M('Added "' + (sx.title || "track") + '" to ' + list);
                                }}
                              >
                                <ListPlus />
                              </button>
                            </div>
                          ))}
                        </div>
                        <button
                          type="button"
                          className="pill ytm-outline-pill ytm-pl-refresh-sug"
                          onClick={() => setPlSuggestSeed((v) => v + 1)}
                        >
                          Refresh
                        </button>
                      </div>
                    )}
                  </section>

                  {/* Header Action menu (⋮) popover */}
                  {plHeaderMenu && (
                    <div
                      className="dial-overlay is-popover"
                      onClick={() => setPlHeaderMenu(null)}
                    >
                      <section
                        className="dial-actions is-popover"
                        style={{
                          left: plHeaderMenu.left + "px",
                          top: plHeaderMenu.top + "px",
                        }}
                        role="menu"
                        aria-label="Playlist actions"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {rows.length > 0 && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setPlHeaderMenu(null);
                                play(rows[0], rows, "Playlist • " + list);
                              }}
                            >
                              <Radio />
                              <span>Start mix</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPlHeaderMenu(null);
                                const ids = Array.from(new Set(rows.map((x) => x.id)));
                                const base = Array.from(
                                  new Set(s.queue.filter((id) => !ids.includes(id))),
                                );
                                const idx = s.id ? base.indexOf(s.id) : -1;
                                const at = idx >= 0 ? idx + 1 : 0;
                                patch({
                                  queue: [...base.slice(0, at), ...ids, ...base.slice(at)],
                                });
                                M(`Playing "${list}" next`);
                              }}
                            >
                              <ListStart />
                              <span>Play next</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPlHeaderMenu(null);
                                const ids = rows.map((x) => x.id);
                                patch({
                                  queue: [
                                    ...s.queue.filter((id) => !ids.includes(id)),
                                    ...ids,
                                  ],
                                });
                                M(`Added "${list}" to queue`);
                              }}
                            >
                              <ListEnd />
                              <span>Add to queue</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            setPlHeaderMenu(null);
                            try {
                              await navigator.clipboard.writeText(location.href);
                              M("Playlist link copied");
                            } catch {
                              M("Could not copy link");
                            }
                          }}
                        >
                          <Share2 />
                          <span>Share</span>
                        </button>
                        {!isYearly && (
                          <button
                            type="button"
                            onClick={() => {
                              setPlHeaderMenu(null);
                              setModal({ type: "deletePlaylist", name: list });
                            }}
                          >
                            <Trash2 />
                            <span>Delete playlist</span>
                          </button>
                        )}
                      </section>
                    </div>
                  )}

                  {/* Floating Multi-Select Bar */}
                  {plSelected.length > 0 && !isYearly && (
                    <div className="ytm-pl-multi-bar" role="region" aria-label="Selected tracks">
                      <button
                        type="button"
                        className="ytm-pl-multi-dismiss"
                        aria-label="Dismiss selection"
                        onClick={() => setPlSelected([])}
                      >
                        <X />
                      </button>
                      <strong>{plSelected.length} selected</strong>
                      <div className="ytm-pl-multi-acts">
                        <button
                          type="button"
                          className="pill"
                          onClick={() => {
                            patch({
                              queue: [
                                ...s.queue.filter((id) => !plSelected.includes(id)),
                                ...plSelected,
                              ],
                            });
                            M(`Added ${plSelected.length} tracks to queue`);
                            setPlSelected([]);
                          }}
                        >
                          <ListEnd /> Add to queue
                        </button>
                        <button
                          type="button"
                          className="pill danger"
                          onClick={() => removeFromPlaylist(list, plSelected)}
                        >
                          <MinusCircle /> Remove from playlist
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </>
        )}

        {page === 6 ? (
          <div className="settings-card">
            <h3>{cloud ? "Cloud library" : "Connect your library"}</h3>
            {cloud ? (
              <div className="settings-actions">
                <button
                  className="pill primary"
                  disabled={syncing}
                  onClick={syncDriveNow}
                >
                  <RefreshCw className={syncing ? "spin" : ""} />
                  {syncing ? "Syncing…" : "Sync Drive"}
                </button>
                <button
                  className="pill"
                  onClick={() =>
                    api("logout", {})
                      .then(async () => {
                        cloudStateReady.current = false;
                        lastCloudUpdatedAt.current = "";
                        preloadRun.current?.abort.abort();
                        audioCache.current.clear();
                        localStorage.removeItem("still:signedIn");
                        await del("cloud:tracks").catch(() => {});
                        history.replaceState(null, "", "#home");
                        location.reload();
                      })
                      .catch((e) =>
                        M(e instanceof Error ? e.message : String(e)),
                      )
                  }
                >
                  Sign out
                </button>
              </div>
            ) : (
              <form
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const data = Object.fromEntries(new FormData(form)) as {
                    email?: string;
                    password?: string;
                  };
                  const email = data.email?.trim() || "";
                  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                    M("Enter a valid Supabase email address.");
                    return;
                  }
                  if (!data.password) {
                    M("Enter your password.");
                    return;
                  }
                  setSigningIn(true);
                  M("");
                  api("login", { email, password: data.password })
                    .then(() => {
                      localStorage.setItem("still:signedIn", "1");
                      history.replaceState(null, "", "#home");
                      location.reload();
                    })
                    .catch((err) => {
                      setSigningIn(false);
                      M(err instanceof Error ? err.message : String(err));
                    });
                }}
              >
                <input
                  required
                  name="email"
                  type="email"
                  placeholder="Supabase email"
                  autoComplete="email"
                  onChange={() => msg && M("")}
                />
                <input
                  required
                  name="password"
                  type="password"
                  placeholder="Password"
                  autoComplete="current-password"
                  onChange={() => msg && M("")}
                />
                <button className="pill primary" disabled={signingIn}>
                  {signingIn ? "Signing in…" : "Sign in"}
                </button>
              </form>
            )}
            <p>
              Signed-in uploads go to STILL Music on Google Drive (150 MB per
              file) and support MP3, WAV, M4A, AAC, and FLAC. Signed-out
              imports, playlists and playback preferences stay in this browser.
            </p>
            {cloud && localTracks.length > 0 && (
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={showLocal}
                  onChange={(e) => setShowLocal(e.target.checked)}
                />
                Include {localTracks.length} device-local{" "}
                {localTracks.length === 1 ? "track" : "tracks"} stored in this
                browser
              </label>
            )}
          </div>
        ) : !ready ? (
          page === 0 ? null : (
            <div className="ytm-list-skeleton" aria-hidden="true">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="ytm-skel-row">
                  <div className="ytm-skel-art" />
                  <div className="ytm-skel-lines">
                    <span />
                    <span />
                  </div>
                </div>
              ))}
            </div>
          )
        ) : page === 3 ? null : !rows.length ? (
          <article>
            <Music2 />
            <h3>
              {page === 3 && list
                ? "This playlist is empty"
                : page === 1 && searching
                  ? "Searching Spotify…"
                  : [
                      tracks.length
                        ? "No more Quick Picks yet"
                        : "No music yet",
                      trimmedQ ? "No matches yet" : "Search your library",
                      "Your library is empty",
                      "Build your first playlist",
                      "No listening history",
                      "No requests",
                      "",
                      "Your queue is empty",
                    ][page]}
            </h3>
            {page === 0 || page === 2 ? (
              "Import MP3, FLAC, AAC, M4A or WAV files to get started."
            ) : page === 3 ? (
              list ? (
                "Use + beside any track to add songs to this playlist."
              ) : (
                <>
                  Create a playlist or use + beside a track to add songs.
                  <button
                    className="pill"
                    onClick={() =>
                      setModal({ type: "createPlaylist", name: "", error: "" })
                    }
                  >
                    <Plus /> Create playlist
                  </button>
                </>
              )
            ) : page === 5 ? (
              "Request missing songs from Search."
            ) : page === 1 ? (
              "Missing tracks are looked up on Spotify."
            ) : (
              "Play a song from your library to begin."
            )}
          </article>
        ) : (
          <>
            {page === 7 && (
              <div className="ytm-queue-meta-bar">
                <div className="ytm-queue-from">
                  <span>Playing from</span>
                  <strong>{queueSource}</strong>
                </div>
                <div className="ytm-queue-meta-actions">
                  <button
                    className="pill ytm-save-queue-btn"
                    disabled={!s.queue.length}
                    onClick={() =>
                      setModal({
                        type: "createPlaylist",
                        name: "",
                        error: "",
                        seedIds: s.queue,
                      })
                    }
                  >
                    <ListPlus /> Save
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={s.auto}
                    aria-label="Auto-play"
                    className={"ytm-switch-pill " + (s.auto ? "on" : "")}
                    onClick={() => patch({ auto: !s.auto })}
                  >
                    <span>Auto-play</span>
                    <span className={"ytm-switch " + (s.auto ? "on" : "")}>
                      <span className="ytm-switch-track">
                        <span className="ytm-switch-thumb" />
                      </span>
                    </span>
                  </button>
                </div>
              </div>
            )}
            <div className={page === 0 ? "ytm-home-grid" : "ytm-track-list"}>
              {visibleRows.map((x, i) => {
                const label = showGroupHeaders ? groupLabel(x) : "";
                const showHeader = showGroupHeaders && label !== prevGroup;
                if (showHeader) prevGroup = label;
                const liked = prefs.likes.includes(x.id);
                return (
                  <div key={x.id}>
                    {showHeader && <div className="group-head">{label}</div>}
                    <div
                      data-queue-id={page === 7 ? x.id : undefined}
                      className={
                        "row " +
                        (s.id === x.id ? "row-active " : "") +
                        (page === 7 && draggingId === x.id ? "is-dragging" : "")
                      }
                    >
                      {page === 7 && grip(x.id)}
                      <button
                        className={"song " + (s.id === x.id ? "on" : "")}
                        disabled={!!x.source || page === 5}
                        onClick={() => {
                          if (page === 3 && list)
                            play(x, rows, "Playlist • " + list);
                          else if (page === 7) play(x, rows, queueSource);
                          else if (page === 0)
                            play(
                              x,
                              [x],
                              chip === "All" ? "Quick picks" : chip,
                            );
                          else if (page === 1) play(x, [x], "Search");
                          else if (page === 2) play(x, [x], "Library");
                          else if (page === 4) play(x, [x], "History");
                          else play(x, [x]);
                        }}
                      >
                        <span className="thumb-wrap">
                          <img
                            src={cover(x)}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              e.currentTarget.src = "/dusk.jpg";
                              markBadArt(x.art);
                            }}
                            alt=""
                          />
                          {!x.source && page !== 5 && (
                            <span className="thumb-play" aria-hidden="true">
                              <Play fill="currentColor" />
                            </span>
                          )}
                        </span>
                        <span>
                          {x.title || "Untitled track"}
                          <small>
                            {x.artist || "Unknown artist"}
                            {x.source && findLibraryMatch(x, tracks)
                              ? " • In library"
                              : ""}
                          </small>
                        </span>
                      </button>
                      <span className="album">{x.album}</span>
                      {page === 5 ? (
                        "#" + x.id + " · " + x.status
                      ) : x.source ? (
                        (() => {
                          const st = addStatus[x.id];
                          const libMatch = findLibraryMatch(x, tracks);
                          if (libMatch) {
                            return (
                              <button
                                type="button"
                                className={
                                  "pill " + (st === "updated" ? "primary" : "")
                                }
                                disabled={st === "updating" || st === "updated"}
                                title={`Upgrade cover art on "${libMatch.title}"`}
                                onClick={() =>
                                  updateLibraryTrackArt(x, libMatch)
                                }
                              >
                                {st === "updating" ? (
                                  <>
                                    <Loader2 className="spin" /> Updating…
                                  </>
                                ) : st === "updated" ? (
                                  <>
                                    <Check /> Updated
                                  </>
                                ) : st === "failed" ? (
                                  <>
                                    <RefreshCw /> Retry art
                                  </>
                                ) : (
                                  <>
                                    <RefreshCw /> Update art
                                  </>
                                )}
                              </button>
                            );
                          }
                          return (
                            <button
                              type="button"
                              className={
                                "pill " +
                                (st === "uploaded" || st === "exists"
                                  ? "primary"
                                  : "")
                              }
                              disabled={
                                st === "adding" ||
                                st === "uploaded" ||
                                st === "exists"
                              }
                              onClick={() => addSpotifyTrack(x)}
                            >
                              {st === "adding" ? (
                                <>
                                  <Loader2 className="spin" /> Adding…
                                </>
                              ) : st === "uploaded" ? (
                                <>
                                  <Check /> Uploaded
                                </>
                              ) : st === "exists" ? (
                                <>
                                  <Check /> Already exists
                                </>
                              ) : st === "failed" ? (
                                <>
                                  <Plus /> Retry
                                </>
                              ) : (
                                <>
                                  <Plus /> Add
                                </>
                              )}
                            </button>
                          );
                        })()
                      ) : (
                        <>
                          <div className="row-actions">
                            {page === 7 || page === 3 ? (
                              <>
                                {page === 3 && !isGuestPublic && (
                                  <button
                                    title="Play next"
                                    aria-label={
                                      "Play " + (x.title || "track") + " next"
                                    }
                                    onClick={() => playNext(x)}
                                  >
                                    <ListStart />
                                  </button>
                                )}
                                <button
                                  title="Move up"
                                  aria-label={
                                    "Move " + (x.title || "track") + " up"
                                  }
                                  disabled={!i}
                                  onClick={() => move(i, -1)}
                                >
                                  <ArrowUp />
                                </button>
                                <button
                                  title="Move down"
                                  aria-label={
                                    "Move " + (x.title || "track") + " down"
                                  }
                                  disabled={i === rows.length - 1}
                                  onClick={() => move(i, 1)}
                                >
                                  <ArrowDown />
                                </button>
                                <button
                                  title={
                                    page === 7
                                      ? "Remove from queue"
                                      : "Remove from playlist"
                                  }
                                  aria-label={
                                    (page === 7
                                      ? "Remove from queue: "
                                      : "Remove from playlist: ") +
                                    (x.title || "track")
                                  }
                                  onClick={() => move(i, 0)}
                                >
                                  <X />
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  title="Play next"
                                  aria-label={
                                    "Play " + (x.title || "track") + " next"
                                  }
                                  onClick={() => playNext(x)}
                                >
                                  <ListStart />
                                </button>
                                <button
                                  className={liked ? "on" : ""}
                                  title={liked ? "Undo like" : "Like song"}
                                  aria-label={
                                    (liked ? "Undo like " : "Like ") +
                                    (x.title || "track")
                                  }
                                  aria-pressed={liked}
                                  onClick={() => rate(x.id, "likes")}
                                >
                                  <ThumbsUp />
                                </button>
                              </>
                            )}
                            <button
                              title="Rate or manage song"
                              aria-label={"Song actions for " + x.title}
                              onClick={(e) => {
                                e.stopPropagation();
                                openActions(x, e.currentTarget, false);
                              }}
                            >
                              <MoreVertical />
                            </button>
                          </div>
                          <small className="dur">{clock(x.duration)}</small>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {page === 7 && renderAutomixSection(false)}
            {page === 0 && chip === "All" && homeMixes.length > 0 && (
              <section className="ytm-home-mixes">
                <div className="ytm-shelf-head">
                  <h2>{isGuestPublic ? "Explore mixes" : "Mixes for you"}</h2>
                  <div className="ytm-shelf-actions">
                    <button className="ytm-link-btn" onClick={() => go(3)}>
                      All playlists <ChevronRight />
                    </button>
                    <div className="ytm-carousel-arrows">
                      <button
                        type="button"
                        className="ytm-carousel-btn"
                        title="Scroll mixes left"
                        aria-label="Scroll mixes left"
                        onClick={() =>
                          mixesShelfRef.current?.scrollBy({
                            left: -460,
                            behavior: "smooth",
                          })
                        }
                      >
                        <ChevronLeft />
                      </button>
                      <button
                        type="button"
                        className="ytm-carousel-btn"
                        title="Scroll mixes right"
                        aria-label="Scroll mixes right"
                        onClick={() =>
                          mixesShelfRef.current?.scrollBy({
                            left: 460,
                            behavior: "smooth",
                          })
                        }
                      >
                        <ChevronRight />
                      </button>
                    </div>
                  </div>
                </div>
                <div className="ytm-shelf-cards" ref={mixesShelfRef}>
                  {homeMixes.map((mix) => {
                    const cardThumbs = mix.items.slice(0, 4);
                    return (
                      <div className="ytm-mix-card" key={mix.id}>
                        <button
                          type="button"
                          className="ytm-mix-cover"
                          aria-label={"Play " + mix.title}
                          onClick={() =>
                            play(mix.items[0], mix.items, mix.title)
                          }
                        >
                          {cardThumbs.length >= 4 ? (
                            <div className="ytm-collage">
                              {cardThumbs.map((tr) => (
                                <img
                                  key={tr.id}
                                  src={cover(tr)}
                                  loading="lazy"
                                  decoding="async"
                                  referrerPolicy="no-referrer"
                                  onError={(e) => {
                                    e.currentTarget.src = "/dusk.jpg";
                                    markBadArt(tr.art);
                                  }}
                                  alt=""
                                />
                              ))}
                            </div>
                          ) : (
                            <img
                              src={cover(mix.items[0])}
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                e.currentTarget.src = "/dusk.jpg";
                                markBadArt(mix.items[0]?.art);
                              }}
                              alt=""
                            />
                          )}
                          <span className="ytm-dial-play">
                            <Play fill="currentColor" />
                          </span>
                        </button>
                        {mix.playlistName ? (
                          <button
                            type="button"
                            className="ytm-mix-title"
                            onClick={() => go(3, true, mix.playlistName!)}
                          >
                            {mix.title}
                          </button>
                        ) : (
                          <strong>{mix.title}</strong>
                        )}
                        <small>{mix.subtitle}</small>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}

        {canPaginate && rows.length > limit && (
          <div className="show-more-wrap">
            <button className="pill" onClick={() => D(limit + 40)}>
              Show more ({rows.length - limit} remaining)
            </button>
          </div>
        )}
      </main>

      {/* Persistent YouTube Music Player Bar + Expanded Now Playing View */}
      <footer
        className={
          (full ? "full " : "") +
          (stageMounted ? "ytm-stage-mounted " : "") +
          (stageOpen ? "ytm-stage-open " : "") +
          (full
            ? mobileSheet === "queue"
              ? "ytm-m-queue"
              : "ytm-m-player"
            : "")
        }
        onTouchStart={(e) => {
          if (!full) onPlayerTouchStart(e, "mini");
        }}
        onTouchMove={(e) => {
          if (!full) onPlayerTouchMove(e);
        }}
        onTouchEnd={(e) => {
          if (!full) onPlayerTouchEnd(e);
        }}
      >
        {stageMounted && (
          <div
            className={
              "ytm-full-stage " +
              (stageOpen ? "open " : "closing ") +
              (dragY > 0 && mobileSheet === "player" ? "dragging" : "")
            }
            onTouchStart={(e) =>
              onPlayerTouchStart(
                e,
                mobileSheet === "queue" ? "queue" : "player",
              )
            }
            onTouchMove={onPlayerTouchMove}
            onTouchEnd={onPlayerTouchEnd}
          >
            <div className="ytm-full-head">
              <button
                className="ytm-icon-btn"
                aria-label={
                  mobileSheet === "queue" ? "Back to player" : "Collapse player"
                }
                onClick={() => {
                  if (
                    window.innerWidth <= 680 &&
                    mobileSheet === "queue"
                  ) {
                    setMobileSheet("player");
                  } else {
                    F(false);
                  }
                }}
              >
                <ChevronDown />
              </button>
              <span className="ytm-full-badge">
                {mobileSheet === "queue" ? "Up next" : "Now playing"}
              </span>
              <button className="ytm-close-txt" onClick={() => F(false)}>
                <X /> Close
              </button>
            </div>
            <div className="ytm-full-split">
              <div
                className="ytm-full-art-col"
                style={
                  dragX !== 0 || (dragY !== 0 && mobileSheet === "player")
                    ? {
                        transform: `translate3d(${dragX}px, ${Math.max(0, dragY) * 0.45}px, 0) scale(${Math.max(0.92, 1 - Math.abs(dragX) / 900)})`,
                        opacity: Math.max(0.55, 1 - Math.abs(dragX) / 260),
                        transition: "none",
                      }
                    : undefined
                }
              >
                {t ? (
                  <img
                    key={t.id}
                    className={
                      "ytm-full-cover " +
                      (trackAnim === "next"
                        ? "ytm-cover-in-next"
                        : trackAnim === "prev"
                          ? "ytm-cover-in-prev"
                          : "")
                    }
                    src={cover(t)}
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      e.currentTarget.src = "/dusk.jpg";
                      markBadArt(t.art);
                    }}
                    alt=""
                  />
                ) : (
                  <div className="ytm-full-cover ytm-full-empty">
                    <Music2 />
                  </div>
                )}
              </div>
              <div className="ytm-full-queue-col" key={mobileSheet + "-" + playerTab}>
                <div className="ytm-full-tabs">
                  <button
                    type="button"
                    className={playerTab === "upnext" ? "on" : ""}
                    onClick={() => setPlayerTab("upnext")}
                  >
                    UP NEXT
                  </button>
                  <button
                    type="button"
                    className={playerTab === "related" ? "on" : ""}
                    onClick={() => setPlayerTab("related")}
                  >
                    RELATED
                  </button>
                </div>

                {playerTab === "upnext" ? (
                  <>
                    <div className="ytm-queue-meta-bar">
                      <div className="ytm-queue-from">
                        <span>Playing from</span>
                        <strong>{queueSource}</strong>
                      </div>
                      <button
                        type="button"
                        className="pill ytm-save-queue-btn ytm-save-white"
                        disabled={!s.queue.length}
                        onClick={() =>
                          setModal({
                            type: "createPlaylist",
                            name: "",
                            error: "",
                            seedIds: s.queue,
                          })
                        }
                      >
                        <ListPlus /> Save
                      </button>
                    </div>
                    <div className="ytm-autoplay-top-row">
                      <div className="ytm-automix-copy">
                        <span className="ytm-automix-label">Auto-play</span>
                        <small className="ytm-automix-sub">
                          Add similar content to the end of the queue
                        </small>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={s.auto}
                        aria-label="Toggle Auto-play"
                        className={"ytm-switch " + (s.auto ? "on" : "")}
                        onClick={() => patch({ auto: !s.auto })}
                      >
                        <span className="ytm-switch-track">
                          <span className="ytm-switch-thumb" />
                        </span>
                      </button>
                    </div>
                    <div className="ytm-full-queue-list">
                      <div id="contents" className="ytm-manual-queue-list">
                        {upNextRows.length ? (
                          upNextRows.map((qx) => (
                            <div
                              className={
                                "queue-drag-row " +
                                (draggingId === qx.id ? "is-dragging" : "")
                              }
                              data-queue-id={qx.id}
                              key={qx.id}
                              onPointerDown={(e) => {
                                if (e.pointerType === "mouse" && e.button !== 0) return;
                                const tgt = e.target as HTMLElement;
                                if (tgt.closest("button.queue-grip, button.ytm-upnext-more")) return;
                                beginRowDrag({
                                  kind: "queue",
                                  id: qx.id,
                                  pointerId: e.pointerId,
                                  clientY: e.clientY,
                                  pointerType: e.pointerType,
                                  listRoot: e.currentTarget.closest("#contents"),
                                  scrollBox: e.currentTarget.closest(".ytm-full-queue-list") || document.scrollingElement,
                                  gripEl: e.currentTarget.querySelector<HTMLElement>(".queue-grip"),
                                  immediate: false,
                                });
                              }}
                              onContextMenu={(e) => {
                                if (dragRow.current) e.preventDefault();
                              }}
                            >
                              {grip(qx.id)}
                              <button
                                className={
                                  "ytm-upnext-row " +
                                  (qx.id === s.id ? "active" : "")
                                }
                                onClick={() => {
                                  if (suppressRowClick.current) return;
                                  play(qx, upNextRows, queueSource);
                                }}
                              >
                                <span className="thumb-wrap">
                                  <img
                                    src={cover(qx)}
                                    referrerPolicy="no-referrer"
                                    onError={(e) => {
                                      e.currentTarget.src = "/dusk.jpg";
                                      markBadArt(qx.art);
                                    }}
                                    alt=""
                                  />
                                  <span
                                    className="thumb-play"
                                    aria-hidden="true"
                                  >
                                    <Play fill="currentColor" />
                                  </span>
                                </span>
                                <span className="ytm-upnext-meta">
                                  <strong>{qx.title || "Untitled track"}</strong>
                                  <small>{qx.artist || "Unknown artist"}</small>
                                </span>
                                <span className="ytm-upnext-dur">
                                  {clock(qx.duration)}
                                </span>
                              </button>
                              <button
                                type="button"
                                className="ytm-queue-row-more"
                                aria-label={"Song actions for " + qx.title}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openActions(qx, e.currentTarget, true);
                                }}
                              >
                                <MoreVertical />
                              </button>
                            </div>
                          ))
                        ) : (
                          <p className="ytm-upnext-empty">
                            No tracks in queue yet.
                          </p>
                        )}
                      </div>
                      {renderAutomixSection(true)}
                    </div>
                  </>
                ) : (
                  <div className="ytm-full-queue-list">
                    <div className="ytm-related-head">
                      <span>
                        {t ? "You might also like after " + t.title : "Related tracks"}
                      </span>
                    </div>
                    {relatedTracks.length ? (
                      relatedTracks.map((rx) => (
                        <div className="ytm-automix-row" key={rx.id}>
                          <button
                            type="button"
                            className="ytm-upnext-row"
                            onClick={() => startMix(rx, "Mix • " + rx.title)}
                          >
                            <span className="thumb-wrap">
                              <img
                                src={cover(rx)}
                                referrerPolicy="no-referrer"
                                onError={(e) => {
                                  e.currentTarget.src = "/dusk.jpg";
                                  markBadArt(rx.art);
                                }}
                                alt=""
                              />
                              <span className="thumb-play" aria-hidden="true">
                                <Play fill="currentColor" />
                              </span>
                            </span>
                            <span className="ytm-upnext-meta">
                              <strong>{rx.title || "Untitled track"}</strong>
                              <small>
                                {[rx.artist || "Unknown artist", rx.genre]
                                  .filter(Boolean)
                                  .join(" • ")}
                              </small>
                            </span>
                            <span className="ytm-upnext-dur">
                              {clock(rx.duration)}
                            </span>
                          </button>
                          <div className="ytm-automix-acts">
                            <button
                              type="button"
                              title="Play next"
                              onClick={() => playNext(rx)}
                            >
                              <ListStart />
                            </button>
                            <button
                              type="button"
                              title="More actions"
                              onClick={(e) => openActions(rx, e.currentTarget, false)}
                            >
                              <MoreVertical />
                            </button>
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="ytm-upnext-empty">
                        No related tracks available yet.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Top-Edge Red Progress Scrubber */}
        <div className="seek" style={seekStyle}>
          <span className="seek-time">{clock(time)}</span>
          <input
            aria-label="Seek"
            type="range"
            disabled={!t}
            value={Math.min(time, duration || 1)}
            max={duration || 1}
            step=".1"
            onChange={(e) => {
              const nextTime = Number(e.target.value);
              H(nextTime);
              const el = audio.current;
              if (!el) return;
              if (el.readyState >= 1) {
                el.currentTime = nextTime;
                localStorage.setItem(posKey(cloud), String(nextTime));
              } else {
                pendingSeek.current = nextTime;
              }
            }}
          />
          <span className="seek-time">{clock(duration)}</span>
        </div>

        <div className="ytm-bar-inner">
          <div className="transport">
            {controls}
            <span className="ytm-bar-clock">
              {clock(time)} / {clock(duration)}
            </span>
          </div>

          <div className="ytm-center-track">
            <button
              className="song"
              style={
                !full && dragX !== 0
                  ? {
                      transform: `translate3d(${dragX}px, 0, 0)`,
                      opacity: Math.max(0.55, 1 - Math.abs(dragX) / 200),
                      transition: "none",
                    }
                  : undefined
              }
              onClick={() => {
                if (suppressMiniClick.current) {
                  suppressMiniClick.current = false;
                  return;
                }
                F(!full);
              }}
            >
              {t ? (
                <img
                  src={cover(t)}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.src = "/dusk.jpg";
                    markBadArt(t.art);
                  }}
                  alt=""
                />
              ) : (
                <Music2 />
              )}
              <span>
                {t ? t.title || "Untitled track" : "Nothing playing"}
                <small>
                  {t
                    ? [t.artist || "Unknown artist", t.album, t.year]
                        .filter(Boolean)
                        .join(" • ")
                    : "Select a track"}
                </small>
              </span>
            </button>
            {t && (
              <div className="ytm-bar-feedback">
                <button
                  type="button"
                  className={prefs.likes.includes(t.id) ? "on" : ""}
                  title={prefs.likes.includes(t.id) ? "Undo like" : "Like"}
                  aria-label="Like"
                  aria-pressed={prefs.likes.includes(t.id)}
                  onClick={() => rate(t.id, "likes")}
                >
                  <ThumbsUp />
                </button>
                <button
                  type="button"
                  className={prefs.dislikes.includes(t.id) ? "on" : ""}
                  title={
                    prefs.dislikes.includes(t.id) ? "Undo dislike" : "Dislike"
                  }
                  aria-label="Dislike"
                  aria-pressed={prefs.dislikes.includes(t.id)}
                  onClick={() => rate(t.id, "dislikes")}
                >
                  <ThumbsDown />
                </button>
                <button
                  type="button"
                  title="More actions"
                  aria-label="More actions"
                  onClick={(e) => openActions(t, e.currentTarget, false)}
                >
                  <MoreVertical />
                </button>
              </div>
            )}
          </div>

          <div className="tools">
            <div className="ytm-vol-wrap">
              <button
                className="mute-btn"
                title={s.volume === 0 ? "Unmute" : "Mute"}
                aria-label={s.volume === 0 ? "Unmute" : "Mute"}
                onClick={() =>
                  patch({
                    volume: s.volume === 0 ? lastVol.current || 0.8 : 0,
                  })
                }
              >
                {s.volume === 0 ? <VolumeX /> : <Volume2 />}
              </button>
              <input
                type="range"
                aria-label="Volume"
                step=".01"
                max="1"
                value={s.volume}
                onChange={(e) => patch({ volume: +e.target.value })}
              />
            </div>
            {repeatBtn}
            {shuffleBtn}
            <button
              className="ytm-expand-btn"
              title={full ? "Minimize player" : "Expand player"}
              aria-label={full ? "Minimize player" : "Expand player"}
              onClick={() => F(!full)}
            >
              {full ? <ChevronDown /> : <ChevronUp />}
            </button>
          </div>
        </div>
        {full && mobileSheet === "player" && (
          <div className="ytm-m-sheet-tabs">
            <span className="ytm-sheet-grab" aria-hidden="true" />
            <div className="ytm-m-sheet-tab-btns">
              <button
                type="button"
                onClick={() => {
                  setPlayerTab("upnext");
                  setMobileSheet("queue");
                }}
              >
                UP NEXT
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlayerTab("related");
                  setMobileSheet("queue");
                }}
              >
                RELATED
              </button>
            </div>
          </div>
        )}
      </footer>

      {msg && (
        <div
          className="ytm-toast"
          role="alert"
          title="Dismiss"
          onClick={() => M("")}
        >
          <span>{msg}</span>
          <button type="button" aria-label="Dismiss notification">
            <X />
          </button>
        </div>
      )}

      {modal && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModal(null);
          }}
        >
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-title"
          >
            <div className="modal-head">
              <h3 id="modal-title">
                {modal.type === "editTrack"
                  ? "Edit track"
                  : modal.type === "addToPlaylist"
                    ? "Add to playlist"
                    : modal.type === "createPlaylist"
                      ? "New playlist"
                      : modal.type === "renamePlaylist"
                        ? "Edit playlist"
                        : "Delete playlist"}
              </h3>
              <button aria-label="Close dialog" onClick={() => setModal(null)}>
                <X />
              </button>
            </div>

            {modal.type === "editTrack" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  saveEditModal();
                }}
              >
                <label>
                  Title
                  <input
                    autoFocus
                    value={modal.title}
                    onChange={(e) =>
                      setModal({ ...modal, title: e.target.value, error: "" })
                    }
                  />
                </label>
                <label>
                  Artist
                  <input
                    value={modal.artist}
                    onChange={(e) =>
                      setModal({ ...modal, artist: e.target.value, error: "" })
                    }
                  />
                </label>
                <label>
                  Album
                  <input
                    value={modal.album}
                    onChange={(e) =>
                      setModal({ ...modal, album: e.target.value })
                    }
                  />
                </label>
                <label>
                  Genre
                  <input
                    value={modal.genre}
                    onChange={(e) =>
                      setModal({ ...modal, genre: e.target.value })
                    }
                  />
                </label>
                <label>
                  Year
                  <input
                    value={modal.year}
                    onChange={(e) =>
                      setModal({ ...modal, year: e.target.value })
                    }
                  />
                </label>
                <label>
                  Artwork HTTPS URL (blank keeps existing)
                  <input
                    placeholder="https://..."
                    value={modal.art}
                    disabled={modal.clearArt}
                    onChange={(e) =>
                      setModal({ ...modal, art: e.target.value, error: "" })
                    }
                  />
                </label>
                {modal.track.art && (
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={modal.clearArt}
                      onChange={(e) =>
                        setModal({
                          ...modal,
                          clearArt: e.target.checked,
                          error: "",
                        })
                      }
                    />
                    Remove custom artwork
                  </label>
                )}
                {modal.error && (
                  <div role="alert" className="field-err">
                    {modal.error}
                  </div>
                )}
                <div className="modal-actions">
                  <button
                    type="button"
                    className="pill"
                    onClick={() => setModal(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="pill primary"
                    disabled={modal.saving}
                  >
                    {modal.saving ? "Saving…" : "Save"}
                  </button>
                </div>
              </form>
            )}

            {modal.type === "addToPlaylist" && (
              <div>
                <small>
                  {modal.track.title || "Untitled track"} ·{" "}
                  {modal.track.artist || "Unknown artist"}
                </small>
                {playlistNames.length > 0 && (
                  <div className="playlist-pick-list">
                    {playlistNames.map((name) => {
                      const has = (s.lists[name] || []).includes(
                        modal.track.id,
                      );
                      return (
                        <button
                          key={name}
                          type="button"
                          className="playlist-pick"
                          onClick={() => {
                            if (has) {
                              patch({
                                lists: {
                                  ...s.lists,
                                  [name]: (s.lists[name] || []).filter(
                                    (id) => id !== modal.track.id,
                                  ),
                                },
                              });
                            } else {
                              addTrackToPlaylist(name, modal.track.id);
                            }
                          }}
                        >
                          <span>
                            {name} ({resolve(s.lists[name] || []).length})
                          </span>
                          {has ? <Check className="on" /> : <Plus />}
                        </button>
                      );
                    })}
                  </div>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = modal.newName.trim();
                    if (!trimmed) {
                      setModal({
                        ...modal,
                        error: "Enter a playlist name.",
                      });
                      return;
                    }
                    if (!addTrackToPlaylist(trimmed, modal.track.id)) {
                      setModal({
                        ...modal,
                        error: "Invalid playlist name.",
                      });
                      return;
                    }
                    setModal(null);
                  }}
                >
                  <label>
                    Or create a new playlist
                    <input
                      autoFocus
                      placeholder="Playlist name"
                      value={modal.newName}
                      onChange={(e) =>
                        setModal({
                          ...modal,
                          newName: e.target.value,
                          error: "",
                        })
                      }
                    />
                  </label>
                  {modal.error && (
                    <div role="alert" className="field-err">
                      {modal.error}
                    </div>
                  )}
                  <div className="modal-actions">
                    <button
                      type="button"
                      className="pill"
                      onClick={() => setModal(null)}
                    >
                      Done
                    </button>
                    <button type="submit" className="pill primary">
                      Create & add
                    </button>
                  </div>
                </form>
              </div>
            )}

            {modal.type === "createPlaylist" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const err = createPlaylist(modal.name, modal.seedIds);
                  if (err) setModal({ ...modal, error: err });
                  else setModal(null);
                }}
              >
                <label>
                  Playlist name
                  <input
                    autoFocus
                    placeholder="My playlist"
                    value={modal.name}
                    onChange={(e) =>
                      setModal({ ...modal, name: e.target.value, error: "" })
                    }
                  />
                </label>
                {modal.error && (
                  <div role="alert" className="field-err">
                    {modal.error}
                  </div>
                )}
                <div className="modal-actions">
                  <button
                    type="button"
                    className="pill"
                    onClick={() => setModal(null)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="pill primary">
                    Create
                  </button>
                </div>
              </form>
            )}

            {modal.type === "renamePlaylist" && (
              <form
                className="ytm-pl-edit-dialog"
                onSubmit={(e) => {
                  e.preventDefault();
                  const err = savePlaylistMeta(
                    modal.oldName,
                    modal.newName,
                    modal.description,
                  );
                  if (err) setModal({ ...modal, error: err });
                  else setModal(null);
                }}
              >
                <div className="ytm-pl-edit-tabs" role="tablist">
                  <span className="ytm-pl-edit-tab active" role="tab" aria-selected="true">
                    General
                  </span>
                </div>
                <label className="ytm-pl-edit-field">
                  <span>Title</span>
                  <input
                    autoFocus
                    value={modal.newName}
                    onChange={(e) =>
                      setModal({ ...modal, newName: e.target.value, error: "" })
                    }
                  />
                </label>
                <label className="ytm-pl-edit-field">
                  <span>Description</span>
                  <input
                    placeholder="Add a description"
                    maxLength={300}
                    value={modal.description}
                    onChange={(e) =>
                      setModal({
                        ...modal,
                        description: e.target.value,
                        error: "",
                      })
                    }
                  />
                </label>
                {modal.error && (
                  <div role="alert" className="field-err">
                    {modal.error}
                  </div>
                )}
                <div className="modal-actions ytm-pl-edit-actions">
                  <button
                    type="button"
                    className="ytm-pl-cancel-btn"
                    onClick={() => setModal(null)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="ytm-pl-save-btn">
                    Save
                  </button>
                </div>
              </form>
            )}

            {modal.type === "deletePlaylist" && (
              <div>
                <p>
                  Delete playlist <b>{modal.name}</b>? Tracks in your library
                  will not be deleted.
                </p>
                <div className="modal-actions">
                  <button
                    type="button"
                    className="pill"
                    onClick={() => setModal(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="pill danger"
                    onClick={() => {
                      deletePlaylist(modal.name);
                      setModal(null);
                    }}
                  >
                    Delete playlist
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
