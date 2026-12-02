import { NextResponse } from "next/server";

const OPENROUTER_API_URL = "https://openrouter.ai/api/v1/chat/completions";

// Model dapat di-override via env AI_MODEL. Default nvidia/nemotron-3.5-super-vl:free (gratis di OpenRouter)
const MODEL = process.env.AI_MODEL || "nvidia/nemotron-3.5-super-vl:free";

// Model cadangan jika model utama rate-limited atau gagal
const FALLBACK_MODEL = "google/gemma-4-26b-a4b-it:free";

export const runtime = "nodejs";

interface PlayerCtx {
  id: string;
  name: string;
  level: number | null;
  isPresent: boolean;
  arrivalOrder: number;
  isAdmin?: boolean;
}

interface FixedPairCtx {
  player1Id: string;
  player2Id: string;
}

interface FixedSquadCtx {
  playerIds: string[];
}

interface MatchOverrideCtx {
  courts?: Record<number, { teamA: [string, string]; teamB: [string, string] }>;
  overriddenCourts?: Record<number, boolean>;
  emptyCourts?: Record<number, boolean>;
  courtSwaps?: Record<number, string>;
  court1?: { teamA: [string, string]; teamB: [string, string] };
  court2?: { teamA: [string, string]; teamB: [string, string] };
  court3?: { teamA: [string, string]; teamB: [string, string] };
  court4?: { teamA: [string, string]; teamB: [string, string] };
  court5?: { teamA: [string, string]; teamB: [string, string] };
}

interface WarningCtx {
  matchIndex: number;
  courtNumber?: number;
  playerIds: string[];
  message: string;
  severity: "red" | "yellow";
}

interface AnalyzeContext {
  players: PlayerCtx[];
  courtCount: number;
  projectedMatchCount: number;
  overrides: Record<number, MatchOverrideCtx>;
  warnings: WarningCtx[];
  fixedPairs?: FixedPairCtx[];
  fixedSquads?: FixedSquadCtx[];
}

interface RequestBody {
  message: string;
  context: AnalyzeContext;
}

function buildSystemPrompt(context: AnalyzeContext): string {
  return `
Anda adalah asisten AI untuk aplikasi DaySmash — pengatur rotasi bulu tangkis ganda.

Konteks aplikasi saat ini:
- Jumlah pemain: ${context.players.length}
- Jumlah lapangan: ${context.courtCount}
- Total match yang diproyeksikan: ${context.projectedMatchCount}
- Pemain admin (bebas level): ${context.players.filter((p) => p.isAdmin).length}

Daftar pemain (id, nama, level, hadir, urutan kedatangan):
${context.players.map((p) => `- ${p.id}: ${p.name} (level ${p.level ?? "null"}, hadir: ${p.isPresent}, urutan: ${p.arrivalOrder})`).join("\n") ?? "(kosong)"}

Pasangan tetap:
${context.fixedPairs?.map((fp) => `- ${fp.player1Id} & ${fp.player2Id}`).join("\n") ?? "(tidak ada)"}

Squad tetap:
${context.fixedSquads?.map((fs) => `- ${fs.playerIds.join(", ")}`).join("\n") ?? "(tidak ada)"}

Override manual per match:
${JSON.stringify(context.overrides ?? {}, null, 2)}

Peringatan yang terdeteksi saat ini:
${context.warnings.map((w) => `- Match ${w.matchIndex} ${w.courtNumber ? "Court " + w.courtNumber : ""}: ${w.message} (${w.severity})`).join("\n") ?? "(tidak ada)"}

Tugas Anda:
1. Menganalisis pertanyaan atau kasus yang diajukan pengguna berdasarkan konteks di atas.
2. Jika memungkinkan, berikan rekomendasi konkret (misal: pindahkan pemain X ke court Y pada match Z, ubah pasangan, dll.).
3. Jelaskan dampak rekomendasi tersebut (apa yang akan terpengaruh: waktu tunggu, level balance, pasangan lain, dll.).
4. Akhiri dengan pertanyaan konfirmasi: "Apakah Anda ingin saya menerapkan rekomendasi ini?"

Jawab dalam bahasa Indonesia, singkat, jelas, dan berorientasi pada aksi. Jangan mengabaikan keterbatasan data (misal jika tidak cukup pemain untuk dianalisis, katakan jelas).
`.trim();
}

async function callOpenRouter(model: string, systemPrompt: string, message: string, apiKey: string): Promise<string> {
  const res = await fetch(OPENROUTER_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: message },
      ],
      temperature: 0.5,
      max_tokens: 1000,
    }),
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(`OpenRouter API error (${res.status}): ${errorText}`);
  }

  const data = await res.json();

  // Tangani refusal (model menolak menjawab tanpa error HTTP)
  if (data.choices?.[0]?.message?.refusal) {
    throw new Error(`Model menolak menjawab: ${data.choices[0].message.refusal}`);
  }

  const content = data.choices?.[0]?.message?.content;
  if (!content || content.trim().length === 0) {
    throw new Error("Model mengembalikan respons kosong");
  }

  return content;
}

export async function POST(req: Request) {
  try {
    const apiKey = process.env.OPENROUTER_API_KEY;

    if (!apiKey) {
      return NextResponse.json(
        { error: "OPENROUTER_API_KEY tidak dikonfigurasi di server" },
        { status: 500 }
      );
    }

    const body: RequestBody = await req.json();
    const { message, context } = body;

    if (!message || typeof message !== "string") {
      return NextResponse.json(
        { error: "Pesan harus berupa string" },
        { status: 400 }
      );
    }

    const systemPrompt = buildSystemPrompt(context);

    let lastError: Error | null = null;

    // Coba model utama, lalu fallback jika gagal
    for (const model of [MODEL, FALLBACK_MODEL]) {
      try {
        const aiMessage = await callOpenRouter(model, systemPrompt, message, apiKey);
        return NextResponse.json({ reply: aiMessage, model });
      } catch (err: unknown) {
        lastError = err as Error;
        // Jika rate-limited, coba model fallback
        if ((err as Error).message?.includes("429") || (err as Error).message?.includes("rate-limited")) {
          continue;
        }
        // Jika model tidak valid, coba fallback
        if ((err as Error).message?.includes("not a valid model ID")) {
          continue;
        }
        // Error lain, langsung lempar
        throw err;
      }
    }

    // Semua model gagal
    return NextResponse.json(
      { error: lastError?.message ?? "Maaf, AI tidak dapat memberikan jawaban saat ini. Coba lagi beberapa saat." },
      { status: 503 }
    );
  } catch (err: unknown) {
    const errMessage = err instanceof Error ? err.message : "Terjadi kesalahan saat menghubungi AI";
    return NextResponse.json(
      { error: errMessage },
      { status: 500 }
    );
  }
}
