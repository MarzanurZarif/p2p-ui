'use client';

import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Camera,
  Clock,
  Film,
  Monitor,
  ShieldCheck,
} from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useApp } from '@/components/providers/app-provider';
import { EmptyState, Panel, PanelHeader } from '@/components/ui/primitives';
import { formatBytes, formatDuration, shortenDeviceId } from '@/lib/protocol';

export function DashboardView() {
  const {
    initialized,
    identity,
    capabilities,
    trustedDevices,
    activeConnectionCount,
    sessions,
    recordings,
    hostStatus,
    storageQuota,
  } = useApp();

  const activeTrusted = trustedDevices.filter((d) => !d.revokedAt);
  const recentSessions = sessions.slice(0, 5);
  const recentRecordings = recordings.slice(0, 5);
  const hasPairedDevices = activeTrusted.length > 0;

  return (
    <AppShell
      title="Dashboard"
      subtitle="Direct browser-to-browser device monitoring with local-first storage"
    >
      <div className="space-y-6">
        {/* Prominent Host & Viewer role selection */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Link
            href="/host"
            className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 transition-colors hover:border-sky-500/60 dark:border-[#1C2532] dark:bg-[#10161F] dark:hover:border-sky-500/60"
          >
            <div>
              <div className="flex items-center justify-between gap-4">
                <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-sky-50 text-sky-700 dark:bg-[#132030] dark:text-sky-400">
                  <Camera className="h-5 w-5" />
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {hostStatus.active ? 'Sharing active' : 'Standby'}
                </span>
              </div>
              <h2 className="mt-5 text-xl font-semibold tracking-tight text-slate-900 dark:text-[#E6EDF3]">
                Host
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                Start sharing this device&apos;s available camera, microphone, location, telemetry, and local motion recording with explicitly approved Viewers.
              </p>
            </div>
            <div className="mt-6 flex items-center gap-2 text-sm font-medium text-sky-700 dark:text-sky-400">
              <span>{hostStatus.active ? 'Manage active Host session' : 'Start Host mode'}</span>
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </div>
          </Link>

          <Link
            href="/viewer"
            className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 transition-colors hover:border-sky-500/60 dark:border-[#1C2532] dark:bg-[#10161F] dark:hover:border-sky-500/60"
          >
            <div>
              <div className="flex items-center justify-between gap-4">
                <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-slate-800 dark:bg-[#18212D] dark:text-slate-200">
                  <Monitor className="h-5 w-5" />
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {hasPairedDevices ? `${activeTrusted.length} paired` : 'Ready to pair'}
                </span>
              </div>
              <h2 className="mt-5 text-xl font-semibold tracking-tight text-slate-900 dark:text-[#E6EDF3]">
                Viewer
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                {hasPairedDevices
                  ? 'Reconnect to a previously paired Host using WebRTC QR or manual signaling, monitor live streams, and review authorized device metrics.'
                  : 'Connect to another device by scanning a Host pairing QR code or exchanging a signed WebRTC offer/answer payload.'}
              </p>
            </div>
            <div className="mt-6 flex items-center gap-2 text-sm font-medium text-sky-700 dark:text-sky-400">
              <span>{hasPairedDevices ? 'Connect to paired Host' : 'Open Viewer & pair'}</span>
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </div>
          </Link>
        </div>

        {/* Summary metrics strip — real local data only */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 dark:border-[#1C2532] dark:bg-[#10161F]">
            <div className="text-xs text-slate-500 dark:text-slate-400">Trusted devices</div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-[#E6EDF3]">
              {initialized ? activeTrusted.length : '—'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 dark:border-[#1C2532] dark:bg-[#10161F]">
            <div className="text-xs text-slate-500 dark:text-slate-400">Active connections</div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-[#E6EDF3]">
              {activeConnectionCount}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 dark:border-[#1C2532] dark:bg-[#10161F]">
            <div className="text-xs text-slate-500 dark:text-slate-400">Sessions recorded</div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-[#E6EDF3]">
              {initialized ? sessions.length : '—'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 dark:border-[#1C2532] dark:bg-[#10161F]">
            <div className="text-xs text-slate-500 dark:text-slate-400">Local recordings</div>
            <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-[#E6EDF3]">
              {initialized ? recordings.length : '—'}
            </div>
          </div>
        </div>

        {/* Device status & capabilities overview */}
        <Panel>
          <PanelHeader
            title="Current device status"
            description="Cryptographic identity and real browser capabilities detected locally"
            action={
              <Link
                href="/settings"
                className="text-xs font-medium text-sky-700 hover:underline dark:text-sky-400 whitespace-nowrap"
              >
                Manage identity
              </Link>
            }
          />
          <div className="grid grid-cols-1 divide-y divide-slate-200 md:grid-cols-3 md:divide-x md:divide-y-0 dark:divide-[#1C2532]">
            <div className="px-5 py-4 space-y-1">
              <div className="text-xs text-slate-500 dark:text-slate-400">Identity</div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {identity?.deviceName ?? 'Initializing…'}
              </div>
              <div className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {identity ? shortenDeviceId(identity.id) : '—'} ·{' '}
                {identity?.nonExtractable ? 'Non-extractable ECDSA P-256' : 'Key pending'}
              </div>
            </div>

            <div className="px-5 py-4 space-y-1">
              <div className="text-xs text-slate-500 dark:text-slate-400">Core APIs</div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                WebRTC {capabilities.webrtc ? 'available' : 'unsupported'} · Crypto{' '}
                {capabilities.webCrypto ? 'available' : 'unsupported'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                MediaRecorder {capabilities.mediaRecorder ? 'supported' : 'unsupported'} ·{' '}
                {capabilities.supportedMimeTypes.length} format
                {capabilities.supportedMimeTypes.length === 1 ? '' : 's'} ·{' '}
                {capabilities.isSecureContext ? 'Secure context' : 'Insecure context'}
              </div>
            </div>

            <div className="px-5 py-4 space-y-1">
              <div className="text-xs text-slate-500 dark:text-slate-400">Local storage</div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {storageQuota.opfsSupported ? 'OPFS + IndexedDB ready' : 'IndexedDB storage'}
              </div>
              <div className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {storageQuota.quotaBytes > 0
                  ? `${formatBytes(storageQuota.usageBytes)} used of ${formatBytes(storageQuota.quotaBytes)}`
                  : 'Quota estimate unavailable'}
              </div>
            </div>
          </div>
        </Panel>

        {/* Recent sessions & recordings */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Panel>
            <PanelHeader
              title="Recent sessions"
              description="Local history of WebRTC pairing and monitoring sessions"
              action={
                <Link
                  href="/sessions"
                  className="text-xs font-medium text-sky-700 hover:underline dark:text-sky-400 whitespace-nowrap"
                >
                  View all
                </Link>
              }
            />
            {recentSessions.length === 0 ? (
              <EmptyState
                icon={<Clock className="h-5 w-5" />}
                title="No sessions yet"
                description="Start a Host pairing invitation or connect as a Viewer to record your first direct session."
                action={
                  <Link
                    href="/trusted-devices"
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#243040] dark:text-slate-200 dark:hover:bg-[#161E29]"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Trusted devices
                  </Link>
                }
              />
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-[#1C2532]">
                {recentSessions.map((sess) => (
                  <div key={sess.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                        {sess.remoteDeviceName}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {sess.role === 'host' ? 'Hosted' : 'Viewed'} · {sess.connectionStatus} ·{' '}
                        {new Date(sess.startedAt).toLocaleString()}
                      </div>
                    </div>
                    <div className="shrink-0 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                      {formatDuration(sess.durationMs)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel>
            <PanelHeader
              title="Recent recordings"
              description="Manual clips, continuous segments, motion events, and screenshots"
              action={
                <Link
                  href="/recordings"
                  className="text-xs font-medium text-sky-700 hover:underline dark:text-sky-400 whitespace-nowrap"
                >
                  Open library
                </Link>
              }
            />
            {recentRecordings.length === 0 ? (
              <EmptyState
                icon={<Film className="h-5 w-5" />}
                title="No recordings stored locally"
                description="Recordings stay exclusively on this device in OPFS or IndexedDB. Nothing is ever uploaded to a server."
                action={
                  <Link
                    href="/host"
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#243040] dark:text-slate-200 dark:hover:bg-[#161E29]"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    Open Host recorder
                  </Link>
                }
              />
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-[#1C2532]">
                {recentRecordings.map((rec) => (
                  <div key={rec.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                        {rec.label || `${rec.recordingType} capture`}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {rec.recordingType} · {rec.storageLocation.toUpperCase()} ·{' '}
                        {new Date(rec.startTime).toLocaleString()}
                      </div>
                    </div>
                    <div className="shrink-0 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                      {formatBytes(rec.fileSize)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>

        {/* Adaptive notice for first-time setup */}
        {!hasPairedDevices && initialized && (
          <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 dark:border-[#1C2532] dark:bg-[#10161F]">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              How serverless pairing works
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400 max-w-3xl">
              P2P Monitor has no backend server or database. On your Host device, open Host mode and create a time-limited pairing invitation QR code. On your Viewer device, open Viewer mode to scan it, generate a signed WebRTC offer, and exchange the answer. Once approved, both browsers save the remote public identity in IndexedDB for future direct reconnections without re-entering room codes.
            </p>
          </div>
        )}
      </div>
    </AppShell>
  );
}
