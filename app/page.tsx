"use client";

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import Image from "next/image";
import type {
  Player,
  FixedPair,
  FixedSquad,
  CourtMatch,
  MatchProjection,
  CompletedMatchInfo,
  MatchOverride,
  EarlyDepartureInfo,
  CourtShuttlecockData,
  CourtResult,
  Booking,
  SessionData,
  ProjectionWarning,
  BookingSlotResult,
} from "@/lib/types";
import {
  INITIAL_PLAYERS,
  getCourtTheme,
} from "@/lib/constants";
import {
  loadSession,
  saveSession,
  clearSession,
  isValidSessionData,
} from "@/lib/session";
import { generateMatchProjections } from "@/lib/rotation";
import { analyzeProjections } from "@/lib/warnings";
import { findBestBookingSlots } from "@/lib/booking";
import { getCourtMatch } from "@/lib/courts";
import { AIAssistant } from "@/components/AIAssistant";

// Re-export API publik agar import lama (mis. skrip test) tetap berjalan.
export type {
  Player,
  DoublesTeam,
  FixedPair,
  FixedSquad,
  CourtMatch,
  MatchProjection,
  CompletedMatchInfo,
  MatchOverride,
  EarlyDepartureInfo,
  CourtShuttlecockData,
  CourtResult,
  Booking,
  SessionData,
  ProjectionWarning,
  BookingSlotResult,
} from "@/lib/types";
export { COURT_THEMES, INITIAL_PLAYERS, getCourtTheme } from "@/lib/constants";
export { generateMatchProjections } from "@/lib/rotation";
export { analyzeProjections } from "@/lib/warnings";
export { findBestBookingSlots } from "@/lib/booking";

// ============================================================================
// 4. SUBKOMPONEN UI: MODAL DETAIL, OVERRIDE, & MODAL EDIT BIAYA / DISKON
// ============================================================================

interface MatchDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  matchIndex: number;
  projection: MatchProjection | null;
  activePlayers: Player[];
  allPlayers: Player[];
  courtCount: number;
  onSaveOverride: (matchIdx: number, override: MatchOverride) => void;
  onResetOverride: (matchIdx: number) => void;
  courtShuttlecocks: CourtShuttlecockData;
  onUpdateCourtShuttlecock: (
    matchIdx: number,
    courtKey: string,
    count: number
  ) => void;
  isCompleted: boolean;
  onToggleCompleted: (matchIdx: number, isCompleted: boolean) => void;
}

