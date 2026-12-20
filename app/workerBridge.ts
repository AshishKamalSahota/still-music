import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

export type UpsertTrackInput = {
  id: string;
  digest: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  year: string;
  art: string | null;
  duration: number;
};

let activeScan: Promise<boolean> | null = null;
let lastScanAt = 0;

function resolvePython(): string | null {
  const cwd = process.cwd();
  const candidates = [
    path.join(cwd, ".venv", "Scripts", "python.exe"),
    path.join(cwd, ".venv", "bin", "python"),
    "python",
    "python3",
  ];
  for (const candidate of candidates) {
    if (candidate.includes(path.sep)) {
      if (existsSync(candidate)) return candidate;
    } else {
      return candidate;
    }
  }
  return null;
}

/**
 * Inserts or updates a freshly uploaded track in Postgres via the local worker
 * without downloading the full audio file back from Google Drive.
 */
export async function upsertUploadedTrack(
  track: UpsertTrackInput,
): Promise<boolean> {
  if (!process.env.DATABASE_URL) return false;
  const python = resolvePython();
  const script = path.join(process.cwd(), "worker", "main.py");
  if (!python || !existsSync(script)) return false;

  return new Promise((resolve) => {
    const child = execFile(
      python,
      [script, "--upsert-stdin"],
      { timeout: 6000, cwd: process.cwd() },
      (err) => resolve(!err),
    );
    child.stdin?.write(JSON.stringify(track));
    child.stdin?.end();
  });
}

/**
 * Runs a single-flight incremental Drive -> Postgres scan via worker/main.py --once.
 */
export async function runDriveScanOnce(): Promise<boolean> {
  if (!process.env.DATABASE_URL) return false;
  const python = resolvePython();
  const script = path.join(process.cwd(), "worker", "main.py");
  if (!python || !existsSync(script)) return false;
  if (activeScan) return activeScan;
  if (Date.now() - lastScanAt < 2500) return true;

  activeScan = new Promise<boolean>((resolve) => {
    execFile(
      python,
      [script, "--once"],
      { timeout: 45000, cwd: process.cwd() },
      (err) => {
        lastScanAt = Date.now();
        activeScan = null;
        resolve(!err);
      },
    );
  });
  return activeScan;
}
