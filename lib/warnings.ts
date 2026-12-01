import type {
  Player,
  FixedPair,
  MatchProjection,
  CourtMatch,
  ProjectionWarning,
} from "./types";

// Analisis peringatan pada proyeksi pertandingan.

export function analyzeProjections(
  projections: MatchProjection[],
  players: Player[],
  fixedPairs: FixedPair[] = []
): ProjectionWarning[] {
  const warnings: ProjectionWarning[] = [];
  const playerMap = new Map<string, Player>(players.map((p) => [p.id, p]));
  const getName = (id: string) => playerMap.get(id)?.name ?? id;
  const isAdmin = (id: string) => Boolean(playerMap.get(id)?.isAdmin);

  const fixedPairMap = new Map<string, string>();
  for (const fp of fixedPairs) {
    fixedPairMap.set(fp.player1Id, fp.player2Id);
    fixedPairMap.set(fp.player2Id, fp.player1Id);
  }

  const projectionByMatch = new Map<number, MatchProjection>();
  for (const proj of projections) {
    projectionByMatch.set(proj.matchIndex, proj);
  }

  for (const proj of projections) {
    const m = proj.matchIndex;
    const courts = (proj.courts || []).filter(Boolean) as CourtMatch[];

    // --- MERAH: DUPLICATE_PLAYER ---
    const playerCourtMap = new Map<string, number[]>();
    for (const cm of courts) {
      const ids = [cm.teamA.player1Id, cm.teamA.player2Id, cm.teamB.player1Id, cm.teamB.player2Id];
      for (const id of ids) {
        if (!playerCourtMap.has(id)) playerCourtMap.set(id, []);
        playerCourtMap.get(id)!.push(cm.courtNumber);
      }
    }
    for (const [id, courtNums] of playerCourtMap) {
      if (courtNums.length > 1) {
        warnings.push({
          severity: "red", code: "DUPLICATE_PLAYER", matchIndex: m,
          playerIds: [id],
          message: `${getName(id)} muncul di ${courtNums.length} lapangan sekaligus (C${courtNums.join(", C")}) pada M${m}`,
        });
      }
    }

    // --- MERAH: WAIT_OVER_2 ---
    const waitSnap = proj.waitCountsSnapshot || {};
    for (const wId of (proj.waitingPlayerIds || [])) {
      if (isAdmin(wId)) continue;
      if ((waitSnap[wId] ?? 0) >= 2) {
        warnings.push({
          severity: "red", code: "WAIT_OVER_2", matchIndex: m,
          playerIds: [wId],
          message: `${getName(wId)} sudah menunggu ${(waitSnap[wId] ?? 0) + 1} match berturut-turut (termasuk M${m})`,
        });
      }
    }

    // --- MERAH: CONSECUTIVE_WHILE_WAITING (m >= 2) ---
    if (m >= 2) {
      const prevProj = projectionByMatch.get(m - 1);
      if (prevProj) {
        const prevWaiting = new Set(prevProj.waitingPlayerIds || []);
        const curWaiting = new Set(proj.waitingPlayerIds || []);
        // Non-admin pemain yang menunggu di m-1 DAN m
        const doubleWaiters = [...curWaiting].filter((id) => prevWaiting.has(id) && !isAdmin(id));
        if (doubleWaiters.length > 0) {
          const playingNow = proj.playingPlayerIds;
          for (const cm of courts) {
            const ids = [cm.teamA.player1Id, cm.teamA.player2Id, cm.teamB.player1Id, cm.teamB.player2Id];
            for (const pId of ids) {
              if (isAdmin(pId)) continue;
              // pId main di m dan juga main di m-1?
              const prevPlaying = prevProj.playingPlayerIds;
              if (playingNow.has(pId) && prevPlaying.has(pId)) {
                warnings.push({
                  severity: "red", code: "CONSECUTIVE_WHILE_WAITING", matchIndex: m,
                  courtNumber: cm.courtNumber,
                  playerIds: [pId, ...doubleWaiters],
                  message: `${getName(pId)} main berturut (M${m - 1} & M${m}) sementara ${doubleWaiters.map(getName).join(", ")} menunggu 2 match`,
                });
              }
            }
          }
        }
      }
    }

    // --- KUNING: REPEAT_PARTNER ---
    if (m >= 2) {
      for (const cm of courts) {
        const partners: [string, string][] = [
          [cm.teamA.player1Id, cm.teamA.player2Id],
          [cm.teamB.player1Id, cm.teamB.player2Id],
        ];
        for (const [a, b] of partners) {
          if (isAdmin(a) || isAdmin(b)) continue;
          // Pemain yang memang dipasangkan tetap tidak perlu mendapat lencana kuning REPEAT_PARTNER
          if (fixedPairMap.get(a) === b) continue;
          let foundRepeat = false;
          for (let pm = m - 1; pm >= Math.max(1, m - 2); pm--) {
            const prevP = projectionByMatch.get(pm);
            if (!prevP) continue;
            for (const prevCm of (prevP.courts || []).filter(Boolean) as CourtMatch[]) {
              const prevPartners: [string, string][] = [
                [prevCm.teamA.player1Id, prevCm.teamA.player2Id],
                [prevCm.teamB.player1Id, prevCm.teamB.player2Id],
              ];
              for (const [pa, pb] of prevPartners) {
                if ((a === pa && b === pb) || (a === pb && b === pa)) {
                  warnings.push({
                    severity: "yellow", code: "REPEAT_PARTNER", matchIndex: m,
                    courtNumber: cm.courtNumber,
                    playerIds: [a, b],
                    message: `${getName(a)} & ${getName(b)} satu tim lagi di M${m} (sebelumnya M${pm})`,
                  });
                  foundRepeat = true;
                  break;
                }
              }
              if (foundRepeat) break;
            }
            if (foundRepeat) break;
          }
        }
      }
    }

    // --- KUNING: LEVEL_GAP ---
    for (const cm of courts) {
      const hasAdmin = Boolean(
        isAdmin(cm.teamA.player1Id) ||
        isAdmin(cm.teamA.player2Id) ||
        isAdmin(cm.teamB.player1Id) ||
        isAdmin(cm.teamB.player2Id)
      );
      if (!hasAdmin && cm.levelDiff > 2) {
        warnings.push({
          severity: "yellow", code: "LEVEL_GAP", matchIndex: m,
          courtNumber: cm.courtNumber,
          playerIds: [cm.teamA.player1Id, cm.teamA.player2Id, cm.teamB.player1Id, cm.teamB.player2Id],
          message: `Selisih level tim di C${cm.courtNumber} M${m} = ${cm.levelDiff} (> 2)`,
        });
      }
    }
  }

  return warnings;
}
