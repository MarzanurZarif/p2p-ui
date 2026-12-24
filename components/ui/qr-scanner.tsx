'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, CameraOff, Upload } from 'lucide-react';
import { assembleSignalingChunks, signalingChunkSchema } from '@/lib/protocol';
import type { SignalingChunk } from '@/lib/types';
import { stopStreamTracks } from '@/lib/webrtc/media-stream';
import { Button } from './primitives';

export function QrScanner({
  label = 'Scan QR or paste link / compact / JSON payload',
  placeholder = 'Paste a #signal= share link, p2p1: compact payload, or raw JSON here…',
  submitLabel = 'Import payload',
  onPayload,
}: {
  label?: string;
  placeholder?: string;
  submitLabel?: string;
  onPayload: (payload: string) => void | Promise<void>;
}) {
  const [text, setText] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [chunkProgress, setChunkProgress] = useState<{
    received: number;
    total: number;
    missing: number[];
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const collectedChunksRef = useRef<SignalingChunk[]>([]);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    stopStreamTracks(streamRef.current);
    streamRef.current = null;
    setScanning(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const handleDecoded = useCallback(
    async (raw: string) => {
      const trimmed = raw.trim();
      if (!trimmed) return;
      try {
        const parsed = JSON.parse(trimmed);
        const chunkCheck = signalingChunkSchema.safeParse(parsed);
        if (chunkCheck.success) {
          const chunk = chunkCheck.data as SignalingChunk;
          const existing = collectedChunksRef.current;
          // Reset if a different transfer id arrives
          const filtered =
            existing.length > 0 && existing[0].id === chunk.id ? existing : [];
          if (!filtered.some((c) => c.idx === chunk.idx)) {
            filtered.push(chunk);
          }
          collectedChunksRef.current = filtered;
          const assembled = assembleSignalingChunks(filtered);
          if (assembled.complete) {
            collectedChunksRef.current = [];
            setChunkProgress(null);
            stopCamera();
            setText(assembled.payload);
            await onPayload(assembled.payload);
          } else {
            setChunkProgress({
              received: assembled.received,
              total: assembled.total,
              missing: assembled.missing,
            });
          }
          return;
        }
      } catch {
        // Not a JSON chunk — pass through to caller validation
      }
      stopCamera();
      setText(trimmed);
      await onPayload(trimmed);
    },
    [onPayload, stopCamera]
  );

  const startCameraScan = async () => {
    setScanError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanError('Camera access is not supported in this browser. Paste the JSON payload instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setScanning(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      const tick = () => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (video && canvas && video.readyState >= 2) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(imgData.data, imgData.width, imgData.height);
            if (code?.data) {
              void handleDecoded(code.data);
            }
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      setScanError('Camera permission was denied or unavailable. Use image upload or paste the payload below.');
      stopCamera();
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setScanError(null);
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(bitmap, 0, 0);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imgData.data, imgData.width, imgData.height);
      if (code?.data) {
        await handleDecoded(code.data);
      } else {
        setScanError('No valid QR code found in the selected image.');
      }
    } catch {
      setScanError('Could not read QR code from that file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) {
      setScanError('Paste a signaling payload or scan a QR code first.');
      return;
    }
    setScanError(null);
    await onPayload(text.trim());
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">{label}</span>
        <div className="flex items-center gap-2">
          {!scanning ? (
            <Button size="sm" variant="outline" onClick={startCameraScan}>
              <Camera className="h-3.5 w-3.5" />
              Scan with camera
            </Button>
          ) : (
            <Button size="sm" variant="danger" onClick={stopCamera}>
              <CameraOff className="h-3.5 w-3.5" />
              Stop scanner
            </Button>
          )}
          <label className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-[#243040] dark:text-slate-200 dark:hover:bg-[#161E29] whitespace-nowrap shrink-0">
            <Upload className="h-3.5 w-3.5" />
            <span>QR image</span>
            <input type="file" accept="image/*" onChange={handleImageUpload} className="sr-only" />
          </label>
        </div>
      </div>

      {scanning && (
        <div className="relative overflow-hidden rounded-lg border border-slate-200 bg-black dark:border-[#243040]">
          <video ref={videoRef} playsInline muted className="h-56 w-full object-cover" />
          <canvas ref={canvasRef} className="hidden" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-3 py-2 text-xs text-white">
            Point camera at QR code{chunkProgress ? ` (${chunkProgress.received}/${chunkProgress.total} frames captured)` : '…'}
          </div>
        </div>
      )}

      {chunkProgress && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-200">
          Received {chunkProgress.received} of {chunkProgress.total} QR frames. Missing:{' '}
          {chunkProgress.missing.map((m) => m + 1).join(', ')}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-2.5">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          placeholder={placeholder}
          aria-label={label}
          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-[11px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/50 dark:border-[#243040] dark:bg-[#0B1017] dark:text-slate-100"
        />
        {scanError && (
          <p className="text-xs text-red-600 dark:text-red-400" role="alert">
            {scanError}
          </p>
        )}
        <div className="flex items-center gap-2">
          <Button size="sm" variant="primary" type="submit">
            {submitLabel}
          </Button>
          {text && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setText('');
                setScanError(null);
              }}
            >
              Clear
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
