import { generateMatchProjections, Player, FixedPair } from "../app/page";

/**
 * Skrip Simulasi Pengujian Pasangan Tetap
 *
 * Menguji generateMatchProjections untuk total:
 * 21, 20, 19, 18, 17, dan 16 pemain
 * dengan 4 pasang tetap, 2 lapangan, 8 match.
 *
 * Kriteria pengujian:
 * 1. Tidak ada pemain yang main berturut-turut
 * 2. Semua pemain main 3-4x
 * 3. Menunggu maksimal 2 match berturut-turut
 * 4. Pasangan tetap selalu satu tim dan selalu main di match yang sama
 * 5. Selisih level tim tidak lebih dari 2
 */

function createPlayers(totalCount: number): Player[] {
  const players: Player[] = [];

  // 4 pasangan tetap (p1 & p2, p3 & p4, p5 & p6, p7 & p8)
  const pairLevels = [
    [4, 4], // Pair 1
    [5, 3], // Pair 2
    [4, 3], // Pair 3
    [4, 4], // Pair 4
  ];

  for (let i = 0; i < 4; i++) {
    const p1Id = `p${i * 2 + 1}`;
    const p2Id = `p${i * 2 + 2}`;
    players.push({
      id: p1Id,
      name: `Player_${p1Id}`,
      level: pairLevels[i][0],
      isPresent: true,
      arrivalOrder: i * 2 + 1,
    });
    players.push({
      id: p2Id,
      name: `Player_${p2Id}`,
      level: pairLevels[i][1],
      isPresent: true,
      arrivalOrder: i * 2 + 2,
    });
  }

  // Pemain reguler / single (p9 s/d pTotal)
  const singleLevels = [3, 4, 4, 3, 5, 3, 4, 2, 4, 3, 4, 3, 5];
  for (let i = 9; i <= totalCount; i++) {
    const lvl = singleLevels[(i - 9) % singleLevels.length];
    players.push({
      id: `p${i}`,
      name: `Player_p${i}`,
      level: lvl,
      isPresent: true,
      arrivalOrder: i,
    });
  }

  return players;
}

const fixedPairs: FixedPair[] = [
  { id: "pair_1", player1Id: "p1", player2Id: "p2" },
  { id: "pair_2", player1Id: "p3", player2Id: "p4" },
  { id: "pair_3", player1Id: "p5", player2Id: "p6" },
  { id: "pair_4", player1Id: "p7", player2Id: "p8" },
];

interface ScenarioResult {
  playerCount: number;
  matchesPlayedMin: number;
  matchesPlayedMax: number;
  consecutivePass: boolean;
  matchesCountPass: boolean;
  waitMaxPass: boolean;
  pairTogetherPass: boolean;
  levelDiffPass: boolean;
  allPassed: boolean;
  errors: string[];
}

