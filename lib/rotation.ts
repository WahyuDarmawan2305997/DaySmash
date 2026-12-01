import type {
  Player,
  FixedPair,
  FixedSquad,
  MatchProjection,
  MatchOverride,
  CompletedMatchInfo,
  CourtMatch,
} from "./types";
import {
  PARTNER_GAP_FREE_LIMIT,
  PARTNER_GAP_PENALTY_PER_LEVEL,
} from "./constants";

// Algoritma rotasi & seleksi pemain DaySmash.

function calculateMatchCourtPenalty(
  teamA: [Player, Player],
  teamB: [Player, Player],
  currentMatchIndex: number,
  partnerHistory: Map<string, Map<string, number[]>>,
  opponentHistory: Map<string, Map<string, number[]>>,
  fixedPairMap?: Map<string, string>
): number {
  let penalty = 0;

  // Aturan 1: Tidak ada pasangan yang sama
  // Pasangan yang sama di match berurutan dicegah ketat (penalti 7000)
  // Catatan: Pasangan tetap dibebaskan dari penalti rotasi partner
  const checkPartner = (p1: Player, p2: Player) => {
    if (fixedPairMap && fixedPairMap.get(p1.id) === p2.id) {
      return;
    }
    const list = partnerHistory.get(p1.id)?.get(p2.id) || [];
    const count = list.length;
    if (count > 0) {
      const lastMatch = list[list.length - 1];
      if (lastMatch === currentMatchIndex - 1) {
        penalty += 7000;
      } else if (lastMatch === currentMatchIndex - 2) {
        penalty += 1200;
      }
      penalty += count * 400;
    }
  };

  // Repetisi lawan diberi bobot lebih ringan agar rotasi partner/musuh tidak mengorbankan kesetaraan level
  const checkOpponent = (p1: Player, p2: Player) => {
    const list = opponentHistory.get(p1.id)?.get(p2.id) || [];
    const count = list.length;
    if (count > 0) {
      const lastMatch = list[list.length - 1];
      if (lastMatch === currentMatchIndex - 1) {
        penalty += 120;
      } else if (lastMatch === currentMatchIndex - 2) {
        penalty += 40;
      }
      penalty += count * 30;
    }
  };

  checkPartner(teamA[0], teamA[1]);
  checkPartner(teamB[0], teamB[1]);

  checkOpponent(teamA[0], teamB[0]);
  checkOpponent(teamA[0], teamB[1]);
  checkOpponent(teamA[1], teamB[0]);
  checkOpponent(teamA[1], teamB[1]);

  // Aturan 2: Di lapangan tersebut tidak lebih dari 3 orang yang sama dari match sebelumnya
  // Jika keempat pemain di lapangan ini semuanya bermain bersama di match m-1, berikan penalti tinggi
  if (currentMatchIndex > 1) {
    const allFour = [teamA[0], teamA[1], teamB[0], teamB[1]];
    let sameCourtPairsCount = 0;
    for (let i = 0; i < 4; i++) {
      for (let j = i + 1; j < 4; j++) {
        const p1 = allFour[i].id;
        const p2 = allFour[j].id;
        const partList = partnerHistory.get(p1)?.get(p2) || [];
        const oppList = opponentHistory.get(p1)?.get(p2) || [];
        if (
          partList.includes(currentMatchIndex - 1) ||
          oppList.includes(currentMatchIndex - 1)
        ) {
          sameCourtPairsCount++;
        }
      }
    }
    // Jika keempatnya bersama di lapangan pada match sebelumnya, ada 6 pasangan antar pemain
    if (sameCourtPairsCount >= 6) {
      penalty += 5000;
    }
  }

  const levelTeamA = (teamA[0].level ?? 0) + (teamA[1].level ?? 0);
  const levelTeamB = (teamB[0].level ?? 0) + (teamB[1].level ?? 0);
  const hasAdmin = teamA.some((p) => p.isAdmin) || teamB.some((p) => p.isAdmin);
  const levelGap = hasAdmin ? 0 : Math.abs(levelTeamA - levelTeamB);

  // Aturan 3: Prioritas Leveling ("Semakin seimbang semakin baik")
  // Selagi tidak lebih dari 3 orang yang sama dan tidak ada pasangan yang sama:
  // - levelGap === 0: Prioritas sempurna (penalty 0)
  // - levelGap === 1: penalty 800 (mengunggulkan rotasi partner/lawan dengan level seimbang)
  // - levelGap === 2: penalty 2000
  // - levelGap > 2: Batas keras selisih maksimal 2 (penalti masif 25.000+)
  if (levelGap === 0) {
    penalty += 0;
  } else if (levelGap === 1) {
    penalty += 800;
  } else if (levelGap === 2) {
    penalty += 2000;
  } else {
    penalty += 25000 + (levelGap - 2) * 10000;
  }

  // Aturan 4: Penalti selisih level antar rekan satu tim (partner)
  // Lewati tim yang berisi Admin / level null / pasangan tetap
  const teams: [Player, Player][] = [teamA, teamB];
  for (const team of teams) {
    if (fixedPairMap && fixedPairMap.get(team[0].id) === team[1].id) continue;
    const l1 = team[0].level;
    const l2 = team[1].level;
    if (l1 != null && l2 != null) {
      const gap = Math.abs(l1 - l2);
      if (gap > PARTNER_GAP_FREE_LIMIT) {
        penalty += (gap - PARTNER_GAP_FREE_LIMIT) * PARTNER_GAP_PENALTY_PER_LEVEL;
      }
    }
  }

  return penalty;
}

function optimizeCourtPairing(
  fourPlayers: [Player, Player, Player, Player],
  currentMatchIndex: number,
  partnerHistory: Map<string, Map<string, number[]>>,
  opponentHistory: Map<string, Map<string, number[]>>,
  fixedPairMap?: Map<string, string>
): { teamA: [Player, Player]; teamB: [Player, Player]; penalty: number } {
  const [p0, p1, p2, p3] = fourPlayers;

  const allOptions: Array<[[Player, Player], [Player, Player]]> = [
    [[p0, p1], [p2, p3]],
    [[p0, p2], [p1, p3]],
    [[p0, p3], [p1, p2]],
  ];

  // Jika ada pasangan tetap di antara ke-4 pemain, pertahankan mereka di tim yang sama
  let pairingOptions = allOptions;
  if (fixedPairMap && fixedPairMap.size > 0) {
    const fourIds = new Set(fourPlayers.map((p) => p.id));
    const filtered = allOptions.filter(([teamA, teamB]) => {
      for (const p of fourPlayers) {
        const partnerId = fixedPairMap.get(p.id);
        if (partnerId && fourIds.has(partnerId)) {
          const inA = teamA[0].id === p.id || teamA[1].id === p.id;
          const partnerInA = teamA[0].id === partnerId || teamA[1].id === partnerId;
          if (inA !== partnerInA) return false;
          const inB = teamB[0].id === p.id || teamB[1].id === p.id;
          const partnerInB = teamB[0].id === partnerId || teamB[1].id === partnerId;
          if (inB !== partnerInB) return false;
        }
      }
      return true;
    });
    if (filtered.length > 0) {
      pairingOptions = filtered;
    }
  }

  let bestOption = pairingOptions[0];
  let minPenalty = Infinity;

  for (const [teamA, teamB] of pairingOptions) {
    const penalty = calculateMatchCourtPenalty(
      teamA,
      teamB,
      currentMatchIndex,
      partnerHistory,
      opponentHistory,
      fixedPairMap
    );
    if (penalty < minPenalty) {
      minPenalty = penalty;
      bestOption = [teamA, teamB];
    }
  }

  return { teamA: bestOption[0], teamB: bestOption[1], penalty: minPenalty };
}

