'use client';

import React, { useEffect, useRef, useState } from 'react';

/**
 * Real Web Audio API RMS level meter. Displays actual microphone or remote stream energy — zero fake bars.
 */
export function AudioLevelMeter({
  stream,
  label = 'Audio level',
  bars = 16,
}: {
  stream: MediaStream | null;
  label?: string;
  bars?: number;
}) {
  const [level, setLevel] = useState(0);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (!stream || stream.getAudioTracks().length === 0) {
      const id = requestAnimationFrame(() => setLevel(0));
      return () => cancelAnimationFrame(id);
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    let closed = false;
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.75;
      source.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (closed) return;
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / data.length);
        // Scale gently for readable visual response
        setLevel(Math.min(1, rms * 3.8));
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      // Browser blocked AudioContext or track ended
    }

    return () => {
      closed = true;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (ctx) void ctx.close().catch(() => {});
      audioCtxRef.current = null;
    };
  }, [stream]);

  const activeBars = Math.round(level * bars);

  return (
    <div className="flex items-center gap-2" aria-label={`${label}: ${Math.round(level * 100)}%`}>
      <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">{label}</span>
      <div className="flex items-center gap-0.5 h-3.5" aria-hidden="true">
        {Array.from({ length: bars }).map((_, idx) => {
          const lit = idx < activeBars;
          const color = !lit
            ? 'bg-slate-200 dark:bg-[#1E2A3A]'
            : idx >= bars * 0.8
              ? 'bg-red-500'
              : idx >= bars * 0.55
                ? 'bg-amber-400'
                : 'bg-sky-500';
          return <span key={idx} className={`w-1 h-full rounded-[1px] transition-colors ${color}`} />;
        })}
      </div>
      <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400 w-7 text-right">
        {Math.round(level * 100)}%
      </span>
    </div>
  );
}
