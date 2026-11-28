import { generateMatchProjections, analyzeProjections, Player, FixedPair, FixedSquad, CompletedMatchInfo } from "../app/page";

function createPlayers(totalCount: number): Player[] {
  const players: Player[] = [];
  const levels = [4, 4, 3, 3, 4, 3, 5, 3, 4, 3, 4, 3, 5, 3, 4, 2, 4, 3, 4, 3, 5];
  for (let i = 1; i <= totalCount; i++) {
    players.push({
      id: `p${i}`,
      name: `Player_${i}`,
      level: levels[(i - 1) % levels.length],
      isPresent: true,
      arrivalOrder: i,
    });
  }
  return players;
}

function runSquadScenario(totalPlayers: number, withInternalPair: boolean) {
  const players = createPlayers(totalPlayers);
  const fixedSquads: FixedSquad[] = [
    { id: "sq1", playerIds: ["p1", "p2", "p3", "p4"] },
  ];
  const fixedPairs: FixedPair[] = withInternalPair
    ? [{ id: "fp1", player1Id: "p1", player2Id: "p2" }]
    : [];

  const projections = generateMatchProjections(
    players,
    8,
    {},
    2,
    {},
    {},
    fixedPairs,
    fixedSquads
  );

  let consecutiveViolations = 0;
  let waitOver2Violations = 0;
  let squadSplitViolations = 0;
  let internalPairSplitViolations = 0;
  let levelDiffViolations = 0;

  const playCounts = new Map<string, number>();
  players.forEach((p) => playCounts.set(p.id, 0));

  const squadPartnerCombos = new Set<string>();

  for (let m = 0; m < projections.length; m++) {
    const proj = projections[m];
    const prevProj = m > 0 ? projections[m - 1] : null;

    // 1. Consecutive play check
    if (prevProj) {
      for (const pid of proj.playingPlayerIds) {
        if (prevProj.playingPlayerIds.has(pid)) {
          consecutiveViolations++;
        }
      }
    }

    // 2. Max wait <= 2 check
    for (const wId of proj.waitingPlayerIds) {
      if ((proj.waitCountsSnapshot[wId] ?? 0) >= 2) {
        waitOver2Violations++;
      }
    }

    // 3. Play count & court checks
    const squadIds = new Set(["p1", "p2", "p3", "p4"]);
    const squadCourts = new Set<number>();
    let squadPlayingCount = 0;

    for (const cm of proj.courts) {
      if (!cm) continue;
      const ids = [cm.teamA.player1Id, cm.teamA.player2Id, cm.teamB.player1Id, cm.teamB.player2Id];
      for (const id of ids) {
        playCounts.set(id, (playCounts.get(id) ?? 0) + 1);
        if (squadIds.has(id)) {
          squadPlayingCount++;
          squadCourts.add(cm.courtNumber);
        }
      }

      if (cm.levelDiff > 2) {
        levelDiffViolations++;
      }

      // Check squad partner combo & internal fixed pair
      if (ids.every((id) => squadIds.has(id))) {
        const teamASorted = [cm.teamA.player1Id, cm.teamA.player2Id].sort().join("-");
        const teamBSorted = [cm.teamB.player1Id, cm.teamB.player2Id].sort().join("-");
        squadPartnerCombos.add([teamASorted, teamBSorted].sort().join(" vs "));

        if (withInternalPair) {
          const p1InA = cm.teamA.player1Id === "p1" || cm.teamA.player2Id === "p1";
          const p2InA = cm.teamA.player1Id === "p2" || cm.teamA.player2Id === "p2";
          if (p1InA !== p2InA) {
            internalPairSplitViolations++;
          }
        }
      }
    }

    if (squadPlayingCount !== 0 && (squadPlayingCount !== 4 || squadCourts.size !== 1)) {
      squadSplitViolations++;
    }
  }

  let playCountViolations = 0;
  let minPlay = Infinity;
  let maxPlay = 0;
  for (const cnt of playCounts.values()) {
    minPlay = Math.min(minPlay, cnt);
    maxPlay = Math.max(maxPlay, cnt);
    if (cnt < 3 || cnt > 4) playCountViolations++;
  }

  const rotationOk = withInternalPair
    ? internalPairSplitViolations === 0
    : squadPartnerCombos.size >= 2;

  const passed =
    consecutiveViolations === 0 &&
    waitOver2Violations === 0 &&
    squadSplitViolations === 0 &&
    internalPairSplitViolations === 0 &&
    levelDiffViolations === 0 &&
    playCountViolations === 0 &&
    rotationOk;

  console.log(
    `▶ ${totalPlayers} Pemain (${withInternalPair ? "Squad + Pasangan Tetap" : "Squad Acak Posisi"}): ` +
      `${passed ? "✅ PASS" : "❌ FAIL"} | main: ${minPlay}-${maxPlay}x | variasi squad: ${squadPartnerCombos.size} | ` +
      `split=${squadSplitViolations}, pairSplit=${internalPairSplitViolations}, consec=${consecutiveViolations}, wait>2=${waitOver2Violations}, lvlGap>2=${levelDiffViolations}`
  );

  return passed;
}