const MatchDetailModal: React.FC<MatchDetailModalProps> = ({
  isOpen,
  onClose,
  matchIndex,
  projection,
  activePlayers,
  allPlayers,
  courtCount,
  onSaveOverride,
  onResetOverride,
  courtShuttlecocks,
  onUpdateCourtShuttlecock,
  isCompleted,
  onToggleCompleted,
}) => {
  const [isEditMode, setIsEditMode] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const playerMap = useMemo(() => {
    return new Map(allPlayers.map((p) => [p.id, p]));
  }, [allPlayers]);

  // Edit state dinamis per lapangan: { [cNum]: { a1, a2, b1, b2 } }
  const [editCourts, setEditCourts] = useState<
    Record<number, { a1: string; a2: string; b1: string; b2: string }>
  >({});
  // Simpan baseline formasi awal saat modal dibuka untuk mendeteksi perubahan per lapangan
  const [baselineCourts, setBaselineCourts] = useState<
    Record<number, { a1: string; a2: string; b1: string; b2: string }>
  >({});

  React.useEffect(() => {
    if (!projection) return;
    setIsEditMode(projection.isOverridden);
    setErrorMsg(null);

    const initialEdit: Record<
      number,
      { a1: string; a2: string; b1: string; b2: string }
    > = {};

    for (let c = 1; c <= courtCount; c++) {
      const courtMatch = getCourtMatch(projection, c);

      if (courtMatch) {
        initialEdit[c] = {
          a1: courtMatch.teamA.player1Id,
          a2: courtMatch.teamA.player2Id,
          b1: courtMatch.teamB.player1Id,
          b2: courtMatch.teamB.player2Id,
        };
      } else {
        initialEdit[c] = { a1: "", a2: "", b1: "", b2: "" };
      }
    }

    setEditCourts(initialEdit);
    setBaselineCourts(initialEdit);
  }, [projection, isOpen, courtCount]);

  const handleCourtPlayerChange = (
    courtNum: number,
    slot: "a1" | "a2" | "b1" | "b2",
    playerId: string
  ) => {
    setEditCourts((prev) => ({
      ...prev,
      [courtNum]: {
        ...(prev[courtNum] || { a1: "", a2: "", b1: "", b2: "" }),
        [slot]: playerId,
      },
    }));
  };

  const getPlayerStatusInMatch = useCallback(
    (player: Player) => {
      let isPlayingInThisMatch = false;
      for (let c = 1; c <= courtCount; c++) {
        const ec = editCourts[c];
        if (ec && [ec.a1, ec.a2, ec.b1, ec.b2].includes(player.id)) {
          isPlayingInThisMatch = true;
          break;
        }
      }

      if (isPlayingInThisMatch) {
        return "(sedang bermain)";
      }

      if (player.isAdmin) {
        return "(standby / manual only)";
      }

      const wait = projection?.waitCountsSnapshot?.[player.id] ?? 0;
      return `(tunggu ${wait}x)`;
    },
    [editCourts, courtCount, projection]
  );

  if (!isOpen || !projection) return null;

  const handleSave = () => {
    setErrorMsg(null);

    const overrideObj: MatchOverride = {
      courts: {},
      overriddenCourts: {},
    };

    const allSelectedPlayerIds: string[] = [];
    let filledCourtsCount = 0;

    for (let c = 1; c <= courtCount; c++) {
      const ec = editCourts[c];
      const base = baselineCourts[c];
      const hasAny = Boolean(ec?.a1 || ec?.a2 || ec?.b1 || ec?.b2);
      const isComplete = Boolean(ec?.a1 && ec?.a2 && ec?.b1 && ec?.b2);

      if (hasAny && !isComplete) {
        setErrorMsg(`Formasi Lapangan ${c} belum lengkap (harus 4 pemain)!`);
        return;
      }

      if (isComplete) {
        filledCourtsCount++;
        allSelectedPlayerIds.push(ec.a1, ec.a2, ec.b1, ec.b2);
        overrideObj.courts![c] = {
          teamA: [ec.a1, ec.a2],
          teamB: [ec.b1, ec.b2],
        };
        if (c === 1) overrideObj.court1 = overrideObj.courts![c];
        if (c === 2) overrideObj.court2 = overrideObj.courts![c];
        if (c === 3) overrideObj.court3 = overrideObj.courts![c];
        if (c === 4) overrideObj.court4 = overrideObj.courts![c];
        if (c === 5) overrideObj.court5 = overrideObj.courts![c];

        // Deteksi apakah formasi lapangan ini berbeda dari baseline atau lapangan ini memang sudah dimodifikasi
        const isModified =
          !base ||
          ec.a1 !== base.a1 ||
          ec.a2 !== base.a2 ||
          ec.b1 !== base.b1 ||
          ec.b2 !== base.b2;
        const wasCourtOverridden = Boolean(
          projection.courts?.[c - 1]?.isOverridden
        );

        overrideObj.overriddenCourts![c] = isModified || wasCourtOverridden;
      } else {
        overrideObj.courts![c] = null;
        if (c === 1) overrideObj.court1 = null;
        if (c === 2) overrideObj.court2 = null;
        if (c === 3) overrideObj.court3 = null;
        if (c === 4) overrideObj.court4 = null;
        if (c === 5) overrideObj.court5 = null;
        overrideObj.overriddenCourts![c] = false;
      }
    }

    if (filledCourtsCount === 0) {
      setErrorMsg("Harap pilih formasi pemain minimal untuk 1 lapangan!");
      return;
    }

    const uniqueIds = new Set(allSelectedPlayerIds);
    if (uniqueIds.size !== allSelectedPlayerIds.length) {
      setErrorMsg("Ada pemain yang dipilih lebih dari 1 kali dalam match yang sama!");
      return;
    }

    if (isCompleted) {
      const confirmed = window.confirm(
        `Match ${matchIndex} sudah berstatus SELESAI.\n\nApakah Anda yakin ingin mengubah susunan pemain? Perubahan ini akan memperbarui data match selesai ini dan menyesuaikan proyeksi giliran main di pertandingan berikutnya yang belum selesai.`
      );
      if (!confirmed) return;
    }

    onSaveOverride(matchIndex, overrideObj);
    onClose();
  };

  const handleReset = () => {
    onResetOverride(matchIndex);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-3xl bg-[#F4F7FA] border border-white/80 rounded-2xl shadow-2xl overflow-hidden text-slate-800">
        {/* Header Modal */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-[#E7EEF4]/90">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-emerald-100 border border-emerald-300 text-emerald-800 font-black text-lg">
              M{matchIndex}
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                Detail Pertandingan Match {matchIndex}
                {isCompleted && (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold flex items-center gap-1">
                    <span>✓</span> Selesai (Terkunci)
                  </span>
                )}
                {projection.isOverridden && (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 font-semibold">
                    Edited / Override
                  </span>
                )}
              </h3>
              <p className="text-xs text-slate-500">
                Susunan pemain &amp; input shuttlecock per lapangan (1 s/d {courtCount} lapangan).
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg hover:bg-slate-200/60 transition cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Body Modal */}
        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-xs font-semibold text-rose-700 flex items-center gap-2">
              <span>⚠️</span>
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Mode Toggle & Keterangan Status */}
          <div className="flex flex-wrap items-center justify-between bg-white p-3 rounded-xl border border-slate-200 gap-3 shadow-xs">
            <div className="flex items-center gap-3">
              <label
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition select-none ${
                  isCompleted
                    ? "bg-emerald-100 text-emerald-800 border-emerald-300 shadow-sm"
                    : "bg-white text-slate-600 border-slate-300 hover:border-slate-400 hover:text-slate-800"
                }`}
                title="Tandai match ini selesai untuk membekukan formasi dari perubahan"
              >
                <input
                  type="checkbox"
                  checked={isCompleted}
                  onChange={(e) => onToggleCompleted(matchIndex, e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-600 accent-emerald-600 cursor-pointer"
                />
                <span>{isCompleted ? "Match Selesai (Terkunci) ✓" : "Tandai Match Selesai"}</span>
              </label>

              <span className="text-xs text-slate-600 font-medium hidden sm:inline">
                Formasi:{" "}
                <strong className={projection.isOverridden ? "text-amber-700" : "text-emerald-700"}>
                  {projection.isOverridden ? "Manual Override" : "Otomatis"}
                </strong>
              </span>
            </div>

            <button
              onClick={() => setIsEditMode(!isEditMode)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                isEditMode
                  ? "bg-slate-200 text-slate-700 hover:bg-slate-300"
                  : "bg-[#357564] text-white hover:bg-[#285B4E] shadow-sm"
              }`}
            >
              {isEditMode ? "Tutup Mode Edit" : "✏️ Edit Formasi Manual"}
            </button>
          </div>

          {/* Daftar Lapangan (1 sampai courtCount) */}
          <div className="space-y-4">
            {Array.from({ length: courtCount }, (_, i) => i + 1).map((cNum) => {
              const theme = getCourtTheme(cNum);
              const courtMatch = getCourtMatch(projection, cNum);
              const cCock = courtShuttlecocks[`court${cNum}`] || 0;
              const ec = editCourts[cNum] || { a1: "", a2: "", b1: "", b2: "" };

              return (
                <div
                  key={cNum}
                  className={`bg-white border rounded-xl p-4 relative overflow-hidden shadow-xs ${theme.borderClass}`}
                >
                  <div
                    className={`absolute top-0 right-0 px-3 py-1 text-xs font-black rounded-bl-xl border-b border-l uppercase ${theme.bgHeaderClass} ${theme.borderClass}`}
                  >
                    COURT {cNum}
                  </div>

                  <div className="flex items-center justify-between mb-3">
                    <h4 className={`text-sm font-bold flex items-center gap-2 ${theme.textClass}`}>
                      <span className={`w-2.5 h-2.5 rounded-full ${theme.accentBg} animate-pulse`}></span>
                      {theme.name} (Ganda)
                    </h4>
                  </div>

                  {isEditMode ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
                      <div className="p-3 rounded-lg bg-emerald-50/50 border border-emerald-200 space-y-2">
                        <div className="text-xs font-bold text-slate-700">
                          Tim A ({theme.name})
                        </div>
                        <select
                          value={ec.a1}
                          onChange={(e) =>
                            handleCourtPlayerChange(cNum, "a1", e.target.value)
                          }
                          className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-emerald-500"
                        >
                          <option value="">-- Pilih Pemain 1 --</option>
                          {activePlayers.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.isAdmin ? `👑 ${p.name} - ${getPlayerStatusInMatch(p)}` : `${p.name} (Lvl ${p.level}) - ${getPlayerStatusInMatch(p)}`}
                            </option>
                          ))}
                        </select>
                        <select
                          value={ec.a2}
                          onChange={(e) =>
                            handleCourtPlayerChange(cNum, "a2", e.target.value)
                          }
                          className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-emerald-500"
                        >
                          <option value="">-- Pilih Pemain 2 --</option>
                          {activePlayers.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.isAdmin ? `👑 ${p.name} - ${getPlayerStatusInMatch(p)}` : `${p.name} (Lvl ${p.level}) - ${getPlayerStatusInMatch(p)}`}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="p-3 rounded-lg bg-sky-50/50 border border-sky-200 space-y-2">
                        <div className="text-xs font-bold text-slate-700">
                          Tim B ({theme.name})
                        </div>
                        <select
                          value={ec.b1}
                          onChange={(e) =>
                            handleCourtPlayerChange(cNum, "b1", e.target.value)
                          }
                          className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-sky-500"
                        >
                          <option value="">-- Pilih Pemain 1 --</option>
                          {activePlayers.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.isAdmin ? `👑 ${p.name} - ${getPlayerStatusInMatch(p)}` : `${p.name} (Lvl ${p.level}) - ${getPlayerStatusInMatch(p)}`}
                            </option>
                          ))}
                        </select>
                        <select
                          value={ec.b2}
                          onChange={(e) =>
                            handleCourtPlayerChange(cNum, "b2", e.target.value)
                          }
                          className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-sky-500"
                        >
                          <option value="">-- Pilih Pemain 2 --</option>
                          {activePlayers.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.isAdmin ? `👑 ${p.name} - ${getPlayerStatusInMatch(p)}` : `${p.name} (Lvl ${p.level}) - ${getPlayerStatusInMatch(p)}`}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ) : courtMatch ? (
                    (() => {
                      const pA1 = playerMap.get(courtMatch.teamA.player1Id);
                      const pA2 = playerMap.get(courtMatch.teamA.player2Id);
                      const pB1 = playerMap.get(courtMatch.teamB.player1Id);
                      const pB2 = playerMap.get(courtMatch.teamB.player2Id);
                      const hasAdminInCourt = Boolean(pA1?.isAdmin || pA2?.isAdmin || pB1?.isAdmin || pB2?.isAdmin);

                      const getPlayerLvlBadge = (p?: Player) => {
                        if (!p) return "";
                        if (p.isAdmin) return "[👑 Host]";
                        return `[L${p.level ?? "-"}]`;
                      };

                      return (
                        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-3 bg-slate-50 rounded-xl border border-slate-200">
                          <div className="flex-1 text-center sm:text-left">
                            <div className="text-xs text-slate-500 font-semibold mb-1">
                              TIM A (Level: {hasAdminInCourt ? "Setara 👑" : courtMatch.teamALevel})
                            </div>
                            <div className="text-sm font-bold text-slate-800 flex items-center gap-1 sm:justify-start justify-center">
                              {pA1?.isAdmin && <span>👑</span>}
                              <span>{pA1?.name}</span>
                              <span className={`${theme.textClass} text-xs ml-1 font-mono`}>
                                {getPlayerLvlBadge(pA1)}
                              </span>
                            </div>
                            <div className="text-sm font-bold text-slate-800 flex items-center gap-1 sm:justify-start justify-center">
                              {pA2?.isAdmin && <span>👑</span>}
                              <span>{pA2?.name}</span>
                              <span className={`${theme.textClass} text-xs ml-1 font-mono`}>
                                {getPlayerLvlBadge(pA2)}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-col items-center gap-1">
                            <div
                              className={`px-3 py-1 rounded-full border text-xs font-black ${theme.bgHeaderClass} ${theme.borderClass}`}
                            >
                              VS
                            </div>
                            <span
                              className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                                hasAdminInCourt || courtMatch.levelDiff <= 2
                                  ? `${theme.bgHeaderClass} ${theme.borderClass}`
                                  : "bg-amber-100 text-amber-800 border-amber-300"
                              }`}
                            >
                              {hasAdminInCourt
                                ? "Δ 0 Lvl (Setara 👑) ✓"
                                : `Δ ${courtMatch.levelDiff} Lvl ${courtMatch.levelDiff <= 2 ? "✓" : "⚠️"}`}
                            </span>
                          </div>

                          <div className="flex-1 text-center sm:text-right">
                            <div className="text-xs text-slate-500 font-semibold mb-1">
                              TIM B (Level: {hasAdminInCourt ? "Setara 👑" : courtMatch.teamBLevel})
                            </div>
                            <div className="text-sm font-bold text-slate-800 flex items-center gap-1 sm:justify-end justify-center">
                              {pB1?.isAdmin && <span>👑</span>}
                              <span>{pB1?.name}</span>
                              <span className={`${theme.textClass} text-xs ml-1 font-mono`}>
                                {getPlayerLvlBadge(pB1)}
                              </span>
                            </div>
                            <div className="text-sm font-bold text-slate-800 flex items-center gap-1 sm:justify-end justify-center">
                              {pB2?.isAdmin && <span>👑</span>}
                              <span>{pB2?.name}</span>
                              <span className={`${theme.textClass} text-xs ml-1 font-mono`}>
                                {getPlayerLvlBadge(pB2)}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })()
                  ) : (
                    <div className="p-4 text-center text-xs text-slate-400 italic">
                      {activePlayers.filter((p) => !p.isAdmin).length < cNum * 4
                        ? `Pemain aktif belum mencapai ${cNum * 4} orang (${theme.name} tidak berjalan).`
                        : `${theme.name} kosong.`}
                    </div>
                  )}

                  {/* Input Shuttlecock Khusus Lapangan Ini */}
                  <div
                    className={`mt-3 pt-3 border-t flex items-center justify-between bg-slate-50 p-2.5 rounded-lg ${theme.borderClass}`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-sm">🏸</span>
                      <div>
                        <div
                          className={`text-xs font-bold flex items-center gap-1.5 ${theme.textClass}`}
                        >
                          <span>Shuttlecock {theme.name}</span>
                          <span
                            className={`text-[10px] px-1.5 py-0.2 rounded font-mono ${theme.bgHeaderClass}`}
                          >
                            Rp {(cCock * 3000).toLocaleString("id-ID")}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Dikenakan kepada pemain reguler yang bertanding di {theme.name}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateCourtShuttlecock(
                            matchIndex,
                            `court${cNum}`,
                            Math.max(0, cCock - 1)
                          )
                        }
                        className="w-7 h-7 rounded bg-white hover:bg-slate-100 text-slate-700 font-bold flex items-center justify-center text-xs transition border border-slate-300 cursor-pointer"
                      >
                        -
                      </button>
                      <input
                        type="number"
                        min={0}
                        value={cCock}
                        onChange={(e) =>
                          onUpdateCourtShuttlecock(
                            matchIndex,
                            `court${cNum}`,
                            Math.max(0, parseInt(e.target.value) || 0)
                          )
                        }
                        className={`w-12 bg-white border border-slate-300 rounded text-center text-xs font-black py-1 focus:outline-none ${theme.textClass}`}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateCourtShuttlecock(
                            matchIndex,
                            `court${cNum}`,
                            cCock + 1
                          )
                        }
                        className={`w-7 h-7 rounded font-bold flex items-center justify-center text-xs transition cursor-pointer ${theme.accentBg} ${theme.accentHover} ${theme.accentText}`}
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Waiting Players list */}
          <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-xs">
            <div className="text-xs font-bold text-slate-600 mb-2 flex items-center justify-between">
              <span>Pemain Menunggu (Bench) di Match {matchIndex}:</span>
              <span className="text-slate-500">
                {projection.waitingPlayerIds.length} orang
              </span>
            </div>
            {projection.waitingPlayerIds.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {projection.waitingPlayerIds.map((pId) => {
                  const p = playerMap.get(pId);
                  const wait = projection.waitCountsSnapshot[pId] || 0;
                  return (
                    <span
                      key={pId}
                      className="px-2 py-1 rounded-md text-xs bg-slate-100 text-slate-700 border border-slate-300 flex items-center gap-1"
                    >
                      {p?.isAdmin && <span>👑</span>}
                      <span>{p?.name}</span>
                      {!p?.isAdmin && (
                        <span className="text-amber-700 font-mono text-[10px]">
                          (Tunggu {wait}x)
                        </span>
                      )}
                    </span>
                  );
                })}
              </div>
            ) : (
              <span className="text-xs text-slate-400 italic">
                Semua pemain hadir bertanding di match ini.
              </span>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-200 bg-[#E7EEF4]/60">
          <div>
            {projection.isOverridden && (
              <button
                onClick={handleReset}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-700 hover:bg-rose-50 border border-rose-300 transition cursor-pointer"
              >
                Reset ke Rekomendasi Otomatis
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-1.5 rounded-lg text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 transition cursor-pointer"
            >
              Tutup
            </button>
            {isEditMode && (
              <button
                onClick={handleSave}
                className="px-4 py-1.5 rounded-lg text-xs font-bold bg-[#357564] hover:bg-[#285B4E] text-white transition shadow-sm cursor-pointer"
              >
                Simpan Formasi
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// MODAL EDIT SINGLE COURT (EDIT FORMASI SATU LAPANGAN)
// ============================================================================

interface EditSingleCourtModalProps {
  isOpen: boolean;
  onClose: () => void;
  matchIndex: number;
  courtNum: number;
  courtCount: number;
  projection: MatchProjection | null;
  activePlayers: Player[];
  playerMap: Map<string, Player>;
  isMatchCompleted?: boolean;
  isCourtOverridden: boolean;
  isCourtSwapped?: boolean;
  swapType?: "horizontal" | "cross";
  onSave: (
    matchIdx: number,
    courtNum: number,
    courtData: { teamA: [string, string]; teamB: [string, string] },
    isSwap?: boolean,
    swapType?: "horizontal" | "cross"
  ) => void;
  onReset: (matchIdx: number, courtNum: number) => void;
}

const EditSingleCourtModal: React.FC<EditSingleCourtModalProps> = ({
  isOpen,
  onClose,
  matchIndex,
  courtNum,
  courtCount,
  projection,
  activePlayers,
  playerMap,
  isMatchCompleted = false,
  isCourtOverridden,
  isCourtSwapped,
  swapType,
  onSave,
  onReset,
}) => {
  const [a1, setA1] = useState<string>("");
  const [a2, setA2] = useState<string>("");
  const [b1, setB1] = useState<string>("");
  const [b2, setB2] = useState<string>("");
  const [swapAction, setSwapAction] = useState<"horizontal" | "cross" | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  React.useEffect(() => {
    if (!isOpen || !projection) return;
    setErrorMsg(null);
    setSwapAction(swapType || null);
    const cm = getCourtMatch(projection, courtNum);

    if (cm) {
      setA1(cm.teamA.player1Id || "");
      setA2(cm.teamA.player2Id || "");
      setB1(cm.teamB.player1Id || "");
      setB2(cm.teamB.player2Id || "");
    } else {
      setA1("");
      setA2("");
      setB1("");
      setB2("");
    }
  }, [isOpen, projection, courtNum, swapType]);

  if (!isOpen || !projection) return null;

  const theme = getCourtTheme(courtNum);

  const pA1 = a1 ? playerMap.get(a1) : null;
  const pA2 = a2 ? playerMap.get(a2) : null;
  const pB1 = b1 ? playerMap.get(b1) : null;
  const pB2 = b2 ? playerMap.get(b2) : null;

  const hasAdmin = Boolean(pA1?.isAdmin || pA2?.isAdmin || pB1?.isAdmin || pB2?.isAdmin);
  const teamALevel = (pA1?.level ?? 0) + (pA2?.level ?? 0);
  const teamBLevel = (pB1?.level ?? 0) + (pB2?.level ?? 0);
  const levelDiff = hasAdmin ? 0 : Math.abs(teamALevel - teamBLevel);
  const isFull = Boolean(a1 && a2 && b1 && b2);

  // Handler Tukar Kanan-Kiri: Pemain 1 Tim A <-> Pemain 1 Tim B
  const handleSwapHorizontal = () => {
    if (!a1 || !b1) return;
    const temp = a1;
    setA1(b1);
    setB1(temp);
    setSwapAction("horizontal");
  };

  // Handler Tukar Menyilang Atas-Bawah: Pemain 1 Tim A <-> Pemain 2 Tim B
  const handleSwapCross = () => {
    if (!a1 || !b2) return;
    const temp = a1;
    setA1(b2);
    setB2(temp);
    setSwapAction("cross");
  };

  const handleSave = () => {
    setErrorMsg(null);
    if (!a1 || !a2 || !b1 || !b2) {
      setErrorMsg("Harap pilih 4 pemain lengkap (Tim A dan Tim B)!");
      return;
    }

    const uniqueSelected = new Set([a1, a2, b1, b2]);
    if (uniqueSelected.size !== 4) {
      setErrorMsg("Pemain tidak boleh dipilih ganda dalam lapangan yang sama!");
      return;
    }

    if (isMatchCompleted) {
      const confirmed = window.confirm(
        `Match ${matchIndex} sudah berstatus SELESAI.\n\nApakah Anda yakin ingin mengubah susunan pemain? Perubahan ini akan memperbarui data match selesai ini dan menyesuaikan proyeksi giliran main di pertandingan berikutnya yang belum selesai.`
      );
      if (!confirmed) return;
    }

    const cm = getCourtMatch(projection, courtNum);
    const originalFour = cm
      ? new Set([cm.teamA.player1Id, cm.teamA.player2Id, cm.teamB.player1Id, cm.teamB.player2Id])
      : new Set();
    const isSameFour = originalFour.size === 4 && [a1, a2, b1, b2].every((id) => originalFour.has(id));

    const isSwap = Boolean(swapAction && isSameFour);

    onSave(
      matchIndex,
      courtNum,
      {
        teamA: [a1, a2],
        teamB: [b1, b2],
      },
      isSwap,
      isSwap ? swapAction || "horizontal" : undefined
    );
    onClose();
  };

  const handleReset = () => {
    onReset(matchIndex, courtNum);
    onClose();
  };

  const getPlayerOptionLabel = (player: Player, currentSlotValue: string) => {
    let note = "";
    const otherSelected = [a1, a2, b1, b2].filter((id) => id && id !== currentSlotValue);
    if (otherSelected.includes(player.id)) {
      note = " (sudah dipilih di lapangan ini)";
    } else {
      let playingOther = false;
      for (let c = 1; c <= courtCount; c++) {
        if (c === courtNum) continue;
        const otherCm = projection.courts?.[c - 1];
        if (
          otherCm &&
          [
            otherCm.teamA.player1Id,
            otherCm.teamA.player2Id,
            otherCm.teamB.player1Id,
            otherCm.teamB.player2Id,
          ].includes(player.id)
        ) {
          playingOther = true;
          break;
        }
      }
      if (playingOther) {
        note = " (sedang di Lapangan lain)";
      } else if (!player.isAdmin) {
        const wait = projection.waitCountsSnapshot?.[player.id] ?? 0;
        note = ` (tunggu ${wait}x)`;
      }
    }

    if (player.isAdmin) {
      return `👑 ${player.name}${note}`;
    }
    return `${player.name} (Lvl ${player.level})${note}`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-lg bg-[#F4F7FA] border border-white/80 rounded-2xl shadow-2xl overflow-hidden text-slate-800">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-[#E7EEF4]/90">
          <div className="flex items-center gap-3">
            <span className="font-mono font-bold text-xs px-2.5 py-1 rounded-lg bg-emerald-100 border border-emerald-300 text-emerald-800">
              M{matchIndex}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border ${theme.badgeClass}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${theme.accentBg}`}></span>
              {theme.name}
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                Edit Lapangan {courtNum}
                {isCourtSwapped ? (
                  <span
                    className="text-[11px] px-1.5 py-0.2 rounded bg-sky-100 text-sky-800 border border-sky-300 font-bold inline-flex items-center"
                    title={swapType === "cross" ? "⤧" : "⇄"}
                  >
                    {swapType === "cross" ? "⤧" : "⇄"}
                  </span>
                ) : isCourtOverridden ? (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 font-semibold">
                    Override
                  </span>
                ) : null}
                {isMatchCompleted && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 font-semibold">
                    ✓ Selesai
                  </span>
                )}
              </h3>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg hover:bg-slate-200/60 transition cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-xs font-semibold text-rose-700 flex items-center gap-2">
              <span>⚠️</span>
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-slate-500">
              Atur 4 pemain untuk lapangan ini:
            </p>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleSwapHorizontal}
                disabled={!a1 || !b1}
                className={`w-8 h-8 rounded-lg text-base font-bold border transition flex items-center justify-center shadow-xs cursor-pointer ${
                  swapAction === "horizontal"
                    ? "bg-sky-100 text-sky-900 border-sky-400 ring-1 ring-sky-400"
                    : "bg-white hover:bg-slate-100 text-slate-700 border-slate-200"
                } disabled:opacity-30 disabled:cursor-not-allowed`}
                title="⇄"
              >
                ⇄
              </button>

              <button
                type="button"
                onClick={handleSwapCross}
                disabled={!a1 || !b2}
                className={`w-8 h-8 rounded-lg text-base font-bold border transition flex items-center justify-center shadow-xs cursor-pointer ${
                  swapAction === "cross"
                    ? "bg-sky-100 text-sky-900 border-sky-400 ring-1 ring-sky-400"
                    : "bg-white hover:bg-slate-100 text-slate-700 border-slate-200"
                } disabled:opacity-30 disabled:cursor-not-allowed`}
                title="⤧"
              >
                ⤧
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Tim A */}
            <div className="p-3.5 rounded-xl bg-white border border-emerald-300 shadow-xs space-y-2.5">
              <div className="flex items-center justify-between text-xs font-bold text-emerald-800">
                <span>Tim A</span>
                {!hasAdmin && pA1 && pA2 && (
                  <span className="font-mono text-[11px] text-slate-500">
                    Total Lvl: {teamALevel}
                  </span>
                )}
              </div>
              <div>
                <label className="text-[10px] font-semibold text-slate-500 block mb-1">
                  Pemain 1
                </label>
                <select
                  value={a1}
                  onChange={(e) => {
                    setA1(e.target.value);
                  }}
                  className="w-full bg-slate-50 border border-slate-300 focus:border-emerald-500 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none"
                >
                  <option value="">-- Pilih Pemain 1 --</option>
                  {activePlayers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {getPlayerOptionLabel(p, a1)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-semibold text-slate-500 block mb-1">
                  Pemain 2
                </label>
                <select
                  value={a2}
                  onChange={(e) => {
                    setA2(e.target.value);
                  }}
                  className="w-full bg-slate-50 border border-slate-300 focus:border-emerald-500 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none"
                >
                  <option value="">-- Pilih Pemain 2 --</option>
                  {activePlayers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {getPlayerOptionLabel(p, a2)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Tim B */}
            <div className="p-3.5 rounded-xl bg-white border border-sky-300 shadow-xs space-y-2.5">
              <div className="flex items-center justify-between text-xs font-bold text-sky-800">
                <span>Tim B</span>
                {!hasAdmin && pB1 && pB2 && (
                  <span className="font-mono text-[11px] text-slate-500">
                    Total Lvl: {teamBLevel}
                  </span>
                )}
              </div>
              <div>
                <label className="text-[10px] font-semibold text-slate-500 block mb-1">
                  Pemain 1
                </label>
                <select
                  value={b1}
                  onChange={(e) => {
                    setB1(e.target.value);
                  }}
                  className="w-full bg-slate-50 border border-slate-300 focus:border-sky-500 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none"
                >
                  <option value="">-- Pilih Pemain 1 --</option>
                  {activePlayers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {getPlayerOptionLabel(p, b1)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-semibold text-slate-500 block mb-1">
                  Pemain 2
                </label>
                <select
                  value={b2}
                  onChange={(e) => {
                    setB2(e.target.value);
                  }}
                  className="w-full bg-slate-50 border border-slate-300 focus:border-sky-500 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none"
                >
                  <option value="">-- Pilih Pemain 2 --</option>
                  {activePlayers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {getPlayerOptionLabel(p, b2)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Indikator Keseimbangan & Status Admin */}
          {isFull && (
            <div className="p-3 rounded-xl bg-white border border-slate-200 text-xs flex items-center justify-between shadow-xs">
              {hasAdmin ? (
                <div className="flex items-center gap-1.5 text-purple-700 font-medium">
                  <span>👑</span>
                  <span>Ada Admin: Pertandingan otomatis Setara (Bebas Level, Selisih 0)</span>
                </div>
              ) : (
                <div className="flex items-center justify-between w-full">
                  <span className="text-slate-600">
                    Keseimbangan Level:{" "}
                    <strong
                      className={
                        levelDiff <= 1
                          ? "text-emerald-700"
                          : levelDiff === 2
                          ? "text-amber-700"
                          : "text-rose-700"
                      }
                    >
                      Selisih {levelDiff}
                    </strong>
                  </span>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                      levelDiff <= 1
                        ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                        : levelDiff === 2
                        ? "bg-amber-100 text-amber-800 border border-amber-300"
                        : "bg-rose-100 text-rose-800 border border-rose-300"
                    }`}
                  >
                    {levelDiff <= 1
                      ? "✨ Sangat Berimbang"
                      : levelDiff === 2
                      ? "✓ Berimbang"
                      : "⚠️ Kurang Seimbang"}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-200 bg-[#E7EEF4]/60">
          <div>
            {(isCourtOverridden || isCourtSwapped) && (
              <button
                type="button"
                onClick={handleReset}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-700 hover:bg-rose-50 border border-rose-300 transition cursor-pointer"
              >
                ↺ Reset ke Otomatis
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-4 py-1.5 rounded-lg text-xs font-bold bg-[#357564] hover:bg-[#285B4E] text-white transition shadow-sm cursor-pointer"
            >
              Simpan Lapangan {courtNum}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// MODAL PENUNJUKAN WASIT & CATAT TIM KALAH
// ============================================================================

interface MatchRefereeModalProps {
  isOpen: boolean;
  onClose: () => void;
  matchIndex: number;
  courtNum: number;
  courtMatch: CourtMatch | null;
  playerMap: Map<string, Player>;
  allPlayers?: Player[];
  currentResult?: CourtResult | null;
  refereeStats: Record<string, number>;
  onSaveResult: (
    matchIdx: number,
    courtNum: number,
    result: { losingTeam: "teamA" | "teamB"; refereePlayerId: string }
  ) => void;
  onResetResult: (matchIdx: number, courtNum: number) => void;
}

const MatchRefereeModalContent: React.FC<MatchRefereeModalProps> = ({
  onClose,
  matchIndex,
  courtNum,
  courtMatch,
  playerMap,
  allPlayers,
  currentResult,
  refereeStats,
  onSaveResult,
  onResetResult,
}) => {
  const [selectedLosingTeam, setSelectedLosingTeam] = useState<"teamA" | "teamB" | null>(
    currentResult?.losingTeam || null
  );
  const [selectedRefereeId, setSelectedRefereeId] = useState<string>(
    currentResult?.refereePlayerId || ""
  );

  const theme = getCourtTheme(courtNum);

  const pA1 = courtMatch?.teamA?.player1Id ? playerMap.get(courtMatch.teamA.player1Id) : null;
  const pA2 = courtMatch?.teamA?.player2Id ? playerMap.get(courtMatch.teamA.player2Id) : null;
  const pB1 = courtMatch?.teamB?.player1Id ? playerMap.get(courtMatch.teamB.player1Id) : null;
  const pB2 = courtMatch?.teamB?.player2Id ? playerMap.get(courtMatch.teamB.player2Id) : null;

  const losingPlayers = useMemo(() => {
    if (selectedLosingTeam === "teamA") {
      return [pA1, pA2].filter(Boolean) as Player[];
    }
    if (selectedLosingTeam === "teamB") {
      return [pB1, pB2].filter(Boolean) as Player[];
    }
    return [];
  }, [selectedLosingTeam, pA1, pA2, pB1, pB2]);

  const adminPlayer = useMemo(() => {
    return playerMap.get("admin") || Array.from(playerMap.values()).find((p) => p.isAdmin) || null;
  }, [playerMap]);

  const refereeCandidateOptions = useMemo(() => {
    const list = [...losingPlayers];
    if (adminPlayer && !list.some((p) => p.id === adminPlayer.id)) {
      list.push(adminPlayer);
    }
    return list;
  }, [losingPlayers, adminPlayer]);

  const participantsList = useMemo(() => {
    const base = allPlayers && allPlayers.length > 0 ? allPlayers : Array.from(playerMap.values());
    // Hanya tampilkan peserta yang diceklis hadir (atau Admin / Host)
    return base.filter((p) => p.isPresent || p.isAdmin);
  }, [allPlayers, playerMap]);

  const handleSelectLosingTeam = (team: "teamA" | "teamB") => {
    setSelectedLosingTeam(team);
    const newTeamPlayers = team === "teamA" ? [pA1?.id, pA2?.id] : [pB1?.id, pB2?.id];
    // Reset wasit terpilih jika bukan salah satu dari tim kalah yang baru DAN bukan admin
    if (!newTeamPlayers.includes(selectedRefereeId) && selectedRefereeId !== adminPlayer?.id) {
      setSelectedRefereeId("");
    }
  };

  const handleSave = () => {
    if (!selectedLosingTeam || !selectedRefereeId) return;
    onSaveResult(
      matchIndex,
      courtNum,
      {
        losingTeam: selectedLosingTeam,
        refereePlayerId: selectedRefereeId,
      }
    );
  };

  const handleReset = () => {
    onResetResult(matchIndex, courtNum);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-lg bg-[#F4F7FA] border border-white/80 rounded-2xl shadow-2xl overflow-hidden text-slate-800">
        {/* Header Modal */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-[#E7EEF4]/90">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-amber-100 border border-amber-300 text-amber-800 font-black text-lg">
              ⚖️
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                <span>Hasil Match &amp; Wasit Selanjutnya</span>
              </h3>
              <p className="text-xs text-slate-500">
                Match {matchIndex} • <span className={theme.textClass}>{theme.name}</span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg hover:bg-slate-200/60 transition cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Body Modal */}
        <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          {/* LANGKAH 1: PILIH TIM YANG KALAH */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center text-[10px] font-mono border border-slate-300">
                  1
                </span>
                <span>Tandai Tim yang Kalah</span>
              </label>
              <span className="text-[11px] text-slate-500 italic">
                Klik salah satu tim di bawah
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Card Tim A */}
              <button
                type="button"
                onClick={() => handleSelectLosingTeam("teamA")}
                className={`p-3.5 rounded-xl border text-left transition-all duration-200 cursor-pointer flex flex-col justify-between relative shadow-xs ${
                  selectedLosingTeam === "teamA"
                    ? "bg-rose-50 border-rose-400 ring-1 ring-rose-400 text-rose-900 shadow-sm"
                    : selectedLosingTeam === "teamB"
                    ? "bg-emerald-50 border-emerald-300 opacity-90"
                    : "bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50"
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-emerald-800">Tim A</span>
                  {selectedLosingTeam === "teamA" ? (
                    <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-700 border border-rose-300 text-[10px] font-bold">
                      ❌ Kalah
                    </span>
                  ) : selectedLosingTeam === "teamB" ? (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold">
                      🏆 Menang
                    </span>
                  ) : (
                    <span className="text-[10px] text-slate-500 font-medium">Pilih</span>
                  )}
                </div>

                <div className="space-y-1 text-xs">
                  <div className="font-semibold text-slate-800 truncate flex items-center gap-1">
                    {pA1?.isAdmin && <span>👑</span>}
                    <span>{pA1?.name || "-"}</span>
                    <span className="text-slate-500 font-mono text-[10px]">
                      (L{pA1?.level ?? "-"})
                    </span>
                  </div>
                  <div className="font-semibold text-slate-800 truncate flex items-center gap-1">
                    {pA2?.isAdmin && <span>👑</span>}
                    <span>{pA2?.name || "-"}</span>
                    <span className="text-slate-500 font-mono text-[10px]">
                      (L{pA2?.level ?? "-"})
                    </span>
                  </div>
                </div>
              </button>

              {/* Card Tim B */}
              <button
                type="button"
                onClick={() => handleSelectLosingTeam("teamB")}
                className={`p-3.5 rounded-xl border text-left transition-all duration-200 cursor-pointer flex flex-col justify-between relative shadow-xs ${
                  selectedLosingTeam === "teamB"
                    ? "bg-rose-50 border-rose-400 ring-1 ring-rose-400 text-rose-900 shadow-sm"
                    : selectedLosingTeam === "teamA"
                    ? "bg-emerald-50 border-emerald-300 opacity-90"
                    : "bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50"
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-sky-800">Tim B</span>
                  {selectedLosingTeam === "teamB" ? (
                    <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-700 border border-rose-300 text-[10px] font-bold">
                      ❌ Kalah
                    </span>
                  ) : selectedLosingTeam === "teamA" ? (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold">
                      🏆 Menang
                    </span>
                  ) : (
                    <span className="text-[10px] text-slate-500 font-medium">Pilih</span>
                  )}
                </div>

                <div className="space-y-1 text-xs">
                  <div className="font-semibold text-slate-800 truncate flex items-center gap-1">
                    {pB1?.isAdmin && <span>👑</span>}
                    <span>{pB1?.name || "-"}</span>
                    <span className="text-slate-500 font-mono text-[10px]">
                      (L{pB1?.level ?? "-"})
                    </span>
                  </div>
                  <div className="font-semibold text-slate-800 truncate flex items-center gap-1">
                    {pB2?.isAdmin && <span>👑</span>}
                    <span>{pB2?.name || "-"}</span>
                    <span className="text-slate-500 font-mono text-[10px]">
                      (L{pB2?.level ?? "-"})
                    </span>
                  </div>
                </div>
              </button>
            </div>
          </div>

          {/* LANGKAH 2: PILIH WASIT DARI ORANG YANG KALAH ATAU ADMIN */}
          {selectedLosingTeam && refereeCandidateOptions.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-slate-200 animate-in fade-in duration-200">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <span className="w-5 h-5 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center text-[10px] font-mono border border-amber-300">
                    2
                  </span>
                  <span>Pilih Wasit untuk Match {matchIndex + 1}</span>
                </label>
                <span className="text-[11px] text-amber-700 font-medium">
                  {refereeCandidateOptions.length} Opsi Tersedia
                </span>
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Tunjuk salah satu orang dari tim yang kalah atau Admin (Host) untuk bertugas sebagai wasit di pertandingan selanjutnya.
              </p>

              <div className="space-y-2">
                {refereeCandidateOptions.map((player) => {
                  const wasitCount = refereeStats[player.id] || 0;
                  const isSelected = selectedRefereeId === player.id;
                  const otherLosingPlayer = losingPlayers.find((p) => p.id !== player.id);
                  const isRecommended =
                    !player.isAdmin &&
                    otherLosingPlayer &&
                    wasitCount < (refereeStats[otherLosingPlayer.id] || 0);

                  return (
                    <button
                      key={player.id}
                      type="button"
                      onClick={() => setSelectedRefereeId(player.id)}
                      className={`w-full p-3 rounded-xl border text-left transition-all duration-150 cursor-pointer flex items-center justify-between gap-3 shadow-xs ${
                        isSelected
                          ? "bg-amber-50 border-amber-400 ring-1 ring-amber-400 text-amber-900 shadow-sm"
                          : player.isAdmin
                          ? "bg-purple-50/70 border-purple-200 hover:border-purple-300 hover:bg-purple-100/50"
                          : "bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-4 h-4 rounded-full border flex items-center justify-center transition ${
                            isSelected
                              ? "border-amber-500 bg-amber-500"
                              : "border-slate-300 bg-white"
                          }`}
                        >
                          {isSelected && (
                            <span className="w-1.5 h-1.5 rounded-full bg-white"></span>
                          )}
                        </div>
                        <div>
                          <div className="font-bold text-xs text-slate-800 flex items-center gap-1.5">
                            {player.isAdmin && <span>👑</span>}
                            <span>{player.name}</span>
                            <span className="text-slate-500 font-mono text-[10px]">
                              {player.isAdmin ? "[Host]" : `[Lvl ${player.level ?? 1}]`}
                            </span>
                            {player.isAdmin && (
                              <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 border border-purple-200 text-[9px] font-bold">
                                Opsi Admin
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                            <span>
                              Riwayat wasit:{" "}
                              <strong className="text-amber-700 font-bold">
                                {wasitCount}x
                              </strong>
                            </span>
                          </div>
                        </div>
                      </div>

                      {isRecommended && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-semibold shrink-0">
                          ⭐ Rekomendasi (Paling Jarang)
                        </span>
                      )}
                      {player.isAdmin && (
                        <span className="px-2 py-0.5 rounded-md bg-purple-100 text-purple-800 border border-purple-200 text-[10px] font-semibold shrink-0">
                          👑 Admin (Host)
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* TABEL DATA REKAP FREKUENSI WASIT PESERTA (READ-ONLY) */}
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <span>📋</span>
                <span>Data Peserta &amp; Frekuensi Wasit</span>
              </label>
              <span className="text-[10px] text-slate-500 font-medium">
                (Peserta Hadir • {participantsList.length} Pemain)
              </span>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#E7EEF4] text-[10px] uppercase font-bold text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3 w-10 text-center">No</th>
                    <th className="py-2 px-3">Nama Peserta</th>
                    <th className="py-2 px-2 text-center">Level</th>
                    <th className="py-2 px-3 text-right">Sudah Jadi Wasit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {participantsList.map((player, idx) => {
                    const count = refereeStats[player.id] || 0;
                    const isLosingTeamMember = losingPlayers.some((p) => p.id === player.id);
                    const isSelectedWasit = selectedRefereeId === player.id;
                    const isAbsent = !player.isPresent && !player.isAdmin;

                    return (
                      <tr
                        key={player.id}
                        className={`transition-colors ${
                          isAbsent
                            ? "opacity-40 text-slate-400 bg-slate-50"
                            : isSelectedWasit
                            ? "bg-amber-50 text-amber-900"
                            : isLosingTeamMember
                            ? "bg-rose-50/40 hover:bg-rose-50/70"
                            : "hover:bg-slate-50"
                        }`}
                      >
                        <td className="py-1.5 px-3 text-center text-slate-500 font-mono text-[11px]">
                          {idx + 1}
                        </td>
                        <td className="py-1.5 px-3 font-semibold text-slate-800">
                          <div className="flex items-center gap-1.5">
                            {player.isAdmin && <span>👑</span>}
                            <span className={player.isAdmin ? "text-purple-700" : isAbsent ? "text-slate-400 line-through" : ""}>
                              {player.name}
                            </span>
                            {player.isAdmin && (
                              <span className="text-[9px] px-1 py-0.2 rounded bg-purple-100 text-purple-800 font-normal border border-purple-200">
                                Host
                              </span>
                            )}
                            {isLosingTeamMember && (
                              <span className="text-[9px] px-1 py-0.2 rounded bg-rose-100 text-rose-700 font-normal border border-rose-200">
                                Kalah M{matchIndex}
                              </span>
                            )}
                            {isSelectedWasit && (
                              <span className="text-[9px] px-1 py-0.2 rounded bg-amber-100 text-amber-800 font-bold border border-amber-300">
                                Dipilih Wasit
                              </span>
                            )}
                            {isAbsent && (
                              <span className="text-[9px] px-1 py-0.2 rounded bg-slate-100 text-slate-500 font-normal">
                                Tidak Hadir
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-1.5 px-2 text-center text-slate-500 text-[11px] font-mono">
                          {player.isAdmin ? "-" : `L${player.level ?? 1}`}
                        </td>
                        <td className="py-1.5 px-3 text-right">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[11px] font-mono font-bold ${
                              count > 0
                                ? "bg-amber-100 text-amber-800 border border-amber-300"
                                : "text-slate-400"
                            }`}
                          >
                            <span>{count}x</span>
                            {count > 0 && <span className="text-[9px]">⚖️</span>}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Footer Modal */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-200 bg-[#E7EEF4]/60">
          <div>
            {currentResult && (
              <button
                type="button"
                onClick={handleReset}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-700 hover:bg-rose-50 border border-rose-300 transition cursor-pointer"
              >
                ↺ Hapus / Reset Hasil
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!selectedLosingTeam || !selectedRefereeId}
              className="px-4 py-1.5 rounded-lg text-xs font-bold bg-[#357564] hover:bg-[#285B4E] disabled:opacity-40 disabled:cursor-not-allowed text-white transition shadow-sm cursor-pointer"
            >
              Simpan Hasil &amp; Wasit
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const MatchRefereeModal: React.FC<MatchRefereeModalProps> = (props) => {
  if (!props.isOpen || !props.courtMatch) return null;
  return (
    <MatchRefereeModalContent
      key={`${props.matchIndex}_c${props.courtNum}_${props.isOpen}`}
      {...props}
    />
  );
};

// ============================================================================
// MODAL PENYESUAIAN BIAYA MANUAL / DISKON
// ============================================================================

interface EditFeeModalProps {
  isOpen: boolean;
  onClose: () => void;
  player: Player | null;
  autoFee: number;
  currentFee: number;
  isCustom: boolean;
  shuttlecockCount: number;
  onSaveCustomFee: (playerId: string, fee: number) => void;
  onResetCustomFee: (playerId: string) => void;
}

const EditFeeModal: React.FC<EditFeeModalProps> = ({
  isOpen,
  onClose,
  player,
  autoFee,
  currentFee,
  isCustom,
  shuttlecockCount,
  onSaveCustomFee,
  onResetCustomFee,
}) => {
  const [feeInput, setFeeInput] = useState<number>(currentFee);

  React.useEffect(() => {
    setFeeInput(currentFee);
  }, [currentFee, isOpen]);

  if (!isOpen || !player) return null;

  const handleSave = () => {
    onSaveCustomFee(player.id, Math.max(0, feeInput));
    onClose();
  };

  const handleReset = () => {
    onResetCustomFee(player.id);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-md bg-[#F4F7FA] border border-white/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header Modal */}
        <div className="px-6 py-4 border-b border-slate-200/80 bg-[#E7EEF4]/60 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="text-2xl">💰</span>
            <div>
              <h3 className="text-base font-bold text-slate-800">
                Penyesuaian Biaya
              </h3>
              <p className="text-xs text-slate-500">
                Pemain: <strong className="text-[#285B4E]">{player.name}</strong>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 transition cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="p-6 space-y-4">
          {/* Info Biaya Otomatis */}
          <div className="bg-white/90 border border-slate-200/80 rounded-xl p-3.5 space-y-1 text-xs shadow-xs">
            <div className="text-slate-600 font-medium flex justify-between">
              <span>
                {player.isAdmin ? "Status Khusus:" : "Hitungan Otomatis (11k + 3k×cock):"}
              </span>
              <span className="font-mono text-slate-800 font-bold">
                {player.isAdmin ? "Bebas Iuran (Admin)" : `Rp ${autoFee.toLocaleString("id-ID")}`}
              </span>
            </div>
            {!player.isAdmin && (
              <div className="text-slate-500 text-[11px]">
                Cock lapangan dimainkan: {shuttlecockCount} 🏸
              </div>
            )}
          </div>

          {/* Input Custom Fee */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Nominal Tagihan yang Harus Dibayar (Rp):
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-mono font-bold text-xs">
                Rp
              </span>
              <input
                type="number"
                min={0}
                step={1000}
                value={feeInput}
                onChange={(e) =>
                  setFeeInput(Math.max(0, parseInt(e.target.value) || 0))
                }
                className="w-full bg-white border border-slate-300 rounded-xl pl-10 pr-3 py-2 text-sm font-mono font-bold text-slate-900 focus:outline-none focus:border-[#357564] focus:ring-1 focus:ring-[#357564]"
              />
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              Gunakan untuk memberikan penyesuaian nominal, pembulatan, atau potongan khusus.
            </p>
          </div>

          {/* Quick Discount Buttons */}
          <div>
            <div className="text-[11px] font-semibold text-slate-600 uppercase tracking-wider mb-2">
              Pilihan Cepat:
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setFeeInput(Math.max(0, autoFee - 5000))}
                className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium border border-slate-200 shadow-xs transition cursor-pointer"
              >
                -Rp 5.000
              </button>
              <button
                type="button"
                onClick={() => setFeeInput(Math.max(0, autoFee - 10000))}
                className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium border border-slate-200 shadow-xs transition cursor-pointer"
              >
                -Rp 10.000
              </button>
              <button
                type="button"
                onClick={() => setFeeInput(10000)}
                className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium border border-slate-200 shadow-xs transition cursor-pointer"
              >
                Pas Rp 10.000
              </button>
              <button
                type="button"
                onClick={() => setFeeInput(0)}
                className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-medium border border-rose-200 transition cursor-pointer"
              >
                Gratis (Rp 0)
              </button>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-200/80 bg-[#E7EEF4]/60">
          <div>
            {isCustom && (
              <button
                type="button"
                onClick={handleReset}
                className="text-xs font-semibold text-rose-600 hover:text-rose-700 hover:underline transition cursor-pointer"
              >
                ↺ Reset ke Otomatis
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-xl text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-4 py-1.5 rounded-xl text-xs font-bold bg-[#357564] hover:bg-[#285B4E] text-white transition shadow-sm cursor-pointer"
            >
              Simpan Biaya
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// MODAL LAPORAN KEUANGAN & KEUNTUNGAN BERSIH
// ============================================================================

interface FinanceModalProps {
  isOpen: boolean;
  onClose: () => void;
  totalKas: number;
  totalPemasukanTerbayar: number;
  courtPrice: number;
  setCourtPrice: (val: number) => void;
  courtCount: number;
  shuttlecockPrice: number;
  setShuttlecockPrice: (val: number) => void;
  totalSessionShuttlecocks: number;
  presentPlayers: Player[];
  earlyDepartedPlayers?: Player[];
  paymentStatuses: Record<string, "QRIS" | "Cash" | "">;
  playerStatsMap: Map<
    string,
    {
      matchesPlayed: number;
      shuttlecockCount: number;
      fee: number;
      autoFee: number;
      isCustom: boolean;
    }
  >;
  onUpdatePaymentStatus: (playerId: string, status: "QRIS" | "Cash" | "") => void;
  qrisPaidCount: number;
  cashPaidCount: number;
  totalPaidCount: number;
  regularPresent: number;
}

const FinanceModal: React.FC<FinanceModalProps> = ({
  isOpen,
  onClose,
  totalKas,
  totalPemasukanTerbayar,
  courtPrice,
  setCourtPrice,
  courtCount,
  shuttlecockPrice,
  setShuttlecockPrice,
  totalSessionShuttlecocks,
  presentPlayers,
  earlyDepartedPlayers = [],
  paymentStatuses,
  playerStatsMap,
  onUpdatePaymentStatus,
  qrisPaidCount,
  cashPaidCount,
  totalPaidCount,
  regularPresent,
}) => {
  // Gabungkan pemain yang hadir dan pemain yang pulang duluan agar semua yang berkewajiban membayar tercatat
  const allBilledPlayers = useMemo(() => {
    const list = [...presentPlayers];
    if (earlyDepartedPlayers && earlyDepartedPlayers.length > 0) {
      for (const ep of earlyDepartedPlayers) {
        if (!list.some((p) => p.id === ep.id)) {
          list.push(ep);
        }
      }
    }
    return list;
  }, [presentPlayers, earlyDepartedPlayers]);

  if (!isOpen) return null;

  const totalPengeluaranLapangan = courtPrice * courtCount;
  const totalPengeluaranShuttlecock = shuttlecockPrice * totalSessionShuttlecocks;
  const totalPengeluaran = totalPengeluaranLapangan + totalPengeluaranShuttlecock;
  const keuntunganBersih = totalPemasukanTerbayar - totalPengeluaran;
  const proyeksiKeuntunganBersih = totalKas - totalPengeluaran;

  const isSurplus = keuntunganBersih >= 0;
  const isProyeksiSurplus = proyeksiKeuntunganBersih >= 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-2xl bg-[#F4F7FA] border border-white/80 rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header Modal */}
        <div className="px-6 py-4 border-b border-slate-200/80 bg-[#E7EEF4]/60 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="text-2xl">💰</span>
            <div>
              <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                <span>Laporan Keuangan &amp; Keuntungan Bersih</span>
              </h3>
              <p className="text-xs text-slate-500">
                Perhitungan pemasukan pemain terbayar, biaya sewa lapangan &amp; kok.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 transition cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Scrollable Modal Body */}
        <div className="p-5 sm:p-6 space-y-5 overflow-y-auto">
          {/* 3 Kartu Ringkasan: Pemasukan, Pengeluaran, Keuntungan Bersih */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* Kartu 1: Pemasukan */}
            <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-xl p-3.5 flex flex-col justify-between shadow-xs">
              <div>
                <div className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider flex items-center gap-1">
                  <span>📥 Pemasukan</span>
                </div>
                <div className="text-xl font-bold text-emerald-700 mt-1 font-mono">
                  Rp {totalPemasukanTerbayar.toLocaleString("id-ID")}
                </div>
              </div>
              <div className="mt-2.5 pt-2 border-t border-emerald-200/60 text-[11px] text-emerald-900/80 space-y-0.5">
                <div>
                  <strong className="text-emerald-950 font-semibold">{totalPaidCount}</strong> dari {regularPresent} pemain terbayar
                </div>
                <div className="text-[10px] text-emerald-800">
                  (📱 {qrisPaidCount} QRIS · 💵 {cashPaidCount} Cash)
                </div>
                <div className="text-[10px] text-emerald-800 pt-0.5">
                  Potensi total: Rp {totalKas.toLocaleString("id-ID")}
                </div>
              </div>
            </div>

            {/* Kartu 2: Pengeluaran */}
            <div className="bg-rose-50/70 border border-rose-200/80 rounded-xl p-3.5 flex flex-col justify-between shadow-xs">
              <div>
                <div className="text-[11px] font-bold text-rose-800 uppercase tracking-wider flex items-center gap-1">
                  <span>📤 Pengeluaran</span>
                </div>
                <div className="text-xl font-bold text-rose-700 mt-1 font-mono">
                  Rp {totalPengeluaran.toLocaleString("id-ID")}
                </div>
              </div>
              <div className="mt-2.5 pt-2 border-t border-rose-200/60 text-[11px] text-rose-900/80 space-y-0.5">
                <div>
                  Lapangan: <strong className="text-rose-950">Rp {totalPengeluaranLapangan.toLocaleString("id-ID")}</strong>
                </div>
                <div>
                  Shuttlecock: <strong className="text-rose-950">Rp {totalPengeluaranShuttlecock.toLocaleString("id-ID")}</strong>
                </div>
                <div className="text-[10px] text-rose-800 pt-0.5">
                  ({courtCount} Lapangan · {totalSessionShuttlecocks} Kok)
                </div>
              </div>
            </div>

            {/* Kartu 3: Keuntungan Bersih */}
            <div
              className={`rounded-xl p-3.5 flex flex-col justify-between shadow-xs border ${
                isSurplus
                  ? "bg-emerald-100/60 border-emerald-300"
                  : "bg-rose-100/60 border-rose-300"
              }`}
            >
              <div>
                <div
                  className={`text-[11px] font-bold uppercase tracking-wider flex items-center gap-1 ${
                    isSurplus ? "text-emerald-900" : "text-rose-900"
                  }`}
                >
                  <span>{isSurplus ? "⚖️ Keuntungan Bersih" : "⚠️ Defisit Kas"}</span>
                </div>
                <div
                  className={`text-xl font-bold mt-1 font-mono ${
                    isSurplus ? "text-emerald-800" : "text-rose-800"
                  }`}
                >
                  {isSurplus ? "+" : ""}Rp {keuntunganBersih.toLocaleString("id-ID")}
                </div>
              </div>
              <div className="mt-2.5 pt-2 border-t border-slate-300/60 text-[11px] text-slate-700 space-y-0.5">
                <div className="text-[10px]">
                  {isSurplus ? "✓ Kas saat ini surplus" : "⚠️ Kas masih minus"}
                </div>
                <div className="text-[10px] pt-0.5">
                  Proyeksi jika semua bayar:{" "}
                  <strong className={isProyeksiSurplus ? "text-emerald-700 font-bold" : "text-rose-700 font-bold"}>
                    {isProyeksiSurplus ? "+" : ""}Rp {proyeksiKeuntunganBersih.toLocaleString("id-ID")}
                  </strong>
                </div>
              </div>
            </div>
          </div>

          {/* Setting Harga Manual (Harga Lapangan & Shuttlecock) */}
          <div className="bg-white/80 border border-slate-200/80 rounded-xl p-4 space-y-3 shadow-xs">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                ⚙️ Pengaturan Biaya Pengeluaran
              </h4>
              <button
                type="button"
                onClick={() => {
                  setCourtPrice(62500);
                  setShuttlecockPrice(8500);
                }}
                className="text-[11px] text-amber-700 hover:text-amber-800 font-semibold transition cursor-pointer"
              >
                ↺ Reset Default (62.5k / 8.5k)
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* Input Harga Lapangan */}
              <div className="bg-[#F4F7FA] border border-slate-200/90 rounded-lg p-3">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Harga Sewa per Lapangan (Rp)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={courtPrice}
                    onChange={(e) => setCourtPrice(Math.max(0, parseInt(e.target.value) || 0))}
                    className="w-full bg-white border border-slate-300 rounded-md px-2.5 py-1.5 text-xs font-mono font-bold text-slate-800 focus:outline-none focus:border-[#357564]"
                  />
                </div>
                <span className="block text-[11px] text-slate-500 mt-1">
                  Subtotal ({courtCount} lapangan):{" "}
                  <strong className="text-slate-800">
                    Rp {totalPengeluaranLapangan.toLocaleString("id-ID")}
                  </strong>
                </span>
              </div>

              {/* Input Harga Shuttlecock */}
              <div className="bg-[#F4F7FA] border border-slate-200/90 rounded-lg p-3">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Harga per Shuttlecock (Rp)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={shuttlecockPrice}
                    onChange={(e) => setShuttlecockPrice(Math.max(0, parseInt(e.target.value) || 0))}
                    className="w-full bg-white border border-slate-300 rounded-md px-2.5 py-1.5 text-xs font-mono font-bold text-slate-800 focus:outline-none focus:border-[#357564]"
                  />
                </div>
                <span className="block text-[11px] text-slate-500 mt-1">
                  Subtotal ({totalSessionShuttlecocks} kok terpakai):{" "}
                  <strong className="text-slate-800">
                    Rp {totalPengeluaranShuttlecock.toLocaleString("id-ID")}
                  </strong>
                </span>
              </div>
            </div>
          </div>

          {/* Tabel Ringkas Status Pembayaran Pemain */}
          <div className="space-y-2">
            <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              👥 Rincian Pembayaran per Pemain
            </h4>
            <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200/80 shadow-xs">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#E7EEF4] text-slate-600 uppercase tracking-wider font-semibold border-b border-slate-200 sticky top-0">
                  <tr>
                    <th className="py-2.5 px-3">Nama Pemain</th>
                    <th className="py-2.5 px-3 text-center">Cock / Main</th>
                    <th className="py-2.5 px-3 text-right">Nominal Iuran</th>
                    <th className="py-2.5 px-3 text-center w-28">Status Bayar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {allBilledPlayers.map((player) => {
                    const pStats = playerStatsMap.get(player.id);
                    const status = paymentStatuses[player.id] || "";
                    const isPaid = status === "QRIS" || status === "Cash";
                    const isEarlyDeparture = !player.isPresent;

                    if (player.isAdmin) {
                      return (
                        <tr key={player.id} className="bg-purple-50/50">
                          <td className="py-2 px-3 font-medium text-purple-900 flex items-center gap-1">
                            <span>👑 {player.name}</span>
                            <span className="text-[10px] text-slate-400">(Admin Host)</span>
                          </td>
                          <td className="py-2 px-3 text-center text-slate-500">
                            {pStats?.shuttlecockCount || 0}🏸 / {pStats?.matchesPlayed || 0}m
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-purple-700 font-bold">
                            Gratis
                          </td>
                          <td className="py-2 px-3 text-center">
                            <span className="px-2 py-0.5 rounded text-[10px] bg-purple-100 text-purple-700 border border-purple-200 font-semibold">
                              Host
                            </span>
                          </td>
                        </tr>
                      );
                    }

                    return (
                      <tr
                        key={player.id}
                        className={`hover:bg-slate-50 transition ${
                          isPaid ? "bg-emerald-50/30" : isEarlyDeparture ? "bg-amber-50/30" : ""
                        }`}
                      >
                        <td className="py-2 px-3 font-medium text-slate-800">
                          <div className="flex items-center gap-1.5">
                            <span>{player.name}</span>
                            {isEarlyDeparture && (
                              <span className="text-[10px] text-amber-700 font-medium shrink-0">
                                (Pulang)
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-center text-slate-500">
                          {pStats?.shuttlecockCount || 0}🏸 / {pStats?.matchesPlayed || 0}m
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700">
                          Rp {(pStats?.fee || 0).toLocaleString("id-ID")}
                        </td>
                        <td className="py-2 px-3 text-center">
                          <select
                            value={status}
                            onChange={(e) =>
                              onUpdatePaymentStatus(
                                player.id,
                                e.target.value as "QRIS" | "Cash" | ""
                              )
                            }
                            className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono border focus:outline-none cursor-pointer transition ${
                              status === "QRIS"
                                ? "bg-sky-50 text-sky-800 border-sky-300"
                                : status === "Cash"
                                ? "bg-emerald-50 text-emerald-800 border-emerald-300"
                                : "bg-slate-100 text-slate-600 border-slate-300"
                            }`}
                          >
                            <option value="" className="bg-white text-slate-500 font-normal">
                              - Belum -
                            </option>
                            <option value="QRIS" className="bg-white text-sky-800 font-bold">
                              QRIS
                            </option>
                            <option value="Cash" className="bg-white text-emerald-800 font-bold">
                              Cash
                            </option>
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Footer Modal */}
        <div className="flex items-center justify-end px-6 py-4 border-t border-slate-200/80 bg-[#E7EEF4]/60 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-[#357564] hover:bg-[#285B4E] text-white shadow-sm transition cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 4e. SUBKOMPONEN MODAL: BOOKING PERTANDINGAN
// ============================================================================

function generateBookingId(): string {
  return `b_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
}

interface BookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  players: Player[];
  courtCount: number;
  projectedMatchCount: number;
  overrides: Record<number, MatchOverride>;
  completedMatches: Record<number, CompletedMatchInfo>;
  fixedCourts: Record<string, { teamA: [string, string]; teamB: [string, string] }>;
  bookings: Booking[];
  fixedPairs?: FixedPair[];
  fixedSquads?: FixedSquad[];
  onSaveBooking: (booking: Booking, slot: BookingSlotResult) => void;
  onDeleteBooking: (bookingId: string) => void;
  onReSearchBooking: (booking: Booking) => void;
}

const BookingModal: React.FC<BookingModalProps> = ({
  isOpen,
  onClose,
  players,
  courtCount,
  projectedMatchCount,
  overrides,
  completedMatches,
  fixedCourts,
  bookings,
  fixedPairs,
  fixedSquads,
  onSaveBooking,
  onDeleteBooking,
  onReSearchBooking,
}) => {
  const eligiblePlayers = useMemo(
    () => players.filter((p) => p.isPresent || p.isAdmin),
    [players]
  );
  const playerMap = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const getName = (id: string) => playerMap.get(id)?.name || id;

  const [p0, setP0] = useState<string>("");
  const [p1, setP1] = useState<string>("");
  const [p2, setP2] = useState<string>("");
  const [p3, setP3] = useState<string>("");
  const [fromMatch, setFromMatch] = useState<number>(1);
  const [toMatch, setToMatch] = useState<number>(projectedMatchCount || 8);
  const [activeBookingId, setActiveBookingId] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<BookingSlotResult[] | null>(null);
  const [hasSearched, setHasSearched] = useState<boolean>(false);

  // Set default players jika belum terpilih
  useEffect(() => {
    if (isOpen) {
      setP0((prev) => prev || eligiblePlayers[0]?.id || "");
      setP1((prev) => prev || eligiblePlayers[1]?.id || "");
      setP2((prev) => prev || eligiblePlayers[2]?.id || "");
      setP3((prev) => prev || eligiblePlayers[3]?.id || "");
      setToMatch(projectedMatchCount);
    }
  }, [isOpen, eligiblePlayers, projectedMatchCount]);

  if (!isOpen) return null;

  const handleSearch = () => {
    const ids = [p0, p1, p2, p3];
    if (ids.some((id) => !id)) {
      alert("Harap pilih 4 pemain terlebih dahulu.");
      return;
    }
    if (new Set(ids).size < 4) {
      alert("Keempat pemain harus berbeda!");
      return;
    }
    if (fromMatch > toMatch) {
      alert("Match 'Dari' tidak boleh lebih besar dari Match 'Sampai'.");
      return;
    }

    const booking: Booking = {
      id: activeBookingId || generateBookingId(),
      playerIds: [p0, p1, p2, p3],
      fromMatch: Math.max(1, fromMatch),
      toMatch: Math.max(fromMatch, toMatch),
    };

    const results = findBestBookingSlots(booking, {
      players,
      projectedMatchCount,
      overrides,
      courtCount,
      completedMatches,
      fixedCourts,
      fixedPairs,
      fixedSquads,
    });

    setSearchResults(results);
    setHasSearched(true);
  };

  const handleSelectSlot = (slot: BookingSlotResult) => {
    const booking: Booking = {
      id: activeBookingId || generateBookingId(),
      playerIds: [p0, p1, p2, p3],
      fromMatch: Math.max(1, fromMatch),
      toMatch: Math.max(fromMatch, toMatch),
    };
    onSaveBooking(booking, slot);
    setActiveBookingId(null);
    setSearchResults(null);
    setHasSearched(false);
  };

  const handleStartReSearch = (b: Booking) => {
    setP0(b.playerIds[0]);
    setP1(b.playerIds[1]);
    setP2(b.playerIds[2]);
    setP3(b.playerIds[3]);
    setFromMatch(b.fromMatch);
    setToMatch(b.toMatch);
    setActiveBookingId(b.id);
    onReSearchBooking(b);

    // Cari langsung dengan context yang fixed lamanya sudah dihapus
    const tempFixed = { ...fixedCourts };
    if (b.assigned) {
      delete tempFixed[`${b.assigned.matchIndex}_c${b.assigned.courtNumber}`];
    }
    const results = findBestBookingSlots(b, {
      players,
      projectedMatchCount,
      overrides,
      courtCount,
      completedMatches,
      fixedCourts: tempFixed,
    });
    setSearchResults(results);
    setHasSearched(true);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-2xl bg-[#F4F7FA] border border-white/80 rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header Modal */}
        <div className="px-6 py-4 border-b border-slate-200/80 bg-[#E7EEF4]/60 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="text-2xl">📌</span>
            <div>
              <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                <span>Booking Lapangan &amp; Pemain</span>
              </h3>
              <p className="text-xs text-slate-500">
                Pilih 4 pemain dan rentang match untuk mencari slot pertandingan terbaik tanpa merusak rotasi.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 transition cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Scrollable Modal Body */}
        <div className="p-5 sm:p-6 space-y-5 overflow-y-auto">
          {/* Form Pemilihan 4 Pemain */}
          <div className="p-4 bg-white border border-slate-200/80 rounded-xl shadow-xs space-y-4">
            <h4 className="font-bold text-xs uppercase tracking-wider text-slate-600">
              1. Pilih 4 Pemain
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                { label: "Pemain 1", val: p0, set: setP0 },
                { label: "Pemain 2", val: p1, set: setP1 },
                { label: "Pemain 3", val: p2, set: setP2 },
                { label: "Pemain 4", val: p3, set: setP3 },
              ].map((item, idx) => (
                <div key={idx}>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {item.label}
                  </label>
                  <select
                    value={item.val}
                    onChange={(e) => item.set(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 font-medium cursor-pointer"
                  >
                    <option value="">-- Pilih Pemain --</option>
                    {eligiblePlayers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.isAdmin ? "👑 " : ""}{p.name} {p.level != null ? `(Lvl ${p.level})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Dari Match
                </label>
                <input
                  type="number"
                  min={1}
                  max={projectedMatchCount}
                  value={fromMatch}
                  onChange={(e) => setFromMatch(Math.max(1, parseInt(e.target.value) || 1))}
                  className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Sampai Match
                </label>
                <input
                  type="number"
                  min={1}
                  max={projectedMatchCount}
                  value={toMatch}
                  onChange={(e) => setToMatch(Math.max(1, parseInt(e.target.value) || 1))}
                  className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 font-mono"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-slate-400">
                {activeBookingId ? "Mode: Cari ulang booking tersimpan" : "Mode: Booking baru"}
              </span>
              <button
                type="button"
                onClick={handleSearch}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-sm transition active:scale-95 cursor-pointer flex items-center gap-1.5"
              >
                <span>🔍 Cari Slot Terbaik</span>
              </button>
            </div>
          </div>

          {/* Hasil Pencarian Slot */}
          {hasSearched && (
            <div className="p-4 bg-white border border-slate-200/80 rounded-xl shadow-xs space-y-3">
              <h4 className="font-bold text-xs uppercase tracking-wider text-slate-600">
                2. Rekomendasi Slot Terbaik
              </h4>
              {!searchResults || searchResults.length === 0 ? (
                <div className="py-6 text-center text-slate-500 italic text-xs">
                  Tidak ada slot yang tersedia pada rentang match dan lapangan yang dipilih.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {searchResults.map((slot, sIdx) => (
                    <div
                      key={sIdx}
                      className="p-3 rounded-xl border border-indigo-200 bg-indigo-50/40 hover:bg-indigo-50/80 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1.5 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded-md bg-indigo-600 text-white font-mono font-bold text-xs">
                            M{slot.matchIndex}
                          </span>
                          <span className="font-semibold text-slate-800 text-xs">
                            Lapangan {slot.courtNumber}
                          </span>
                          {slot.redCount === 0 && slot.yellowCount === 0 ? (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold border border-emerald-200">
                              ✓ 0 Peringatan
                            </span>
                          ) : (
                            <div className="flex items-center gap-1">
                              {slot.redCount > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-bold border border-red-200">
                                  🔴 {slot.redCount}
                                </span>
                              )}
                              {slot.yellowCount > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-bold border border-amber-200">
                                  🟡 {slot.yellowCount}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="text-xs text-slate-700 font-medium">
                          <span className="text-indigo-900 font-semibold">{getName(slot.teamA[0])} + {getName(slot.teamA[1])}</span>
                          <span className="text-slate-400 mx-1.5 font-bold">vs</span>
                          <span className="text-indigo-900 font-semibold">{getName(slot.teamB[0])} + {getName(slot.teamB[1])}</span>
                        </div>

                        {/* Rincian Peringatan / Catatan Slot */}
                        {slot.warnings && slot.warnings.length > 0 ? (
                          <div className="pt-1 space-y-1">
                            {slot.warnings.map((w, wIdx) => (
                              <div
                                key={wIdx}
                                className={`text-[11px] px-2 py-1 rounded-md border flex items-start gap-1.5 leading-snug ${
                                  w.severity === "red"
                                    ? "bg-red-50 text-red-800 border-red-200"
                                    : "bg-amber-50 text-amber-800 border-amber-200"
                                }`}
                              >
                                <span className="shrink-0">{w.severity === "red" ? "🔴" : "🟡"}</span>
                                <span>{w.message}</span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-[11px] text-emerald-700 font-medium flex items-center gap-1 pt-0.5">
                            <span>✓</span>
                            <span>Rotasi optimal (tidak ada bentrok / penalti)</span>
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSelectSlot(slot)}
                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow-xs transition active:scale-95 cursor-pointer shrink-0 self-start sm:self-center"
                      >
                        Pasang Slot Ini
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Daftar Booking Tersimpan */}
          {bookings && bookings.length > 0 && (
            <div className="p-4 bg-white border border-slate-200/80 rounded-xl shadow-xs space-y-3">
              <h4 className="font-bold text-xs uppercase tracking-wider text-slate-600 flex items-center justify-between">
                <span>3. Booking Tersimpan ({bookings.length})</span>
              </h4>
              <div className="space-y-2">
                {bookings.map((b) => {
                  const key = b.assigned ? `${b.assigned.matchIndex}_c${b.assigned.courtNumber}` : null;
                  const fc = key ? fixedCourts[key] : null;
                  const fcPlayers = fc ? [...fc.teamA, ...fc.teamB] : [];
                  const isAssignedActive = Boolean(
                    b.assigned && fc && b.playerIds.every((pid) => fcPlayers.includes(pid))
                  );

                  return (
                    <div
                      key={b.id}
                      className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-slate-800">
                          {b.playerIds.map((id) => getName(id)).join(", ")}
                        </div>
                        <div className="text-slate-500 text-[11px] mt-0.5 flex items-center gap-2">
                          <span>Rentang: M{b.fromMatch} - M{b.toMatch}</span>
                          {isAssignedActive ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold border border-emerald-300">
                              Terpasang M{b.assigned!.matchIndex} L{b.assigned!.courtNumber}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 font-semibold border border-slate-300">
                              Belum terpasang
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleStartReSearch(b)}
                          className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-semibold border border-indigo-200 transition active:scale-95 cursor-pointer"
                        >
                          Cari ulang
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteBooking(b.id)}
                          className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 font-semibold border border-red-200 transition active:scale-95 cursor-pointer"
                        >
                          Hapus
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer Modal */}
        <div className="flex items-center justify-end px-6 py-4 border-t border-slate-200/80 bg-[#E7EEF4]/60 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-[#357564] hover:bg-[#285B4E] text-white shadow-sm transition cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 5. HALAMAN UTAMA (MAIN CLIENT COMPONENT)
// ============================================================================

export default function BadmintonRotationApp() {
  // State sesi — diinisialisasi dengan default (match SSR), lalu di-restore dari localStorage via useEffect
  const [players, setPlayers] = useState<Player[]>(INITIAL_PLAYERS);
  const [projectedMatchCount, setProjectedMatchCount] = useState<number>(8);
  const [courtCount, setCourtCount] = useState<number>(2);
  const [overrides, setOverrides] = useState<Record<number, MatchOverride>>({});
  const [selectedMatchIdx, setSelectedMatchIdx] = useState<number | null>(null);

  // State Match Selesai (Terkunci)
  const [completedMatches, setCompletedMatches] = useState<
    Record<number, CompletedMatchInfo>
  >({});

  // State Hasil Pertandingan & Penunjukan Wasit (Key: `${matchIndex}_c${courtNumber}`, Value: CourtResult)
  const [courtResults, setCourtResults] = useState<Record<string, CourtResult>>({});

  // State Modal Penunjukan Wasit & Hasil Pertandingan
  const [refereeModalMatch, setRefereeModalMatch] = useState<{
    matchIdx: number;
    courtNum: number;
  } | null>(null);

  const [newPlayerName, setNewPlayerName] = useState("");
  const [newPlayerLevel, setNewPlayerLevel] = useState<number>(3);
  const [newPlayerIsPresent, setNewPlayerIsPresent] = useState<boolean>(true);

  // State Shuttlecock per Match dan per Court
  const [matchCourtShuttlecocks, setMatchCourtShuttlecocks] = useState<
    Record<number, CourtShuttlecockData>
  >({});

  // State Biaya Manual / Diskon per Pemain (Key: playerId, Value: custom fee)
  const [customFees, setCustomFees] = useState<Record<string, number>>({});

  // State Modal Penyesuaian Biaya
  const [editingFeePlayer, setEditingFeePlayer] = useState<Player | null>(null);

  // State Pengeluaran & Finansial (Harga Lapangan & Shuttlecock)
  const [courtPrice, setCourtPrice] = useState<number>(62500);
  const [shuttlecockPrice, setShuttlecockPrice] = useState<number>(8500);
  const [isFinanceModalOpen, setIsFinanceModalOpen] = useState<boolean>(false);

  // State Modal Edit Single Court (Khusus 1 lapangan di menu pertandingan)
  const [editingCourtMatch, setEditingCourtMatch] = useState<{
    matchIdx: number;
    courtNum: number;
  } | null>(null);

  // State Tab Navigasi Menu: "pertandingan" | "spreadsheet" | "pemain"
  const [activeTab, setActiveTab] = useState<"pertandingan" | "spreadsheet" | "pemain">("pertandingan");

  // State Asisten AI (sidebar kanan)
  const [isAIAssistantOpen, setIsAIAssistantOpen] = useState<boolean>(false);

  // Ref untuk hidden file input (Import)
  const importInputRef = useRef<HTMLInputElement>(null);

  // State Status Pembayaran per Pemain (Key: playerId, Value: "QRIS" | "Cash" | "")
  const [paymentStatuses, setPaymentStatuses] = useState<
    Record<string, "QRIS" | "Cash" | "">
  >({});

  // State Pemain Pulang Lebih Awal (Key: playerId, Value: EarlyDepartureInfo)
  const [earlyDepartures, setEarlyDepartures] = useState<
    Record<string, EarlyDepartureInfo>
  >({});

  // State Lapangan Fiks / Checklist (Key: `${matchIndex}_c${courtNumber}`, Value: { teamA, teamB })
  const [fixedCourts, setFixedCourts] = useState<
    Record<string, { teamA: [string, string]; teamB: [string, string] }>
  >({});

  // State Booking Pertandingan
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [isBookingModalOpen, setIsBookingModalOpen] = useState<boolean>(false);

  // State Pasangan Tetap (2 Pemain yang Selalu Satu Tim)
  const [fixedPairs, setFixedPairs] = useState<FixedPair[]>([]);
  const [pairPlayer1Id, setPairPlayer1Id] = useState<string>("");
  const [pairPlayer2Id, setPairPlayer2Id] = useState<string>("");

  // State Squad Tetap (4 Pemain yang Selalu Bermain Bersama di Satu Lapangan)
  const [fixedSquads, setFixedSquads] = useState<FixedSquad[]>([]);
  const [squadPlayerIds, setSquadPlayerIds] = useState<[string, string, string, string]>(["", "", "", ""]);

  // State Popover Warning yang sedang terbuka (Key: "header" atau `${matchIndex}_c${courtNumber}`)
  const [openWarningKey, setOpenWarningKey] = useState<string | null>(null);

  // Listener tutup popover saat klik di luar
  useEffect(() => {
    if (!openWarningKey) return;
    const handleClickOutside = () => setOpenWarningKey(null);
    document.addEventListener("click", handleClickOutside);
    return () => document.removeEventListener("click", handleClickOutside);
  }, [openWarningKey]);

  // State Konfirmasi Penghapusan Pertandingan Lapangan Tunggal (Key: matchIdx, courtNum)
  const [courtToDelete, setCourtToDelete] = useState<{
    matchIdx: number;
    courtNum: number;
  } | null>(null);

  const playerMap = useMemo(() => {
    return new Map<string, Player>(players.map((p) => [p.id, p]));
  }, [players]);

  // Guard: jangan autosave sebelum restore dari localStorage selesai & state ter-update
  const [isRestored, setIsRestored] = useState<boolean>(false);

  // ---- RESTORE sesi dari localStorage setelah hydration (hanya client) ----
  useEffect(() => {
    const saved = loadSession();
    if (saved) {
      if (saved.players) setPlayers(saved.players);
      if (saved.projectedMatchCount !== undefined) setProjectedMatchCount(saved.projectedMatchCount);
      if (saved.courtCount !== undefined) setCourtCount(saved.courtCount);
      if (saved.overrides) setOverrides(saved.overrides);
      if (saved.completedMatches) setCompletedMatches(saved.completedMatches);
      if (saved.matchCourtShuttlecocks) setMatchCourtShuttlecocks(saved.matchCourtShuttlecocks);
      if (saved.customFees) setCustomFees(saved.customFees);
      if (saved.paymentStatuses) setPaymentStatuses(saved.paymentStatuses);
      if (saved.courtPrice !== undefined) setCourtPrice(saved.courtPrice);
      if (saved.shuttlecockPrice !== undefined) setShuttlecockPrice(saved.shuttlecockPrice);
      if (saved.courtResults) setCourtResults(saved.courtResults);
      if (saved.fixedCourts) setFixedCourts(saved.fixedCourts);
      if (saved.bookings) setBookings(saved.bookings);
      if (saved.fixedPairs) setFixedPairs(saved.fixedPairs);
      if (saved.fixedSquads) setFixedSquads(saved.fixedSquads);
      if (saved.earlyDepartures) {
        const cleaned: Record<string, EarlyDepartureInfo> = {};
        for (const [id, info] of Object.entries(saved.earlyDepartures)) {
          if (info && info.matchesPlayed > 0 && Object.keys(info.playedMatchCourts || {}).length > 0) {
            cleaned[id] = info;
          }
        }
        setEarlyDepartures(cleaned);
      }
    }
    setIsRestored(true);
  }, []);

  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ---- AUTOSAVE ke localStorage dengan debounce 2 detik ----
  useEffect(() => {
    // Skip autosave pada render pertama (sebelum restore selesai)
    if (!isRestored) return;

    // Clear timeout sebelumnya jika ada perubahan baru
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    saveTimeoutRef.current = setTimeout(() => {
      saveSession({
        players,
        projectedMatchCount,
        courtCount,
        overrides,
        completedMatches,
        matchCourtShuttlecocks,
        customFees,
        paymentStatuses,
        courtPrice,
        shuttlecockPrice,
        courtResults,
        earlyDepartures,
        fixedCourts,
        bookings,
        fixedPairs,
        fixedSquads,
      });
      saveTimeoutRef.current = null;
    }, 2000);

    // Bersihkan timeout saat komponen unmount atau dependency berubah
    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
    };
  }, [
    isRestored,
    players, projectedMatchCount, courtCount, overrides,
    completedMatches, matchCourtShuttlecocks,
    customFees, paymentStatuses, courtPrice, shuttlecockPrice,
    courtResults, earlyDepartures, fixedCourts, bookings, fixedPairs, fixedSquads,
  ]);

  const handleUpdatePlayerLevel = useCallback((playerId: string, newLevel: number | null) => {
    setPlayers((prev) =>
      prev.map((p) => (p.id === playerId ? { ...p, level: newLevel } : p))
    );
  }, []);

  const handleUpdatePlayerName = useCallback((playerId: string, newName: string) => {
    setPlayers((prev) =>
      prev.map((p) => (p.id === playerId ? { ...p, name: newName } : p))
    );
  }, []);

  const handleUpdatePaymentStatus = useCallback(
    (playerId: string, status: "QRIS" | "Cash" | "") => {
      setPaymentStatuses((prev) => ({
        ...prev,
        [playerId]: status,
      }));
    },
    []
  );

  const handleAddPlayer = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (!newPlayerName.trim()) return;

      setPlayers((prev) => {
        const maxArrival = prev
          .filter((p) => p.isPresent)
          .reduce((max, p) => Math.max(max, p.arrivalOrder), 0);

        const newPlayer: Player = {
          id: `p_${Date.now()}`,
          name: newPlayerName.trim(),
          level: newPlayerLevel,
          isPresent: newPlayerIsPresent,
          arrivalOrder: newPlayerIsPresent ? maxArrival + 1 : 0,
        };

        return [...prev, newPlayer];
      });

      setNewPlayerName("");
      setNewPlayerLevel(3);
      // newPlayerIsPresent tetap mempertahankan pilihan terakhir user (tidak otomatis reset ke true)
    },
    [newPlayerName, newPlayerLevel, newPlayerIsPresent]
  );

  const handleDeletePlayer = useCallback(
    (playerId: string) => {
      const target = players.find((p) => p.id === playerId);
      if (!target || target.isAdmin) return;
      if (confirm(`Hapus pemain "${target.name}"?`)) {
        setPlayers((prev) => prev.filter((p) => p.id !== playerId || p.isAdmin));
        setFixedPairs((prev) => prev.filter((fp) => fp.player1Id !== playerId && fp.player2Id !== playerId));
        setFixedSquads((prev) => prev.filter((fs) => !fs.playerIds.includes(playerId)));
      }
    },
    [players]
  );

  const handleDeleteAllPlayers = useCallback(() => {
    const nonAdminPlayers = players.filter((p) => !p.isAdmin);
    if (nonAdminPlayers.length === 0) {
      alert("Tidak ada pemain untuk dihapus (Admin/Host dilindungi).");
      return;
    }
    if (
      confirm(
        `Apakah Anda yakin ingin menghapus semua (${nonAdminPlayers.length}) pemain? Akun Admin/Host tidak akan dihapus.`
      )
    ) {
      setPlayers((prev) => prev.filter((p) => p.isAdmin));
      setFixedPairs([]);
      setFixedSquads([]);
      setCustomFees((prev) => {
        const nextFees: Record<string, number> = {};
        players.filter((p) => p.isAdmin).forEach((admin) => {
          if (prev[admin.id] !== undefined) nextFees[admin.id] = prev[admin.id];
        });
        return nextFees;
      });
      setPaymentStatuses((prev) => {
        const nextStatuses: Record<string, "QRIS" | "Cash" | ""> = {};
        players.filter((p) => p.isAdmin).forEach((admin) => {
          if (prev[admin.id]) nextStatuses[admin.id] = prev[admin.id];
        });
        return nextStatuses;
      });
    }
  }, [players]);

  // ---- SESI MABAR BARU (reset semua + hapus localStorage) ----
  const handleNewSession = useCallback(() => {
    if (confirm("Mulai sesi mabar baru?\n\nSemua data sesi saat ini (pemain, match, pembayaran) akan dihapus.\n\nTip: Export dulu jika ingin menyimpan data sesi ini.")) {
      setPlayers(INITIAL_PLAYERS);
      setProjectedMatchCount(8);
      setCourtCount(2);
      setOverrides({});
      setCompletedMatches({});
      setFixedCourts({});
      setBookings([]);
      setFixedPairs([]);
      setFixedSquads([]);
      setMatchCourtShuttlecocks({});
      setCustomFees({});
      setPaymentStatuses({});
      setCourtPrice(62500);
      setShuttlecockPrice(8500);
      setCourtResults({});
      setEarlyDepartures({});
      setSelectedMatchIdx(null);
      clearSession();
    }
  }, []);

  // ---- HANDLER REKOMENDASI AI ----
  // Menerima rekomendasi teks dari AI dan menutup panel.
  // Penerapan konkret dilakukan secara manual oleh pengguna melalui UI esistente
  // untuk menghindari parsing otomatis yang berisiko terhadap state.
  const handleApplyAIRecommendation = useCallback(() => {
    setIsAIAssistantOpen(false);
  }, []);

  // ---- EXPORT DATA ke file JSON ----
  const handleExportData = useCallback(() => {
    const sessionData: SessionData = {
      players,
      projectedMatchCount,
      courtCount,
      overrides,
      completedMatches,
      matchCourtShuttlecocks,
      customFees,
      paymentStatuses,
      courtPrice,
      shuttlecockPrice,
      courtResults,
      earlyDepartures,
      fixedCourts,
      bookings,
      fixedPairs,
      fixedSquads,
    };
    const json = JSON.stringify(sessionData, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);

    const now = new Date();
    const dd = String(now.getDate()).padStart(2, "0");
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const filename = `DaySmash-${dd}-${mm}.json`;

    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [
    players, projectedMatchCount, courtCount, overrides,
    completedMatches, matchCourtShuttlecocks,
    customFees, paymentStatuses, courtPrice, shuttlecockPrice,
    courtResults, earlyDepartures, fixedCourts, bookings, fixedPairs, fixedSquads,
  ]);

  // ---- IMPORT DATA dari file JSON ----
  const handleImportData = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const text = ev.target?.result as string;
        const data = JSON.parse(text);

        if (!isValidSessionData(data)) {
          alert("❌ File tidak valid.\n\nFile harus berupa backup DaySmash (.json) yang berisi data pemain, lapangan, dan match.");
          return;
        }

        if (!confirm("Import data backup?\n\nData sesi saat ini akan digantikan oleh data dari file backup.")) {
          return;
        }

        // Restore semua state dari file backup
        setPlayers(data.players);
        setProjectedMatchCount(data.projectedMatchCount);
        setCourtCount(data.courtCount);
        setOverrides(data.overrides ?? {});
        setCompletedMatches(data.completedMatches ?? {});
        setFixedCourts(data.fixedCourts ?? {});
        setBookings(data.bookings ?? []);
        setFixedPairs(data.fixedPairs ?? []);
        setFixedSquads(data.fixedSquads ?? []);
        setMatchCourtShuttlecocks(data.matchCourtShuttlecocks ?? {});
        setCustomFees(data.customFees ?? {});
        setPaymentStatuses(data.paymentStatuses ?? {});
        setCourtPrice(data.courtPrice ?? 62500);
        setShuttlecockPrice(data.shuttlecockPrice ?? 8500);
        setCourtResults(data.courtResults ?? {});
        setEarlyDepartures(data.earlyDepartures ?? {});
        setSelectedMatchIdx(null);

        // Simpan juga ke localStorage
        saveSession(data);

        alert("✅ Data berhasil diimport!");
      } catch {
        alert("❌ Gagal membaca file.\n\nPastikan file berformat JSON yang valid.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  }, []);

  // ---- HANDLER BOOKING PERTANDINGAN ----
  const handleSaveBooking = useCallback((booking: Booking, slot: BookingSlotResult) => {
    const key = `${slot.matchIndex}_c${slot.courtNumber}`;
    setFixedCourts((prev) => ({
      ...prev,
      [key]: { teamA: slot.teamA, teamB: slot.teamB },
    }));
    const updatedBooking: Booking = {
      ...booking,
      assigned: { matchIndex: slot.matchIndex, courtNumber: slot.courtNumber },
    };
    setBookings((prev) => {
      const idx = prev.findIndex((b) => b.id === updatedBooking.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = updatedBooking;
        return copy;
      }
      return [...prev, updatedBooking];
    });
  }, []);

  const handleDeleteBooking = useCallback((bookingId: string) => {
    setBookings((prev) => {
      const b = prev.find((item) => item.id === bookingId);
      if (b && b.assigned) {
        const key = `${b.assigned.matchIndex}_c${b.assigned.courtNumber}`;
        setFixedCourts((prevFc) => {
          const fc = prevFc[key];
          if (fc) {
            const fcPlayers = [...fc.teamA, ...fc.teamB];
            if (b.playerIds.every((pid) => fcPlayers.includes(pid))) {
              const copy = { ...prevFc };
              delete copy[key];
              return copy;
            }
          }
          return prevFc;
        });
      }
      return prev.filter((item) => item.id !== bookingId);
    });
  }, []);

  const handleReSearchBooking = useCallback((booking: Booking) => {
    if (booking.assigned) {
      const key = `${booking.assigned.matchIndex}_c${booking.assigned.courtNumber}`;
      setFixedCourts((prevFc) => {
        const fc = prevFc[key];
        if (fc) {
          const fcPlayers = [...fc.teamA, ...fc.teamB];
          if (booking.playerIds.every((pid) => fcPlayers.includes(pid))) {
            const copy = { ...prevFc };
            delete copy[key];
            return copy;
          }
        }
        return prevFc;
      });
    }
  }, []);

  const handleClearAllOverrides = useCallback(() => {
    if (confirm("Hapus semua override manual dan kembalikan ke rotasi otomatis?")) {
      setOverrides({});
    }
  }, []);

  const handleSaveOverride = useCallback(
    (matchIdx: number, override: MatchOverride) => {
      setOverrides((prev) => ({
        ...prev,
        [matchIdx]: override,
      }));

      // Update fixedCourts jika ada lapangan pada match ini yang difiksasi
      setFixedCourts((prevFixed) => {
        let changed = false;
        const nextFixed = { ...prevFixed };
        for (let c = 1; c <= courtCount; c++) {
          const key = `${matchIdx}_c${c}`;
          if (nextFixed[key] && override.courts?.[c]) {
            nextFixed[key] = override.courts[c]!;
            changed = true;
          }
        }
        return changed ? nextFixed : prevFixed;
      });

      // Update completedMatches jika match ini sudah berstatus selesai (Requirement 3)
      setCompletedMatches((prev) => {
        const currentCompleted = prev[matchIdx];
        if (!currentCompleted) return prev;

        const updatedCourts: (CourtMatch | null)[] = [];
        const playingIds = new Set<string>();

        for (let c = 1; c <= courtCount; c++) {
          const cData = override.courts?.[c];
          if (cData) {
            const pA1 = playerMap.get(cData.teamA[0]);
            const pA2 = playerMap.get(cData.teamA[1]);
            const pB1 = playerMap.get(cData.teamB[0]);
            const pB2 = playerMap.get(cData.teamB[1]);
            const teamALvl = (pA1?.level ?? 0) + (pA2?.level ?? 0);
            const teamBLvl = (pB1?.level ?? 0) + (pB2?.level ?? 0);

            updatedCourts.push({
              courtNumber: c,
              teamA: { player1Id: cData.teamA[0], player2Id: cData.teamA[1] },
              teamB: { player1Id: cData.teamB[0], player2Id: cData.teamB[1] },
              teamALevel: teamALvl,
              teamBLevel: teamBLvl,
              levelDiff: Math.abs(teamALvl - teamBLvl),
              isOverridden: true,
            });
            playingIds.add(cData.teamA[0]);
            playingIds.add(cData.teamA[1]);
            playingIds.add(cData.teamB[0]);
            playingIds.add(cData.teamB[1]);
          } else {
            updatedCourts.push(currentCompleted.courts?.[c - 1] || null);
          }
        }

        return {
          ...prev,
          [matchIdx]: {
            ...currentCompleted,
            courts: updatedCourts,
            playingPlayerIds: Array.from(playingIds),
          },
        };
      });
    },
    [courtCount, playerMap]
  );

  const handleResetSingleOverride = useCallback((matchIdx: number) => {
    setOverrides((prev) => {
      const next = { ...prev };
      delete next[matchIdx];
      return next;
    });
  }, []);

  const handleSaveCourtOverride = useCallback(
    (
      matchIdx: number,
      courtNum: number,
      courtData: { teamA: [string, string]; teamB: [string, string] },
      isSwap?: boolean,
      swapType?: "horizontal" | "cross"
    ) => {
      const courtKey = `${matchIdx}_c${courtNum}`;

      // Update fixedCourts jika court ini sedang fiks
      setFixedCourts((prev) => {
        if (!prev[courtKey]) return prev;
        return {
          ...prev,
          [courtKey]: courtData,
        };
      });

      // Update completedMatches jika match ini sudah berstatus selesai (Requirement 3)
      setCompletedMatches((prev) => {
        const currentCompleted = prev[matchIdx];
        if (!currentCompleted) return prev;

        const updatedCourts = [...(currentCompleted.courts || [])];
        const pA1 = playerMap.get(courtData.teamA[0]);
        const pA2 = playerMap.get(courtData.teamA[1]);
        const pB1 = playerMap.get(courtData.teamB[0]);
        const pB2 = playerMap.get(courtData.teamB[1]);
        const teamALvl = (pA1?.level ?? 0) + (pA2?.level ?? 0);
        const teamBLvl = (pB1?.level ?? 0) + (pB2?.level ?? 0);

        updatedCourts[courtNum - 1] = {
          courtNumber: courtNum,
          teamA: { player1Id: courtData.teamA[0], player2Id: courtData.teamA[1] },
          teamB: { player1Id: courtData.teamB[0], player2Id: courtData.teamB[1] },
          teamALevel: teamALvl,
          teamBLevel: teamBLvl,
          levelDiff: Math.abs(teamALvl - teamBLvl),
          isOverridden: true,
        };

        const allPlayingIds = new Set<string>();
        updatedCourts.forEach((c) => {
          if (c) {
            allPlayingIds.add(c.teamA.player1Id);
            allPlayingIds.add(c.teamA.player2Id);
            allPlayingIds.add(c.teamB.player1Id);
            allPlayingIds.add(c.teamB.player2Id);
          }
        });

        return {
          ...prev,
          [matchIdx]: {
            ...currentCompleted,
            courts: updatedCourts,
            playingPlayerIds: Array.from(allPlayingIds),
          },
        };
      });

      setOverrides((prev) => {
        const currentMatchOv = prev[matchIdx] || {
          courts: {},
          overriddenCourts: {},
          emptyCourts: {},
          courtSwaps: {},
        };
        const currentCourts = { ...(currentMatchOv.courts || {}) };
        const currentOverridden = { ...(currentMatchOv.overriddenCourts || {}) };
        const currentEmpty = { ...(currentMatchOv.emptyCourts || {}) };
        const currentSwaps = { ...(currentMatchOv.courtSwaps || {}) };

        currentCourts[courtNum] = courtData;
        delete currentEmpty[courtNum];

        if (isSwap) {
          currentSwaps[courtNum] = swapType || "horizontal";
          delete currentOverridden[courtNum];
        } else {
          currentOverridden[courtNum] = true;
          delete currentSwaps[courtNum];
        }

        const nextMatchOv: MatchOverride = {
          ...currentMatchOv,
          courts: currentCourts,
          overriddenCourts: currentOverridden,
          emptyCourts: currentEmpty,
          courtSwaps: currentSwaps,
        };
        if (courtNum === 1) nextMatchOv.court1 = courtData;
        if (courtNum === 2) nextMatchOv.court2 = courtData;
        if (courtNum === 3) nextMatchOv.court3 = courtData;
        if (courtNum === 4) nextMatchOv.court4 = courtData;
        if (courtNum === 5) nextMatchOv.court5 = courtData;

        return {
          ...prev,
          [matchIdx]: nextMatchOv,
        };
      });
    },
    [playerMap]
  );

  const handleResetCourtOverride = useCallback(
    (matchIdx: number, courtNum: number) => {
      const courtKey = `${matchIdx}_c${courtNum}`;
      setFixedCourts((prev) => {
        if (!prev[courtKey]) return prev;
        const next = { ...prev };
        delete next[courtKey];
        return next;
      });

      setOverrides((prev) => {
        const currentMatchOv = prev[matchIdx];
        if (!currentMatchOv) return prev;

        const currentCourts = { ...(currentMatchOv.courts || {}) };
        const currentOverridden = { ...(currentMatchOv.overriddenCourts || {}) };
        const currentEmpty = { ...(currentMatchOv.emptyCourts || {}) };
        const currentSwaps = { ...(currentMatchOv.courtSwaps || {}) };

        delete currentCourts[courtNum];
        delete currentOverridden[courtNum];
        delete currentEmpty[courtNum];
        delete currentSwaps[courtNum];

        // Buat salinan currentMatchOv sebelum menghapus court1-5 (hindari mutasi state langsung)
        const currentMatchOvCopy = { ...currentMatchOv };
        if (courtNum === 1) delete currentMatchOvCopy.court1;
        if (courtNum === 2) delete currentMatchOvCopy.court2;
        if (courtNum === 3) delete currentMatchOvCopy.court3;
        if (courtNum === 4) delete currentMatchOvCopy.court4;
        if (courtNum === 5) delete currentMatchOvCopy.court5;

        const hasCourts = Object.keys(currentCourts).some((k) => currentCourts[Number(k)]);
        const hasOverridden = Object.keys(currentOverridden).some((k) => currentOverridden[Number(k)]);
        const hasEmpty = Object.keys(currentEmpty).some((k) => currentEmpty[Number(k)]);
        const hasSwaps = Object.keys(currentSwaps).some((k) => currentSwaps[Number(k)]);

        if (!hasCourts && !hasOverridden && !hasEmpty && !hasSwaps) {
          const next = { ...prev };
          delete next[matchIdx];
          return next;
        }

        return {
          ...prev,
          [matchIdx]: {
            ...currentMatchOvCopy,
            courts: currentCourts,
            overriddenCourts: currentOverridden,
            emptyCourts: currentEmpty,
            courtSwaps: currentSwaps,
          },
        };
      });
    },
    []
  );

  const handleUpdateCourtShuttlecock = useCallback(
    (matchIdx: number, courtKey: string, count: number) => {
      setMatchCourtShuttlecocks((prev) => {
        const current = prev[matchIdx] || {};
        return {
          ...prev,
          [matchIdx]: {
            ...current,
            [courtKey]: Math.max(0, count),
          },
        };
      });
    },
    []
  );

  const handleSaveCustomFee = useCallback((playerId: string, fee: number) => {
    setCustomFees((prev) => ({
      ...prev,
      [playerId]: fee,
    }));
  }, []);

  const handleResetCustomFee = useCallback((playerId: string) => {
    setCustomFees((prev) => {
      const next = { ...prev };
      delete next[playerId];
      return next;
    });
  }, []);

  const presentPlayers = useMemo(() => {
    return players
      .filter((p) => p.isPresent)
      .sort((a, b) => a.arrivalOrder - b.arrivalOrder);
  }, [players]);

  // Urutan pemain untuk tabel Kelola Pemain:
  // Pemain yang hadir berada di atas (diurutkan berdasarkan urutan kedatangan arrivalOrder #1, #2...),
  // disusul pemain yang belum hadir di bagian bawah (sesuai urutan registrasi).
  const sortedPlayers = useMemo(() => {
    return [...players].sort((a, b) => {
      // Yang hadir selalu berada di atas yang belum hadir
      if (a.isPresent && !b.isPresent) return -1;
      if (!a.isPresent && b.isPresent) return 1;

      // Jika sama-sama hadir, urutkan berdasarkan arrivalOrder ascending
      if (a.isPresent && b.isPresent) {
        return a.arrivalOrder - b.arrivalOrder;
      }

      // Jika sama-sama belum hadir, pertahankan urutan aslinya
      return 0;
    });
  }, [players]);

  const pairedPlayerIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const fp of fixedPairs) {
      set.add(fp.player1Id);
      set.add(fp.player2Id);
    }
    return set;
  }, [fixedPairs]);

  const squadPlayerIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const fs of fixedSquads) {
      fs.playerIds.forEach((id) => set.add(id));
    }
    return set;
  }, [fixedSquads]);

  const handleAddFixedPair = useCallback(() => {
    if (!pairPlayer1Id || !pairPlayer2Id) return;
    if (pairPlayer1Id === pairPlayer2Id) {
      alert("Pilih 2 pemain yang berbeda.");
      return;
    }
    if (pairedPlayerIdSet.has(pairPlayer1Id) || pairedPlayerIdSet.has(pairPlayer2Id)) {
      alert("Salah satu atau kedua pemain sudah memiliki pasangan tetap. Satu pemain hanya boleh berada di 1 pasangan.");
      return;
    }
    const sq1 = fixedSquads.find((fs) => fs.playerIds.includes(pairPlayer1Id));
    const sq2 = fixedSquads.find((fs) => fs.playerIds.includes(pairPlayer2Id));
    if (sq1?.id !== sq2?.id) {
      alert("Pemain yang berada di dalam Squad Tetap hanya boleh dipasangkan dengan sesama anggota Squad yang sama.");
      return;
    }
    setFixedPairs((prev) => [
      ...prev,
      {
        id: `pair_${Date.now()}`,
        player1Id: pairPlayer1Id,
        player2Id: pairPlayer2Id,
      },
    ]);
    setPairPlayer1Id("");
    setPairPlayer2Id("");
  }, [pairPlayer1Id, pairPlayer2Id, pairedPlayerIdSet, fixedSquads]);

  const handleDeleteFixedPair = useCallback((pairId: string) => {
    setFixedPairs((prev) => prev.filter((fp) => fp.id !== pairId));
  }, []);

  const handleAddFixedSquad = useCallback(() => {
    if (squadPlayerIds.some((id) => !id)) return;
    if (new Set(squadPlayerIds).size < 4) {
      alert("Pilih 4 pemain yang berbeda untuk membuat Squad Tetap.");
      return;
    }
    if (squadPlayerIds.some((id) => squadPlayerIdSet.has(id))) {
      alert("Salah satu pemain sudah terdaftar di Squad Tetap lain. Satu pemain hanya boleh berada di 1 squad.");
      return;
    }
    // Pastikan tidak membelah pasangan tetap yang sudah ada
    const selectedSet = new Set(squadPlayerIds);
    for (const fp of fixedPairs) {
      const has1 = selectedSet.has(fp.player1Id);
      const has2 = selectedSet.has(fp.player2Id);
      if (has1 !== has2) {
        const p1Name = playerMap.get(fp.player1Id)?.name ?? fp.player1Id;
        const p2Name = playerMap.get(fp.player2Id)?.name ?? fp.player2Id;
        alert(`Pasangan Tetap (${p1Name} & ${p2Name}) tidak boleh dipisah! Masukkan keduanya ke Squad yang sama.`);
        return;
      }
    }
    setFixedSquads((prev) => [
      ...prev,
      {
        id: `squad_${Date.now()}`,
        playerIds: [...squadPlayerIds] as [string, string, string, string],
      },
    ]);
    setSquadPlayerIds(["", "", "", ""]);
  }, [squadPlayerIds, squadPlayerIdSet, fixedPairs, playerMap]);

  const handleDeleteFixedSquad = useCallback((squadId: string) => {
    setFixedSquads((prev) => prev.filter((fs) => fs.id !== squadId));
  }, []);

  // Simulasi preview peringatan (seperti fitur Booking) sebelum menambah Pasangan Tetap
  const pairPreviewAudit = useMemo(() => {
    if (!pairPlayer1Id || !pairPlayer2Id || pairPlayer1Id === pairPlayer2Id) return null;
    if (pairedPlayerIdSet.has(pairPlayer1Id) || pairedPlayerIdSet.has(pairPlayer2Id)) return null;
    const sq1 = fixedSquads.find((fs) => fs.playerIds.includes(pairPlayer1Id));
    const sq2 = fixedSquads.find((fs) => fs.playerIds.includes(pairPlayer2Id));
    if (sq1?.id !== sq2?.id) return null;

    const candidatePairs: FixedPair[] = [
      ...fixedPairs,
      { id: "__preview_pair__", player1Id: pairPlayer1Id, player2Id: pairPlayer2Id },
    ];
    const simProj = generateMatchProjections(
      players,
      projectedMatchCount,
      overrides,
      courtCount,
      completedMatches,
      fixedCourts,
      candidatePairs,
      fixedSquads
    );
    const upcomingWarns = analyzeProjections(simProj, players, candidatePairs).filter(
      (w) => !completedMatches[w.matchIndex]
    );
    return {
      redCount: upcomingWarns.filter((w) => w.severity === "red").length,
      yellowCount: upcomingWarns.filter((w) => w.severity === "yellow").length,
      warnings: upcomingWarns,
    };
  }, [
    pairPlayer1Id, pairPlayer2Id, pairedPlayerIdSet, fixedSquads, fixedPairs,
    players, projectedMatchCount, overrides, courtCount, completedMatches, fixedCourts,
  ]);

  // Simulasi preview peringatan (seperti fitur Booking) sebelum menambah Squad Tetap
  const squadPreviewAudit = useMemo(() => {
    if (squadPlayerIds.some((id) => !id) || new Set(squadPlayerIds).size < 4) return null;
    if (squadPlayerIds.some((id) => squadPlayerIdSet.has(id))) return null;
    const selectedSet = new Set(squadPlayerIds);
    for (const fp of fixedPairs) {
      if (selectedSet.has(fp.player1Id) !== selectedSet.has(fp.player2Id)) return null;
    }

    const candidateSquads: FixedSquad[] = [
      ...fixedSquads,
      { id: "__preview_squad__", playerIds: [...squadPlayerIds] as [string, string, string, string] },
    ];
    const simProj = generateMatchProjections(
      players,
      projectedMatchCount,
      overrides,
      courtCount,
      completedMatches,
      fixedCourts,
      fixedPairs,
      candidateSquads
    );
    const upcomingWarns = analyzeProjections(simProj, players, fixedPairs).filter(
      (w) => !completedMatches[w.matchIndex]
    );
    return {
      redCount: upcomingWarns.filter((w) => w.severity === "red").length,
      yellowCount: upcomingWarns.filter((w) => w.severity === "yellow").length,
      warnings: upcomingWarns,
    };
  }, [
    squadPlayerIds, squadPlayerIdSet, fixedPairs, fixedSquads,
    players, projectedMatchCount, overrides, courtCount, completedMatches, fixedCourts,
  ]);

  const projections = useMemo(() => {
    return generateMatchProjections(
      players,
      projectedMatchCount,
      overrides,
      courtCount,
      completedMatches,
      fixedCourts,
      fixedPairs,
      fixedSquads
    );
  }, [players, projectedMatchCount, overrides, courtCount, completedMatches, fixedCourts, fixedPairs, fixedSquads]);

  // Analisis warning pada seluruh proyeksi
  const warnings = useMemo(() => analyzeProjections(projections, players, fixedPairs), [projections, players, fixedPairs]);
  const warningsByMatch = useMemo(() => {
    const map = new Map<number, ProjectionWarning[]>();
    for (const w of warnings) {
      if (!map.has(w.matchIndex)) map.set(w.matchIndex, []);
      map.get(w.matchIndex)!.push(w);
    }
    return map;
  }, [warnings]);
  const warningsByMatchCourt = useMemo(() => {
    const map = new Map<string, ProjectionWarning[]>();
    for (const w of warnings) {
      if (w.courtNumber != null) {
        const key = `${w.matchIndex}_c${w.courtNumber}`;
        if (!map.has(key)) map.set(key, []);
        map.get(key)!.push(w);
      }
    }
    return map;
  }, [warnings]);

  // Handler Tombol Checklist Fiks: Kunci formasi lapangan agar tidak berubah otomatis (Requirement 4)
  const handleToggleCourtFixed = useCallback(
    (matchIdx: number, courtNum: number) => {
      const key = `${matchIdx}_c${courtNum}`;
      setFixedCourts((prev) => {
        const next = { ...prev };
        if (next[key]) {
          delete next[key];
        } else {
          const proj = projections.find((p) => p.matchIndex === matchIdx);
          const cm = proj ? getCourtMatch(proj, courtNum) : null;
          if (cm && cm.teamA && cm.teamB) {
            next[key] = {
              teamA: [cm.teamA.player1Id, cm.teamA.player2Id],
              teamB: [cm.teamB.player1Id, cm.teamB.player2Id],
            };
          }
        }
        return next;
      });
    },
    [projections]
  );

  const handleToggleMatchCompleted = useCallback(
    (matchIdx: number, isCompleted: boolean) => {
      if (isCompleted) {
        // Ambil snapshot formasi match yang sedang aktif untuk dibekukan
        const proj = projections.find((p) => p.matchIndex === matchIdx);
        if (proj) {
          setCompletedMatches((prev) => ({
            ...prev,
            [matchIdx]: {
              matchIndex: matchIdx,
              courts: proj.courts,
              playingPlayerIds: Array.from(proj.playingPlayerIds),
              waitingPlayerIds: [...proj.waitingPlayerIds],
              completedAt: new Date().toISOString(),
            },
          }));
        }
      } else {
        setCompletedMatches((prev) => {
          const next = { ...prev };
          delete next[matchIdx];
          return next;
        });
        setEarlyDepartures((prevED) => {
          let modified = false;
          const nextED = { ...prevED };
          for (const [pId, info] of Object.entries(nextED)) {
            if (info.playedMatchCourts?.[matchIdx]) {
              const updatedCourts = { ...info.playedMatchCourts };
              delete updatedCourts[matchIdx];
              const remainingMatches = Object.keys(updatedCourts).length;
              if (remainingMatches === 0) {
                delete nextED[pId];
                modified = true;
              } else {
                nextED[pId] = {
                  ...info,
                  matchesPlayed: remainingMatches,
                  playedMatchCourts: updatedCourts,
                };
                modified = true;
              }
            }
          }
          return modified ? nextED : prevED;
        });
      }
    },
    [projections]
  );

  const handleSaveCourtResult = useCallback(
    (
      matchIdx: number,
      courtNum: number,
      result: { losingTeam: "teamA" | "teamB"; refereePlayerId: string }
    ) => {
      const key = `${matchIdx}_c${courtNum}`;
      setCourtResults((prev) => ({
        ...prev,
        [key]: {
          losingTeam: result.losingTeam,
          refereePlayerId: result.refereePlayerId,
          refereeForMatch: matchIdx + 1,
          assignedAt: new Date().toISOString(),
        },
      }));
      setRefereeModalMatch(null);
    },
    []
  );

  const handleResetCourtResult = useCallback(
    (matchIdx: number, courtNum: number) => {
      const key = `${matchIdx}_c${courtNum}`;
      setCourtResults((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setRefereeModalMatch(null);
    },
    []
  );

  const refereeStats = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of players) {
      counts[p.id] = 0;
    }
    for (const key of Object.keys(courtResults)) {
      const res = courtResults[key];
      if (res && res.refereePlayerId) {
        counts[res.refereePlayerId] = (counts[res.refereePlayerId] || 0) + 1;
      }
    }
    return counts;
  }, [players, courtResults]);

  const totalSessionShuttlecocks = useMemo(() => {
    return Object.values(matchCourtShuttlecocks).reduce(
      (sum, val) =>
        sum +
        Object.values(val).reduce((courtSum, count) => courtSum + (count || 0), 0),
      0
    );
  }, [matchCourtShuttlecocks]);

  /**
   * Menghitung shuttlecock & biaya per pemain:
   * - Admin: Bebas Iuran (Rp 0).
   * - Pemain Reguler: 11.000 + 3.000 * shuttlecock lapangan yang dimainkan.
   * - Diskon: Override nominal jika user memberikan diskon manual.
   */
  const playerStatsMap = useMemo(() => {
    const map = new Map<
      string,
      {
        matchesPlayed: number;
        shuttlecockCount: number;
        fee: number;
        autoFee: number;
        isCustom: boolean;
        c1Count: number;
        c2Count: number;
        courtBreakdown: Record<string, number>;
      }
    >();

    for (const player of players) {
      if (!player.isPresent) {
        const earlyInfo = earlyDepartures[player.id];
        if (earlyInfo) {
          const isCustom = customFees[player.id] !== undefined;
          const fee = isCustom ? customFees[player.id] : earlyInfo.fee;
          map.set(player.id, {
            matchesPlayed: earlyInfo.matchesPlayed,
            shuttlecockCount: earlyInfo.shuttlecockCount,
            fee,
            autoFee: earlyInfo.autoFee,
            isCustom,
            c1Count: 0,
            c2Count: 0,
            courtBreakdown: {},
          });
        } else {
          map.set(player.id, {
            matchesPlayed: 0,
            shuttlecockCount: 0,
            fee: 0,
            autoFee: 0,
            isCustom: false,
            c1Count: 0,
            c2Count: 0,
            courtBreakdown: {},
          });
        }
        continue;
      }

      let countPlayed = 0;
      let totalPlayerShuttlecocks = 0;
      let c1Count = 0;
      let c2Count = 0;
      const courtBreakdown: Record<string, number> = {};
      for (let c = 1; c <= courtCount; c++) {
        courtBreakdown[`c${c}`] = 0;
      }

      for (const proj of projections) {
        const courtCode = proj.playerCourts[player.id];
        if (courtCode) {
          countPlayed += 1;
          const cNum = parseInt(courtCode.replace("c", "")) || 1;
          if (cNum === 1) c1Count += 1;
          if (cNum === 2) c2Count += 1;
          courtBreakdown[courtCode] = (courtBreakdown[courtCode] || 0) + 1;
          const cCock = matchCourtShuttlecocks[proj.matchIndex]?.[`court${cNum}`] ?? 0;
          totalPlayerShuttlecocks += cCock;
        }
      }

      // Pemain spesial (Admin) bebas iuran (Rp 0) secara default
      const autoFee = player.isAdmin
        ? 0
        : 11000 + 3000 * totalPlayerShuttlecocks;

      const isCustom = customFees[player.id] !== undefined;
      const fee = isCustom ? customFees[player.id] : autoFee;

      map.set(player.id, {
        matchesPlayed: countPlayed,
        shuttlecockCount: totalPlayerShuttlecocks,
        fee,
        autoFee,
        isCustom,
        c1Count,
        c2Count,
        courtBreakdown,
      });
    }

    return map;
  }, [players, projections, matchCourtShuttlecocks, customFees, courtCount, earlyDepartures]);

  // Daftar pemain yang pulang duluan namun memiliki kewajiban iuran / riwayat main
  const earlyDepartedPlayers = useMemo(() => {
    return players.filter((p) => !p.isPresent && earlyDepartures[p.id]);
  }, [players, earlyDepartures]);

  // Daftar pemain untuk Spreadsheet Rotasi Pemain: pemain yang hadir di atas, pemain pulang di paling bawah
  const spreadsheetPlayers = useMemo(() => {
    return [...presentPlayers, ...earlyDepartedPlayers];
  }, [presentPlayers, earlyDepartedPlayers]);

  const handleTogglePresent = useCallback((playerId: string) => {
    const target = players.find((p) => p.id === playerId);
    if (!target) return;

    const nextPresent = !target.isPresent;

    if (nextPresent) {
      // Pemain hadir kembali -> hapus catatan pulang duluan
      setEarlyDepartures((prev) => {
        if (!prev[playerId]) return prev;
        const next = { ...prev };
        delete next[playerId];
        return next;
      });

      setPlayers((prev) => {
        const maxArrival = prev
          .filter((p) => p.isPresent)
          .reduce((max, p) => Math.max(max, p.arrivalOrder), 0);

        return prev.map((p) =>
          p.id === playerId
            ? { ...p, isPresent: true, arrivalOrder: maxArrival + 1 }
            : p
        );
      });
    } else {
      // Pemain di-unchecklist (pulang/tidak hadir):
      // Sesuai aturan: pemain berstatus "Pulang" HANYA jika sudah menyelesaikan setidaknya 1 match yang berstatus SELESAI.
      // Jika belum ada match selesai yang diikuti, statusnya murni "Tidak Hadir" (bukan pulang).
      const completedList: {
        matchIndex: number;
        courtNum: number;
        courtCode: string;
        shuttlecocks: number;
      }[] = [];
      const playedMatchCourts: Record<number, string> = {};

      for (const proj of projections) {
        const m = proj.matchIndex;
        for (let c = 1; c <= courtCount; c++) {
          const isDone = Boolean(completedMatches[m]);
          if (isDone) {
            const cm = completedMatches[m]?.courts?.[c - 1] || proj.courts?.[c - 1];
            if (cm) {
              const inTeamA = cm.teamA.player1Id === playerId || cm.teamA.player2Id === playerId;
              const inTeamB = cm.teamB.player1Id === playerId || cm.teamB.player2Id === playerId;
              if (inTeamA || inTeamB) {
                const cCock = matchCourtShuttlecocks[m]?.[`court${c}`] ?? 0;
                const cCode = `c${c}`;
                completedList.push({
                  matchIndex: m,
                  courtNum: c,
                  courtCode: cCode,
                  shuttlecocks: cCock,
                });
                playedMatchCourts[m] = cCode;
              }
            }
          }
        }
      }

      if (completedList.length >= 1) {
        // Pemain SUDAH menyelesaikan setidaknya 1 match yang berstatus selesai -> berstatus Pulang
        const totalCompletedMatches = completedList.length;
        const totalCompletedCocks = completedList.reduce((sum, item) => sum + item.shuttlecocks, 0);
        const autoFee = target.isAdmin ? 0 : 11000 + 3000 * totalCompletedCocks;
        const fee = customFees[playerId] !== undefined ? customFees[playerId] : autoFee;

        setEarlyDepartures((prev) => ({
          ...prev,
          [playerId]: {
            playerId,
            name: target.name,
            fee,
            autoFee,
            shuttlecockCount: totalCompletedCocks,
            matchesPlayed: totalCompletedMatches,
            departureMatchIndex: Math.max(...completedList.map((item) => item.matchIndex)),
            playedMatchCourts,
          },
        }));
      } else {
        // Belum menyelesaikan match sama sekali -> status murni tidak hadir, bukan pulang
        setEarlyDepartures((prev) => {
          if (!prev[playerId]) return prev;
          const next = { ...prev };
          delete next[playerId];
          return next;
        });
      }

      // Bersihkan pemain ini dari formasi manual/override pada match yang BELUM selesai
      setOverrides((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [mStr, ov] of Object.entries(next)) {
          const m = parseInt(mStr);
          if (completedMatches[m]) continue;
          if (!ov) continue;

          // Buat salinan ov untuk menghindari mutasi state langsung
          const ovCopy = { ...ov };
          next[m] = ovCopy;

          if (ovCopy.courts) {
            const courtsCopy = { ...ovCopy.courts };
            ovCopy.courts = courtsCopy;
            for (const [cStr, cData] of Object.entries(courtsCopy)) {
              const c = parseInt(cStr);
              if (cData && (cData.teamA.includes(playerId) || cData.teamB.includes(playerId))) {
                delete courtsCopy[c];
                if (ovCopy.courtSwaps) {
                  const swapsCopy = { ...ovCopy.courtSwaps };
                  ovCopy.courtSwaps = swapsCopy;
                  delete swapsCopy[c];
                }
                if (ovCopy.overriddenCourts) {
                  const overriddenCopy = { ...ovCopy.overriddenCourts };
                  ovCopy.overriddenCourts = overriddenCopy;
                  delete overriddenCopy[c];
                }
                changed = true;
              }
            }
          }
          if (ovCopy.court1) {
            if (ovCopy.court1.teamA.includes(playerId) || ovCopy.court1.teamB.includes(playerId)) {
              delete ovCopy.court1;
              changed = true;
            }
          }
          if (ovCopy.court2) {
            if (ovCopy.court2.teamA.includes(playerId) || ovCopy.court2.teamB.includes(playerId)) {
              delete ovCopy.court2;
              changed = true;
            }
          }
          if (Object.keys(ovCopy.courts || {}).length === 0 && !ovCopy.court1 && !ovCopy.court2) {
            delete next[m];
            changed = true;
          }
        }
        return changed ? next : prev;
      });

      setPlayers((prev) => {
        const updated = prev.map((p) =>
          p.id === playerId
            ? { ...p, isPresent: false, arrivalOrder: 0 }
            : p
        );

        const presentSorted = updated
          .filter((p) => p.isPresent)
          .sort((a, b) => a.arrivalOrder - b.arrivalOrder);

        const orderMap = new Map<string, number>();
        presentSorted.forEach((p, idx) => {
          orderMap.set(p.id, idx + 1);
        });

        return updated.map((p) =>
          p.isPresent && orderMap.has(p.id)
            ? { ...p, arrivalOrder: orderMap.get(p.id)! }
            : p
        );
      });
    }
  }, [players, projections, completedMatches, matchCourtShuttlecocks, customFees, courtCount]);

  // Handler Hapus Pertandingan Lapangan Tunggal
  const handleDeleteCourtMatch = useCallback(
    (matchIdx: number, courtNum: number, adjustSubsequent: boolean) => {
      // Saat "Hanya hapus ini" (!adjustSubsequent): hitung fixed courts untuk
      // semua court lain pada match yang sama agar engine tidak menimpa-nya.
      const fixedCourtsToAdd: Record<
        string,
        { teamA: [string, string]; teamB: [string, string] }
      > = {};

      if (!adjustSubsequent) {
        for (let c = 1; c <= courtCount; c++) {
          if (c === courtNum) continue;

          let courtData:
            | { teamA: [string, string]; teamB: [string, string] }
            | null = null;

          // Ambil dari override jika ada
          const ov = overrides[matchIdx];
          if (ov?.courts?.[c]) {
            courtData = ov.courts[c];
          } else {
            // Atau dari projection saat ini
            const projMatch = projections.find((p) => p.matchIndex === matchIdx);
            const cm = projMatch?.courts?.[c - 1];
            if (cm) {
              courtData = {
                teamA: [cm.teamA.player1Id, cm.teamA.player2Id],
                teamB: [cm.teamB.player1Id, cm.teamB.player2Id],
              };
            }
          }

          if (courtData) {
            fixedCourtsToAdd[`${matchIdx}_c${c}`] = courtData;
          }
        }
      }

      if (!adjustSubsequent) {
        setOverrides((prev) => {
          const nextOverrides = { ...prev };

          // Bekukan pertandingan setelah matchIdx agar komposisi pemainnya tidak berubah sama sekali
          for (let m = matchIdx + 1; m <= projectedMatchCount; m++) {
            if (!nextOverrides[m]) {
              const projM = projections.find((p) => p.matchIndex === m);
              if (projM && projM.courts) {
                const frozenCourts: Record<number, { teamA: [string, string]; teamB: [string, string] }> = {};
                const frozenOverridden: Record<number, boolean> = {};
                projM.courts.forEach((cMatch, idx) => {
                  const c = idx + 1;
                  if (cMatch) {
                    frozenCourts[c] = {
                      teamA: [cMatch.teamA.player1Id, cMatch.teamA.player2Id],
                      teamB: [cMatch.teamB.player1Id, cMatch.teamB.player2Id],
                    };
                    frozenOverridden[c] = true;
                  }
                });
                nextOverrides[m] = {
                  courts: frozenCourts,
                  overriddenCourts: frozenOverridden,
                };
              }
            }
          }

          // Ambil data court saat ini untuk matchIdx
          const currentMatchOv = nextOverrides[matchIdx] || {
            courts: {},
            overriddenCourts: {},
            emptyCourts: {},
            courtSwaps: {},
          };
          const currentCourts = { ...(currentMatchOv.courts || {}) };
          const currentOverridden = { ...(currentMatchOv.overriddenCourts || {}) };
          const currentEmpty = { ...(currentMatchOv.emptyCourts || {}) };
          const currentSwaps = { ...(currentMatchOv.courtSwaps || {}) };

          // Jika override belum ada, inisialisasi dari projection (untuk court lain)
          if (Object.keys(currentCourts).length === 0) {
            const projMatch = projections.find((p) => p.matchIndex === matchIdx);
            if (projMatch) {
              projMatch.courts.forEach((cm, idx) => {
                const c = idx + 1;
                if (cm && c !== courtNum) {
                  currentCourts[c] = {
                    teamA: [cm.teamA.player1Id, cm.teamA.player2Id],
                    teamB: [cm.teamB.player1Id, cm.teamB.player2Id],
                  };
                  currentOverridden[c] = true;
                }
              });
            }
          }

          // Bekukan court lain pada match yang sama (kecuali yang dihapus)
          for (let c = 1; c <= courtCount; c++) {
            if (c === courtNum) continue;
            if (currentCourts[c]) {
              currentOverridden[c] = true;
            }
          }

          // Kosongkan lapangan courtNum pada matchIdx
          delete currentCourts[courtNum];
          delete currentOverridden[courtNum];
          delete currentSwaps[courtNum];
          currentEmpty[courtNum] = true;

          // Buat salinan currentMatchOv sebelum menghapus court1-5 (hindari mutasi state langsung)
          const currentMatchOvCopy = { ...currentMatchOv };
          if (courtNum === 1) delete currentMatchOvCopy.court1;
          if (courtNum === 2) delete currentMatchOvCopy.court2;
          if (courtNum === 3) delete currentMatchOvCopy.court3;
          if (courtNum === 4) delete currentMatchOvCopy.court4;
          if (courtNum === 5) delete currentMatchOvCopy.court5;

          nextOverrides[matchIdx] = {
            ...currentMatchOvCopy,
            courts: currentCourts,
            overriddenCourts: currentOverridden,
            emptyCourts: currentEmpty,
            courtSwaps: currentSwaps,
          };

          return nextOverrides;
        });
      } else {
        // adjustSubsequent === true: Kosongkan lapangan ini, rotasi otomatis akan menyesuaikan giliran pemain di match berikutnya
        setOverrides((prev) => {
          const currentMatchOv = prev[matchIdx] || {
            courts: {},
            overriddenCourts: {},
            emptyCourts: {},
            courtSwaps: {},
          };
          const currentCourts = { ...(currentMatchOv.courts || {}) };
          const currentOverridden = { ...(currentMatchOv.overriddenCourts || {}) };
          const currentEmpty = { ...(currentMatchOv.emptyCourts || {}) };
          const currentSwaps = { ...(currentMatchOv.courtSwaps || {}) };

          delete currentCourts[courtNum];
          delete currentOverridden[courtNum];
          delete currentSwaps[courtNum];
          currentEmpty[courtNum] = true;

          // Buat salinan currentMatchOv sebelum menghapus court1-5 (hindari mutasi state langsung)
          const currentMatchOvCopy = { ...currentMatchOv };
          if (courtNum === 1) delete currentMatchOvCopy.court1;
          if (courtNum === 2) delete currentMatchOvCopy.court2;
          if (courtNum === 3) delete currentMatchOvCopy.court3;
          if (courtNum === 4) delete currentMatchOvCopy.court4;
          if (courtNum === 5) delete currentMatchOvCopy.court5;

          return {
            ...prev,
            [matchIdx]: {
              ...currentMatchOvCopy,
              courts: currentCourts,
              overriddenCourts: currentOverridden,
              emptyCourts: currentEmpty,
              courtSwaps: currentSwaps,
            },
          };
        });
      }

      const courtKey = `${matchIdx}_c${courtNum}`;
      setFixedCourts((prev) => {
        const next = { ...prev };
        delete next[courtKey];
        // Tambahkan fixed courts untuk court lain pada match yang sama
        if (!adjustSubsequent) {
          for (const [key, val] of Object.entries(fixedCourtsToAdd)) {
            next[key] = val;
          }
        }
        return next;
      });
      setCompletedMatches((prev) => {
        if (!prev[matchIdx]) return prev;
        const next = { ...prev };
        delete next[matchIdx];
        return next;
      });

      setCourtToDelete(null);
    },
    [projections, projectedMatchCount, overrides, courtCount]
  );

  const totalKas = useMemo(() => {
    let total = 0;
    for (const p of presentPlayers) {
      const pStats = playerStatsMap.get(p.id);
      if (pStats) total += pStats.fee;
    }
    for (const p of earlyDepartedPlayers) {
      const pStats = playerStatsMap.get(p.id);
      if (pStats) total += pStats.fee;
    }
    return total;
  }, [presentPlayers, earlyDepartedPlayers, playerStatsMap]);

  // Total pemasukan real yang telah dibayarkan oleh pemain (QRIS / Cash)
  const totalPemasukanTerbayar = useMemo(() => {
    let sum = 0;
    const allPayers = [...presentPlayers, ...earlyDepartedPlayers];
    for (const p of allPayers) {
      if (!p.isAdmin && (paymentStatuses[p.id] === "QRIS" || paymentStatuses[p.id] === "Cash")) {
        const pStats = playerStatsMap.get(p.id);
        if (pStats) sum += pStats.fee;
      }
    }
    return sum;
  }, [presentPlayers, earlyDepartedPlayers, paymentStatuses, playerStatsMap]);

  const stats = useMemo(() => {
    const totalPresent = presentPlayers.length;
    // Pemain reguler yang aktif (tanpa admin) menentukan status lapangan otomatis
    const regularPresent = presentPlayers.filter((p) => !p.isAdmin).length;
    const maxPossible = Math.floor(regularPresent / 4);
    const activeCourts = Math.min(courtCount, maxPossible);

    let courtStatus = "Belum Cukup Pemain";

    if (regularPresent >= courtCount * 4) {
      courtStatus = `${courtCount} Lapangan (${courtCount * 4} Main, ${regularPresent - courtCount * 4} Menunggu)`;
    } else if (activeCourts > 0) {
      courtStatus = `${activeCourts}/${courtCount} Lapangan (${activeCourts * 4} Main, ${regularPresent - activeCourts * 4} Menunggu)`;
    } else {
      courtStatus = "Kurang " + (4 - regularPresent) + " Orang Lagi";
    }

    const overrideCount = Object.keys(overrides).length;
    const customFeeCount = Object.keys(customFees).length;
    const completedCount = Object.keys(completedMatches).length;
    const totalCourtMatches = projectedMatchCount * courtCount;

    let qrisPaidCount = 0;
    let cashPaidCount = 0;
    const allPayers = [...presentPlayers, ...earlyDepartedPlayers];
    for (const p of allPayers) {
      if (!p.isAdmin) {
        if (paymentStatuses[p.id] === "QRIS") qrisPaidCount++;
        else if (paymentStatuses[p.id] === "Cash") cashPaidCount++;
      }
    }
    const totalPaidCount = qrisPaidCount + cashPaidCount;

    return {
      totalPresent,
      courtStatus,
      activeCourts,
      overrideCount,
      customFeeCount,
      completedCount,
      totalCourtMatches,
      regularPresent: allPayers.filter((p) => !p.isAdmin).length,
      qrisPaidCount,
      cashPaidCount,
      totalPaidCount,
    };
  }, [presentPlayers, earlyDepartedPlayers, overrides, customFees, paymentStatuses, courtCount, completedMatches, projectedMatchCount]);

  const selectedProjection = useMemo(() => {
    if (!selectedMatchIdx) return null;
    return projections.find((p) => p.matchIndex === selectedMatchIdx) || null;
  }, [selectedMatchIdx, projections]);

  return (
    <div className="min-h-screen bg-[#BFCCDC] text-slate-800 font-sans selection:bg-emerald-400 selection:text-slate-950">
      {/* =====================================================================
          HEADER & BRANDING
      ====================================================================== */}
      <header className="border-b border-slate-600/40 bg-[#3B4758] backdrop-blur-xl sticky top-0 z-30 shadow-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl overflow-hidden border border-emerald-400/30 flex items-center justify-center bg-slate-900 shadow-sm shrink-0">
              <Image
                src="/photo-logo-daysmash.jpg"
                alt="DaySmash Logo"
                width={36}
                height={36}
                className="w-full h-full object-cover"
              />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white flex items-center gap-2">
                DaySmash
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#357564] text-[#A7F3D0] border border-[#43917C] uppercase tracking-wider">
                  Badminton
                </span>
              </h1>
            </div>
          </div>

          {/* Menu Navigasi Utama */}
          <div className="flex items-center bg-[#2E3947] p-1 rounded-xl border border-slate-600/40 shadow-sm">
            <button
              type="button"
              onClick={() => setActiveTab("pertandingan")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                activeTab === "pertandingan"
                  ? "bg-[#7ED1B3] text-[#133E32] shadow-sm font-black"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <span>🏸 Pertandingan</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-md ${
                  activeTab === "pertandingan"
                    ? "bg-[#133E32]/20 text-[#133E32] font-mono font-bold"
                    : "bg-slate-700/80 text-slate-300 font-mono"
                }`}
              >
                M1-M{projectedMatchCount}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("spreadsheet")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                activeTab === "spreadsheet"
                  ? "bg-[#7ED1B3] text-[#133E32] shadow-sm font-black"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <span>📊 Rotasi Pemain</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("pemain")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                activeTab === "pemain"
                  ? "bg-[#7ED1B3] text-[#133E32] shadow-sm font-black"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <span>👥 Kelola Pemain</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-md ${
                  activeTab === "pemain"
                    ? "bg-[#133E32]/20 text-[#133E32] font-mono font-bold"
                    : "bg-slate-700/80 text-slate-300 font-mono"
                }`}
              >
                {players.length}
              </span>
            </button>
          </div>

          {/* Quick Actions & Setting Proyeksi & Lapangan */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Setting Proyeksi Match (1 s/d 18 Match) */}
            <div className="flex items-center bg-[#4C586B] border border-slate-500/50 rounded-xl px-2 py-1 gap-1 shadow-sm">
              <span className="text-xs text-slate-200 font-medium mr-1">Match:</span>
              <button
                type="button"
                onClick={() => setProjectedMatchCount((prev) => Math.max(1, prev - 1))}
                disabled={projectedMatchCount <= 1}
                className="w-5 h-5 rounded bg-[#333E4D] hover:bg-[#2A3442] disabled:opacity-30 border border-slate-600 text-white font-bold flex items-center justify-center text-xs transition cursor-pointer"
                title="Kurangi proyeksi match"
              >
                -
              </button>
              <span className="w-5 text-center text-xs font-bold text-[#7ED1B3] font-mono">
                {projectedMatchCount}
              </span>
              <button
                type="button"
                onClick={() => setProjectedMatchCount((prev) => Math.min(18, prev + 1))}
                disabled={projectedMatchCount >= 18}
                className="w-5 h-5 rounded bg-[#333E4D] hover:bg-[#2A3442] disabled:opacity-30 border border-slate-600 text-white font-bold flex items-center justify-center text-xs transition cursor-pointer"
                title="Tambah proyeksi match"
              >
                +
              </button>
            </div>

            {/* Setting Jumlah Lapangan (1 s/d 3 Lapangan) */}
            <div className="flex items-center bg-[#4C586B] border border-slate-500/50 rounded-xl px-2 py-1 gap-1 shadow-sm">
              <span className="text-xs text-slate-200 font-medium mr-1">Lap:</span>
              <button
                type="button"
                onClick={() => setCourtCount((prev) => Math.max(1, prev - 1))}
                disabled={courtCount <= 1}
                className="w-5 h-5 rounded bg-[#333E4D] hover:bg-[#2A3442] disabled:opacity-30 border border-slate-600 text-white font-bold flex items-center justify-center text-xs transition cursor-pointer"
                title="Kurangi lapangan"
              >
                -
              </button>
              <span className="w-4 text-center text-xs font-bold text-[#7ED1B3] font-mono">
                {courtCount}
              </span>
              <button
                type="button"
                onClick={() => setCourtCount((prev) => Math.min(3, prev + 1))}
                disabled={courtCount >= 3}
                className="w-5 h-5 rounded bg-[#333E4D] hover:bg-[#2A3442] disabled:opacity-30 border border-slate-600 text-white font-bold flex items-center justify-center text-xs transition cursor-pointer"
                title="Tambah lapangan"
              >
                +
              </button>
            </div>

            {stats.completedCount > 0 && (
              <button
                onClick={() => {
                  if (
                    confirm(
                      `Buka kunci semua (${stats.completedCount}) match yang sudah selesai? Formasi akan kembali dihitung dinamis.`
                    )
                  ) {
                    setCompletedMatches({});
                    setEarlyDepartures({});
                  }
                }}
                className="px-2.5 py-1.5 rounded-xl text-xs font-medium bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/30 transition flex items-center gap-1"
                title="Buka kunci semua match selesai"
              >
                <span>Reset {stats.completedCount} Selesai</span>
              </button>
            )}

            {stats.overrideCount > 0 && (
              <button
                onClick={handleClearAllOverrides}
                className="px-2.5 py-1.5 rounded-xl text-xs font-medium bg-amber-500/20 border border-amber-400/40 text-amber-200 hover:bg-amber-500/30 transition flex items-center gap-1"
              >
                <span>Reset {stats.overrideCount} Override</span>
              </button>
            )}

            {stats.customFeeCount > 0 && (
              <button
                onClick={() => setCustomFees({})}
                className="px-2.5 py-1.5 rounded-xl text-xs font-medium bg-purple-500/20 border border-purple-400/40 text-purple-200 hover:bg-purple-500/30 transition flex items-center gap-1"
                title="Reset diskon"
              >
                <span>Reset Diskon</span>
              </button>
            )}

            {/* Separator */}
            <div className="w-px h-5 bg-slate-500/40" />

            {/* Export Data */}
            <button
              onClick={handleExportData}
              className="px-2.5 py-1.5 rounded-xl text-xs font-medium bg-[#506B88] border border-[#6583A2] text-[#DCEAF7] hover:bg-[#435C77] transition flex items-center gap-1"
              title="Export data sesi ke file JSON"
            >
              <span>📥 Export</span>
            </button>

            {/* Import Data */}
            <button
              onClick={() => importInputRef.current?.click()}
              className="px-2.5 py-1.5 rounded-xl text-xs font-medium bg-[#506B88] border border-[#6583A2] text-[#DCEAF7] hover:bg-[#435C77] transition flex items-center gap-1"
              title="Import data sesi dari file JSON"
            >
              <span>📤 Import</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportData}
              className="hidden"
              aria-hidden="true"
            />

            {/* Sesi Mabar Baru */}
            <button
              onClick={handleNewSession}
              className="px-2.5 py-1.5 rounded-xl text-xs font-medium bg-[#784E5E] border border-[#8F5F72] text-[#FCD5DE] hover:bg-[#683E4E] transition flex items-center gap-1"
              title="Mulai sesi mabar baru (hapus semua data)"
            >
              <span>🔄 Sesi Baru</span>
            </button>

            {/* Asisten AI */}
            <button
              onClick={() => setIsAIAssistantOpen(true)}
              className="px-2.5 py-1.5 rounded-xl text-xs font-medium bg-[#4C586B] border border-[#6583A2] text-[#DCEAF7] hover:bg-[#5A6A80] transition flex items-center gap-1"
              title="Buka asisten AI untuk analisis dan rekomendasi jadwal"
            >
              <span>🤖 AI Asisten</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 space-y-5">
        {/* ===================================================================
            KPI & STATUS BAR (2 KOLOM SIMETRIS & PASTEL BERSIH)
        ==================================================================== */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* KPI 1: Pemain Hadir */}
          <div className="bg-[#E7EEF4] border border-white/80 rounded-2xl p-4 flex items-center gap-3.5 shadow-sm">
            <div className="w-10 h-10 rounded-xl bg-[#C1DED9] border border-[#A5D0C8] flex items-center justify-center text-[#236858] text-lg font-bold">
              ✓
            </div>
            <div>
              <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Pemain Hadir
              </div>
              <div className="text-xl font-bold text-slate-800">
                {stats.totalPresent}{" "}
                <span className="text-xs font-normal text-slate-500">
                  / {players.length} Terdaftar
                </span>
              </div>
            </div>
          </div>

          {/* KPI 2: Total Shuttlecock & Kas Tagihan (Klik untuk Laporan Keuangan) */}
          <div
            onClick={() => setIsFinanceModalOpen(true)}
            role="button"
            tabIndex={0}
            title="Klik untuk melihat rincian pemasukan, pengeluaran & keuntungan bersih"
            className="bg-[#E7EEF4] hover:bg-[#DFE7EF] border border-white/80 rounded-2xl p-4 flex items-center justify-between shadow-sm cursor-pointer transition group"
          >
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-[#EFE8D1] group-hover:bg-[#EAE1C4] border border-[#E0D4B1] flex items-center justify-center text-lg font-bold transition">
                💰
              </div>
              <div>
                <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                  <span>Total Iuran Kas</span>
                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#DDD3B3] text-[#6E5F2A] font-bold group-hover:bg-[#D5C9A3] transition">
                    Laporan ↗
                  </span>
                </div>
                <div className="text-xl font-bold text-[#1E745A]">
                  Rp {totalKas.toLocaleString("id-ID")}
                </div>
                <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                  <span>{totalSessionShuttlecocks} Cock</span>
                  <span>·</span>
                  <span className="text-[#1E745A] font-semibold">
                    Bayar: {stats.totalPaidCount}/{stats.regularPresent}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ===================================================================
            MENU TAB SWITCHER (DESKTOP & MOBILE)
        ==================================================================== */}
        <div className="flex items-center justify-between flex-wrap gap-3 pb-1">
          <div className="flex items-center bg-[#E5ECF2] p-1.5 rounded-2xl border border-white/80 shadow-sm">
            <button
              type="button"
              onClick={() => setActiveTab("pertandingan")}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-2 ${
                activeTab === "pertandingan"
                  ? "bg-[#9FE3D0] text-[#133E32] shadow-sm font-black"
                  : "text-slate-600 hover:text-slate-900 hover:bg-white/50"
              }`}
            >
              <span>🏸 Pertandingan</span>
              <span
                className={`text-[11px] px-2 py-0.5 rounded-full font-mono font-bold ${
                  activeTab === "pertandingan"
                    ? "bg-[#133E32]/15 text-[#133E32]"
                    : "bg-slate-300/70 text-slate-700 font-mono"
                }`}
              >
                M1-M{projectedMatchCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("spreadsheet")}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-2 ${
                activeTab === "spreadsheet"
                  ? "bg-[#9FE3D0] text-[#133E32] shadow-sm font-black"
                  : "text-slate-600 hover:text-slate-900 hover:bg-white/50"
              }`}
            >
              <span>📊 Rotasi Pemain</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("pemain")}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-2 ${
                activeTab === "pemain"
                  ? "bg-[#9FE3D0] text-[#133E32] shadow-sm font-black"
                  : "text-slate-600 hover:text-slate-900 hover:bg-white/50"
              }`}
            >
              <span>👥 Kelola Pemain</span>
              <span
                className={`text-[11px] px-2 py-0.5 rounded-full font-mono font-bold ${
                  activeTab === "pemain"
                    ? "bg-[#133E32]/15 text-[#133E32]"
                    : "bg-slate-300/70 text-slate-700 font-mono"
                }`}
              >
                {players.length}
              </span>
            </button>
          </div>
        </div>

        {/* ===================================================================
            KONTEN TAMPILAN: TABEL PERTANDINGAN ATAU SPREADSHEET
        ==================================================================== */}
        {activeTab === "pertandingan" ? (
          <section className="bg-[#E7EEF4] border border-white/80 rounded-2xl shadow-sm overflow-hidden animate-in fade-in duration-200">
            {/* Header Tabel Pertandingan */}
            <div className="p-4 sm:px-5 border-b border-slate-300/70 flex items-center justify-between gap-3 bg-[#DFE7EF]/80">
              <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                <span>🏸 Pertandingan (M1 s/d M{projectedMatchCount})</span>
              </h2>

              <div className="flex items-center gap-2 text-xs">
                <span className="px-2.5 py-1 rounded-lg bg-emerald-100 border border-emerald-300 text-emerald-800 font-medium">
                  {stats.completedCount} Match Selesai
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-white/80 border border-slate-300 text-slate-600 font-medium">
                  {projectedMatchCount - stats.completedCount} Belum
                </span>
                <div className="relative">
                  {(() => {
                    const reds = warnings.filter((w) => w.severity === "red").length;
                    const yellows = warnings.filter((w) => w.severity === "yellow").length;
                    if (reds === 0 && yellows === 0) return null;
                    return (
                      <div className="flex items-center gap-1.5">
                        {reds > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenWarningKey((prev) => (prev === "header" ? null : "header"));
                            }}
                            className="px-2 py-1 rounded-lg bg-red-100 hover:bg-red-200 border border-red-300 text-red-700 font-semibold cursor-pointer transition active:scale-95"
                          >
                            🔴 {reds}
                          </button>
                        )}
                        {yellows > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenWarningKey((prev) => (prev === "header" ? null : "header"));
                            }}
                            className="px-2 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-700 font-semibold cursor-pointer transition active:scale-95"
                          >
                            🟡 {yellows}
                          </button>
                        )}
                      </div>
                    );
                  })()}

                  {openWarningKey === "header" && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute right-0 top-full mt-2 z-50 w-72 max-w-[calc(100vw-2rem)] bg-white border border-slate-300 rounded-xl shadow-xl p-3 text-left animate-in fade-in zoom-in-95 duration-150"
                    >
                      <div className="flex items-center justify-between pb-1.5 mb-2 border-b border-slate-200">
                        <span className="font-bold text-slate-800 text-xs">
                          Semua Peringatan ({warnings.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => setOpenWarningKey(null)}
                          className="w-5 h-5 flex items-center justify-center rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 text-xs cursor-pointer"
                        >
                          ✕
                        </button>
                      </div>
                      <div className="max-h-60 overflow-y-auto space-y-2 pr-1 text-xs">
                        {Array.from(warningsByMatch.entries())
                          .sort(([a], [b]) => a - b)
                          .map(([mIdx, mWarnings]) => (
                            <div key={mIdx} className="space-y-1">
                              <div className="font-bold text-slate-600 text-[11px] bg-slate-100 px-1.5 py-0.5 rounded">
                                Match {mIdx}
                              </div>
                              {mWarnings.map((w, wIdx) => (
                                <div
                                  key={wIdx}
                                  className={`p-1.5 rounded-md border text-[11px] leading-snug flex items-start gap-1.5 ${
                                    w.severity === "red"
                                      ? "bg-red-50 border-red-200 text-red-800"
                                      : "bg-amber-50 border-amber-200 text-amber-800"
                                  }`}
                                >
                                  <span className="shrink-0">
                                    {w.severity === "red" ? "🔴" : "🟡"}
                                  </span>
                                  <span>{w.message}</span>
                                </div>
                              ))}
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setIsBookingModalOpen(true)}
                  className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold flex items-center gap-1 shadow-sm transition active:scale-95 cursor-pointer"
                >
                  <span>📌 Booking</span>
                  {bookings.length > 0 && (
                    <span className="ml-0.5 px-1.5 py-0.2 bg-white/20 rounded-full text-[10px]">
                      {bookings.length}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Tabel Pertandingan */}
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="bg-[#DFE7EF] border-b border-slate-300/70 text-slate-600 uppercase tracking-wider text-[11px] font-semibold">
                    <th className="py-3 px-4 w-20 text-center">Match</th>
                    <th className="py-3 px-4 w-40">Lapangan</th>
                    <th className="py-3 px-4 min-w-[300px]">Pertandingan (Siapa vs Siapa)</th>
                    <th className="py-3 px-4 w-36 text-center">Jumlah Kok</th>
                    <th className="py-3 px-4 w-28 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 bg-white/80">
                  {presentPlayers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-slate-400 italic text-sm">
                        Belum ada pemain yang berstatus hadir.{" "}
                        <button
                          type="button"
                          onClick={() => setActiveTab("pemain")}
                          className="text-emerald-600 underline font-semibold hover:text-emerald-500 cursor-pointer not-italic"
                        >
                          Buka tab Kelola Pemain
                        </button>{" "}
                        untuk mencentang kehadiran.
                      </td>
                    </tr>
                  ) : (
                    projections.flatMap((proj) => {
                      const activeCourtsList = Array.from({ length: courtCount }, (_, i) => i + 1);

                      return activeCourtsList.map((cNum) => {
                        const theme = getCourtTheme(cNum);
                        const courtMatch = getCourtMatch(proj, cNum);
                        const cockCount =
                          matchCourtShuttlecocks[proj.matchIndex]?.[`court${cNum}`] ?? 0;

                        const courtKey = `${proj.matchIndex}_c${cNum}`;
                        const isMatchCompleted = Boolean(completedMatches[proj.matchIndex]);
                        const isCourtFixed = Boolean(fixedCourts[courtKey] || courtMatch?.isFixed);
                        const isCourtOverridden = Boolean(courtMatch?.isOverridden);

                        const courtResult = courtResults[courtKey];
                        const nextRefereePlayer = courtResult?.refereePlayerId
                          ? playerMap.get(courtResult.refereePlayerId)
                          : null;

                        // Wasit yang bertugas memimpin match ini (dari match sebelumnya di lapangan ini)
                        const prevCourtResult =
                          proj.matchIndex > 1
                            ? courtResults[`${proj.matchIndex - 1}_c${cNum}`]
                            : null;
                        const currentRefereePlayer = prevCourtResult?.refereePlayerId
                          ? playerMap.get(prevCourtResult.refereePlayerId)
                          : null;

                        const pA1 = courtMatch?.teamA?.player1Id ? playerMap.get(courtMatch.teamA.player1Id) : null;
                        const pA2 = courtMatch?.teamA?.player2Id ? playerMap.get(courtMatch.teamA.player2Id) : null;
                        const pB1 = courtMatch?.teamB?.player1Id ? playerMap.get(courtMatch.teamB.player1Id) : null;
                        const pB2 = courtMatch?.teamB?.player2Id ? playerMap.get(courtMatch.teamB.player2Id) : null;

                        const hasMatch = Boolean(pA1 && pA2 && pB1 && pB2);

                        return (
                          <tr
                            key={`m${proj.matchIndex}-c${cNum}`}
                            className={`transition-all duration-200 ${
                              isMatchCompleted
                                ? "bg-emerald-50/60 hover:bg-emerald-50/90 border-l-4 border-l-emerald-500 shadow-inner"
                                : isCourtFixed
                                ? "bg-teal-50/40 hover:bg-teal-50/70 border-l-4 border-l-teal-500"
                                : "hover:bg-slate-100/60 border-l-4 border-l-transparent"
                            }`}
                          >
                            {/* Kolom Match */}
                            <td className="py-3 px-4 text-center">
                              <div className="flex flex-col items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setSelectedMatchIdx(proj.matchIndex)}
                                  className={`inline-flex items-center justify-center gap-1 font-mono font-bold text-xs px-2.5 py-1 rounded-md border transition ${
                                    isMatchCompleted
                                      ? "bg-emerald-100 text-emerald-800 border-emerald-300 hover:bg-emerald-200 shadow-sm"
                                      : "bg-white text-slate-700 border-slate-300 hover:border-slate-400"
                                  }`}
                                  title={`Lihat detail seluruh Match ${proj.matchIndex}`}
                                >
                                  {isMatchCompleted && (
                                    <span className="text-emerald-700 text-[11px] font-black leading-none">✓</span>
                                  )}
                                  <span>M{proj.matchIndex}</span>
                                </button>
                                {(() => {
                                  const mw = warningsByMatch.get(proj.matchIndex) || [];
                                  const reds = mw.filter((w) => w.severity === "red");
                                  const yellows = mw.filter((w) => w.severity === "yellow");
                                  if (reds.length === 0 && yellows.length === 0) return null;
                                  const mKey = `match_${proj.matchIndex}`;
                                  return (
                                    <div className="relative flex items-center justify-center gap-1 text-[10px] font-bold">
                                      {reds.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setOpenWarningKey((prev) => (prev === mKey ? null : mKey));
                                          }}
                                          className="px-1 py-0.5 rounded bg-red-100 hover:bg-red-200 text-red-700 border border-red-300 cursor-pointer transition active:scale-95"
                                        >
                                          🔴 {reds.length}
                                        </button>
                                      )}
                                      {yellows.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setOpenWarningKey((prev) => (prev === mKey ? null : mKey));
                                          }}
                                          className="px-1 py-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-700 border border-amber-300 cursor-pointer transition active:scale-95"
                                        >
                                          🟡 {yellows.length}
                                        </button>
                                      )}

                                      {openWarningKey === mKey && (
                                        <div
                                          onClick={(e) => e.stopPropagation()}
                                          className="absolute left-0 top-full mt-1 z-50 w-64 max-w-[calc(100vw-2rem)] bg-white border border-slate-300 rounded-xl shadow-xl p-2.5 text-left animate-in fade-in zoom-in-95 duration-150 font-normal"
                                        >
                                          <div className="flex items-center justify-between pb-1 mb-1.5 border-b border-slate-200">
                                            <span className="font-bold text-slate-800 text-xs">
                                              Peringatan M{proj.matchIndex} ({mw.length})
                                            </span>
                                            <button
                                              type="button"
                                              onClick={() => setOpenWarningKey(null)}
                                              className="w-5 h-5 flex items-center justify-center rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 text-xs cursor-pointer"
                                            >
                                              ✕
                                            </button>
                                          </div>
                                          <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1 text-xs">
                                            {mw.map((w, idx) => (
                                              <div
                                                key={idx}
                                                className={`p-1.5 rounded-md border text-[11px] leading-snug flex items-start gap-1.5 ${
                                                  w.severity === "red"
                                                    ? "bg-red-50 border-red-200 text-red-800"
                                                    : "bg-amber-50 border-amber-200 text-amber-800"
                                                }`}
                                              >
                                                <span className="shrink-0">
                                                  {w.severity === "red" ? "🔴" : "🟡"}
                                                </span>
                                                <span>{w.message}</span>
                                              </div>
                                            ))}
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}
                              </div>
                            </td>

                            {/* Kolom Lapangan */}
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border shadow-sm ${
                                    isMatchCompleted ? `${theme.badgeClass} opacity-85` : theme.badgeClass
                                  }`}
                                >
                                  <span className="w-1.5 h-1.5 rounded-full bg-white"></span>
                                  {theme.name}
                                </span>
                                {isMatchCompleted && (
                                  <span
                                    className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold"
                                    title="Match ini sudah selesai"
                                  >
                                    Selesai
                                  </span>
                                )}
                                {courtMatch?.isSwapped ? (
                                  <span
                                    className="text-[11px] px-1.5 py-0.2 rounded bg-sky-100 text-sky-800 border border-sky-300 font-bold inline-flex items-center"
                                    title={courtMatch.swapType === "cross" ? "⤧" : "⇄"}
                                  >
                                    {courtMatch.swapType === "cross" ? "⤧" : "⇄"}
                                  </span>
                                ) : isCourtOverridden ? (
                                  <span
                                    className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 font-semibold"
                                    title="Formasi lapangan ini diedit secara manual"
                                  >
                                    Override
                                  </span>
                                ) : null}
                                {isCourtFixed && !isMatchCompleted && (
                                  <span
                                    className="text-[10px] px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 border border-teal-300 font-bold"
                                    title="Formasi lapangan ini difiksasi (terkunci)"
                                  >
                                    Fiks
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Kolom Pertandingan (Siapa vs Siapa) */}
                            <td className="py-3 px-4">
                              {hasMatch ? (
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    {/* Tim A */}
                                    <div
                                      className={`flex items-center gap-1.5 text-sm transition ${
                                        courtResult?.losingTeam === "teamA"
                                          ? "opacity-75 font-medium"
                                          : "font-bold"
                                      }`}
                                    >
                                      <span className={courtResult?.losingTeam === "teamA" ? "text-slate-400 line-through decoration-slate-400 inline-flex items-center gap-0.5" : "text-slate-800 inline-flex items-center gap-0.5 font-bold"}>
                                        {pA1?.isAdmin && <span className="mr-0.5" title="Admin / Host">👑</span>}
                                        {squadPlayerIdSet.has(pA1?.id ?? "") && <span title="Squad Tetap" className="mr-0.5 text-xs select-none">🛡️</span>}
                                        {pairedPlayerIdSet.has(pA1?.id ?? "") && <span title="Pasangan Tetap" className="mr-0.5 text-xs select-none">🔗</span>}
                                        <span>{pA1?.name}</span>
                                        {courtResult?.losingTeam === "teamA" && courtResult?.refereePlayerId === pA1?.id && (
                                          <span
                                            className="ml-1 text-amber-600 not-italic no-underline font-bold text-xs select-none"
                                            title={`Ditunjuk sebagai wasit Match ${proj.matchIndex + 1}`}
                                          >
                                            ⚖️
                                          </span>
                                        )}
                                      </span>
                                      <span className="text-slate-400 font-normal text-xs">&amp;</span>
                                      <span className={courtResult?.losingTeam === "teamA" ? "text-slate-400 line-through decoration-slate-400 inline-flex items-center gap-0.5" : "text-slate-800 inline-flex items-center gap-0.5 font-bold"}>
                                        {pA2?.isAdmin && <span className="mr-0.5" title="Admin / Host">👑</span>}
                                        {squadPlayerIdSet.has(pA2?.id ?? "") && <span title="Squad Tetap" className="mr-0.5 text-xs select-none">🛡️</span>}
                                        {pairedPlayerIdSet.has(pA2?.id ?? "") && <span title="Pasangan Tetap" className="mr-0.5 text-xs select-none">🔗</span>}
                                        <span>{pA2?.name}</span>
                                        {courtResult?.losingTeam === "teamA" && courtResult?.refereePlayerId === pA2?.id && (
                                          <span
                                            className="ml-1 text-amber-600 not-italic no-underline font-bold text-xs select-none"
                                            title={`Ditunjuk sebagai wasit Match ${proj.matchIndex + 1}`}
                                          >
                                            ⚖️
                                          </span>
                                        )}
                                      </span>
                                      {courtResult?.losingTeam === "teamA" && courtResult?.refereePlayerId === "admin" && !pA1?.isAdmin && !pA2?.isAdmin && (
                                        <span className="text-[10px] text-purple-700 font-bold ml-1" title={`Wasit Match ${proj.matchIndex + 1}: Admin (Host)`}>
                                          (⚖️ Admin)
                                        </span>
                                      )}
                                    </div>

                                    {/* Tombol Interaktif VS */}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setRefereeModalMatch({
                                          matchIdx: proj.matchIndex,
                                          courtNum: cNum,
                                        })
                                      }
                                      className="px-1.5 py-0.2 rounded text-[9px] font-bold tracking-wider uppercase bg-rose-100 text-rose-700 border border-rose-300 hover:bg-rose-200 transition cursor-pointer"
                                      title="Klik untuk tandai tim yang kalah & tentukan wasit"
                                    >
                                      VS
                                    </button>

                                    {/* Tim B */}
                                    <div
                                      className={`flex items-center gap-1.5 text-sm transition ${
                                        courtResult?.losingTeam === "teamB"
                                          ? "opacity-75 font-medium"
                                          : "font-bold"
                                      }`}
                                    >
                                      <span className={courtResult?.losingTeam === "teamB" ? "text-slate-400 line-through decoration-slate-400 inline-flex items-center gap-0.5" : "text-slate-800 inline-flex items-center gap-0.5 font-bold"}>
                                        {pB1?.isAdmin && <span className="mr-0.5" title="Admin / Host">👑</span>}
                                        {squadPlayerIdSet.has(pB1?.id ?? "") && <span title="Squad Tetap" className="mr-0.5 text-xs select-none">🛡️</span>}
                                        {pairedPlayerIdSet.has(pB1?.id ?? "") && <span title="Pasangan Tetap" className="mr-0.5 text-xs select-none">🔗</span>}
                                        <span>{pB1?.name}</span>
                                        {courtResult?.losingTeam === "teamB" && courtResult?.refereePlayerId === pB1?.id && (
                                          <span
                                            className="ml-1 text-amber-600 not-italic no-underline font-bold text-xs select-none"
                                            title={`Ditunjuk sebagai wasit Match ${proj.matchIndex + 1}`}
                                          >
                                            ⚖️
                                          </span>
                                        )}
                                      </span>
                                      <span className="text-slate-400 font-normal text-xs">&amp;</span>
                                      <span className={courtResult?.losingTeam === "teamB" ? "text-slate-400 line-through decoration-slate-400 inline-flex items-center gap-0.5" : "text-slate-800 inline-flex items-center gap-0.5 font-bold"}>
                                        {pB2?.isAdmin && <span className="mr-0.5" title="Admin / Host">👑</span>}
                                        {squadPlayerIdSet.has(pB2?.id ?? "") && <span title="Squad Tetap" className="mr-0.5 text-xs select-none">🛡️</span>}
                                        {pairedPlayerIdSet.has(pB2?.id ?? "") && <span title="Pasangan Tetap" className="mr-0.5 text-xs select-none">🔗</span>}
                                        <span>{pB2?.name}</span>
                                        {courtResult?.losingTeam === "teamB" && courtResult?.refereePlayerId === pB2?.id && (
                                          <span
                                            className="ml-1 text-amber-600 not-italic no-underline font-bold text-xs select-none"
                                            title={`Ditunjuk sebagai wasit Match ${proj.matchIndex + 1}`}
                                          >
                                            ⚖️
                                          </span>
                                        )}
                                      </span>
                                      {courtResult?.losingTeam === "teamB" && courtResult?.refereePlayerId === "admin" && !pB1?.isAdmin && !pB2?.isAdmin && (
                                        <span className="text-[10px] text-purple-700 font-bold ml-1" title={`Wasit Match ${proj.matchIndex + 1}: Admin (Host)`}>
                                          (⚖️ Admin)
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  {/* Info Wasit yang Sedang Memimpin Match Ini */}
                                  {currentRefereePlayer && (
                                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                      <span className="inline-flex items-center gap-1 text-[11px] text-sky-800 font-medium bg-sky-100 border border-sky-300 px-2 py-0.5 rounded-md">
                                        <span>⚖️ Dipimpin Wasit:</span>
                                        <strong className="text-sky-900">{currentRefereePlayer.name}</strong>
                                      </span>
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs text-slate-400 italic">
                                  - Lapangan Kosong -
                                </span>
                              )}
                            </td>

                            {/* Kolom Jumlah Kok */}
                            <td className="py-3 px-4 text-center">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateCourtShuttlecock(
                                      proj.matchIndex,
                                      `court${cNum}`,
                                      Math.max(0, cockCount - 1)
                                    )
                                  }
                                  className="w-6 h-6 rounded bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 flex items-center justify-center text-xs font-bold transition active:scale-95 disabled:opacity-30 cursor-pointer"
                                  title="Kurangi kok"
                                  disabled={cockCount <= 0}
                                >
                                  -
                                </button>
                                <div className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-300 min-w-[50px] justify-center">
                                  <input
                                    type="number"
                                    min={0}
                                    value={cockCount}
                                    onChange={(e) =>
                                      handleUpdateCourtShuttlecock(
                                        proj.matchIndex,
                                        `court${cNum}`,
                                        Math.max(0, parseInt(e.target.value) || 0)
                                      )
                                    }
                                    className="w-6 bg-transparent text-center font-mono font-bold text-slate-800 text-xs focus:outline-none"
                                  />
                                  <span className="text-[11px]" title="Shuttlecock">🏸</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateCourtShuttlecock(
                                      proj.matchIndex,
                                      `court${cNum}`,
                                      cockCount + 1
                                    )
                                  }
                                  className="w-6 h-6 rounded bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 flex items-center justify-center text-xs font-bold transition active:scale-95 cursor-pointer"
                                  title="Tambah kok"
                                >
                                  +
                                </button>
                              </div>
                            </td>

                            {/* Kolom Aksi */}
                            <td className="py-3 px-4 text-center">
                              <div className="inline-flex items-center gap-1.5 justify-center">
                                {(() => {
                                  const cw = warningsByMatchCourt.get(courtKey) || [];
                                  // Tampilkan warning tanpa courtNumber pada baris cNum === 1, atau jika pemain terkait DUPLICATE_PLAYER ada di lapangan ini
                                  const mw = (warningsByMatch.get(proj.matchIndex) || []).filter((w) => {
                                    if (w.courtNumber != null) return false;
                                    if (w.code === "DUPLICATE_PLAYER" && courtMatch) {
                                      const ids = [courtMatch.teamA.player1Id, courtMatch.teamA.player2Id, courtMatch.teamB.player1Id, courtMatch.teamB.player2Id];
                                      return w.playerIds.some((pid) => ids.includes(pid));
                                    }
                                    return cNum === 1;
                                  });
                                  const all = [...cw, ...mw];
                                  const reds = all.filter((w) => w.severity === "red");
                                  const yellows = all.filter((w) => w.severity === "yellow");
                                  if (reds.length === 0 && yellows.length === 0) return null;

                                  return (
                                    <div className="relative inline-flex items-center gap-1">
                                      {reds.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setOpenWarningKey((prev) => (prev === courtKey ? null : courtKey));
                                          }}
                                          className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-red-100 hover:bg-red-200 border border-red-300 text-[10px] font-bold text-red-700 cursor-pointer transition active:scale-95"
                                        >
                                          🔴
                                        </button>
                                      )}
                                      {yellows.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setOpenWarningKey((prev) => (prev === courtKey ? null : courtKey));
                                          }}
                                          className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-amber-100 hover:bg-amber-200 border border-amber-300 text-[10px] font-bold text-amber-700 cursor-pointer transition active:scale-95"
                                        >
                                          🟡
                                        </button>
                                      )}

                                      {openWarningKey === courtKey && (
                                        <div
                                          onClick={(e) => e.stopPropagation()}
                                          className="absolute right-0 top-full mt-1.5 z-50 w-64 max-w-[calc(100vw-2rem)] bg-white border border-slate-300 rounded-xl shadow-xl p-2.5 text-left animate-in fade-in zoom-in-95 duration-150"
                                        >
                                          <div className="flex items-center justify-between pb-1 mb-1.5 border-b border-slate-200">
                                            <span className="font-bold text-slate-800 text-xs">
                                              Peringatan ({all.length})
                                            </span>
                                            <button
                                              type="button"
                                              onClick={() => setOpenWarningKey(null)}
                                              className="w-5 h-5 flex items-center justify-center rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 text-xs cursor-pointer"
                                            >
                                              ✕
                                            </button>
                                          </div>
                                          <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1 text-xs">
                                            {all.map((w, idx) => (
                                              <div
                                                key={idx}
                                                className={`p-1.5 rounded-md border text-[11px] leading-snug flex items-start gap-1.5 ${
                                                  w.severity === "red"
                                                    ? "bg-red-50 border-red-200 text-red-800"
                                                    : "bg-amber-50 border-amber-200 text-amber-800"
                                                }`}
                                              >
                                                <span className="shrink-0">
                                                  {w.severity === "red" ? "🔴" : "🟡"}
                                                </span>
                                                <span>{w.message}</span>
                                              </div>
                                            ))}
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRefereeModalMatch({
                                      matchIdx: proj.matchIndex,
                                      courtNum: cNum,
                                    })
                                  }
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border transition shadow-sm active:scale-95 cursor-pointer ${
                                    courtResult
                                      ? "bg-amber-100 text-amber-800 border-amber-300 hover:bg-amber-200"
                                      : "bg-white hover:bg-slate-100 text-slate-600 hover:text-amber-800 border-slate-300"
                                  }`}
                                  title={
                                    courtResult
                                      ? `Hasil tercatat: Wasit M${proj.matchIndex + 1} (${nextRefereePlayer?.name || "-"}). Klik untuk ubah.`
                                      : "Tandai tim kalah & pilih wasit untuk match berikutnya"
                                  }
                                >
                                  <span>⚖️</span>
                                  <span className="hidden sm:inline">{courtResult ? "Wasit ✓" : "Wasit"}</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingCourtMatch({
                                      matchIdx: proj.matchIndex,
                                      courtNum: cNum,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 transition shadow-sm active:scale-95 cursor-pointer"
                                  title={`Edit formasi Lapangan ${cNum} saja pada Match ${proj.matchIndex}`}
                                >
                                  <span>✏️</span>
                                  <span className="hidden sm:inline">Edit</span>
                                </button>

                                {hasMatch && !isMatchCompleted && (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleCourtFixed(proj.matchIndex, cNum)}
                                    className={`inline-flex items-center justify-center w-7 h-7 rounded-lg text-xs font-bold border transition shadow-xs active:scale-95 cursor-pointer ${
                                      isCourtFixed
                                        ? "bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700 shadow-sm"
                                        : "bg-white hover:bg-emerald-50 text-slate-400 hover:text-emerald-700 border-slate-300 hover:border-emerald-400"
                                    }`}
                                    title={
                                      isCourtFixed
                                        ? "Formasi fiks terkunci. Klik untuk buka kunci."
                                        : "Kunci formasi pertandingan ini (Fiks)"
                                    }
                                  >
                                    <span>✓</span>
                                  </button>
                                )}

                                {hasMatch && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCourtToDelete({
                                        matchIdx: proj.matchIndex,
                                        courtNum: cNum,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold bg-white hover:bg-rose-50 text-slate-500 hover:text-rose-600 border border-slate-300 hover:border-rose-300 transition shadow-sm active:scale-95 cursor-pointer"
                                    title={`Hapus pertandingan Lapangan ${cNum} pada Match ${proj.matchIndex}`}
                                  >
                                    <span>🗑️</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      });
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        ) : activeTab === "spreadsheet" ? (
          <section className="bg-[#E7EEF4] border border-white/80 rounded-2xl shadow-sm overflow-hidden animate-in fade-in duration-200">
          {/* Header Tabel Spreadsheet */}
          <div className="p-4 sm:px-5 border-b border-slate-300/70 flex items-center justify-between gap-3 bg-[#DFE7EF]/80">
            <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <span>📊 Rotasi Pemain</span>
            </h2>

            <div className="flex items-center gap-2 bg-white/90 px-2.5 py-1 rounded-lg border border-emerald-300 text-xs">
              <span className="text-slate-600 font-medium">Total Cock:</span>
              <span className="font-mono font-bold text-emerald-700">
                {totalSessionShuttlecocks}
              </span>
            </div>
          </div>

          {/* Kontainer Tabel dengan Horizontal Scroll & Sticky Column */}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="bg-[#DFE7EF] border-b border-slate-300/70 text-slate-600">
                  {/* Sumbu Y Header: Sticky Left Column */}
                  <th className="sticky left-0 z-20 bg-[#DFE7EF] py-3 px-3 min-w-[280px] sm:min-w-[320px] border-r border-slate-300/70 shadow-sm">
                    <div className="text-xs font-bold tracking-wider text-slate-600 uppercase">
                      Pemain &amp; Biaya
                    </div>
                  </th>

                  {/* Sumbu X Header: Kolom Match M1, M2, dst */}
                  {projections.map((proj) => {
                    const isCompleted = Boolean(completedMatches[proj.matchIndex]);
                    return (
                      <th
                        key={proj.matchIndex}
                        onClick={() => setSelectedMatchIdx(proj.matchIndex)}
                        className={`py-2 px-2 text-center border-r border-slate-300/70 min-w-[105px] cursor-pointer hover:bg-slate-200/60 transition-colors group select-none ${
                          isCompleted
                            ? "bg-emerald-500/10 border-emerald-500/30"
                            : ""
                        }`}
                        title="Klik untuk melihat detail atau edit formasi match ini"
                      >
                        <div className="flex flex-col items-center gap-1">
                          <div className="flex items-center gap-1">
                            <span
                              className={`text-xs font-black font-mono flex items-center gap-1 ${
                                isCompleted
                                  ? "text-emerald-700"
                                  : "text-emerald-700 group-hover:text-emerald-800"
                              }`}
                            >
                              M{proj.matchIndex}
                              {proj.isOverridden && (
                                <span className="text-[10px] text-amber-500" title="Override aktif">
                                  ✏️
                                </span>
                              )}
                            </span>
                            {isCompleted && (
                              <span
                                className="text-[9px] px-1 py-0.2 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold"
                                title="Match selesai (formasi terkunci)"
                              >
                                ✓
                              </span>
                            )}
                          </div>
                          {(() => {
                            const mw = warningsByMatch.get(proj.matchIndex) || [];
                            const reds = mw.filter((w) => w.severity === "red");
                            const yellows = mw.filter((w) => w.severity === "yellow");
                            if (reds.length === 0 && yellows.length === 0) return null;
                            return (
                              <div className="flex items-center justify-center gap-1 text-[9px] font-bold">
                                {reds.length > 0 && (
                                  <span className="px-1 rounded bg-red-100 text-red-700 border border-red-200">🔴 {reds.length}</span>
                                )}
                                {yellows.length > 0 && (
                                  <span className="px-1 rounded bg-amber-100 text-amber-700 border border-amber-200">🟡 {yellows.length}</span>
                                )}
                              </div>
                            );
                          })()}
                          <span className="text-[10px] text-slate-500 group-hover:text-slate-600">
                            {isCompleted
                              ? "Selesai"
                              : proj.isOverridden
                              ? "Manual"
                              : "Auto"}
                          </span>

                          {/* Input Shuttlecock per Lapangan (c1 .. c5) */}
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="mt-0.5 flex flex-col items-center gap-1 w-full"
                          >
                            {Array.from({ length: courtCount }, (_, i) => i + 1).map((cNum) => {
                              const courtMatch = proj.courts?.[cNum - 1] || null;
                              const cVal = matchCourtShuttlecocks[proj.matchIndex]?.[`court${cNum}`] ?? 0;
                              // Tampilkan input jika lapangan terisi di match ini atau sudah ada input cock
                              const regularActive = presentPlayers.filter((p) => !p.isAdmin).length;
                              if (!courtMatch && cVal === 0 && regularActive < cNum * 4) {
                                return null;
                              }
                              const theme = getCourtTheme(cNum);
                              return (
                                <div
                                  key={cNum}
                                  className={`flex items-center justify-between gap-1 rounded px-1.5 py-0.5 w-full transition border shadow-xs ${theme.bgSubtleClass}`}
                                  title={`Shuttlecock ${theme.name} di Match ${proj.matchIndex}`}
                                >
                                  <span className="text-[9px] font-black font-mono text-white">
                                    {theme.code}
                                  </span>
                                  <input
                                    type="number"
                                    min={0}
                                    value={cVal}
                                    onChange={(e) =>
                                      handleUpdateCourtShuttlecock(
                                        proj.matchIndex,
                                        `court${cNum}`,
                                        Math.max(0, parseInt(e.target.value) || 0)
                                      )
                                    }
                                    className="w-6 bg-transparent text-right text-[10px] font-black focus:outline-none cursor-text text-white"
                                  />
                                </div>
                              );
                            })}
                          </div>

                          {/* Checkbox Tandai Match Selesai */}
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="mt-1.5 w-full pt-1.5 border-t border-slate-300/70 flex flex-col items-center"
                          >
                            <label
                              className={`flex items-center justify-center gap-1.5 px-1.5 py-1 rounded-lg w-full cursor-pointer transition text-[10px] font-bold border select-none ${
                                isCompleted
                                  ? "bg-emerald-100 text-emerald-800 border-emerald-300 hover:bg-emerald-200"
                                  : "bg-white/90 text-slate-600 border-slate-300 hover:border-slate-400"
                              }`}
                              title={
                                isCompleted
                                  ? `Match ${proj.matchIndex} selesai (Terkunci). Klik untuk membuka kunci.`
                                  : `Tandai Match ${proj.matchIndex} sudah selesai`
                              }
                            >
                              <input
                                type="checkbox"
                                checked={isCompleted}
                                onChange={(e) =>
                                  handleToggleMatchCompleted(
                                    proj.matchIndex,
                                    e.target.checked
                                  )
                                }
                                className="w-3.5 h-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 accent-emerald-600 cursor-pointer"
                              />
                              <span className="truncate">
                                {isCompleted ? "Selesai ✓" : "Selesai"}
                              </span>
                            </label>
                          </div>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200/80 bg-white/80">
                {spreadsheetPlayers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={projectedMatchCount + 1}
                      className="py-12 text-center text-slate-400 italic text-sm"
                    >
                      Belum ada pemain yang berstatus hadir.{" "}
                      <button
                        type="button"
                        onClick={() => setActiveTab("pemain")}
                        className="text-emerald-600 underline font-semibold hover:text-emerald-500 cursor-pointer not-italic"
                      >
                        Buka tab Kelola Pemain
                      </button>{" "}
                      untuk mencentang kehadiran.
                    </td>
                  </tr>
                ) : (
                  spreadsheetPlayers.map((player) => {
                    const pStats = playerStatsMap.get(player.id);
                    const fee = pStats?.fee || 0;
                    const isCustom = pStats?.isCustom || false;
                    const cocksUsed = pStats?.shuttlecockCount || 0;
                    const totalPlayed = pStats?.matchesPlayed || 0;
                    const isEarlyDeparture = !player.isPresent && Boolean(earlyDepartures[player.id]);

                    return (
                      <tr
                        key={player.id}
                        className={`transition-colors ${
                          player.isAdmin
                            ? "bg-[#E6E4F2]/50 hover:bg-[#E6E4F2]/80"
                            : isEarlyDeparture
                            ? "bg-amber-50/40 hover:bg-amber-100/40 border-l-4 border-l-amber-400/80"
                            : "hover:bg-slate-100/60"
                        }`}
                      >
                        {/* Kolom Sticky Pemain (Sumbu Y) */}
                        <td className={`sticky left-0 z-10 py-2 px-3 border-r border-slate-300/70 flex items-center justify-between gap-2 shadow-sm ${
                          player.isAdmin
                            ? "bg-[#EAE8F5]"
                            : isEarlyDeparture
                            ? "bg-amber-50/90"
                            : "bg-[#F3F6F9]"
                        }`}>
                          <div className="flex items-center gap-2 overflow-hidden">
                            <span
                              className={`rounded-full text-[10px] font-mono flex items-center justify-center font-bold shrink-0 ${
                                player.isAdmin
                                  ? "w-5 h-5 bg-[#DCD5EC] text-[#6B46C1] border border-[#C6B8E3]"
                                  : "w-5 h-5 bg-slate-200 text-slate-700"
                              }`}
                            >
                              #{player.arrivalOrder}
                            </span>
                            <div className="truncate">
                              <div className="flex items-center gap-1">
                                {player.isAdmin && (
                                  <span className="text-purple-700 shrink-0 text-xs" title="Admin / Host">
                                    👑
                                  </span>
                                )}
                                <input
                                  type="text"
                                  value={player.name}
                                  onChange={(e) =>
                                    handleUpdatePlayerName(player.id, e.target.value)
                                  }
                                  className="bg-transparent hover:bg-white focus:bg-white border border-transparent hover:border-slate-300 focus:border-emerald-500 rounded px-1.5 py-0.5 text-xs font-bold text-slate-800 focus:outline-none transition w-[110px] sm:w-[135px] truncate"
                                  title="Ubah nama pemain"
                                  placeholder="Nama pemain..."
                                />
                                {isEarlyDeparture && (
                                  <span
                                    className="text-[10px] text-amber-700 font-medium shrink-0"
                                    title="Pemain telah pulang duluan"
                                  >
                                    (Pulang)
                                  </span>
                                )}
                              </div>
                              {/* Rincian Biaya per Profile */}
                              <div className="flex items-center gap-1.5 mt-0.5">
                                {player.isAdmin ? (
                                  <span className="text-[10px] text-[#6B46C1] font-mono font-medium">
                                    Bebas Iuran
                                  </span>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => setEditingFeePlayer(player)}
                                      className="text-[11px] text-emerald-700 hover:text-emerald-800 font-mono font-bold flex items-center gap-1 transition cursor-pointer"
                                      title="Klik untuk ubah biaya manual"
                                    >
                                      <span>Rp {fee.toLocaleString("id-ID")}</span>
                                      {isCustom && (
                                        <span className="text-[10px] text-amber-600" title="Biaya disesuaikan manual">
                                          ✏️
                                        </span>
                                      )}
                                    </button>
                                    <span className="text-slate-500 font-normal text-[10px]">
                                      ({cocksUsed} 🏸)
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {/* Status Pembayaran Dropdown (QRIS / Cash / Belum) */}
                            {player.isAdmin ? (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#DCD5EC] text-[#6B46C1] border border-[#C6B8E3] font-mono">
                                Host
                              </span>
                            ) : (
                              <select
                                value={paymentStatuses[player.id] || ""}
                                onChange={(e) =>
                                  handleUpdatePaymentStatus(
                                    player.id,
                                    e.target.value as "QRIS" | "Cash" | ""
                                  )
                                }
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold font-mono border focus:outline-none cursor-pointer transition ${
                                  paymentStatuses[player.id] === "QRIS"
                                    ? "bg-sky-100 text-sky-800 border-sky-300"
                                    : paymentStatuses[player.id] === "Cash"
                                    ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                                    : "bg-white text-slate-600 border-slate-300 hover:border-slate-400"
                                }`}
                                title="Status Pembayaran"
                              >
                                <option value="" className="bg-white text-slate-500 font-normal">
                                  - Belum -
                                </option>
                                <option value="QRIS" className="bg-white text-sky-800 font-bold">
                                  QRIS
                                </option>
                                <option value="Cash" className="bg-white text-emerald-800 font-bold">
                                  Cash
                                </option>
                              </select>
                            )}

                            {/* Live Level Editor Dropdown - Khusus Non-Admin */}
                            {!player.isAdmin && (
                              <select
                                value={player.level ?? 1}
                                onChange={(e) =>
                                  handleUpdatePlayerLevel(
                                    player.id,
                                    Number(e.target.value)
                                  )
                                }
                                className={`px-1 py-0.5 rounded text-[10px] font-bold font-mono border focus:outline-none cursor-pointer transition ${
                                  (player.level ?? 0) >= 4
                                    ? "bg-amber-100 text-amber-800 border-amber-300 hover:bg-amber-200"
                                    : player.level === 3
                                    ? "bg-sky-100 text-sky-800 border-sky-300 hover:bg-sky-200"
                                    : "bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200"
                                }`}
                                title="Ubah level pemain"
                              >
                                <option value={5} className="bg-white text-slate-800 font-bold">L5</option>
                                <option value={4} className="bg-white text-slate-800 font-bold">L4</option>
                                <option value={3} className="bg-white text-slate-800 font-bold">L3</option>
                                <option value={2} className="bg-white text-slate-800 font-bold">L2</option>
                                <option value={1} className="bg-white text-slate-800 font-bold">L1</option>
                              </select>
                            )}

                            {/* Total Main Badge */}
                            <span
                              className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-200 text-slate-700"
                              title={`Bermain ${totalPlayed} kali dari ${projectedMatchCount} match`}
                            >
                              {totalPlayed}m
                            </span>
                          </div>
                        </td>

                        {/* Sel Kolom Match (Sumbu X) */}
                        {projections.map((proj) => {
                          const isCompleted = Boolean(completedMatches[proj.matchIndex]);
                          const courtCode = isEarlyDeparture
                            ? earlyDepartures[player.id]?.playedMatchCourts?.[proj.matchIndex] || null
                            : proj.playerCourts[player.id];

                          if (courtCode) {
                            const cNum = parseInt(courtCode.replace("c", "")) || 1;
                            const theme = getCourtTheme(cNum);
                            return (
                              <td
                                key={proj.matchIndex}
                                onClick={() => setSelectedMatchIdx(proj.matchIndex)}
                                className={`py-2 px-2 text-center border-r border-slate-300/70 cursor-pointer hover:bg-slate-200/50 transition-colors ${
                                  isCompleted ? "bg-emerald-500/10" : ""
                                }`}
                              >
                                <span
                                  className={`inline-block px-2.5 py-1 rounded-md text-xs font-black tracking-wider uppercase border shadow-sm ${theme.badgeClass}`}
                                >
                                  {theme.code}
                                </span>
                              </td>
                            );
                          }

                          return (
                            <td
                              key={proj.matchIndex}
                              onClick={() => setSelectedMatchIdx(proj.matchIndex)}
                              className={`py-2 px-2 text-center border-r border-slate-300/70 cursor-pointer hover:bg-slate-200/50 transition-colors ${
                                isCompleted ? "bg-emerald-500/10" : ""
                              }`}
                            >
                              <span className="text-slate-400 select-none font-bold text-xs">
                                -
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
        ) : (
          <section className="bg-[#E7EEF4] border border-white/80 rounded-2xl p-5 space-y-4 shadow-sm animate-in fade-in duration-200 text-slate-800">
            <div className="flex items-center justify-between border-b border-slate-300/70 pb-3">
              <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                <span>👥 Kelola Pemain ({players.length} Terdaftar)</span>
              </h2>
            </div>

            {/* Form Tambah Pemain Baru */}
            <form
              onSubmit={handleAddPlayer}
              className="bg-[#DFE7EF]/80 border border-slate-300/70 rounded-xl p-4 flex flex-wrap items-end gap-3"
            >
              <div className="flex-1 min-w-[200px]">
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Nama Pemain
                </label>
                <input
                  type="text"
                  placeholder="Contoh: Taufik Hidayat"
                  value={newPlayerName}
                  onChange={(e) => setNewPlayerName(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-emerald-500 shadow-inner"
                />
              </div>

              <div className="w-28">
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Level (1 - 5)
                </label>
                <select
                  value={newPlayerLevel}
                  onChange={(e) => setNewPlayerLevel(Number(e.target.value))}
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 cursor-pointer"
                >
                  <option value={5}>Lvl 5 (Mahir)</option>
                  <option value={4}>Lvl 4 (Atas)</option>
                  <option value={3}>Lvl 3 (Menengah)</option>
                  <option value={2}>Lvl 2 (Dasar)</option>
                  <option value={1}>Lvl 1 (Pemula)</option>
                </select>
              </div>

              <div className="flex items-center gap-2 pb-2">
                <input
                  type="checkbox"
                  id="new-present"
                  checked={newPlayerIsPresent}
                  onChange={(e) => setNewPlayerIsPresent(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 accent-emerald-600 cursor-pointer"
                />
                <label
                  htmlFor="new-present"
                  className="text-xs font-medium text-slate-700 cursor-pointer"
                >
                  Langsung Hadir
                </label>
              </div>

              <button
                type="submit"
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition shadow-sm cursor-pointer"
              >
                + Tambah Pemain
              </button>
            </form>

            {/* Bagian Pasangan Tetap */}
            <div className="bg-[#DFE7EF]/80 border border-slate-300/70 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <span>🔗</span>
                    <span>Pasangan Tetap</span>
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    2 pemain yang selalu satu tim di lapangan yang sama. Keduanya main bersama atau menunggu bersama.
                  </p>
                </div>
                {fixedPairs.length > 0 && (
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold border border-emerald-300">
                    {fixedPairs.length} Pasang
                  </span>
                )}
              </div>

              {/* Form Tambah Pasangan */}
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={pairPlayer1Id}
                  onChange={(e) => setPairPlayer1Id(e.target.value)}
                  className="bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 cursor-pointer min-w-[150px]"
                >
                  <option value="">Pilih Pemain 1...</option>
                  {players.map((p) => {
                    const isPaired = pairedPlayerIdSet.has(p.id);
                    const lvlLabel = p.isAdmin ? "👑 Host" : `Lvl ${p.level ?? "-"}`;
                    return (
                      <option key={p.id} value={p.id} disabled={isPaired}>
                        {p.isAdmin ? "👑 " : ""}{p.name} {isPaired ? "(Sudah Berpasangan)" : `(${lvlLabel})`}
                      </option>
                    );
                  })}
                </select>

                <span className="text-xs font-bold text-slate-400">&amp;</span>

                <select
                  value={pairPlayer2Id}
                  onChange={(e) => setPairPlayer2Id(e.target.value)}
                  className="bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 cursor-pointer min-w-[150px]"
                >
                  <option value="">Pilih Pemain 2...</option>
                  {players.map((p) => {
                    const isPaired = pairedPlayerIdSet.has(p.id);
                    const lvlLabel = p.isAdmin ? "👑 Host" : `Lvl ${p.level ?? "-"}`;
                    return (
                      <option key={p.id} value={p.id} disabled={isPaired}>
                        {p.isAdmin ? "👑 " : ""}{p.name} {isPaired ? "(Sudah Berpasangan)" : `(${lvlLabel})`}
                      </option>
                    );
                  })}
                </select>

                <button
                  type="button"
                  onClick={handleAddFixedPair}
                  disabled={!pairPlayer1Id || !pairPlayer2Id || pairPlayer1Id === pairPlayer2Id}
                  className="px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold transition shadow-sm cursor-pointer inline-flex items-center gap-1"
                >
                  <span>🔗</span>
                  <span>Pasangkan</span>
                </button>
              </div>

              {/* Preview Peringatan Pasangan Tetap (gaya Booking) */}
              {pairPreviewAudit && (
                <div className="bg-white/90 border border-slate-200 rounded-xl p-2.5 space-y-1.5 text-[11px]">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-slate-600">Simulasi Dampak Jadwal:</span>
                    {pairPreviewAudit.redCount === 0 && pairPreviewAudit.yellowCount === 0 ? (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold border border-emerald-200">
                        ✓ 0 Peringatan (Ideal)
                      </span>
                    ) : (
                      <div className="flex items-center gap-1">
                        {pairPreviewAudit.redCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-bold border border-red-200">
                            🔴 {pairPreviewAudit.redCount}
                          </span>
                        )}
                        {pairPreviewAudit.yellowCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-bold border border-amber-200">
                            🟡 {pairPreviewAudit.yellowCount}
                          </span>
                        )}
                      </div>
                    )}
                    {Object.keys(completedMatches).length > 0 && (
                      <span className="text-[10px] text-slate-400">
                        (Match selesai tetap terkunci)
                      </span>
                    )}
                  </div>
                  {pairPreviewAudit.warnings.length > 0 && (
                    <div className="space-y-1 max-h-28 overflow-y-auto pr-1">
                      {pairPreviewAudit.warnings.map((w, idx) => (
                        <div
                          key={idx}
                          className={`text-[11px] px-2 py-1 rounded-lg border flex items-start gap-1.5 ${
                            w.severity === "red"
                              ? "bg-red-50 border-red-200 text-red-800"
                              : "bg-amber-50 border-amber-200 text-amber-800"
                          }`}
                        >
                          <span className="shrink-0">{w.severity === "red" ? "🔴" : "🟡"}</span>
                          <span><strong>M{w.matchIndex}:</strong> {w.message}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Daftar Pasangan Terdaftar */}
              {fixedPairs.length === 0 ? (
                <p className="text-[11px] text-slate-400 italic">Belum ada pasangan tetap yang didaftarkan.</p>
              ) : (
                <div className="flex flex-wrap gap-2 pt-1">
                  {fixedPairs.map((fp) => {
                    const p1 = playerMap.get(fp.player1Id);
                    const p2 = playerMap.get(fp.player2Id);
                    return (
                      <div
                        key={fp.id}
                        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-slate-300 shadow-sm text-xs font-semibold text-slate-800"
                      >
                        <span className="text-teal-600 font-bold">🔗</span>
                        <span>
                          {p1?.name ?? fp.player1Id} &amp; {p2?.name ?? fp.player2Id}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDeleteFixedPair(fp.id)}
                          className="text-slate-400 hover:text-rose-600 ml-1 transition p-0.5 rounded cursor-pointer font-bold"
                          title="Hapus Pasangan"
                        >
                          ✕
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Bagian Squad Tetap */}
            <div className="bg-[#DFE7EF]/80 border border-slate-300/70 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <span>🛡️</span>
                    <span>Squad Tetap (4 Pemain)</span>
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    4 pemain yang selalu bermain bersama di lapangan yang sama. Posisi pasangan diacak/dirotasi tiap main, kecuali jika ada Pasangan Tetap.
                  </p>
                </div>
                {fixedSquads.length > 0 && (
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 font-bold border border-indigo-300">
                    {fixedSquads.length} Squad
                  </span>
                )}
              </div>

              {/* Form Tambah Squad */}
              <div className="flex flex-wrap items-center gap-2">
                {[0, 1, 2, 3].map((slotIdx) => (
                  <select
                    key={slotIdx}
                    value={squadPlayerIds[slotIdx]}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSquadPlayerIds((prev) => {
                        const next = [...prev] as [string, string, string, string];
                        next[slotIdx] = val;
                        return next;
                      });
                    }}
                    className="bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:border-indigo-500 cursor-pointer min-w-[140px]"
                  >
                    <option value="">Pilih Pemain {slotIdx + 1}...</option>
                    {players.map((p) => {
                      const inOtherSquad = squadPlayerIdSet.has(p.id);
                      const chosenElsewhere = squadPlayerIds.some(
                        (id, idx) => idx !== slotIdx && id === p.id
                      );
                      const lvlLabel = p.isAdmin ? "👑 Host" : `Lvl ${p.level ?? "-"}`;
                      return (
                        <option
                          key={p.id}
                          value={p.id}
                          disabled={inOtherSquad || chosenElsewhere}
                        >
                          {p.isAdmin ? "👑 " : ""}{p.name}{" "}
                          {inOtherSquad
                            ? "(Sudah di Squad)"
                            : pairedPlayerIdSet.has(p.id)
                            ? `(🔗 ${lvlLabel})`
                            : `(${lvlLabel})`}
                        </option>
                      );
                    })}
                  </select>
                ))}

                <button
                  type="button"
                  onClick={handleAddFixedSquad}
                  disabled={
                    squadPlayerIds.some((id) => !id) ||
                    new Set(squadPlayerIds).size < 4
                  }
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold transition shadow-sm cursor-pointer inline-flex items-center gap-1"
                >
                  <span>🛡️</span>
                  <span>Buat Squad</span>
                </button>
              </div>

              {/* Preview Peringatan Squad Tetap (gaya Booking) */}
              {squadPreviewAudit && (
                <div className="bg-white/90 border border-slate-200 rounded-xl p-2.5 space-y-1.5 text-[11px]">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-slate-600">Simulasi Dampak Jadwal:</span>
                    {squadPreviewAudit.redCount === 0 && squadPreviewAudit.yellowCount === 0 ? (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold border border-emerald-200">
                        ✓ 0 Peringatan (Ideal)
                      </span>
                    ) : (
                      <div className="flex items-center gap-1">
                        {squadPreviewAudit.redCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-bold border border-red-200">
                            🔴 {squadPreviewAudit.redCount}
                          </span>
                        )}
                        {squadPreviewAudit.yellowCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-bold border border-amber-200">
                            🟡 {squadPreviewAudit.yellowCount}
                          </span>
                        )}
                      </div>
                    )}
                    {Object.keys(completedMatches).length > 0 && (
                      <span className="text-[10px] text-slate-400">
                        (Match selesai tetap terkunci)
                      </span>
                    )}
                  </div>
                  {squadPreviewAudit.warnings.length > 0 && (
                    <div className="space-y-1 max-h-28 overflow-y-auto pr-1">
                      {squadPreviewAudit.warnings.map((w, idx) => (
                        <div
                          key={idx}
                          className={`text-[11px] px-2 py-1 rounded-lg border flex items-start gap-1.5 ${
                            w.severity === "red"
                              ? "bg-red-50 border-red-200 text-red-800"
                              : "bg-amber-50 border-amber-200 text-amber-800"
                          }`}
                        >
                          <span className="shrink-0">{w.severity === "red" ? "🔴" : "🟡"}</span>
                          <span><strong>M{w.matchIndex}:</strong> {w.message}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Daftar Squad Terdaftar */}
              {fixedSquads.length === 0 ? (
                <p className="text-[11px] text-slate-400 italic">
                  Belum ada squad tetap yang didaftarkan.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2 pt-1">
                  {fixedSquads.map((fs) => (
                    <div
                      key={fs.id}
                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-slate-300 shadow-sm text-xs font-semibold text-slate-800"
                    >
                      <span className="text-indigo-600 font-bold">🛡️</span>
                      <span>
                        {fs.playerIds
                          .map((id) => {
                            const p = playerMap.get(id);
                            const name = p?.name ?? id;
                            return pairedPlayerIdSet.has(id) ? `🔗${name}` : name;
                          })
                          .join(" • ")}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteFixedSquad(fs.id)}
                        className="text-slate-400 hover:text-rose-600 ml-1 transition p-0.5 rounded cursor-pointer font-bold"
                        title="Hapus Squad"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Tabel Daftar Pemain Terdaftar */}
            <div className="overflow-x-auto rounded-xl border border-slate-300/70">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#DFE7EF] text-slate-600 uppercase tracking-wider font-semibold border-b border-slate-300/70">
                  <tr>
                    <th className="py-2.5 px-4 w-16 text-center">Hadir</th>
                    <th className="py-2.5 px-4 w-20 text-center">Urutan</th>
                    <th className="py-2.5 px-4 min-w-[200px]">Nama Pemain (Live Edit)</th>
                    <th className="py-2.5 px-4 w-32 text-center">Level</th>
                    <th className="py-2.5 px-4 w-24 text-center">Main</th>
                    <th className="py-2.5 px-4 w-36 text-right">Bayar</th>
                    <th className="py-2.5 px-4 w-24 text-right">
                      <button
                        type="button"
                        onClick={handleDeleteAllPlayers}
                        disabled={players.filter((p) => !p.isAdmin).length === 0}
                        className="px-2.5 py-1 bg-rose-600 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg text-xs font-bold transition shadow-sm cursor-pointer normal-case inline-flex items-center gap-1"
                        title="Hapus semua pemain kecuali Host/Admin"
                      >
                        <span>🗑️</span>
                        <span>Hapus</span>
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 bg-white/80">
                  {sortedPlayers.map((player) => {
                    const pStats = playerStatsMap.get(player.id);
                    const isEarlyDeparture = !player.isPresent && Boolean(earlyDepartures[player.id]);

                    return (
                      <tr
                        key={player.id}
                        className={`hover:bg-slate-100/60 transition ${
                          player.isAdmin
                            ? "bg-[#E6E4F2]/50 border-l-2 border-purple-500"
                            : player.isPresent
                            ? "bg-emerald-50/40"
                            : isEarlyDeparture
                            ? "bg-amber-50/20 border-l-2 border-amber-400"
                            : "opacity-60"
                        }`}
                      >
                        <td className="py-2 px-4 text-center">
                          <input
                            type="checkbox"
                            checked={player.isPresent}
                            onChange={() => handleTogglePresent(player.id)}
                            className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 accent-emerald-600 cursor-pointer"
                          />
                        </td>
                        <td className="py-2 px-4 text-center font-mono">
                          {player.isPresent ? (
                            <span
                              className={`px-2 py-0.5 rounded-full font-bold ${
                                player.isAdmin
                                  ? "bg-[#DCD5EC] text-[#6B46C1] border border-[#C6B8E3]"
                                  : "bg-slate-200 text-slate-700"
                              }`}
                            >
                              #{player.arrivalOrder}
                            </span>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                        <td className="py-2 px-4 font-semibold text-slate-800">
                          <div className="flex items-center gap-1.5">
                            {player.isAdmin && (
                              <span className="px-1.5 py-0.2 rounded bg-[#DCD5EC] text-[#6B46C1] border border-[#C6B8E3] text-[10px] font-black shrink-0">
                                👑 ADMIN
                              </span>
                            )}
                            <div className="relative flex-1 min-w-[150px]">
                              <input
                                type="text"
                                value={player.name}
                                onChange={(e) =>
                                  handleUpdatePlayerName(player.id, e.target.value)
                                }
                                className="w-full bg-slate-50 hover:bg-white focus:bg-white border border-slate-300 hover:border-slate-400 focus:border-emerald-500 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-800 focus:outline-none transition shadow-inner"
                                placeholder="Nama pemain..."
                                title="Klik untuk mengedit nama pemain langsung"
                              />
                            </div>
                            {isEarlyDeparture && (
                              <span className="text-[10px] text-amber-700 font-medium shrink-0">
                                (Pulang)
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-4 text-center">
                          {player.isAdmin ? (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-[#DCD5EC] text-[#6B46C1] border border-[#C6B8E3] font-mono">
                              👑 Host
                            </span>
                          ) : (
                            <select
                              value={player.level ?? 1}
                              onChange={(e) =>
                                handleUpdatePlayerLevel(
                                  player.id,
                                  Number(e.target.value)
                                )
                              }
                              className="bg-white border border-slate-300 hover:border-emerald-500 rounded-lg px-2 py-1 text-xs font-bold text-slate-800 focus:outline-none cursor-pointer transition"
                              title="Ubah level pemain (otomatis menghitung ulang match berikutnya secara real-time)"
                            >
                              <option value={5}>Level 5 (Mahir)</option>
                              <option value={4}>Level 4 (Atas)</option>
                              <option value={3}>Level 3 (Menengah)</option>
                              <option value={2}>Level 2 (Dasar)</option>
                              <option value={1}>Level 1 (Pemula)</option>
                            </select>
                          )}
                        </td>
                        <td className="py-2 px-4 text-center font-mono text-slate-600">
                          {player.isPresent ? (
                            <span
                              className="font-bold text-slate-700"
                              title={`Bermain ${pStats?.matchesPlayed || 0} match (${pStats?.shuttlecockCount || 0} kok)`}
                            >
                              {pStats?.matchesPlayed || 0}m
                            </span>
                          ) : isEarlyDeparture ? (
                            <span
                              className="font-bold text-slate-700"
                              title={`Bermain ${pStats?.matchesPlayed || 0} match (${pStats?.shuttlecockCount || 0} kok)`}
                            >
                              {pStats?.matchesPlayed || 0}m
                            </span>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                        <td className="py-2 px-4 text-right font-mono font-bold">
                          {player.isAdmin ? (
                            <div className="flex flex-col items-end">
                              <span className="text-purple-700 text-xs font-black">
                                {pStats?.isCustom
                                  ? `Rp ${pStats?.fee.toLocaleString("id-ID")}`
                                  : "GRATIS (Host)"}
                              </span>
                              <span className="text-[10px] text-slate-500 font-normal">
                                Bebas Iuran
                              </span>
                            </div>
                          ) : player.isPresent ? (
                            <div className="flex flex-col items-end">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingFeePlayer(player)}
                                  className="text-emerald-700 hover:text-emerald-800 text-xs flex items-center gap-1 transition cursor-pointer"
                                  title="Klik untuk ubah biaya manual"
                                >
                                  <span>Rp {pStats?.fee.toLocaleString("id-ID")}</span>
                                  {pStats?.isCustom && (
                                    <span className="text-[10px] text-amber-600" title="Biaya disesuaikan manual">
                                      ✏️
                                    </span>
                                  )}
                                </button>
                              </div>
                              <span className="text-[10px] text-slate-500 font-normal">
                                {pStats?.isCustom
                                  ? `Auto: Rp ${pStats?.autoFee.toLocaleString("id-ID")}`
                                  : `11k + 3k×${pStats?.shuttlecockCount}`}
                              </span>
                            </div>
                          ) : isEarlyDeparture ? (
                            <div className="flex flex-col items-end opacity-70">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingFeePlayer(player)}
                                  className="text-emerald-700 hover:text-emerald-800 text-xs flex items-center gap-1 transition cursor-pointer"
                                  title="Klik untuk ubah biaya manual"
                                >
                                  <span>Rp {(pStats?.fee || 0).toLocaleString("id-ID")}</span>
                                  {pStats?.isCustom && (
                                    <span className="text-[10px] text-amber-600" title="Biaya disesuaikan manual">
                                      ✏️
                                    </span>
                                  )}
                                </button>
                              </div>
                              <span className="text-[10px] text-slate-500 font-normal">
                                {pStats?.isCustom
                                  ? `Auto: Rp ${pStats?.autoFee.toLocaleString("id-ID")}`
                                  : `11k + 3k×${pStats?.shuttlecockCount}`}
                              </span>
                            </div>
                          ) : (
                            <span className="text-slate-400 text-xs font-normal">
                              - (Tidak Hadir)
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-4 text-right">
                          {player.isAdmin ? (
                            <span className="text-slate-400 text-xs select-none" title="Admin tidak dapat dihapus">
                              🔒
                            </span>
                          ) : (
                            <button
                              onClick={() => handleDeletePlayer(player.id)}
                              className="text-slate-400 hover:text-rose-600 transition text-xs p-1"
                              title="Hapus Pemain"
                            >
                              🗑️
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>

      {/* =====================================================================
          MODAL DETAIL MATCH & MANUAL OVERRIDE
      ====================================================================== */}
      <MatchDetailModal
        isOpen={selectedMatchIdx !== null}
        onClose={() => setSelectedMatchIdx(null)}
        matchIndex={selectedMatchIdx || 1}
        projection={selectedProjection}
        activePlayers={presentPlayers}
        allPlayers={players}
        courtCount={courtCount}
        onSaveOverride={handleSaveOverride}
        onResetOverride={handleResetSingleOverride}
        courtShuttlecocks={
          selectedMatchIdx !== null
            ? matchCourtShuttlecocks[selectedMatchIdx] || {}
            : {}
        }
        onUpdateCourtShuttlecock={handleUpdateCourtShuttlecock}
        isCompleted={Boolean(selectedMatchIdx && completedMatches[selectedMatchIdx])}
        onToggleCompleted={handleToggleMatchCompleted}
      />

      {/* =====================================================================
          MODAL EDIT SINGLE COURT (EDIT FORMASI SATU LAPANGAN)
      ====================================================================== */}
      {editingCourtMatch && (
        <EditSingleCourtModal
          isOpen={editingCourtMatch !== null}
          onClose={() => setEditingCourtMatch(null)}
          matchIndex={editingCourtMatch.matchIdx}
          courtNum={editingCourtMatch.courtNum}
          courtCount={courtCount}
          projection={
            projections.find((p) => p.matchIndex === editingCourtMatch.matchIdx) || null
          }
          activePlayers={presentPlayers}
          playerMap={playerMap}
          isMatchCompleted={Boolean(
            completedMatches[editingCourtMatch.matchIdx]
          )}
          isCourtOverridden={Boolean(
            overrides[editingCourtMatch.matchIdx]?.overriddenCourts?.[editingCourtMatch.courtNum]
          )}
          onSave={handleSaveCourtOverride}
          onReset={handleResetCourtOverride}
        />
      )}

      {/* =====================================================================
          MODAL PENUNJUKAN WASIT & CATAT TIM KALAH
      ====================================================================== */}
      {refereeModalMatch && (
        <MatchRefereeModal
          isOpen={refereeModalMatch !== null}
          onClose={() => setRefereeModalMatch(null)}
          matchIndex={refereeModalMatch.matchIdx}
          courtNum={refereeModalMatch.courtNum}
          courtMatch={
            (() => {
              const proj = projections.find(
                (p) => p.matchIndex === refereeModalMatch.matchIdx
              );
              if (!proj) return null;
              return getCourtMatch(proj, refereeModalMatch.courtNum);
            })()
          }
          playerMap={playerMap}
          allPlayers={players}
          currentResult={
            courtResults[`${refereeModalMatch.matchIdx}_c${refereeModalMatch.courtNum}`] || null
          }
          refereeStats={refereeStats}
          onSaveResult={handleSaveCourtResult}
          onResetResult={handleResetCourtResult}
        />
      )}

      {/* =====================================================================
          MODAL EDIT BIAYA PEMAIN MANUAL / DISKON
      ====================================================================== */}
      <EditFeeModal
        isOpen={editingFeePlayer !== null}
        onClose={() => setEditingFeePlayer(null)}
        player={editingFeePlayer}
        autoFee={
          editingFeePlayer ? playerStatsMap.get(editingFeePlayer.id)?.autoFee || 0 : 0
        }
        currentFee={
          editingFeePlayer ? playerStatsMap.get(editingFeePlayer.id)?.fee || 0 : 0
        }
        isCustom={
          editingFeePlayer
            ? customFees[editingFeePlayer.id] !== undefined
            : false
        }
        shuttlecockCount={
          editingFeePlayer
            ? playerStatsMap.get(editingFeePlayer.id)?.shuttlecockCount || 0
            : 0
        }
        onSaveCustomFee={handleSaveCustomFee}
        onResetCustomFee={handleResetCustomFee}
      />

      {/* =====================================================================
          MODAL LAPORAN KEUANGAN, PENGELUARAN & KEUNTUNGAN BERSIH
      ====================================================================== */}
      <FinanceModal
        isOpen={isFinanceModalOpen}
        onClose={() => setIsFinanceModalOpen(false)}
        totalKas={totalKas}
        totalPemasukanTerbayar={totalPemasukanTerbayar}
        courtPrice={courtPrice}
        setCourtPrice={setCourtPrice}
        courtCount={courtCount}
        shuttlecockPrice={shuttlecockPrice}
        setShuttlecockPrice={setShuttlecockPrice}
        totalSessionShuttlecocks={totalSessionShuttlecocks}
        presentPlayers={presentPlayers}
        earlyDepartedPlayers={earlyDepartedPlayers}
        paymentStatuses={paymentStatuses}
        playerStatsMap={playerStatsMap}
        onUpdatePaymentStatus={handleUpdatePaymentStatus}
        qrisPaidCount={stats.qrisPaidCount}
        cashPaidCount={stats.cashPaidCount}
        totalPaidCount={stats.totalPaidCount}
        regularPresent={stats.regularPresent}
      />

      {/* =====================================================================
          MODAL BOOKING PERTANDINGAN
      ====================================================================== */}
      <BookingModal
        isOpen={isBookingModalOpen}
        onClose={() => setIsBookingModalOpen(false)}
        players={players}
        courtCount={courtCount}
        projectedMatchCount={projectedMatchCount}
        overrides={overrides}
        completedMatches={completedMatches}
        fixedCourts={fixedCourts}
        bookings={bookings}
        fixedPairs={fixedPairs}
        fixedSquads={fixedSquads}
        onSaveBooking={handleSaveBooking}
        onDeleteBooking={handleDeleteBooking}
        onReSearchBooking={handleReSearchBooking}
      />

      {/* =====================================================================
          MODAL KONFIRMASI HAPUS MATCH LAPANGAN TUNGGAL (REQUIREMENT 2)
      ====================================================================== */}
      {courtToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="relative w-full max-w-md bg-[#F4F7FA] border border-white/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200/80 bg-[#E7EEF4]/60 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="text-2xl">🗑️</span>
                <div>
                  <h3 className="text-base font-bold text-slate-800">
                    Hapus Match Lapangan {courtToDelete.courtNum}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Match {courtToDelete.matchIdx} · Lapangan akan dikosongkan
                  </p>
                </div>
              </div>
              <button
                onClick={() => setCourtToDelete(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 transition cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="bg-amber-50/80 border border-amber-200/80 rounded-xl p-3.5 text-xs text-amber-900 space-y-1.5 shadow-xs">
                <div className="font-bold flex items-center gap-1.5">
                  <span>⚠️</span>
                  <span>Konfirmasi Pengosongan Lapangan</span>
                </div>
                <p className="text-slate-600">
                  Pertandingan di <strong>Lapangan {courtToDelete.courtNum}</strong> pada <strong>Match {courtToDelete.matchIdx}</strong> akan dihapus dan tertulis <em>&quot;- Lapangan Kosong -&quot;</em>.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1">
                  Sesuaikan pertandingan selanjutnya?
                </label>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Pilih <strong>&quot;Ya, Sesuaikan&quot;</strong> jika ingin pemain-pemain yang batal main di lapangan ini otomatis dihitung ulang untuk mendapat prioritas bermain di pertandingan berikutnya.
                </p>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Pilih <strong>&quot;Tidak, Hanya Hapus Ini&quot;</strong> jika ingin susunan pertandingan berikutnya tetap sama seperti saat ini tanpa ada perubahan apapun.
                </p>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200/80 bg-[#E7EEF4]/60 flex flex-col sm:flex-row items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCourtToDelete(null)}
                className="w-full sm:w-auto px-3.5 py-1.5 rounded-xl text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() =>
                  handleDeleteCourtMatch(
                    courtToDelete.matchIdx,
                    courtToDelete.courtNum,
                    false
                  )
                }
                className="w-full sm:w-auto px-3.5 py-1.5 rounded-xl text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition cursor-pointer"
              >
                Tidak, Hanya Hapus Ini
              </button>
              <button
                type="button"
                onClick={() =>
                  handleDeleteCourtMatch(
                    courtToDelete.matchIdx,
                    courtToDelete.courtNum,
                    true
                  )
                }
                className="w-full sm:w-auto px-4 py-1.5 rounded-xl text-xs font-bold bg-[#357564] hover:bg-[#285B4E] text-white shadow-sm transition cursor-pointer"
              >
                Ya, Sesuaikan Selanjutnya
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Asisten AI Sidebar */}
      <AIAssistant
        isOpen={isAIAssistantOpen}
        onClose={() => setIsAIAssistantOpen(false)}
        context={{
          players,
          courtCount,
          projectedMatchCount,
          overrides,
          warnings,
          fixedPairs,
          fixedSquads,
        }}
        onApplyRecommendation={handleApplyAIRecommendation}
      />

    </div>
  );
}