function optimizeTwoCourtPairings(
  eightPlayers: Player[],
  currentMatchIndex: number,
  partnerHistory: Map<string, Map<string, number[]>>,
  opponentHistory: Map<string, Map<string, number[]>>
): {
  court1: { teamA: [Player, Player]; teamB: [Player, Player] };
  court2: { teamA: [Player, Player]; teamB: [Player, Player] };
} {
  const p0 = eightPlayers[0];
  const rest = eightPlayers.slice(1);

  let bestScore = Infinity;
  let bestResult = {
    court1: { teamA: [eightPlayers[0], eightPlayers[1]] as [Player, Player], teamB: [eightPlayers[2], eightPlayers[3]] as [Player, Player] },
    court2: { teamA: [eightPlayers[4], eightPlayers[5]] as [Player, Player], teamB: [eightPlayers[6], eightPlayers[7]] as [Player, Player] },
  };

  for (let i = 0; i < rest.length - 2; i++) {
    for (let j = i + 1; j < rest.length - 1; j++) {
      for (let k = j + 1; k < rest.length; k++) {
        const c1Candidates: [Player, Player, Player, Player] = [
          p0,
          rest[i],
          rest[j],
          rest[k],
        ];

        const c2Candidates = rest.filter(
          (p) => p.id !== rest[i].id && p.id !== rest[j].id && p.id !== rest[k].id
        ) as [Player, Player, Player, Player];

        const optC1 = optimizeCourtPairing(
          c1Candidates,
          currentMatchIndex,
          partnerHistory,
          opponentHistory
        );
        const optC2 = optimizeCourtPairing(
          c2Candidates,
          currentMatchIndex,
          partnerHistory,
          opponentHistory
        );

        const totalScore = optC1.penalty + optC2.penalty;

        if (totalScore < bestScore) {
          bestScore = totalScore;
          bestResult = {
            court1: { teamA: optC1.teamA, teamB: optC1.teamB },
            court2: { teamA: optC2.teamA, teamB: optC2.teamB },
          };
        }
      }
    }
  }

  return bestResult;
}

function partitionIntoPairs(players: Player[]): [Player, Player][][] {
  if (players.length === 0) return [[]];
  if (players.length === 2) return [[[players[0], players[1]]]];
  const first = players[0];
  const result: [Player, Player][][] = [];
  for (let i = 1; i < players.length; i++) {
    const pair: [Player, Player] = [first, players[i]];
    const rest = players.filter((_, idx) => idx !== 0 && idx !== i);
    const sub = partitionIntoPairs(rest);
    for (const s of sub) {
      result.push([pair, ...s]);
    }
  }
  return result;
}

function optimizeTwoCourtPairingsWithFixedPairs(
  eightPlayers: Player[],
  currentMatchIndex: number,
  partnerHistory: Map<string, Map<string, number[]>>,
  opponentHistory: Map<string, Map<string, number[]>>,
  fixedPairs: FixedPair[]
): {
  court1: { teamA: [Player, Player]; teamB: [Player, Player] };
  court2: { teamA: [Player, Player]; teamB: [Player, Player] };
} {
  const fixedPairMap = new Map<string, string>();
  for (const fp of fixedPairs) {
    fixedPairMap.set(fp.player1Id, fp.player2Id);
    fixedPairMap.set(fp.player2Id, fp.player1Id);
  }

  const eightIds = new Set(eightPlayers.map((p) => p.id));
  const activePairsInMatch: [Player, Player][] = [];
  const handledIds = new Set<string>();

  for (const fp of fixedPairs) {
    if (eightIds.has(fp.player1Id) && eightIds.has(fp.player2Id)) {
      const p1 = eightPlayers.find((p) => p.id === fp.player1Id)!;
      const p2 = eightPlayers.find((p) => p.id === fp.player2Id)!;
      activePairsInMatch.push([p1, p2]);
      handledIds.add(p1.id);
      handledIds.add(p2.id);
    }
  }

  if (activePairsInMatch.length === 0) {
    return optimizeTwoCourtPairings(
      eightPlayers,
      currentMatchIndex,
      partnerHistory,
      opponentHistory
    );
  }

  const singlesInMatch = eightPlayers.filter((p) => !handledIds.has(p.id));
  const singlePartitions = partitionIntoPairs(singlesInMatch);

  let bestScore = Infinity;
  let bestResult = {
    court1: { teamA: [eightPlayers[0], eightPlayers[1]] as [Player, Player], teamB: [eightPlayers[2], eightPlayers[3]] as [Player, Player] },
    court2: { teamA: [eightPlayers[4], eightPlayers[5]] as [Player, Player], teamB: [eightPlayers[6], eightPlayers[7]] as [Player, Player] },
  };

  for (const sTeams of singlePartitions) {
    const allFourTeams: [Player, Player][] = [...activePairsInMatch, ...sTeams];
    if (allFourTeams.length !== 4) continue;
    const [T0, T1, T2, T3] = allFourTeams;
    const courtPairings = [
      { c1: [T0, T1], c2: [T2, T3] },
      { c1: [T0, T2], c2: [T1, T3] },
      { c1: [T0, T3], c2: [T1, T2] },
    ];

    for (const cp of courtPairings) {
      const orderings = [
        { c1TeamA: cp.c1[0], c1TeamB: cp.c1[1], c2TeamA: cp.c2[0], c2TeamB: cp.c2[1] },
        { c1TeamA: cp.c2[0], c1TeamB: cp.c2[1], c2TeamA: cp.c1[0], c2TeamB: cp.c1[1] },
      ];

      for (const ord of orderings) {
        const pen1 = calculateMatchCourtPenalty(ord.c1TeamA, ord.c1TeamB, currentMatchIndex, partnerHistory, opponentHistory, fixedPairMap);
        const pen2 = calculateMatchCourtPenalty(ord.c2TeamA, ord.c2TeamB, currentMatchIndex, partnerHistory, opponentHistory, fixedPairMap);
        const total = pen1 + pen2;

        if (total < bestScore) {
          bestScore = total;
          bestResult = {
            court1: { teamA: ord.c1TeamA, teamB: ord.c1TeamB },
            court2: { teamA: ord.c2TeamA, teamB: ord.c2TeamB },
          };
        }
      }
    }
  }

  return bestResult;
}

/**
 * Optimasi Pengelompokan & Pasangan untuk 3, 4, atau 5 Lapangan (Multi-Court)
 * 
 * Strategi:
 * 1. Urutkan pemain berdasarkan level descending (5 -> 1) lalu partisi awal per jenjang (tiering),
 *    menjamin pasangan dan lawan pada setiap lapangan memiliki tingkat kemampuan setara (levelGap <= 2).
 * 2. Lakukan optimasi pertukaran lokal (2-opt swap) antar lapangan untuk mencari kombinasi
 *    rotasi partner & musuh paling segar tanpa merusak kesetaraan level.
 */