export function runSimulation(): ScenarioResult[] {
  const counts = [21, 20, 19, 18, 17, 16];
  const results: ScenarioResult[] = [];

  for (const count of counts) {
    const players = createPlayers(count);
    const projections = generateMatchProjections(
      players,
      8,
      {},
      2,
      {},
      {},
      fixedPairs
    );

    const errors: string[] = [];
    const playerHistory = new Map<string, number[]>();
    const matchesPlayed = new Map<string, number>();

    for (const p of players) {
      playerHistory.set(p.id, []);
      matchesPlayed.set(p.id, 0);
    }

    let consecutivePass = true;
    let waitMaxPass = true;
    let pairTogetherPass = true;
    let levelDiffPass = true;

    // Evaluasi setiap match (M1 - M8)
    for (const proj of projections) {
      const m = proj.matchIndex;
      const playingIds = proj.playingPlayerIds;
      const waitingIds = new Set(proj.waitingPlayerIds);

      // 1. Cek main berturut-turut
      for (const pId of playingIds) {
        const hist = playerHistory.get(pId)!;
        if (hist.length > 0 && hist[hist.length - 1] === m - 1) {
          consecutivePass = false;
          errors.push(`Pemain ${pId} main berturut-turut pada M${m-1} dan M${m}`);
        }
        hist.push(m);
        matchesPlayed.set(pId, (matchesPlayed.get(pId) || 0) + 1);
      }

      // 2. Cek menunggu maksimal 2 match
      const waitSnap = proj.waitCountsSnapshot || {};
      for (const wId of waitingIds) {
        const waitCount = waitSnap[wId] ?? 0;
        if (waitCount >= 2) {
          waitMaxPass = false;
          errors.push(`Pemain ${wId} menunggu lebih dari 2 match pada M${m} (waitCount = ${waitCount + 1})`);
        }
      }

      // 3. Cek pasangan tetap: selalu satu tim di lapangan yang sama & match yang sama
      for (const fp of fixedPairs) {
        const p1Playing = playingIds.has(fp.player1Id);
        const p2Playing = playingIds.has(fp.player2Id);

        if (p1Playing !== p2Playing) {
          pairTogetherPass = false;
          errors.push(`M${m}: Pasangan ${fp.id} terpisah status bermain (p1=${p1Playing}, p2=${p2Playing})`);
        }

        if (p1Playing && p2Playing) {
          let foundTogetherInTeam = false;
          for (const cm of (proj.courts || []).filter(Boolean)) {
            if (!cm) continue;
            const inTeamA =
              (cm.teamA.player1Id === fp.player1Id && cm.teamA.player2Id === fp.player2Id) ||
              (cm.teamA.player1Id === fp.player2Id && cm.teamA.player2Id === fp.player1Id);
            const inTeamB =
              (cm.teamB.player1Id === fp.player1Id && cm.teamB.player2Id === fp.player2Id) ||
              (cm.teamB.player1Id === fp.player2Id && cm.teamB.player2Id === fp.player1Id);

            if (inTeamA || inTeamB) {
              foundTogetherInTeam = true;
              break;
            }
          }

          if (!foundTogetherInTeam) {
            pairTogetherPass = false;
            errors.push(`M${m}: Pasangan ${fp.id} tidak berada dalam 1 tim pada lapangan yang sama`);
          }
        }
      }

      // 4. Cek selisih level tim (levelDiff <= 2)
      for (const cm of (proj.courts || []).filter(Boolean)) {
        if (!cm) continue;
        if (cm.levelDiff > 2) {
          levelDiffPass = false;
          errors.push(`M${m} Lapangan ${cm.courtNumber}: Selisih level tim ${cm.levelDiff} > 2`);
        }
      }
    }

    // 5. Cek frekuensi main semua pemain (3 - 4x)
    const countsList = players.map((p) => matchesPlayed.get(p.id) || 0);
    const minPlayed = Math.min(...countsList);
    const maxPlayed = Math.max(...countsList);
    const matchesCountPass = minPlayed >= 3 && maxPlayed <= 4;

    if (!matchesCountPass) {
      errors.push(`Frekuensi bermain di luar rentang 3-4x: min = ${minPlayed}, max = ${maxPlayed}`);
    }

    const allPassed =
      consecutivePass &&
      matchesCountPass &&
      waitMaxPass &&
      pairTogetherPass &&
      levelDiffPass;

    results.push({
      playerCount: count,
      matchesPlayedMin: minPlayed,
      matchesPlayedMax: maxPlayed,
      consecutivePass,
      matchesCountPass,
      waitMaxPass,
      pairTogetherPass,
      levelDiffPass,
      allPassed,
      errors,
    });
  }

  return results;
}

// Eksekusi skrip
const simulationResults = runSimulation();
let totalSuccess = true;

console.log("\n========================================================");
console.log("   HASIL SIMULASI FITUR PASANGAN TETAP (DAYSMASH)");
console.log("   Kondisi: 4 Pasang Tetap, 2 Lapangan, 8 Match");
console.log("========================================================\n");

for (const r of simulationResults) {
  console.log(`▶ Skenario ${r.playerCount} Pemain:`);
  console.log(`  - Bebas main berturut-turut : ${r.consecutivePass ? "✅ PASS" : "❌ FAIL"}`);
  console.log(`  - Semua main 3-4x           : ${r.matchesCountPass ? "✅ PASS" : "❌ FAIL"} (min: ${r.matchesPlayedMin}x, max: ${r.matchesPlayedMax}x)`);
  console.log(`  - Menunggu maksimal 2 match : ${r.waitMaxPass ? "✅ PASS" : "❌ FAIL"}`);
  console.log(`  - Pasangan satu tim & match : ${r.pairTogetherPass ? "✅ PASS" : "❌ FAIL"}`);
  console.log(`  - Selisih level tim <= 2    : ${r.levelDiffPass ? "✅ PASS" : "❌ FAIL"}`);

  if (r.allPassed) {
    console.log(`  => STATUS: ✅ SEMUA ATURAN TERPENUHI\n`);
  } else {
    totalSuccess = false;
    console.log(`  => STATUS: ❌ ADA ATURAN YANG DILANGGAR:`);
    r.errors.forEach((err) => console.log(`     - ${err}`));
    console.log("");
  }
}

console.log("========================================================");
if (totalSuccess) {
  console.log("🎉 SEMUA SKENARIO (21, 20, 19, 18, 17, 16 PEMAIN) BERHASIL!");
} else {
  console.error("⚠️ TERDAPAT SKENARIO YANG GAGAL.");
  process.exit(1);
}
console.log("========================================================\n");

