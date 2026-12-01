import type { SessionData } from "./types";
import { STORAGE_KEY } from "./constants";

// Persistensi sesi ke localStorage.

export function loadSession(): Partial<SessionData> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Partial<SessionData>;
  } catch {
    return null;
  }
}

export function saveSession(data: SessionData): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Quota exceeded — silently fail
  }
}

export function clearSession(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // silently fail
  }
}

/**
 * Validasi bahwa objek yang diimport memiliki field yang diharapkan dan bernilai valid.
 * Mencegah file sesi rusak membuat UI error atau loop.
 */
export function isValidSessionData(data: unknown): data is SessionData {
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;

  // Players harus berupa array non-kosong
  if (!Array.isArray(d.players) || d.players.length === 0) return false;

  // Setiap player harus memiliki field yang valid
  for (const p of d.players) {
    if (typeof p !== "object" || p === null) return false;
    const pl = p as Record<string, unknown>;
    if (typeof pl.id !== "string" || pl.id.length === 0) return false;
    if (typeof pl.name !== "string" || pl.name.length === 0) return false;
    if (pl.level !== null && (typeof pl.level !== "number" || pl.level < 1 || pl.level > 5)) return false;
    if (typeof pl.isPresent !== "boolean") return false;
    if (typeof pl.arrivalOrder !== "number" || !Number.isInteger(pl.arrivalOrder) || pl.arrivalOrder < 0) return false;
  }

  // courtCount harus antara 1 dan 3 (sesuai scope aplikasi)
  if (typeof d.courtCount !== "number" || !Number.isInteger(d.courtCount) || d.courtCount < 1 || d.courtCount > 3) return false;

  // projectedMatchCount harus antara 1 dan 50
  if (typeof d.projectedMatchCount !== "number" || !Number.isInteger(d.projectedMatchCount) || d.projectedMatchCount < 1 || d.projectedMatchCount > 50) return false;

  return true;
}