function optimizeMultiCourtPairings(
  selectedPlayers: Player[],
  courtCount: number,
  currentMatchIndex: number,
  partnerHistory: Map<string, Map<string, number[]>>,
  opponentHistory: Map<string, Map<string, number[]>>,
  fixedPairs: FixedPair[] = []
): Array<{ teamA: [Player, Player]; teamB: [Player, Player] }> {
  const fixedPairMap = new Map<string, string>();
  for (const fp of fixedPairs) {
    fixedPairMap.set(fp.player1Id, fp.player2Id);
    fixedPairMap.set(fp.player2Id, fp.player1Id);
  }

  // Identifikasi pasangan tetap yang aktif di antara pemain yang dipilih
  const selectedIds = new Set(selectedPlayers.map((p) => p.id));
  const pairedIds = new Set<string>();
  const activePairs: [Player, Player][] = [];

  for (const fp of fixedPairs) {
    if (selectedIds.has(fp.player1Id) && selectedIds.has(fp.player2Id)) {
      const p1 = selectedPlayers.find((p) => p.id === fp.player1Id)!;
      const p2 = selectedPlayers.find((p) => p.id === fp.player2Id)!;
      activePairs.push([p1, p2]);
      pairedIds.add(p1.id);
      pairedIds.add(p2.id);
    }
  }

  const singles = selectedPlayers.filter((p) => !pairedIds.has(p.id));

  // Inisialisasi awal: pasangan tetap ditempatkan bersama di satu lapangan
  // (satu pasangan per lapangan, tersebar), lalu diisi dengan pemain tunggal
  // sambil menjaga keseimbangan level per lapangan.
  const courtGroups: Player[][] = [];
  for (let c = 0; c < courtCount; c++) {
    courtGroups.push([]);
  }

  // Taruh pasangan tetap terlebih dahulu
  // Sebar pasangan di berbagai lapangan agar tidak selalu menumpuk di court 1
  const pairCountPerCourt = new Array(courtCount).fill(0);
  for (const [p1, p2] of activePairs) {
    let targetCourt = -1;
    let minScore = Infinity;
    for (let c = 0; c < courtCount; c++) {
      if (courtGroups[c].length > 2) continue; // butuh minimal 2 slot kosong
      // Penalty jika lapangan sudah memiliki pasangan tetap (dorong spread)
      const pairPenalty = pairCountPerCourt[c] > 0 ? 3 : 0;
      const currentLevel = courtGroups[c].reduce((s, p) => s + (p.level ?? 0), 0);
      const projected = currentLevel + (p1.level ?? 0) + (p2.level ?? 0);
      const diff = Math.abs(projected - 10); // target ~10 per lapangan (4 pemain)
      // Tiebreaker: prefer lapangan dengan pemain lebih sedikit (lebih seimbang)
      const playerCountTiebreaker = courtGroups[c].length * 0.5;
      const score = diff + pairPenalty + playerCountTiebreaker;
      if (score < minScore) {
        minScore = score;
        targetCourt = c;
      }
    }
    if (targetCourt >= 0) {
      courtGroups[targetCourt].push(p1, p2);
      pairCountPerCourt[targetCourt]++;
    }
  }

  // Isi sisa slot dengan pemain tunggal (level descending)
  const remainingSingles = [...singles].sort(
    (a, b) => (b.level ?? 0) - (a.level ?? 0)
  );
  for (const p of remainingSingles) {
    let targetCourt = -1;
    let minScore = Infinity;
    for (let c = 0; c < courtCount; c++) {
      if (courtGroups[c].length >= 4) continue;
      const currentLevel = courtGroups[c].reduce(
        (s, p2) => s + (p2.level ?? 0),
        0
      );
      const projected = currentLevel + (p.level ?? 0);
      const diff = Math.abs(projected - 10);
      // Tiebreaker: prefer lapangan dengan pemain lebih sedikit (lebih tersebar)
      const playerCountTiebreaker = courtGroups[c].length * 0.5;
      const score = diff + playerCountTiebreaker;
      if (score < minScore) {
        minScore = score;
        targetCourt = c;
      }
    }
    if (targetCourt >= 0) {
      courtGroups[targetCourt].push(p);
    }
  }

  const bestCourts = courtGroups;
  const bestCourtOpt = bestCourts.map((group) =>
    optimizeCourtPairing(
      group as [Player, Player, Player, Player],
      currentMatchIndex,
      partnerHistory,
      opponentHistory,
      fixedPairMap
    )
  );
  let bestTotalPenalty = bestCourtOpt.reduce((sum, c) => sum + c.penalty, 0);

  // 2-opt swaps antar lapangan
  // Jangan tukar pemain yang terlibat pasangan tetap (hindari memecah pasangan)
  let improved = true;
  let iterations = 0;
  while (improved && iterations < 8) {
    improved = false;
    iterations++;

    for (let cA = 0; cA < courtCount; cA++) {
      for (let cB = cA + 1; cB < courtCount; cB++) {
        for (let pAIdx = 0; pAIdx < 4; pAIdx++) {
          for (let pBIdx = 0; pBIdx < 4; pBIdx++) {
            const playerA = bestCourts[cA][pAIdx];
            const playerB = bestCourts[cB][pBIdx];

            // Jangan pecah pasangan tetap selama pertukaran
            if (pairedIds.has(playerA.id) || pairedIds.has(playerB.id)) continue;

            // Hanya pertimbangkan tukar jika selisih level pemain <= 1
            if (Math.abs((playerA.level ?? 0) - (playerB.level ?? 0)) > 1) continue;

            const newCourtA = [...bestCourts[cA]];
            newCourtA[pAIdx] = playerB;
            const newCourtB = [...bestCourts[cB]];
            newCourtB[pBIdx] = playerA;

            const optA = optimizeCourtPairing(
              newCourtA as [Player, Player, Player, Player],
              currentMatchIndex,
              partnerHistory,
              opponentHistory,
              fixedPairMap
            );
            const optB = optimizeCourtPairing(
              newCourtB as [Player, Player, Player, Player],
              currentMatchIndex,
              partnerHistory,
              opponentHistory,
              fixedPairMap
            );

            const oldScore = bestCourtOpt[cA].penalty + bestCourtOpt[cB].penalty;
            const newScore = optA.penalty + optB.penalty;

            if (newScore < oldScore - 1) {
              bestCourts[cA] = newCourtA;
              bestCourts[cB] = newCourtB;
              bestCourtOpt[cA] = optA;
              bestCourtOpt[cB] = optB;
              bestTotalPenalty = bestTotalPenalty - oldScore + newScore;
              improved = true;
            }
          }
        }
      }
    }
  }

  return bestCourtOpt.map((opt) => ({
    teamA: opt.teamA,
    teamB: opt.teamB,
  }));
}

interface UnitForSelection {
  id: string;
  type: "squad" | "pair" | "single";
  players: Player[];
  size: 4 | 2 | 1;
  wait: number;
  played: number;
  arrivalOrder: number;
  priorityScore: number;
}

function selectUnitsForMatch(
  units: UnitForSelection[],
  slotsNeeded: number,
  matchIdx: number,
  targetPairsPerMatch: number,
  targetSquadsPerMatch: number = 0
): UnitForSelection[] {
  const validSubsets: UnitForSelection[][] = [];

  function search(idx: number, current: UnitForSelection[], currentSize: number) {
    if (currentSize === slotsNeeded) {
      validSubsets.push([...current]);
      return;
    }
    if (currentSize > slotsNeeded || idx >= units.length) return;
    current.push(units[idx]);
    search(idx + 1, current, currentSize + units[idx].size);
    current.pop();
    search(idx + 1, current, currentSize);
  }
  search(0, [], 0);

  if (validSubsets.length === 0) return [];

  const totalWaitGe2 = units.filter((u) => u.wait >= 2).reduce((sum, u) => sum + u.size, 0);
  let bestSubset = validSubsets[0];
  let bestScore = -Infinity;

  for (const subset of validSubsets) {
    let score = 0;
    const waitGe2InSubset = subset.filter((u) => u.wait >= 2).reduce((sum, u) => sum + u.size, 0);
    score -= (totalWaitGe2 - waitGe2InSubset) * 100_000_000;

    if (matchIdx > 1) {
      const wait0PlayerCount = subset
        .filter((u) => u.wait === 0)
        .reduce((sum, u) => sum + u.size, 0);
      score -= wait0PlayerCount * 10_000_000;
    }

    for (const u of subset) {
      score -= Math.pow(u.played, 2) * 5000 * u.size;
    }

    const pairsInSubset = subset.filter((u) => u.type === "pair").length;
    score -= Math.abs(pairsInSubset - targetPairsPerMatch) * 500;

    if (targetSquadsPerMatch > 0) {
      const squadsInSubset = subset.filter((u) => u.type === "squad").length;
      score -= Math.abs(squadsInSubset - targetSquadsPerMatch) * 500;
    }

    for (const u of subset) {
      score += u.priorityScore * u.size;
    }

    if (score > bestScore) {
      bestScore = score;
      bestSubset = subset;
    }
  }

  return bestSubset;
}

