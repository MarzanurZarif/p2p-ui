'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Download,
  Film,
  Image as ImageIcon,
  Play,
  Scissors,
  Trash2,
} from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useApp } from '@/components/providers/app-provider';
import { Button, EmptyState, Panel, PanelHeader } from '@/components/ui/primitives';
import { readRecordingBlob } from '@/lib/storage/opfs';
import { formatBytes, formatDuration } from '@/lib/protocol';
import type { RecordingRecord, RecordingType } from '@/lib/types';

const TYPE_FILTERS: { id: 'all' | RecordingType; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'manual', label: 'Manual' },
  { id: 'continuous', label: 'Continuous' },
  { id: 'motion', label: 'Motion' },
  { id: 'viewer', label: 'Viewer' },
  { id: 'screenshot', label: 'Screenshots' },
];

export function RecordingsView() {
  const { recordings, events, updateRecordingMeta, deleteRecording, runRetentionCleanup } = useApp();

  const [typeFilter, setTypeFilter] = useState<'all' | RecordingType>('all');
  const [dateFilter, setDateFilter] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [useDateFilter, setUseDateFilter] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [loadingBlob, setLoadingBlob] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimEndSec, setTrimEndSec] = useState(0);
  const [trimming, setTrimming] = useState(false);
  const [trimMessage, setTrimMessage] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return recordings.filter((rec) => {
      if (typeFilter !== 'all' && rec.recordingType !== typeFilter) return false;
      if (useDateFilter && dateFilter) {
        const recDate = new Date(rec.startTime).toISOString().slice(0, 10);
        if (recDate !== dateFilter) return false;
      }
      if (q) {
        const hay = `${rec.label ?? ''} ${rec.sourceDeviceName} ${rec.recordingType}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [recordings, typeFilter, useDateFilter, dateFilter, search]);

  const selected: RecordingRecord | null = useMemo(
    () => recordings.find((r) => r.id === selectedId) ?? filtered[0] ?? null,
    [recordings, selectedId, filtered]
  );

  // Load selected blob on demand (never preload all video blobs into memory)
  const selectedFileId = selected?.id ?? null;
  const selectedFileRef = selected?.fileReference ?? null;
  const selectedBackend = selected?.storageLocation ?? null;

  useEffect(() => {
    let activeUrl: string | null = null;
    let cancelled = false;
    if (!selectedFileId || !selectedFileRef || !selectedBackend) {
      return;
    }
    const rafId = requestAnimationFrame(() => {
      if (!cancelled) {
        setLoadingBlob(true);
        setTrimMessage(null);
      }
    });
    readRecordingBlob(selectedFileRef, selectedBackend)
      .then((blob) => {
        if (cancelled) return;
        if (blob) {
          activeUrl = URL.createObjectURL(blob);
          setMediaUrl(activeUrl);
        } else {
          setMediaUrl(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingBlob(false);
      });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [selectedFileId, selectedFileRef, selectedBackend]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  // 24-hour timeline markers for the chosen date
  const dayStartMs = useMemo(() => {
    const d = new Date(`${dateFilter}T00:00:00`);
    return Number.isNaN(d.getTime()) ? new Date().setHours(0, 0, 0, 0) : d.getTime();
  }, [dateFilter]);
  const dayEndMs = dayStartMs + 24 * 60 * 60 * 1000;

  const timelineClips = useMemo(() => {
    return recordings
      .filter((r) => r.endTime >= dayStartMs && r.startTime <= dayEndMs)
      .map((r) => {
        const left = Math.max(0, ((r.startTime - dayStartMs) / (24 * 60 * 60 * 1000)) * 100);
        const width = Math.max(
          0.6,
          ((Math.min(dayEndMs, r.endTime) - Math.max(dayStartMs, r.startTime)) /
            (24 * 60 * 60 * 1000)) *
            100
        );
        return { rec: r, left, width };
      });
  }, [recordings, dayStartMs, dayEndMs]);

  const timelineMotionEvents = useMemo(() => {
    return events
      .filter(
        (e) =>
          e.eventType === 'motion_detected' &&
          e.timestamp >= dayStartMs &&
          e.timestamp <= dayEndMs
      )
      .map((e) => ({
        ev: e,
        left: Math.max(0, Math.min(99.5, ((e.timestamp - dayStartMs) / (24 * 60 * 60 * 1000)) * 100)),
      }));
  }, [events, dayStartMs, dayEndMs]);

  const handleDownload = async (rec: RecordingRecord) => {
    const blob = await readRecordingBlob(rec.fileReference, rec.storageLocation);
    if (!blob) {
      setTrimMessage('Recording file could not be read from local storage.');
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = rec.fileReference;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportTrim = async () => {
    const video = videoRef.current;
    if (!selected || !video || !mediaUrl) return;
    if (trimEndSec <= trimStartSec) {
      setTrimMessage('End time must be after start time.');
      return;
    }
    const captureFn = (video as HTMLVideoElement & { captureStream?: () => MediaStream })
      .captureStream;
    if (typeof captureFn !== 'function' || typeof MediaRecorder === 'undefined') {
      setTrimMessage(
        'In-browser clip trimming is unsupported on this browser. Use Export full file instead.'
      );
      return;
    }
    setTrimming(true);
    setTrimMessage('Capturing trimmed segment in real time…');
    try {
      video.currentTime = trimStartSec;
      await new Promise<void>((resolve) => {
        const onSeek = () => {
          video.removeEventListener('seeked', onSeek);
          resolve();
        };
        video.addEventListener('seeked', onSeek);
      });
      const stream = captureFn.call(video);
      const chunks: BlobPart[] = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      const done = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || 'video/webm' }));
      });
      recorder.start();
      await video.play();
      const durationMs = Math.max(500, (trimEndSec - trimStartSec) * 1000);
      await new Promise((r) => setTimeout(r, durationMs));
      video.pause();
      recorder.stop();
      const trimmedBlob = await done;
      const url = URL.createObjectURL(trimmedBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `trimmed-${selected.id}.webm`;
      a.click();
      URL.revokeObjectURL(url);
      setTrimMessage(`Exported trimmed clip (${formatBytes(trimmedBlob.size)}).`);
    } catch {
      setTrimMessage('Trim failed on this browser codec. Try downloading the full clip.');
    } finally {
      setTrimming(false);
    }
  };

  return (
    <AppShell
      title="Recordings"
      subtitle="Local-only library, 24-hour event timeline, playback, and retention controls"
      actions={
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            const count = await runRetentionCleanup();
            setTrimMessage(`Retention cleanup removed ${count} clip${count === 1 ? '' : 's'}.`);
          }}
        >
          Run cleanup
        </Button>
      }
    >
      <div className="space-y-6">
        {/* 24-hour timeline */}
        <Panel>
          <PanelHeader
            title="24-hour timeline"
            description="Recording intervals and motion-event markers stored locally"
            action={
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                  aria-label="Timeline date"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-[#243040] dark:bg-[#0B1017] dark:text-slate-100"
                />
                <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useDateFilter}
                    onChange={(e) => setUseDateFilter(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Filter list
                </label>
              </div>
            }
          />
          <div className="p-5 space-y-2">
            <div className="relative h-12 w-full rounded-lg border border-slate-200 bg-slate-100 dark:border-[#243040] dark:bg-[#0B1017] overflow-hidden">
              {[0, 6, 12, 18].map((hr) => (
                <div
                  key={hr}
                  style={{ left: `${(hr / 24) * 100}%` }}
                  className="pointer-events-none absolute inset-y-0 border-l border-slate-300/60 dark:border-[#1E2A3A]"
                />
              ))}
              {timelineClips.map(({ rec, left, width }) => (
                <button
                  key={rec.id}
                  type="button"
                  title={`${rec.recordingType} · ${new Date(rec.startTime).toLocaleTimeString()}`}
                  aria-label={`Select ${rec.recordingType} recording at ${new Date(rec.startTime).toLocaleTimeString()}`}
                  onClick={() => setSelectedId(rec.id)}
                  style={{ left: `${left}%`, width: `${width}%` }}
                  className={`absolute top-2 bottom-2 rounded cursor-pointer transition-opacity hover:opacity-100 ${
                    rec.recordingType === 'motion'
                      ? 'bg-amber-500/85'
                      : rec.recordingType === 'viewer'
                        ? 'bg-emerald-500/80'
                        : rec.recordingType === 'screenshot'
                          ? 'bg-violet-500/85'
                          : 'bg-sky-500/85'
                  } ${selected?.id === rec.id ? 'ring-2 ring-white dark:ring-slate-100' : 'opacity-80'}`}
                />
              ))}
              {timelineMotionEvents.map(({ ev, left }) => (
                <div
                  key={ev.id}
                  title={`Motion event · ${new Date(ev.timestamp).toLocaleTimeString()}`}
                  style={{ left: `${left}%` }}
                  className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-amber-400"
                />
              ))}
            </div>
            <div className="flex justify-between font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
              <span>00:00</span>
              <span>06:00</span>
              <span>12:00</span>
              <span>18:00</span>
              <span>24:00</span>
            </div>
            <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
              <span>Manual / Continuous (blue)</span>
              <span>·</span>
              <span>Motion events (amber)</span>
              <span>·</span>
              <span>Viewer clips (green)</span>
              <span>·</span>
              <span>Screenshots (violet)</span>
            </div>
          </div>
        </Panel>

        {/* Filter bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 dark:border-[#1C2532] dark:bg-[#10161F]">
            {TYPE_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTypeFilter(f.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  typeFilter === f.id
                    ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search clips or devices…"
            aria-label="Search recordings"
            className="w-full sm:w-64 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/50 dark:border-[#1C2532] dark:bg-[#10161F] dark:text-slate-100"
          />
        </div>

        {recordings.length === 0 ? (
          <Panel>
            <EmptyState
              icon={<Film className="h-6 w-6" />}
              title="Your local recording library is empty"
              description="Recordings and screenshots captured in Host or Viewer mode are stored locally in OPFS or IndexedDB and appear here immediately."
            />
          </Panel>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* List */}
            <div className="lg:col-span-5">
              <Panel>
                <PanelHeader title={`Clips & captures (${filtered.length})`} />
                {filtered.length === 0 ? (
                  <div className="px-5 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                    No recordings match your filter.
                  </div>
                ) : (
                  <div className="max-h-[520px] divide-y divide-slate-200 overflow-y-auto dark:divide-[#1C2532]">
                    {filtered.map((rec) => (
                      <button
                        key={rec.id}
                        type="button"
                        onClick={() => setSelectedId(rec.id)}
                        className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
                          selected?.id === rec.id
                            ? 'bg-sky-50/70 dark:bg-[#132030]/70'
                            : 'hover:bg-slate-50 dark:hover:bg-[#141C27]'
                        }`}
                      >
                        <div className="h-14 w-20 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-900 flex items-center justify-center dark:border-[#243040]">
                          {rec.thumbnailDataUrl ? (
                            <img
                              src={rec.thumbnailDataUrl}
                              alt={rec.label || rec.recordingType}
                              className="h-full w-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          ) : rec.recordingType === 'screenshot' ? (
                            <ImageIcon className="h-5 w-5 text-slate-400" />
                          ) : (
                            <Play className="h-5 w-5 text-slate-400" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                            {rec.label || `${rec.recordingType} capture`}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {rec.recordingType} · {rec.storageLocation.toUpperCase()} ·{' '}
                            {formatBytes(rec.fileSize)}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                            {new Date(rec.startTime).toLocaleString()}
                            {rec.recordingType !== 'screenshot' &&
                              ` · ${formatDuration(rec.durationMs)}`}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </Panel>
            </div>

            {/* Player & inspector */}
            <div className="lg:col-span-7">
              {selected && (
                <Panel>
                  <PanelHeader
                    title={selected.label || `${selected.recordingType} capture`}
                    description={`${selected.sourceDeviceName} · ${new Date(
                      selected.startTime
                    ).toLocaleString()} · ${selected.integrityStatus}`}
                    action={
                      <Button
                        size="sm"
                        variant={selected.bookmarked ? 'primary' : 'outline'}
                        onClick={() =>
                          updateRecordingMeta(selected.id, { bookmarked: !selected.bookmarked })
                        }
                      >
                        <Bookmark className="h-3.5 w-3.5" />
                        {selected.bookmarked ? 'Bookmarked' : 'Bookmark'}
                      </Button>
                    }
                  />
                  <div className="space-y-4 p-5">
                    <div className="overflow-hidden rounded-lg border border-slate-200 bg-black aspect-video flex items-center justify-center dark:border-[#243040]">
                      {loadingBlob ? (
                        <div className="text-xs text-slate-400">Reading from local storage…</div>
                      ) : !mediaUrl ? (
                        <div className="text-xs text-slate-400 px-6 text-center">
                          Binary file missing from {selected.storageLocation.toUpperCase()} storage.
                        </div>
                      ) : selected.recordingType === 'screenshot' ? (
                        <img
                          src={mediaUrl}
                          alt={selected.label || 'Screenshot'}
                          className="h-full w-full object-contain"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <video
                          ref={videoRef}
                          src={mediaUrl}
                          controls
                          playsInline
                          className="h-full w-full object-contain"
                        />
                      )}
                    </div>

                    {selected.recordingType !== 'screenshot' && (
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-[#1C2532]">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-slate-500 dark:text-slate-400">Playback speed</span>
                          {[0.5, 1, 1.5, 2].map((speed) => (
                            <button
                              key={speed}
                              type="button"
                              onClick={() => setPlaybackRate(speed)}
                              className={`rounded-md px-2 py-1 font-mono text-xs cursor-pointer ${
                                playbackRate === speed
                                  ? 'bg-sky-600 text-white dark:bg-sky-500 dark:text-slate-950'
                                  : 'bg-slate-100 text-slate-700 dark:bg-[#18212D] dark:text-slate-300'
                              }`}
                            >
                              {speed}x
                            </button>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <label className="text-slate-500 dark:text-slate-400">
                            Start (s)
                            <input
                              type="number"
                              min={0}
                              value={trimStartSec}
                              onChange={(e) => setTrimStartSec(Math.max(0, Number(e.target.value) || 0))}
                              className="ml-1.5 w-16 rounded border border-slate-200 bg-white px-2 py-1 font-mono text-xs dark:border-[#243040] dark:bg-[#0B1017]"
                            />
                          </label>
                          <label className="text-slate-500 dark:text-slate-400">
                            End (s)
                            <input
                              type="number"
                              min={1}
                              value={trimEndSec}
                              onChange={(e) => setTrimEndSec(Math.max(1, Number(e.target.value) || 1))}
                              className="ml-1.5 w-16 rounded border border-slate-200 bg-white px-2 py-1 font-mono text-xs dark:border-[#243040] dark:bg-[#0B1017]"
                            />
                          </label>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={trimming || !mediaUrl}
                            onClick={handleExportTrim}
                          >
                            <Scissors className="h-3.5 w-3.5" />
                            Trim
                          </Button>
                        </div>
                      </div>
                    )}

                    {trimMessage && (
                      <p className="text-xs text-sky-700 dark:text-sky-300">{trimMessage}</p>
                    )}

                    <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                      <div>
                        <dt className="text-slate-500 dark:text-slate-400">File size</dt>
                        <dd className="mt-0.5 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {formatBytes(selected.fileSize)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500 dark:text-slate-400">MIME type</dt>
                        <dd className="mt-0.5 font-mono text-slate-900 dark:text-slate-100 truncate">
                          {selected.mimeType}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500 dark:text-slate-400">Storage</dt>
                        <dd className="mt-0.5 text-slate-900 dark:text-slate-100 uppercase">
                          {selected.storageLocation}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500 dark:text-slate-400">Duration</dt>
                        <dd className="mt-0.5 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {selected.recordingType === 'screenshot'
                            ? 'Still image'
                            : formatDuration(selected.durationMs)}
                        </dd>
                      </div>
                    </dl>

                    <div className="flex flex-wrap items-center gap-2 pt-2">
                      <Button size="sm" variant="primary" onClick={() => handleDownload(selected)}>
                        <Download className="h-3.5 w-3.5" />
                        Export file
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => {
                          void deleteRecording(selected.id);
                          setSelectedId(null);
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete recording
                      </Button>
                    </div>
                  </div>
                </Panel>
              )}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
