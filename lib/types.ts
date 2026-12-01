// Tipe data bersama untuk DaySmash.
// Dipisahkan dari app/page.tsx agar dapat digunakan ulang oleh modul lain.

/**
 * Data Pemain:
 * - id: identitas unik
 * - name: nama pemain
 * - level: level kemampuan (1-5)
 * - isPresent: status kehadiran (checkbox)
 * - arrivalOrder: urutan kedatangan
 * - isAdmin: status pemain spesial (Admin / Host / User)
 */
export interface Player {
  id: string;
  name: string;
  level: number | null; // 1 (Pemula) - 5 (Mahir), atau null untuk Admin (Bebas Level)
  isPresent: boolean;
  arrivalOrder: number;
  isAdmin?: boolean; // Pemain spesial (Admin / Host)
}

/**
 * Pasangan Ganda (2 Pemain)
 */
export interface DoublesTeam {
  player1Id: string;
  player2Id: string;
}

/**
 * Pasangan Tetap (2 Pemain yang Selalu Satu Tim)
 */
export interface FixedPair {
  id: string;
  player1Id: string;
  player2Id: string;
}

/**
 * Squad Tetap (4 Pemain yang Selalu Bermain Bersama di Satu Lapangan)
 */
export interface FixedSquad {
  id: string;
  playerIds: [string, string, string, string];
}

/**
 * Pertandingan di 1 Lapangan (Court)
 */
export interface CourtMatch {
  courtNumber: number; // 1, 2, 3, 4, 5
  teamA: DoublesTeam;
  teamB: DoublesTeam;
  teamALevel: number;
  teamBLevel: number;
  levelDiff: number;
  isOverridden?: boolean; // Apakah pertandingan di lapangan ini dimodifikasi manual
  isSwapped?: boolean; // Apakah pertandingan di lapangan ini hanya ditukar posisinya
  swapType?: "horizontal" | "cross";
  isFixed?: boolean; // Apakah formasi lapangan ini difiksasi melalui tombol checklist
}

/**
 * Data Hasil Proyeksi Setiap Match (M1, M2, dst)
 */
export interface MatchProjection {
  matchIndex: number; // 1-indexed (M1, M2, dst)
  courts: (CourtMatch | null)[]; // Seluruh lapangan yang aktif (1 sampai 5)
  court1: CourtMatch | null;
  court2: CourtMatch | null;
  court3?: CourtMatch | null;
  court4?: CourtMatch | null;
  court5?: CourtMatch | null;
  playingPlayerIds: Set<string>;
  waitingPlayerIds: string[];
  isOverridden: boolean;
  isCompleted?: boolean;
  playerCourts: Record<string, string | null>; // "c1" | "c2" | "c3" | "c4" | "c5" | null
  // Snapshot statistik pada match ini untuk keperluan audit/UI
  waitCountsSnapshot: Record<string, number>;
  matchesPlayedSnapshot: Record<string, number>;
}

/**
 * Data Match Selesai (Terkunci)
 */
export interface CompletedMatchInfo {
  matchIndex: number;
  courts: (CourtMatch | null)[];
  playingPlayerIds: string[];
  waitingPlayerIds: string[];
  completedAt?: string;
}

/**
 * Data Override Manual oleh User
 */
export interface MatchOverride {
  courts?: Record<number, { teamA: [string, string]; teamB: [string, string] } | null>;
  court1?: { teamA: [string, string]; teamB: [string, string] } | null;
  court2?: { teamA: [string, string]; teamB: [string, string] } | null;
  court3?: { teamA: [string, string]; teamB: [string, string] } | null;
  court4?: { teamA: [string, string]; teamB: [string, string] } | null;
  court5?: { teamA: [string, string]; teamB: [string, string] } | null;
  overriddenCourts?: Record<number, boolean>; // Catatan spesifik court mana saja yang dimodifikasi manual
  emptyCourts?: Record<number, boolean>; // Lapangan yang sengaja dikosongkan/dihapus
  courtSwaps?: Record<number, "horizontal" | "cross" | boolean>; // Catatan lapangan yang ditukar posisinya (bukan override)
}

/**
 * Data Pemain yang Pulang Duluan Sebelum Sesi Selesai
 */
export interface EarlyDepartureInfo {
  fee: number;
  autoFee: number;
  shuttlecockCount: number;
  matchesPlayed: number;
  playedMatchCourts: Record<number, string>; // matchIndex -> "c1" | "c2", dst.
}

/**
 * Data Shuttlecock per Lapangan pada tiap Match (misal: court1: 2, court2: 1, ...)
 */
export type CourtShuttlecockData = Record<string, number>;

/**
 * Data Hasil Pertandingan & Penunjukan Wasit per Lapangan
 * Key format: `${matchIndex}_c${courtNumber}` (misal: "1_c1", "1_c2")
 */
export interface CourtResult {
  losingTeam: "teamA" | "teamB";
  refereePlayerId: string; // ID pemain dari tim yang kalah yang ditunjuk jadi wasit
  refereeForMatch: number; // Match index di mana orang ini bertugas jadi wasit (misal matchIndex + 1)
  assignedAt?: string;
}

export interface Booking {
  id: string;
  playerIds: [string, string, string, string];
  fromMatch: number;
  toMatch: number;
  assigned?: { matchIndex: number; courtNumber: number };
}

export interface SessionData {
  players: Player[];
  projectedMatchCount: number;
  courtCount: number;
  overrides: Record<number, MatchOverride>;
  completedMatches: Record<number, CompletedMatchInfo>;
  matchCourtShuttlecocks: Record<number, CourtShuttlecockData>;
  customFees: Record<string, number>;
  paymentStatuses: Record<string, "QRIS" | "Cash" | "">;
  courtPrice: number;
  shuttlecockPrice: number;
  courtResults?: Record<string, CourtResult>;
  earlyDepartures?: Record<string, EarlyDepartureInfo>;
  fixedCourts?: Record<string, { teamA: [string, string]; teamB: [string, string] }>;
  completedCourts?: Record<string, boolean>;
  completedCourtsData?: Record<string, { teamA: [string, string]; teamB: [string, string] }>;
  bookings?: Booking[];
  fixedPairs?: FixedPair[];
  fixedSquads?: FixedSquad[];
}

export interface ProjectionWarning {
  severity: "red" | "yellow";
  code: "DUPLICATE_PLAYER" | "CONSECUTIVE_WHILE_WAITING" | "WAIT_OVER_2" | "REPEAT_PARTNER" | "LEVEL_GAP";
  matchIndex: number;
  courtNumber?: number;
  playerIds: string[];
  message: string;
}

export interface BookingSlotResult {
  matchIndex: number;
  courtNumber: number;
  teamA: [string, string];
  teamB: [string, string];
  redCount: number;
  yellowCount: number;
  score: number;
  warnings?: ProjectionWarning[];
}