console.log("========================================================");
console.log("   SIMULASI FITUR SQUAD TETAP (DAYSMASH)");
console.log("========================================================\n");

let allOk = true;
for (const count of [21, 20, 19, 18, 17, 16]) {
  if (!runSquadScenario(count, false)) allOk = false;
  if (!runSquadScenario(count, true)) allOk = false;
}

// Test absent member release
const playersAbsent = createPlayers(16);
playersAbsent[0].isPresent = false; // p1 tidak hadir
const projAbsent = generateMatchProjections(
  playersAbsent,
  4,
  {},
  2,
  {},
  {},
  [],
  [{ id: "sq1", playerIds: ["p1", "p2", "p3", "p4"] }]
);
const absentOk = projAbsent.length === 4 && projAbsent.every((p) => !p.playingPlayerIds.has("p1") && p.playingPlayerIds.size === 8);
console.log(`\n▶ Skenario 1 Anggota Squad Tidak Hadir: ${absentOk ? "✅ PASS" : "❌ FAIL"}`);
if (!absentOk) allOk = false;

// Test Admin in FixedPair & FixedSquad
const playersWithAdmin = createPlayers(15);
playersWithAdmin.unshift({
  id: "admin",
  name: "Admin Host",
  level: null,
  isPresent: true,
  arrivalOrder: 0,
  isAdmin: true,
});
const projAdminSquad = generateMatchProjections(
  playersWithAdmin,
  8,
  {},
  2,
  {},
  {},
  [{ id: "fp_admin", player1Id: "admin", player2Id: "p1" }],
  [{ id: "sq_admin", playerIds: ["admin", "p1", "p2", "p3"] }]
);
const adminPlayCount = projAdminSquad.filter((p) => p.playingPlayerIds.has("admin")).length;
const adminSquadIntact = projAdminSquad.every((proj) => {
  const count = ["admin", "p1", "p2", "p3"].filter((id) => proj.playingPlayerIds.has(id)).length;
  if (count === 0) return true;
  if (count !== 4) return false;
  return proj.courts.some(
    (cm) =>
      cm &&
      [cm.teamA.player1Id, cm.teamA.player2Id, cm.teamB.player1Id, cm.teamB.player2Id].every((id) =>
        ["admin", "p1", "p2", "p3"].includes(id)
      ) &&
      ((cm.teamA.player1Id === "admin" && cm.teamA.player2Id === "p1") ||
        (cm.teamA.player1Id === "p1" && cm.teamA.player2Id === "admin") ||
        (cm.teamB.player1Id === "admin" && cm.teamB.player2Id === "p1") ||
        (cm.teamB.player1Id === "p1" && cm.teamB.player2Id === "admin"))
  );
});
const adminOk = adminPlayCount >= 3 && adminSquadIntact;
console.log(`▶ Skenario Admin di Pasangan & Squad Tetap (main ${adminPlayCount}x): ${adminOk ? "✅ PASS" : "❌ FAIL"}`);
if (!adminOk) allOk = false;

// Test Late Arrival after Match 4 completed (no false WAIT_OVER_2 red badge)
const basePlayersLate = createPlayers(17);
basePlayersLate[16].isPresent = false; // p17 belum datang
const initialProj = generateMatchProjections(basePlayersLate, 8, {}, 2, {}, {}, [], []);
const completed4: Record<number, CompletedMatchInfo> = {};
for (let m = 1; m <= 4; m++) {
  const mp = initialProj[m - 1];
  completed4[m] = {
    matchIndex: m,
    courts: mp.courts,
    playingPlayerIds: Array.from(mp.playingPlayerIds),
    waitingPlayerIds: [...mp.waitingPlayerIds],
  };
}
// Setelah match 4 selesai, p17 datang dan di-checklist hadir
basePlayersLate[16].isPresent = true;
const afterLateProj = generateMatchProjections(
  basePlayersLate,
  8,
  {},
  2,
  completed4,
  {},
  [{ id: "fp_late", player1Id: "p1", player2Id: "p2" }],
  []
);
const lateWarnings = analyzeProjections(afterLateProj, basePlayersLate, [{ id: "fp_late", player1Id: "p1", player2Id: "p2" }]);
const p17FalseWaitOver2 = lateWarnings.filter(
  (w) => w.code === "WAIT_OVER_2" && w.playerIds.includes("p17") && w.matchIndex <= 5
);
const completedUnchanged = [1, 2, 3, 4].every(
  (m) => JSON.stringify(afterLateProj[m - 1].courts) === JSON.stringify(completed4[m].courts)
);
const lateOk = p17FalseWaitOver2.length === 0 && completedUnchanged;
console.log(
  `▶ Skenario Pemain Datang Terlambat setelah M4 & Match Selesai Terkunci: ${lateOk ? "✅ PASS" : "❌ FAIL"}`
);
if (!lateOk) allOk = false;

console.log("\n========================================================");
if (allOk) {
  console.log("🎉 SEMUA SKENARIO SQUAD TETAP BERHASIL!");
} else {
  console.log("⚠️ ADA SKENARIO YANG GAGAL!");
  process.exit(1);
}