/**
 * ENGINE SIMULASI UTAMA
 * 
 * Mendukung 1 hingga 5 lapangan secara dinamis.
 * Aturan Khusus Pemain Spesial (Admin):
 * 1. Admin TIDAK ikut seleksi otomatis (hanya bermain jika dimasukkan manual lewat override).
 * 2. Jika dimasukkan manual di match M, Admin bermain, riwayat partner & lawan Admin
 *    tercatat dan mempengaruhi kalkulasi anti-monoton & leveling untuk match M+1 dst.
 * 3. Pemain reguler yang tergantikan oleh Admin di match M akan bertambah waitCount-nya,
 *    sehingga mendapat prioritas main di match berikutnya.
 */
export function generateMatchProjections(
  allPlayers: Player[],
  projectionCount: number,
  overrides: Record<number, MatchOverride>,
  courtCount: number = 2,
  completedMatches: Record<number, CompletedMatchInfo> = {},
  fixedCourts: Record<string, { teamA: [string, string]; teamB: [string, string] }> = {},
  fixedPairs: FixedPair[] = [],
  fixedSquads: FixedSquad[] = []
): MatchProjection[] {
  const activePlayers = allPlayers
    .filter((p) => p.isPresent)
    .sort((a, b) => a.arrivalOrder - b.arrivalOrder);

  const playerMap = new Map<string, Player>(allPlayers.map((p) => [p.id, p]));

  const currentWaitCount = new Map<string, number>();
  const currentMatchesPlayed = new Map<string, number>();
  const partnerHistory = new Map<string, Map<string, number[]>>();
  const opponentHistory = new Map<string, Map<string, number[]>>();

  for (const player of activePlayers) {
    currentWaitCount.set(player.id, 0);
    currentMatchesPlayed.set(player.id, 0);
    partnerHistory.set(player.id, new Map());
    opponentHistory.set(player.id, new Map());
  }

  const helperRecordPartnership = (p1Id: string, p2Id: string, matchIdx: number) => {
    if (!partnerHistory.has(p1Id)) partnerHistory.set(p1Id, new Map());
    if (!partnerHistory.has(p2Id)) partnerHistory.set(p2Id, new Map());

    const m1 = partnerHistory.get(p1Id)!;
    const m2 = partnerHistory.get(p2Id)!;

    m1.set(p2Id, [...(m1.get(p2Id) || []), matchIdx]);
    m2.set(p1Id, [...(m2.get(p1Id) || []), matchIdx]);
  };

  const helperRecordOpponents = (teamAIds: [string, string], teamBIds: [string, string], matchIdx: number) => {
    for (const aId of teamAIds) {
      for (const bId of teamBIds) {
        if (!opponentHistory.has(aId)) opponentHistory.set(aId, new Map());
        if (!opponentHistory.has(bId)) opponentHistory.set(bId, new Map());

        const m1 = opponentHistory.get(aId)!;
        const m2 = opponentHistory.get(bId)!;

        m1.set(bId, [...(m1.get(bId) || []), matchIdx]);
        m2.set(aId, [...(m2.get(aId) || []), matchIdx]);
      }
    }
  };

  const results: MatchProjection[] = [];

  const unitMemberPlayerIds = new Set<string>();
  for (const fp of fixedPairs) {
    unitMemberPlayerIds.add(fp.player1Id);
    unitMemberPlayerIds.add(fp.player2Id);
  }
  for (const fs of fixedSquads) {
    fs.playerIds.forEach((id) => unitMemberPlayerIds.add(id));
  }

  for (let m = 1; m <= projectionCount; m++) {
    const isCompleted = Boolean(completedMatches[m]);
    const completedData = completedMatches[m];
    const isOverridden = Boolean(overrides[m]);
    const playingIds = new Set<string>();
    const activeUnitAdminIds = new Set<string>();
    const courtMatches: (CourtMatch | null)[] = [];

    const waitCountsSnapshot: Record<string, number> = {};
    const matchesPlayedSnapshot: Record<string, number> = {};
    for (const p of activePlayers) {
      waitCountsSnapshot[p.id] = currentWaitCount.get(p.id) || 0;
      matchesPlayedSnapshot[p.id] = currentMatchesPlayed.get(p.id) || 0;
    }

    // Helper pembaca override per nomor lapangan
    const getOverrideForCourt = (c: number) => {
      const ov = overrides[m];
      if (!ov) return null;
      if (ov.courts && ov.courts[c] !== undefined) return ov.courts[c];
      if (c === 1 && ov.court1) return ov.court1;
      if (c === 2 && ov.court2) return ov.court2;
      if (c === 3 && ov.court3) return ov.court3;
      if (c === 4 && ov.court4) return ov.court4;
      if (c === 5 && ov.court5) return ov.court5;
      return null;
    };

    const isCourtMarkedEmpty = (c: number) => {
      const ov = overrides[m];
      if (!ov) return false;
      if (ov.emptyCourts?.[c]) return true;
      if (ov.courts && ov.courts[c] === null) return true;
      return false;
    };

    const getCourtFixedOrOverride = (c: number) => {
      const ov = getOverrideForCourt(c);
      if (ov) return { data: ov, source: "override" as const };
      const fixed = fixedCourts[`${m}_c${c}`];
      if (fixed) return { data: fixed, source: "fixed" as const };
      return null;
    };

    // KASUS 0: MATCH SUDAH DITANDAI SELESAI (TERKUNCI)
    // Formasi dibekukan dan penambahan pemain baru tidak mengubah match ini.
    // Statistik diteruskan untuk melanjutkan match-match berikutnya.
    if (isCompleted && completedData) {
      // Jika user mengedit lapangan pada match selesai ini (Requirement 3), perbarui formasi dengan hasil edit
      const lockedCourts = (completedData.courts || []).map((cm, idx) => {
        const cNum = idx + 1;
        const ov = getOverrideForCourt(cNum);
        if (ov && ov.teamA && ov.teamB) {
          const pA1 = playerMap.get(ov.teamA[0]);
          const pA2 = playerMap.get(ov.teamA[1]);
          const pB1 = playerMap.get(ov.teamB[0]);
          const pB2 = playerMap.get(ov.teamB[1]);
          if (pA1 && pA2 && pB1 && pB2) {
            const hasAdmin = Boolean(pA1.isAdmin || pA2.isAdmin || pB1.isAdmin || pB2.isAdmin);
            const teamALvl = (pA1.level ?? 0) + (pA2.level ?? 0);
            const teamBLvl = (pB1.level ?? 0) + (pB2.level ?? 0);
            return {
              courtNumber: cNum,
              teamA: { player1Id: ov.teamA[0], player2Id: ov.teamA[1] },
              teamB: { player1Id: ov.teamB[0], player2Id: ov.teamB[1] },
              teamALevel: teamALvl,
              teamBLevel: teamBLvl,
              levelDiff: hasAdmin ? 0 : Math.abs(teamALvl - teamBLvl),
              isOverridden: true,
            };
          }
        }
        return cm;
      });

      const lockedPlaying = new Set<string>();
      lockedCourts.forEach((cm) => {
        if (cm) {
          courtMatches.push(cm);
          lockedPlaying.add(cm.teamA.player1Id);
          lockedPlaying.add(cm.teamA.player2Id);
          lockedPlaying.add(cm.teamB.player1Id);
          lockedPlaying.add(cm.teamB.player2Id);
        } else {
          courtMatches.push(null);
        }
      });
      (completedData.playingPlayerIds || []).forEach((id) => {
        if (!lockedCourts.length) lockedPlaying.add(id);
      });
      lockedPlaying.forEach((id) => playingIds.add(id));
      const lockedWaiting = new Set<string>(completedData.waitingPlayerIds || []);

      const playerCourts: Record<string, string | null> = {};

      courtMatches.forEach((courtMatch) => {
        if (courtMatch) {
          const cCode = `c${courtMatch.courtNumber}`;
          playerCourts[courtMatch.teamA.player1Id] = cCode;
          playerCourts[courtMatch.teamA.player2Id] = cCode;
          playerCourts[courtMatch.teamB.player1Id] = cCode;
          playerCourts[courtMatch.teamB.player2Id] = cCode;

          helperRecordPartnership(courtMatch.teamA.player1Id, courtMatch.teamA.player2Id, m);
          helperRecordPartnership(courtMatch.teamB.player1Id, courtMatch.teamB.player2Id, m);
          helperRecordOpponents(
            [courtMatch.teamA.player1Id, courtMatch.teamA.player2Id],
            [courtMatch.teamB.player1Id, courtMatch.teamB.player2Id],
            m
          );
        }
      });

      // Update statistik pemain yang bermain pada match selesai ini
      for (const pId of playingIds) {
        currentWaitCount.set(pId, 0);
        currentMatchesPlayed.set(pId, (currentMatchesPlayed.get(pId) || 0) + 1);
      }

      // Update pemain yang menunggu pada match selesai ini
      // Pemain yang baru datang setelah match ini selesai (tidak ada di lockedPlaying maupun lockedWaiting)
      // tidak dihitung menunggu pada match yang sudah selesai ini.
      const hasExplicitWaitingList = Array.isArray(completedData.waitingPlayerIds);
      const waitingList: string[] = [];
      for (const player of activePlayers) {
        if (playingIds.has(player.id)) continue;

        playerCourts[player.id] = null;

        if (lockedWaiting.has(player.id) || (!hasExplicitWaitingList && !lockedPlaying.has(player.id))) {
          waitingList.push(player.id);
          if (!player.isAdmin || unitMemberPlayerIds.has(player.id)) {
            currentWaitCount.set(
              player.id,
              (currentWaitCount.get(player.id) || 0) + 1
            );
          } else {
            currentWaitCount.set(player.id, 0);
          }
        }
      }

      results.push({
        matchIndex: m,
        courts: courtMatches,
        court1: courtMatches[0] || null,
        court2: courtMatches[1] || null,
        court3: courtMatches[2] || null,
        court4: courtMatches[3] || null,
        court5: courtMatches[4] || null,
        playingPlayerIds: playingIds,
        waitingPlayerIds: waitingList,
        isOverridden,
        isCompleted: true,
        playerCourts,
        waitCountsSnapshot,
        matchesPlayedSnapshot,
      });
      continue;
    }

    let hasAnyFixedOrOverride = false;
    for (let c = 1; c <= courtCount; c++) {
      if (getCourtFixedOrOverride(c) || isCourtMarkedEmpty(c)) {
        hasAnyFixedOrOverride = true;
        break;
      }
    }

    // KASUS A: MATCH INI MEMILIKI LAPANGAN YANG DIOVERRIDE, DI-FIKSASI, ATAU SUDAH SELESAI
    if (hasAnyFixedOrOverride) {
      const courtsResult: (CourtMatch | null)[] = Array(courtCount).fill(null);
      const unassignedCourtNums: number[] = [];

      for (let c = 1; c <= courtCount; c++) {
        if (isCourtMarkedEmpty(c)) {
          courtsResult[c - 1] = null;
          continue;
        }

        const cInfo = getCourtFixedOrOverride(c);
        if (cInfo) {
          const [a1, a2] = cInfo.data.teamA;
          const [b1, b2] = cInfo.data.teamB;
          const pA1 = playerMap.get(a1);
          const pA2 = playerMap.get(a2);
          const pB1 = playerMap.get(b1);
          const pB2 = playerMap.get(b2);

          const allPresent = Boolean(pA1?.isPresent && pA2?.isPresent && pB1?.isPresent && pB2?.isPresent);
          if (pA1 && pA2 && pB1 && pB2 && allPresent) {
            const hasAdmin = Boolean(pA1.isAdmin || pA2.isAdmin || pB1.isAdmin || pB2.isAdmin);
            const teamALvl = (pA1.level ?? 0) + (pA2.level ?? 0);
            const teamBLvl = (pB1.level ?? 0) + (pB2.level ?? 0);
            const levelDiff = hasAdmin ? 0 : Math.abs(teamALvl - teamBLvl);
            const swapVal = overrides[m]?.courtSwaps?.[c];
            const isCourtSwapped = Boolean(swapVal);
            const swapType: "horizontal" | "cross" | undefined =
              typeof swapVal === "string" ? swapVal : isCourtSwapped ? "horizontal" : undefined;
            const isCourtOverridden = cInfo.source === "override" && !isCourtSwapped;
            const isCourtFixed = cInfo.source === "fixed";

            courtsResult[c - 1] = {
              courtNumber: c,
              teamA: { player1Id: a1, player2Id: a2 },
              teamB: { player1Id: b1, player2Id: b2 },
              teamALevel: teamALvl,
              teamBLevel: teamBLvl,
              levelDiff,
              isOverridden: isCourtOverridden,
              isSwapped: isCourtSwapped,
              swapType,
              isFixed: isCourtFixed,
            };
            playingIds.add(a1);
            playingIds.add(a2);
            playingIds.add(b1);
            playingIds.add(b2);
            continue;
          }
        }
        unassignedCourtNums.push(c);
      }

      // Untuk lapangan yang belum terisi (tidak di-override manual), isi otomatis dari sisa pemain reguler
      if (unassignedCourtNums.length > 0) {
        const remainingEligible = activePlayers.filter(
          (p) => !p.isAdmin && !playingIds.has(p.id)
        );

        const scoredRemaining = remainingEligible.map((p) => {
          const wait = currentWaitCount.get(p.id) || 0;
          const played = currentMatchesPlayed.get(p.id) || 0;

          let priorityScore = 0;
          if (wait >= 2) {
            priorityScore += 1_000_000 + (wait - 2) * 50_000;
          } else if (wait === 1) {
            priorityScore += 10_000;
          }
          priorityScore -= played * 150;
          priorityScore -= p.arrivalOrder * 0.05;

          return { player: p, score: priorityScore };
        });

        scoredRemaining.sort((a, b) => b.score - a.score);
        const remainingPool = scoredRemaining.map((item) => item.player);

        for (const cNum of unassignedCourtNums) {
          if (remainingPool.length >= 4) {
            const courtCandidates = remainingPool.splice(0, 4) as [
              Player,
              Player,
              Player,
              Player
            ];
            const opt = optimizeCourtPairing(
              courtCandidates,
              m,
              partnerHistory,
              opponentHistory
            );

            const teamALvl = (opt.teamA[0].level ?? 0) + (opt.teamA[1].level ?? 0);
            const teamBLvl = (opt.teamB[0].level ?? 0) + (opt.teamB[1].level ?? 0);

            courtsResult[cNum - 1] = {
              courtNumber: cNum,
              teamA: { player1Id: opt.teamA[0].id, player2Id: opt.teamA[1].id },
              teamB: { player1Id: opt.teamB[0].id, player2Id: opt.teamB[1].id },
              teamALevel: teamALvl,
              teamBLevel: teamBLvl,
              levelDiff: Math.abs(teamALvl - teamBLvl),
              isOverridden: false,
            };

            courtCandidates.forEach((p) => playingIds.add(p.id));
          } else {
            courtsResult[cNum - 1] = null;
          }
        }
      }

      courtsResult.forEach((cm) => courtMatches.push(cm));
    } else {
      // KASUS B: GENERATE OTOMATIS
      // Pemain reguler yang eligible (Admin TIDAK ikut draft otomatis sebagai single,
      // namun Admin BISA ikut jika tergabung dalam Pasangan Tetap atau Squad Tetap yang aktif)
      const autoEligiblePlayers = activePlayers.filter((p) => !p.isAdmin);
      const hasFixedPairs = fixedPairs && fixedPairs.length > 0;
      const hasFixedSquads = fixedSquads && fixedSquads.length > 0;
      const activeSquadsInMatch: FixedSquad[] = [];
      const activeSquadPlayerIds = new Set<string>();

      if (hasFixedSquads) {
        for (const fs of fixedSquads) {
          const members = fs.playerIds.map((id) => playerMap.get(id));
          if (
            members.length === 4 &&
            members.every(
              (p): p is Player =>
                Boolean(p && p.isPresent && !playingIds.has(p.id))
            ) &&
            new Set(fs.playerIds).size === 4 &&
            fs.playerIds.every((id) => !activeSquadPlayerIds.has(id))
          ) {
            activeSquadsInMatch.push(fs);
            fs.playerIds.forEach((id) => {
              activeSquadPlayerIds.add(id);
              if (playerMap.get(id)?.isAdmin) activeUnitAdminIds.add(id);
            });
          }
        }
      }

      const activePairsInMatch: FixedPair[] = [];
      const activePairedPlayerIds = new Set<string>();
      const allFixedPairMap = new Map<string, string>();

      if (hasFixedPairs) {
        for (const fp of fixedPairs) {
          allFixedPairMap.set(fp.player1Id, fp.player2Id);
          allFixedPairMap.set(fp.player2Id, fp.player1Id);
          const p1 = playerMap.get(fp.player1Id);
          const p2 = playerMap.get(fp.player2Id);
          if (
            p1 && p2 &&
            p1.isPresent && p2.isPresent &&
            !playingIds.has(p1.id) && !playingIds.has(p2.id) &&
            !activeSquadPlayerIds.has(p1.id) && !activeSquadPlayerIds.has(p2.id)
          ) {
            activePairsInMatch.push(fp);
            activePairedPlayerIds.add(fp.player1Id);
            activePairedPlayerIds.add(fp.player2Id);
            if (p1.isAdmin) activeUnitAdminIds.add(p1.id);
            if (p2.isAdmin) activeUnitAdminIds.add(p2.id);
          }
        }
      }

      const eligibleCount = autoEligiblePlayers.length + activeUnitAdminIds.size;
      const maxCourtsPossible = Math.floor(eligibleCount / 4);
      const courtsToRun = Math.min(courtCount, maxCourtsPossible);

      if (courtsToRun === 0) {
        results.push({
          matchIndex: m,
          courts: Array(courtCount).fill(null),
          court1: null,
          court2: null,
          playingPlayerIds: new Set(),
          waitingPlayerIds: activePlayers.map((p) => p.id),
          isOverridden: false,
          isCompleted: false,
          playerCourts: {},
          waitCountsSnapshot,
          matchesPlayedSnapshot,
        });
        continue;
      }

      const slotsNeeded = courtsToRun * 4;
      let selectedPlayers: Player[] = [];

      if (activeSquadsInMatch.length > 0 || activePairsInMatch.length > 0) {
        const units: UnitForSelection[] = [];

        for (const fs of activeSquadsInMatch) {
          const members = fs.playerIds.map((id) => playerMap.get(id)!);
          const wait = Math.max(...members.map((p) => currentWaitCount.get(p.id) || 0));
          const played = Math.max(...members.map((p) => currentMatchesPlayed.get(p.id) || 0));
          const arrival = Math.min(...members.map((p) => p.arrivalOrder));

          let priorityScore = 0;
          if (wait >= 2) priorityScore += 1_000_000 + (wait - 2) * 50_000;
          else if (wait === 1) priorityScore += 10_000;
          priorityScore -= played * 150;
          priorityScore -= arrival * 0.05;

          units.push({
            id: fs.id,
            type: "squad",
            players: members,
            size: 4,
            wait,
            played,
            arrivalOrder: arrival,
            priorityScore,
          });
        }

        for (const fp of activePairsInMatch) {
          const p1 = playerMap.get(fp.player1Id)!;
          const p2 = playerMap.get(fp.player2Id)!;
          const w1 = currentWaitCount.get(p1.id) || 0;
          const w2 = currentWaitCount.get(p2.id) || 0;
          const pl1 = currentMatchesPlayed.get(p1.id) || 0;
          const pl2 = currentMatchesPlayed.get(p2.id) || 0;

          const wait = Math.max(w1, w2);
          const played = Math.max(pl1, pl2);
          const arrival = Math.min(p1.arrivalOrder, p2.arrivalOrder);

          let priorityScore = 0;
          if (wait >= 2) priorityScore += 1_000_000 + (wait - 2) * 50_000;
          else if (wait === 1) priorityScore += 10_000;
          priorityScore -= played * 150;
          priorityScore -= arrival * 0.05;

          units.push({
            id: fp.id,
            type: "pair",
            players: [p1, p2],
            size: 2,
            wait,
            played,
            arrivalOrder: arrival,
            priorityScore,
          });
        }

        for (const p of autoEligiblePlayers) {
          if (activeSquadPlayerIds.has(p.id) || activePairedPlayerIds.has(p.id)) continue;
          const wait = currentWaitCount.get(p.id) || 0;
          const played = currentMatchesPlayed.get(p.id) || 0;
          const arrival = p.arrivalOrder;

          let priorityScore = 0;
          if (wait >= 2) priorityScore += 1_000_000 + (wait - 2) * 50_000;
          else if (wait === 1) priorityScore += 10_000;
          priorityScore -= played * 150;
          priorityScore -= arrival * 0.05;

          units.push({
            id: p.id,
            type: "single",
            players: [p],
            size: 1,
            wait,
            played,
            arrivalOrder: arrival,
            priorityScore,
          });
        }

        units.sort((a, b) => b.priorityScore - a.priorityScore);
        const targetPairs = Math.round(activePairsInMatch.length / 2);
        const targetSquads = Math.round(activeSquadsInMatch.length / 2);
        const selectedUnits = selectUnitsForMatch(units, slotsNeeded, m, targetPairs, targetSquads);
        selectedPlayers = selectedUnits.flatMap((u) => u.players);
        selectedPlayers.forEach((p) => playingIds.add(p.id));

        const selectedSquads = selectedUnits.filter((u) => u.type === "squad");
        const nonSquadPlayers = selectedUnits
          .filter((u) => u.type !== "squad")
          .flatMap((u) => u.players);

        if (selectedSquads.length > 0) {
          let courtNum = 1;
          for (const sq of selectedSquads) {
            const opt = optimizeCourtPairing(
              sq.players as [Player, Player, Player, Player],
              m,
              partnerHistory,
              opponentHistory,
              allFixedPairMap
            );
            const teamALvl = (opt.teamA[0].level ?? 0) + (opt.teamA[1].level ?? 0);
            const teamBLvl = (opt.teamB[0].level ?? 0) + (opt.teamB[1].level ?? 0);
            courtMatches.push({
              courtNumber: courtNum++,
              teamA: { player1Id: opt.teamA[0].id, player2Id: opt.teamA[1].id },
              teamB: { player1Id: opt.teamB[0].id, player2Id: opt.teamB[1].id },
              teamALevel: teamALvl,
              teamBLevel: teamBLvl,
              levelDiff: Math.abs(teamALvl - teamBLvl),
              isOverridden: false,
            });
          }

          const remainingCourts = courtsToRun - selectedSquads.length;
          if (remainingCourts === 1 && nonSquadPlayers.length === 4) {
            const opt = optimizeCourtPairing(
              nonSquadPlayers as [Player, Player, Player, Player],
              m,
              partnerHistory,
              opponentHistory,
              allFixedPairMap
            );
            const teamALvl = (opt.teamA[0].level ?? 0) + (opt.teamA[1].level ?? 0);
            const teamBLvl = (opt.teamB[0].level ?? 0) + (opt.teamB[1].level ?? 0);
            courtMatches.push({
              courtNumber: courtNum++,
              teamA: { player1Id: opt.teamA[0].id, player2Id: opt.teamA[1].id },
              teamB: { player1Id: opt.teamB[0].id, player2Id: opt.teamB[1].id },
              teamALevel: teamALvl,
              teamBLevel: teamBLvl,
              levelDiff: Math.abs(teamALvl - teamBLvl),
              isOverridden: false,
            });
          } else if (remainingCourts === 2 && nonSquadPlayers.length === 8) {
            const opt = optimizeTwoCourtPairingsWithFixedPairs(
              nonSquadPlayers,
              m,
              partnerHistory,
              opponentHistory,
              activePairsInMatch
            );
            const c1ALvl = (opt.court1.teamA[0].level ?? 0) + (opt.court1.teamA[1].level ?? 0);
            const c1BLvl = (opt.court1.teamB[0].level ?? 0) + (opt.court1.teamB[1].level ?? 0);
            const c2ALvl = (opt.court2.teamA[0].level ?? 0) + (opt.court2.teamA[1].level ?? 0);
            const c2BLvl = (opt.court2.teamB[0].level ?? 0) + (opt.court2.teamB[1].level ?? 0);
            courtMatches.push({
              courtNumber: courtNum++,
              teamA: { player1Id: opt.court1.teamA[0].id, player2Id: opt.court1.teamA[1].id },
              teamB: { player1Id: opt.court1.teamB[0].id, player2Id: opt.court1.teamB[1].id },
              teamALevel: c1ALvl,
              teamBLevel: c1BLvl,
              levelDiff: Math.abs(c1ALvl - c1BLvl),
              isOverridden: false,
            });
            courtMatches.push({
              courtNumber: courtNum++,
              teamA: { player1Id: opt.court2.teamA[0].id, player2Id: opt.court2.teamA[1].id },
              teamB: { player1Id: opt.court2.teamB[0].id, player2Id: opt.court2.teamB[1].id },
              teamALevel: c2ALvl,
              teamBLevel: c2BLvl,
              levelDiff: Math.abs(c2ALvl - c2BLvl),
              isOverridden: false,
            });
          } else if (remainingCourts >= 3 && nonSquadPlayers.length === remainingCourts * 4) {
            const multiOpts = optimizeMultiCourtPairings(
              nonSquadPlayers,
              remainingCourts,
              m,
              partnerHistory,
              opponentHistory,
              activePairsInMatch
            );
            for (let i = 0; i < remainingCourts; i++) {
              const opt = multiOpts[i];
              const tALvl = (opt.teamA[0].level ?? 0) + (opt.teamA[1].level ?? 0);
              const tBLvl = (opt.teamB[0].level ?? 0) + (opt.teamB[1].level ?? 0);
              courtMatches.push({
                courtNumber: courtNum++,
                teamA: { player1Id: opt.teamA[0].id, player2Id: opt.teamA[1].id },
                teamB: { player1Id: opt.teamB[0].id, player2Id: opt.teamB[1].id },
                teamALevel: tALvl,
                teamBLevel: tBLvl,
                levelDiff: Math.abs(tALvl - tBLvl),
                isOverridden: false,
              });
            }
          }

          for (let c = courtNum; c <= courtCount; c++) {
            courtMatches.push(null);
          }
        } else if (courtsToRun === 1) {
          const pairInCourt = activePairsInMatch.find(
            (fp) => selectedPlayers.some((p) => p.id === fp.player1Id) && selectedPlayers.some((p) => p.id === fp.player2Id)
          );
          if (pairInCourt) {
            const p1 = selectedPlayers.find((p) => p.id === pairInCourt.player1Id)!;
            const p2 = selectedPlayers.find((p) => p.id === pairInCourt.player2Id)!;
            const others = selectedPlayers.filter((p) => p.id !== p1.id && p.id !== p2.id);
            const teamALvl = (p1.level ?? 0) + (p2.level ?? 0);
            const teamBLvl = (others[0].level ?? 0) + (others[1].level ?? 0);
            courtMatches.push({
              courtNumber: 1,
              teamA: { player1Id: p1.id, player2Id: p2.id },
              teamB: { player1Id: others[0].id, player2Id: others[1].id },
              teamALevel: teamALvl,
              teamBLevel: teamBLvl,
              levelDiff: Math.abs(teamALvl - teamBLvl),
              isOverridden: false,
            });
          } else {
            const opt = optimizeCourtPairing(
              selectedPlayers as [Player, Player, Player, Player],
              m,
              partnerHistory,
              opponentHistory
            );
            const teamALvl = (opt.teamA[0].level ?? 0) + (opt.teamA[1].level ?? 0);
            const teamBLvl = (opt.teamB[0].level ?? 0) + (opt.teamB[1].level ?? 0);
            courtMatches.push({
              courtNumber: 1,
              teamA: { player1Id: opt.teamA[0].id, player2Id: opt.teamA[1].id },
              teamB: { player1Id: opt.teamB[0].id, player2Id: opt.teamB[1].id },
              teamALevel: teamALvl,
              teamBLevel: teamBLvl,
              levelDiff: Math.abs(teamALvl - teamBLvl),
              isOverridden: false,
            });
          }
          for (let c = 2; c <= courtCount; c++) {
            courtMatches.push(null);
          }
        } else if (courtsToRun === 2) {
          const opt = optimizeTwoCourtPairingsWithFixedPairs(
            selectedPlayers,
            m,
            partnerHistory,
            opponentHistory,
            activePairsInMatch
          );
          const c1ALvl = (opt.court1.teamA[0].level ?? 0) + (opt.court1.teamA[1].level ?? 0);
          const c1BLvl = (opt.court1.teamB[0].level ?? 0) + (opt.court1.teamB[1].level ?? 0);
          const c2ALvl = (opt.court2.teamA[0].level ?? 0) + (opt.court2.teamA[1].level ?? 0);
          const c2BLvl = (opt.court2.teamB[0].level ?? 0) + (opt.court2.teamB[1].level ?? 0);

          courtMatches.push({
            courtNumber: 1,
            teamA: { player1Id: opt.court1.teamA[0].id, player2Id: opt.court1.teamA[1].id },
            teamB: { player1Id: opt.court1.teamB[0].id, player2Id: opt.court1.teamB[1].id },
            teamALevel: c1ALvl,
            teamBLevel: c1BLvl,
            levelDiff: Math.abs(c1ALvl - c1BLvl),
            isOverridden: false,
          });

          courtMatches.push({
            courtNumber: 2,
            teamA: { player1Id: opt.court2.teamA[0].id, player2Id: opt.court2.teamA[1].id },
            teamB: { player1Id: opt.court2.teamB[0].id, player2Id: opt.court2.teamB[1].id },
            teamALevel: c2ALvl,
            teamBLevel: c2BLvl,
            levelDiff: Math.abs(c2ALvl - c2BLvl),
            isOverridden: false,
          });
          for (let c = 3; c <= courtCount; c++) {
            courtMatches.push(null);
          }
        } else {
          const multiOpts = optimizeMultiCourtPairings(
            selectedPlayers,
            courtsToRun,
            m,
            partnerHistory,
            opponentHistory,
            activePairsInMatch
          );
          for (let i = 0; i < courtsToRun; i++) {
            const opt = multiOpts[i];
            const tALvl = (opt.teamA[0].level ?? 0) + (opt.teamA[1].level ?? 0);
            const tBLvl = (opt.teamB[0].level ?? 0) + (opt.teamB[1].level ?? 0);
            courtMatches.push({
              courtNumber: i + 1,
              teamA: { player1Id: opt.teamA[0].id, player2Id: opt.teamA[1].id },
              teamB: { player1Id: opt.teamB[0].id, player2Id: opt.teamB[1].id },
              teamALevel: tALvl,
              teamBLevel: tBLvl,
              levelDiff: Math.abs(tALvl - tBLvl),
              isOverridden: false,
            });
          }
          for (let c = courtsToRun + 1; c <= courtCount; c++) {
            courtMatches.push(null);
          }
        }
      } else {
        const scoredPlayers = autoEligiblePlayers.map((p) => {
          const wait = currentWaitCount.get(p.id) || 0;
          const played = currentMatchesPlayed.get(p.id) || 0;

          let priorityScore = 0;
          if (wait >= 2) {
            priorityScore += 1_000_000 + (wait - 2) * 50_000;
          } else if (wait === 1) {
            priorityScore += 10_000;
          }

          priorityScore -= played * 150;
          priorityScore -= p.arrivalOrder * 0.05;

          return { player: p, score: priorityScore };
        });

        scoredPlayers.sort((a, b) => b.score - a.score);

        const selectedPlayers = scoredPlayers
          .slice(0, slotsNeeded)
          .map((sp) => sp.player);

        selectedPlayers.forEach((p) => playingIds.add(p.id));

        if (courtsToRun === 1) {
          const opt = optimizeCourtPairing(
            selectedPlayers as [Player, Player, Player, Player],
            m,
            partnerHistory,
            opponentHistory
          );

          const teamALvl = (opt.teamA[0].level ?? 0) + (opt.teamA[1].level ?? 0);
          const teamBLvl = (opt.teamB[0].level ?? 0) + (opt.teamB[1].level ?? 0);

          courtMatches.push({
            courtNumber: 1,
            teamA: { player1Id: opt.teamA[0].id, player2Id: opt.teamA[1].id },
            teamB: { player1Id: opt.teamB[0].id, player2Id: opt.teamB[1].id },
            teamALevel: teamALvl,
            teamBLevel: teamBLvl,
            levelDiff: Math.abs(teamALvl - teamBLvl),
            isOverridden: false,
          });
          for (let c = 2; c <= courtCount; c++) {
            courtMatches.push(null);
          }
        } else if (courtsToRun === 2) {
          const opt = optimizeTwoCourtPairings(
            selectedPlayers,
            m,
            partnerHistory,
            opponentHistory
          );

          const c1ALvl = (opt.court1.teamA[0].level ?? 0) + (opt.court1.teamA[1].level ?? 0);
          const c1BLvl = (opt.court1.teamB[0].level ?? 0) + (opt.court1.teamB[1].level ?? 0);

          const c2ALvl = (opt.court2.teamA[0].level ?? 0) + (opt.court2.teamA[1].level ?? 0);
          const c2BLvl = (opt.court2.teamB[0].level ?? 0) + (opt.court2.teamB[1].level ?? 0);

          courtMatches.push({
            courtNumber: 1,
            teamA: { player1Id: opt.court1.teamA[0].id, player2Id: opt.court1.teamA[1].id },
            teamB: { player1Id: opt.court1.teamB[0].id, player2Id: opt.court1.teamB[1].id },
            teamALevel: c1ALvl,
            teamBLevel: c1BLvl,
            levelDiff: Math.abs(c1ALvl - c1BLvl),
            isOverridden: false,
          });

          courtMatches.push({
            courtNumber: 2,
            teamA: { player1Id: opt.court2.teamA[0].id, player2Id: opt.court2.teamA[1].id },
            teamB: { player1Id: opt.court2.teamB[0].id, player2Id: opt.court2.teamB[1].id },
            teamALevel: c2ALvl,
            teamBLevel: c2BLvl,
            levelDiff: Math.abs(c2ALvl - c2BLvl),
            isOverridden: false,
          });
          for (let c = 3; c <= courtCount; c++) {
            courtMatches.push(null);
          }
        } else {
          // courtsToRun >= 3 (3, 4, atau 5 lapangan)
          const multiOpts = optimizeMultiCourtPairings(
            selectedPlayers,
            courtsToRun,
            m,
            partnerHistory,
            opponentHistory
          );

          for (let i = 0; i < courtsToRun; i++) {
            const opt = multiOpts[i];
            const tALvl = (opt.teamA[0].level ?? 0) + (opt.teamA[1].level ?? 0);
            const tBLvl = (opt.teamB[0].level ?? 0) + (opt.teamB[1].level ?? 0);

            courtMatches.push({
              courtNumber: i + 1,
              teamA: { player1Id: opt.teamA[0].id, player2Id: opt.teamA[1].id },
              teamB: { player1Id: opt.teamB[0].id, player2Id: opt.teamB[1].id },
              teamALevel: tALvl,
              teamBLevel: tBLvl,
              levelDiff: Math.abs(tALvl - tBLvl),
              isOverridden: false,
            });
          }
          for (let c = courtsToRun + 1; c <= courtCount; c++) {
            courtMatches.push(null);
          }
        }
      }
    }

    const playerCourts: Record<string, string | null> = {};

    courtMatches.forEach((courtMatch) => {
      if (courtMatch) {
        const cCode = `c${courtMatch.courtNumber}`;
        playerCourts[courtMatch.teamA.player1Id] = cCode;
        playerCourts[courtMatch.teamA.player2Id] = cCode;
        playerCourts[courtMatch.teamB.player1Id] = cCode;
        playerCourts[courtMatch.teamB.player2Id] = cCode;

        helperRecordPartnership(courtMatch.teamA.player1Id, courtMatch.teamA.player2Id, m);
        helperRecordPartnership(courtMatch.teamB.player1Id, courtMatch.teamB.player2Id, m);
        helperRecordOpponents(
          [courtMatch.teamA.player1Id, courtMatch.teamA.player2Id],
          [courtMatch.teamB.player1Id, courtMatch.teamB.player2Id],
          m
        );
      }
    });

    const waitingPlayerIds: string[] = [];

    for (const player of activePlayers) {
      if (playingIds.has(player.id)) {
        currentWaitCount.set(player.id, 0);
        currentMatchesPlayed.set(
          player.id,
          (currentMatchesPlayed.get(player.id) || 0) + 1
        );
      } else {
        playerCourts[player.id] = null;
        waitingPlayerIds.push(player.id);
        // Pemain biasa: tambah waitCount
        // Admin: tidak ikut auto-draft (waitCount 0), kecuali sedang tergabung dalam Pasangan/Squad Tetap
        if (!player.isAdmin || activeUnitAdminIds.has(player.id)) {
          currentWaitCount.set(
            player.id,
            (currentWaitCount.get(player.id) || 0) + 1
          );
        } else {
          currentWaitCount.set(player.id, 0);
        }
      }
    }

    results.push({
      matchIndex: m,
      courts: courtMatches,
      court1: courtMatches[0] || null,
      court2: courtMatches[1] || null,
      court3: courtMatches[2] || null,
      court4: courtMatches[3] || null,
      court5: courtMatches[4] || null,
      playingPlayerIds: playingIds,
      waitingPlayerIds,
      isOverridden: Boolean(
        overrides[m] &&
        (overrides[m].overriddenCourts
          ? Object.values(overrides[m].overriddenCourts!).some(Boolean)
          : false)
      ),
      isCompleted: false,
      playerCourts,
      waitCountsSnapshot,
      matchesPlayedSnapshot,
    });
  }

  return results;
}
