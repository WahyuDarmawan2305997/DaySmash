"use client";

import React, { useState, useCallback } from "react";
import type { Player, FixedPair, FixedSquad, MatchOverride, ProjectionWarning } from "@/lib/types";

interface AIAssistantProps {
  isOpen: boolean;
  onClose: () => void;
  context: {
    players: Player[];
    courtCount: number;
    projectedMatchCount: number;
    overrides: Record<number, MatchOverride>;
    warnings: ProjectionWarning[];
    fixedPairs?: FixedPair[];
    fixedSquads?: FixedSquad[];
  };
  onApplyRecommendation: (recommendation: string) => void;
}

export function AIAssistant({
  isOpen,
  onClose,
  context,
  onApplyRecommendation,
}: AIAssistantProps) {
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [aiReply, setAiReply] = useState("");
  const [showApply, setShowApply] = useState(false);

  const handleSend = useCallback(async () => {
    if (!input.trim()) return;

    setIsLoading(true);
    setShowApply(false);

    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: input, context }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setAiReply(`❌ Gagal menghubungi AI: ${err?.error ?? "Kesalahan tidak diketahui"}`);
        setIsLoading(false);
        return;
      }

      const data = await res.json();
      setAiReply(data.reply || "Maaf, AI tidak memberikan jawaban.");
      setShowApply(true);
    } catch (err: unknown) {
      const errMessage = err instanceof Error ? err.message : "Tidak diketahui";
      setAiReply(`❌ Terjadi kesalahan: ${errMessage}`);
    } finally {
      setIsLoading(false);
    }
  }, [input, context]);

  const handleApply = () => {
    if (aiReply) {
      onApplyRecommendation(aiReply);
    }
    onClose();
  };

  if (!isOpen) return null;

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50"
        onClick={onClose}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
        aria-hidden="true"
      />

      {/* Sidebar Drawer */}
      <aside
        className="fixed right-0 top-0 h-full w-full md:w-96 bg-white border-l border-slate-200 shadow-2xl z-50 flex flex-col transform transition-transform duration-300 ease-in-out md:translate-x-0"
        role="dialog"
        aria-modal="true"
        aria-label="Asisten AI DaySmash"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 bg-[#4C586B] text-white">
          <div className="flex items-center gap-2">
            <div className="w-2 h-2 rounded-full bg-[#7ED1B3]" />
            <span className="font-semibold text-sm">Asisten AI DaySmash</span>
          </div>
          <button
            onClick={onClose}
            className="text-white hover:bg-white/10 rounded p-1.5 transition"
            aria-label="Tutup asisten AI"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Pertanyaan pengguna */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-slate-600 uppercase tracking-wider">
              Ajukan pertanyaan
            </label>
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Contoh: Saya merasa kasian pada player 12 karena selalu bermain dengan level di bawahnya..."
              rows={3}
              className="w-full rounded-lg border border-slate-300 bg-slate-50/50 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#7ED1B3] transition resize-none disabled:opacity-50"
              disabled={isLoading}
            />
            <button
              onClick={handleSend}
              disabled={isLoading || !input.trim()}
              className="w-full py-2.5 rounded-lg font-medium transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              style={
                isLoading || !input.trim()
                  ? { backgroundColor: "#4C586B", color: "#9CA3AF" }
                  : { backgroundColor: "#7ED1B3", color: "#133E32" }
              }
            >
              {isLoading ? (
                <>
                  <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l7-7.007z" />
                  </svg>
                  Mengirim...
                </>
              ) : (
                "Kirim"
              )}
            </button>
          </div>

          {/* Jawaban AI */}
          {aiReply && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-600 uppercase tracking-wider">
                  Rekomendasi AI
                </span>
                {showApply && (
                  <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 font-bold border border-emerald-200">
                    Siap diterapkan
                  </span>
                )}
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-800 whitespace-pre-wrap break-words">
                {aiReply}
              </div>
              {showApply && (
                <div className="flex gap-2">
                  <button
                    onClick={handleApply}
                    className="flex-1 py-2.5 rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700 transition flex items-center justify-center gap-2"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                    Terapkan
                  </button>
                  <button
                    onClick={() => setShowApply(false)}
                    className="flex-1 py-2.5 rounded-lg border border-slate-300 text-slate-600 font-medium hover:bg-slate-50 transition"
                  >
                    Batalkan
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-4 border-t border-slate-200 bg-slate-50 text-center">
          <p className="text-[10px] text-slate-500">
            AI memberikan saran. Verifikasi sebelum menerapkan.
          </p>
        </div>
      </aside>
    </>
  );
}
