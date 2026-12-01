import type { Player } from "./types";

// Konstanta bersama DaySmash.

/**
 * Konfigurasi Tema Warna & Identitas Lapangan (C1 - C5)
 */
export const COURT_THEMES: Record<
  number,
  {
    name: string;
    key: string;
    code: string;
    badgeClass: string;
    borderClass: string;
    textClass: string;
    bgHeaderClass: string;
    bgSubtleClass: string;
    accentBg: string;
    accentHover: string;
    accentText: string;
  }
> = {
  1: {
    name: "Lapangan 1",
    key: "court1",
    code: "c1",
    badgeClass: "bg-[#7B9F97] text-white border border-[#6E8F88]",
    borderClass: "border-[#7B9F97]/50",
    textClass: "text-[#23584E]",
    bgHeaderClass: "bg-[#7B9F97]/20 text-[#23584E]",
    bgSubtleClass: "bg-[#7B9F97] text-white border-[#6E8F88]",
    accentBg: "bg-[#7B9F97]",
    accentHover: "hover:bg-[#6E8F88]",
    accentText: "text-white",
  },
  2: {
    name: "Lapangan 2",
    key: "court2",
    code: "c2",
    badgeClass: "bg-[#B9756E] text-white border border-[#A8645E]",
    borderClass: "border-[#B9756E]/50",
    textClass: "text-[#873832]",
    bgHeaderClass: "bg-[#B9756E]/20 text-[#873832]",
    bgSubtleClass: "bg-[#B9756E] text-white border-[#A8645E]",
    accentBg: "bg-[#B9756E]",
    accentHover: "hover:bg-[#A8645E]",
    accentText: "text-white",
  },
  3: {
    name: "Lapangan 3",
    key: "court3",
    code: "c3",
    badgeClass: "bg-[#CAA061] text-white border border-[#B98F52]",
    borderClass: "border-[#CAA061]/50",
    textClass: "text-[#855D21]",
    bgHeaderClass: "bg-[#CAA061]/20 text-[#855D21]",
    bgSubtleClass: "bg-[#CAA061] text-white border-[#B98F52]",
    accentBg: "bg-[#CAA061]",
    accentHover: "hover:bg-[#B98F52]",
    accentText: "text-white",
  },
  4: {
    name: "Lapangan 4",
    key: "court4",
    code: "c4",
    badgeClass: "bg-[#6B90B8] text-white border border-[#587EA6]",
    borderClass: "border-[#6B90B8]/50",
    textClass: "text-[#2D547D]",
    bgHeaderClass: "bg-[#6B90B8]/20 text-[#2D547D]",
    bgSubtleClass: "bg-[#6B90B8] text-white border-[#587EA6]",
    accentBg: "bg-[#6B90B8]",
    accentHover: "hover:bg-[#587EA6]",
    accentText: "text-white",
  },
  5: {
    name: "Lapangan 5",
    key: "court5",
    code: "c5",
    badgeClass: "bg-[#967EB5] text-white border border-[#846AA6]",
    borderClass: "border-[#967EB5]/50",
    textClass: "text-[#5C427E]",
    bgHeaderClass: "bg-[#967EB5]/20 text-[#5C427E]",
    bgSubtleClass: "bg-[#967EB5] text-white border-[#846AA6]",
    accentBg: "bg-[#967EB5]",
    accentHover: "hover:bg-[#846AA6]",
    accentText: "text-white",
  },
};

// ============================================================================
// 2. DATA AWAL CONTOH (NAMA PEMAIN A, B, C, D... BESERTA ADMIN / HOST)
// ============================================================================

export const INITIAL_PLAYERS: Player[] = [
  // Pemain Spesial (Admin / Host / User itu sendiri)
  {
    id: "admin",
    name: "Admin (Host)",
    level: null,
    isPresent: true,
    arrivalOrder: 1,
    isAdmin: true,
  },
  // Daftar Pemain Reguler (A s/d P: 16 pemain, kelipatan 8 dari 2 lapangan default)
  { id: "p1", name: "A", level: 5, isPresent: true, arrivalOrder: 2 },
  { id: "p2", name: "B", level: 5, isPresent: true, arrivalOrder: 3 },
  { id: "p3", name: "C", level: 5, isPresent: true, arrivalOrder: 4 },
  { id: "p4", name: "D", level: 5, isPresent: true, arrivalOrder: 5 },
  { id: "p5", name: "E", level: 4, isPresent: true, arrivalOrder: 6 },
  { id: "p6", name: "F", level: 4, isPresent: true, arrivalOrder: 7 },
  { id: "p7", name: "G", level: 4, isPresent: true, arrivalOrder: 8 },
  { id: "p8", name: "H", level: 4, isPresent: true, arrivalOrder: 9 },
  { id: "p9", name: "I", level: 4, isPresent: true, arrivalOrder: 10 },
  { id: "p10", name: "J", level: 4, isPresent: true, arrivalOrder: 11 },
  { id: "p11", name: "K", level: 3, isPresent: true, arrivalOrder: 12 },
  { id: "p12", name: "L", level: 3, isPresent: true, arrivalOrder: 13 },
  { id: "p13", name: "M", level: 3, isPresent: true, arrivalOrder: 14 },
  { id: "p14", name: "N", level: 3, isPresent: true, arrivalOrder: 15 },
  { id: "p15", name: "O", level: 3, isPresent: true, arrivalOrder: 16 },
  { id: "p16", name: "P", level: 3, isPresent: true, arrivalOrder: 17 },
];

export const STORAGE_KEY = "daysmash_session";

export const PARTNER_GAP_FREE_LIMIT = 2;          // selisih <= 2 tidak kena penalti
export const PARTNER_GAP_PENALTY_PER_LEVEL = 1500;

export function getCourtTheme(courtNumber: number) {
  return COURT_THEMES[courtNumber] || COURT_THEMES[1];
}

