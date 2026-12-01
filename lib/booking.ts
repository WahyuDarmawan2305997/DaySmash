import type {
  Booking,
  BookingSlotResult,
  Player,
  FixedPair,
  FixedSquad,
  MatchOverride,
  CompletedMatchInfo,
} from "./types";
import { generateMatchProjections } from "./rotation";
import { analyzeProjections } from "./warnings";

// Pencarian slot terbaik untuk booking pertandingan.

export function findBestBookingSlots(
  booking: Booking,
  context: {
    players: Player[];
    projectedMatchCount: number;
    overrides: Record<number, MatchOverride>;
    courtCount: number;
    completedMatches: Record<number, CompletedMatchInfo>;
    fixedCourts: Record<string, { teamA: [string, string]; teamB: [string, string] }>;
    fixedPairs?: FixedPair[];
    fixedSquads?: FixedSquad[];
  }
): BookingSlotResult[] {
  const { players, projectedMatchCount, overrides, courtCount, completedMatches, fixedCourts, fixedPairs = [], fixedSquads = [] } = context;
  const [p0, p1, p2, p3] = booking.playerIds;
  const candidatePairings: [[string, string], [string, string]][] = [
    [[p0, p1], [p2, p3]],
    [[p0, p2], [p1, p3]],
    [[p0, p3], [p1, p2]],
  ];

  const minM = Math.max(1, booking.fromMatch);
  const maxM = Math.min(projectedMatchCount, booking.toMatch);
  const slotCandidates: BookingSlotResult[] = [];
  let evalCount = 0;
  const MAX_EVALS = 300;

  for (let m = minM; m <= maxM; m++) {
    if (completedMatches[m]) continue;
    const ovM = overrides[m];

    for (let c = 1; c <= courtCount; c++) {
      if (ovM?.emptyCourts?.[c] || ovM?.courts?.[c] === null) continue;
      if (ovM?.courts?.[c]) continue;
      if (fixedCourts[`${m}_c${c}`]) continue;

      // Cek apakah ada pemain booking yang sudah berada di override/fixed lapangan lain pada match m
      let playerConflict = false;
      for (let otherC = 1; otherC <= courtCount; otherC++) {
        if (otherC === c) continue;
        const otherOv = ovM?.courts?.[otherC];
        if (otherOv && otherOv.teamA && otherOv.teamB) {
          const busy = [...otherOv.teamA, ...otherOv.teamB];
          if (booking.playerIds.some((pid) => busy.includes(pid))) {
            playerConflict = true;
            break;
          }
        }
        const otherFixed = fixedCourts[`${m}_c${otherC}`];
        if (otherFixed && otherFixed.teamA && otherFixed.teamB) {
          const busy = [...otherFixed.teamA, ...otherFixed.teamB];
          if (booking.playerIds.some((pid) => busy.includes(pid))) {
            playerConflict = true;
            break;
          }
        }
      }
      if (playerConflict) continue;

      let bestSlotForCourt: BookingSlotResult | null = null;

      for (const [teamA, teamB] of candidatePairings) {
        if (evalCount >= MAX_EVALS) break;
        evalCount++;

        const tempFixed = {
          ...fixedCourts,
          [`${m}_c${c}`]: { teamA, teamB },
        };

        const tempProjections = generateMatchProjections(
          players,
          projectedMatchCount,
          overrides,
          courtCount,
          completedMatches,
          tempFixed,
          fixedPairs,
          fixedSquads
        );

        const tempWarnings = analyzeProjections(tempProjections, players, fixedPairs);
        let redCount = 0;
        let yellowCount = 0;
        for (const w of tempWarnings) {
          if (w.severity === "red") redCount++;
          else yellowCount++;
        }
        const score = 1000 * redCount + 10 * yellowCount;

        const candidateResult: BookingSlotResult = {
          matchIndex: m,
          courtNumber: c,
          teamA,
          teamB,
          redCount,
          yellowCount,
          score,
          warnings: tempWarnings,
        };

        if (
          !bestSlotForCourt ||
          candidateResult.score < bestSlotForCourt.score ||
          (candidateResult.score === bestSlotForCourt.score &&
            (candidateResult.redCount < bestSlotForCourt.redCount ||
              (candidateResult.redCount === bestSlotForCourt.redCount &&
                candidateResult.yellowCount < bestSlotForCourt.yellowCount)))
        ) {
          bestSlotForCourt = candidateResult;
        }
      }

      if (bestSlotForCourt) {
        slotCandidates.push(bestSlotForCourt);
      }
      if (evalCount >= MAX_EVALS) break;
    }
    if (evalCount >= MAX_EVALS) break;
  }

  slotCandidates.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    if (a.redCount !== b.redCount) return a.redCount - b.redCount;
    if (a.yellowCount !== b.yellowCount) return a.yellowCount - b.yellowCount;
    if (a.matchIndex !== b.matchIndex) return a.matchIndex - b.matchIndex;
    return a.courtNumber - b.courtNumber;
  });

  return slotCandidates.slice(0, 3);
}
