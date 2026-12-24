'use client';

import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Check, ChevronLeft, ChevronRight, Copy, Download, Link2 } from 'lucide-react';
import { chunkSignalingPayload, MAX_QR_CHUNK_CHARS } from '@/lib/protocol';
import { generateSecureId } from '@/lib/crypto/identity';
import { buildShareableSignalUrl, compressSignalingPayload } from '@/lib/webrtc/compact-codec';
import { Button } from './primitives';

export function QrDisplay({
  payload,
  title,
  subtitle,
  targetPath = '/viewer',
  chunkSize = MAX_QR_CHUNK_CHARS,
}: {
  payload: string;
  title?: string;
  subtitle?: string;
  targetPath?: '/host' | '/viewer';
  chunkSize?: number;
}) {
  const [transferId] = useState(() => generateSecureId('q', 4));
  const [useCompression, setUseCompression] = useState(true);
  const [compactInfo, setCompactInfo] = useState<{ encoded: string; compressed: boolean; ratio: number }>({
    encoded: payload,
    compressed: false,
    ratio: 1,
  });
  const [currentIdx, setCurrentIdx] = useState(0);
  const [autoCycle, setAutoCycle] = useState(false);
  const [dataUrl, setDataUrl] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [copiedMode, setCopiedMode] = useState<'none' | 'payload' | 'link' | 'json'>('none');

  useEffect(() => {
    let cancelled = false;
    if (!payload) return;
    if (!useCompression) {
      const id = requestAnimationFrame(() => {
        if (!cancelled) setCompactInfo({ encoded: payload, compressed: false, ratio: 1 });
      });
      return () => {
        cancelled = true;
        cancelAnimationFrame(id);
      };
    }
    compressSignalingPayload(payload).then((res) => {
      if (!cancelled) setCompactInfo(res);
    });
    return () => {
      cancelled = true;
    };
  }, [payload, useCompression]);

  const effectivePayload = compactInfo.encoded || payload;
  const isSegmented = effectivePayload.length > chunkSize;
  const chunks = useMemo(() => {
    if (!effectivePayload) return [];
    if (!isSegmented) return [effectivePayload];
    return chunkSignalingPayload(effectivePayload, transferId, chunkSize).map((c) => JSON.stringify(c));
  }, [effectivePayload, isSegmented, transferId, chunkSize]);

  const safeIdx = chunks.length > 0 ? Math.min(currentIdx, chunks.length - 1) : 0;

  useEffect(() => {
    if (!autoCycle || chunks.length <= 1) return;
    const timer = setInterval(() => {
      setCurrentIdx((prev) => (prev + 1) % chunks.length);
    }, 1400);
    return () => clearInterval(timer);
  }, [autoCycle, chunks.length]);

  const activeText = chunks[safeIdx] ?? '';

  useEffect(() => {
    let cancelled = false;
    if (!activeText) return;
    QRCode.toDataURL(activeText, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 260,
      color: { dark: '#090D12', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) {
          setDataUrl(url);
          setError(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('Payload exceeds QR capacity. Use Copy share link or Copy raw JSON below.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeText]);

  const flashCopy = (mode: 'payload' | 'link' | 'json') => {
    setCopiedMode(mode);
    setTimeout(() => setCopiedMode('none'), 1800);
  };

  const handleCopyPayload = async () => {
    try {
      await navigator.clipboard.writeText(effectivePayload);
      flashCopy('payload');
    } catch {
      setError('Clipboard access denied. Select the text manually below.');
    }
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(payload);
      flashCopy('json');
    } catch {
      setError('Clipboard access denied. Select the text manually below.');
    }
  };

  const handleCopyShareLink = async () => {
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const url = buildShareableSignalUrl(origin, targetPath, effectivePayload);
      await navigator.clipboard.writeText(url);
      flashCopy('link');
    } catch {
      setError('Clipboard access denied. Copy the compact payload instead.');
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `p2p-monitor-signal-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!payload) return null;

  return (
    <div className="space-y-3">
      {(title || subtitle) && (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            {title && (
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
            )}
            {subtitle && (
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
            )}
          </div>
          <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={useCompression}
              onChange={(e) => setUseCompression(e.target.checked)}
              className="rounded border-slate-300"
            />
            Gzip compact QR
            {compactInfo.compressed && (
              <span className="font-mono text-sky-600 dark:text-sky-400">
                ({Math.round((1 - compactInfo.ratio) * 100)}% smaller)
              </span>
            )}
          </label>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-4 items-start">
        <div className="shrink-0 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-[#243040]">
          {error ? (
            <div className="flex h-[220px] w-[220px] items-center justify-center p-4 text-center text-xs text-amber-700">
              {error}
            </div>
          ) : activeText && dataUrl ? (
            <img
              src={dataUrl}
              alt={
                isSegmented
                  ? `QR segment ${safeIdx + 1} of ${chunks.length}`
                  : 'Signaling QR code'
              }
              className="h-[220px] w-[220px] object-contain"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="flex h-[220px] w-[220px] items-center justify-center text-xs text-slate-500">
              Generating QR…
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-3 w-full">
          {isSegmented && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-[#1C2532] dark:bg-[#0D131B]">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  Segmented QR transfer
                </span>
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Frame {safeIdx + 1} of {chunks.length}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Payload ({effectivePayload.length} chars) spans {chunks.length} QR frames. Step through every frame or copy the shareable link.
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setCurrentIdx((i) => (i - 1 + chunks.length) % chunks.length)}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Prev
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setCurrentIdx((i) => (i + 1) % chunks.length)}
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant={autoCycle ? 'primary' : 'outline'}
                  onClick={() => setAutoCycle((a) => !a)}
                >
                  {autoCycle ? 'Stop cycle' : 'Auto-cycle'}
                </Button>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              {compactInfo.compressed
                ? `Gzip compact payload (${effectivePayload.length} chars · raw JSON ${payload.length} chars)`
                : `Full structured signaling payload (${payload.length} chars)`}
            </label>
            <textarea
              readOnly
              value={effectivePayload}
              rows={isSegmented ? 4 : 3}
              aria-label="Full signaling payload"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500/50 dark:border-[#243040] dark:bg-[#0B1017] dark:text-slate-200"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="primary" onClick={handleCopyShareLink}>
              {copiedMode === 'link' ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
              {copiedMode === 'link' ? 'Link copied' : 'Copy share link'}
            </Button>
            <Button size="sm" variant="outline" onClick={handleCopyPayload}>
              {copiedMode === 'payload' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedMode === 'payload' ? 'Copied' : compactInfo.compressed ? 'Copy compact' : 'Copy payload'}
            </Button>
            {compactInfo.compressed && (
              <Button size="sm" variant="ghost" onClick={handleCopyJson}>
                {copiedMode === 'json' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedMode === 'json' ? 'Copied JSON' : 'Copy raw JSON'}
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={handleDownloadJson}>
              <Download className="h-3.5 w-3.5" />
              Export JSON
            </Button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Share links place the payload in the URL fragment (<span className="font-mono">#signal=</span>) so it stays client-side and is never sent to any server.
          </p>
        </div>
      </div>
    </div>
  );
}
