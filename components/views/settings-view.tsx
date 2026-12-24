'use client';

import React, { useState } from 'react';
import {
  Check,
  Download,
  KeyRound,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useApp } from '@/components/providers/app-provider';
import { useTheme } from '@/components/providers/theme-provider';
import { Button, Panel, PanelHeader, ToggleSwitch } from '@/components/ui/primitives';
import { exportLocalBackup, importLocalBackup } from '@/lib/storage/db';
import { formatBytes } from '@/lib/protocol';

export function SettingsView() {
  const {
    identity,
    capabilities,
    storageQuota,
    networkSettings,
    recordingSettings,
    updateDeviceName,
    regenerateIdentity,
    updateSettings,
    runRetentionCleanup,
    refreshAll,
  } = useApp();
  const { theme, setTheme } = useTheme();

  const [deviceNameDraft, setDeviceNameDraft] = useState<string | null>(null);
  const [stunText, setStunText] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const effectiveDeviceName = deviceNameDraft ?? identity?.deviceName ?? '';
  const effectiveStunText = stunText ?? networkSettings.stunServers.join('\n');

  const showStatus = (msg: string) => {
    setErrorMsg(null);
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(null), 3500);
  };

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveDeviceName.trim()) {
      setErrorMsg('Device name cannot be empty.');
      return;
    }
    await updateDeviceName(effectiveDeviceName);
    setDeviceNameDraft(null);
    showStatus('Device name updated locally.');
  };

  const handleSaveNetwork = async () => {
    const servers = effectiveStunText
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s.startsWith('stun:') || s.startsWith('stuns:'));
    await updateSettings('network', {
      ...networkSettings,
      stunServers: servers,
    });
    setStunText(null);
    showStatus('Network and ICE settings saved.');
  };

  const handleExport = async () => {
    try {
      const json = await exportLocalBackup();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `p2p-monitor-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showStatus('Exported metadata backup (private keys excluded).');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const result = await importLocalBackup(text);
      await refreshAll();
      showStatus(
        `Imported ${result.trustedDevices} devices, ${result.sessions} sessions, and ${result.events} events.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Backup import failed.');
    } finally {
      e.target.value = '';
    }
  };

  const handleCleanup = async () => {
    const count = await runRetentionCleanup();
    showStatus(`Removed ${count} expired unbookmarked recording${count === 1 ? '' : 's'}.`);
  };

  return (
    <AppShell
      title="Settings"
      subtitle="Device identity, optional STUN networking, storage quotas, and browser capability report"
    >
      <div className="space-y-6">
        {statusMsg && (
          <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-200">
            {statusMsg}
          </div>
        )}
        {errorMsg && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-900 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200"
          >
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Device identity */}
          <Panel>
            <PanelHeader
              title="Device identity"
              description="Web Crypto ECDSA P-256 identity key stored in IndexedDB"
            />
            <div className="space-y-4 p-5">
              <form onSubmit={handleSaveName} className="space-y-2">
                <label
                  htmlFor="device-name-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Display name
                </label>
                <div className="flex gap-2">
                  <input
                    id="device-name-input"
                    type="text"
                    value={effectiveDeviceName}
                    onChange={(e) => setDeviceNameDraft(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500/50 dark:border-[#243040] dark:bg-[#0B1017] dark:text-slate-100"
                  />
                  <Button type="submit" variant="primary" size="md">
                    <Check className="h-4 w-4" />
                    Save
                  </Button>
                </div>
              </form>

              <dl className="space-y-2 border-t border-slate-200 pt-4 text-xs dark:border-[#1C2532]">
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Unique Device ID</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-slate-900 dark:text-slate-100 break-all">
                    {identity?.id ?? '—'}
                  </dd>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Key extractable</dt>
                    <dd className="mt-0.5 text-slate-900 dark:text-slate-100">
                      {identity?.nonExtractable ? 'No (non-extractable)' : 'Pending'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Key persistence</dt>
                    <dd className="mt-0.5 text-slate-900 dark:text-slate-100">
                      {identity?.privateKeyStored ? 'IndexedDB CryptoKey' : 'Session memory'}
                    </dd>
                  </div>
                </div>
              </dl>

              <div className="border-t border-slate-200 pt-4 dark:border-[#1C2532]">
                <Button size="sm" variant="outline" onClick={regenerateIdentity}>
                  <KeyRound className="h-3.5 w-3.5" />
                  Regenerate identity keypair
                </Button>
                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Regenerating rotates your cryptographic fingerprint. All trusted peers must re-pair afterward.
                </p>
              </div>
            </div>
          </Panel>

          {/* Appearance & WebRTC networking */}
          <Panel>
            <PanelHeader
              title="Appearance & networking"
              description="Theme preference and optional STUN configuration"
            />
            <div className="space-y-4 p-5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    Interface theme
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Dark-first console or crisp light workspace
                  </div>
                </div>
                <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-[#243040] dark:bg-[#0B1017]">
                  <button
                    type="button"
                    onClick={() => setTheme('dark')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                      theme === 'dark'
                        ? 'bg-sky-500 text-slate-950'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Dark
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme('light')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                      theme === 'light'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Light
                  </button>
                </div>
              </div>

              <div className="border-t border-slate-200 pt-3 dark:border-[#1C2532]">
                <ToggleSwitch
                  label="Enable optional STUN servers"
                  description="Off by default for pure LAN/host-only ICE. Enable to discover reflexive public addresses across different Wi-Fi networks."
                  checked={networkSettings.useStun}
                  onChange={(val) =>
                    updateSettings('network', { ...networkSettings, useStun: val })
                  }
                />
                <ToggleSwitch
                  label="Adaptive quality hints"
                  description="Prefer lower bitrate constraints automatically when packet loss rises."
                  checked={networkSettings.adaptiveQuality}
                  onChange={(val) =>
                    updateSettings('network', { ...networkSettings, adaptiveQuality: val })
                  }
                />

                <div className="mt-3 space-y-2">
                  <label
                    htmlFor="stun-textarea"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    STUN server URLs (one per line)
                  </label>
                  <textarea
                    id="stun-textarea"
                    rows={2}
                    value={effectiveStunText}
                    onChange={(e) => setStunText(e.target.value)}
                    disabled={!networkSettings.useStun}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-50 dark:border-[#243040] dark:bg-[#0B1017] dark:text-slate-100"
                  />
                  <Button size="sm" variant="outline" onClick={handleSaveNetwork}>
                    Save network settings
                  </Button>
                </div>
                <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                  Note: Direct P2P without TURN relay cannot traverse symmetric NATs or strict corporate firewalls.
                </p>
              </div>
            </div>
          </Panel>

          {/* Storage, retention & backup */}
          <Panel>
            <PanelHeader
              title="Local storage & backup"
              description="OPFS and IndexedDB usage, retention cleanup, and JSON backup"
            />
            <div className="space-y-4 p-5">
              <div className="space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Browser usage</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {formatBytes(storageQuota.usageBytes)} /{' '}
                    {storageQuota.quotaBytes > 0 ? formatBytes(storageQuota.quotaBytes) : 'Unknown'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Large-file backend</span>
                  <span className="text-slate-900 dark:text-slate-100">
                    {storageQuota.opfsSupported ? 'OPFS (Origin Private File System)' : 'IndexedDB Blob store'}
                  </span>
                </div>
              </div>

              <div className="space-y-2 border-t border-slate-200 pt-4 dark:border-[#1C2532]">
                <label
                  htmlFor="retention-days"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Recording retention policy (days)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="retention-days"
                    type="number"
                    min={1}
                    max={365}
                    value={recordingSettings.retentionDays}
                    onChange={(e) =>
                      updateSettings('recording', {
                        ...recordingSettings,
                        retentionDays: Math.max(1, Number(e.target.value) || 14),
                      })
                    }
                    className="w-24 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs tabular-nums text-slate-900 dark:border-[#243040] dark:bg-[#0B1017] dark:text-slate-100"
                  />
                  <Button size="sm" variant="outline" onClick={handleCleanup}>
                    <Trash2 className="h-3.5 w-3.5" />
                    Clean up expired clips
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4 dark:border-[#1C2532]">
                <Button size="sm" variant="primary" onClick={handleExport}>
                  <Download className="h-3.5 w-3.5" />
                  Export metadata backup
                </Button>
                <label className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer dark:border-[#243040] dark:text-slate-200 dark:hover:bg-[#161E29]">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Import backup</span>
                  <input type="file" accept="application/json" onChange={handleImport} className="sr-only" />
                </label>
                <Button size="sm" variant="ghost" onClick={refreshAll}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh
                </Button>
              </div>
            </div>
          </Panel>

          {/* Honest browser capability report */}
          <Panel>
            <PanelHeader
              title="Browser capability report"
              description="Live detection of APIs available in this browser — no simulated support"
            />
            <div className="divide-y divide-slate-200 px-5 py-1 text-xs dark:divide-[#1C2532]">
              {(
                [
                  ['WebRTC (RTCPeerConnection)', capabilities.webrtc],
                  ['Web Crypto API (ECDSA / AES-GCM)', capabilities.webCrypto],
                  ['IndexedDB persistence', capabilities.indexedDB],
                  ['OPFS (large local recordings)', capabilities.opfs],
                  ['Camera & microphone (getUserMedia)', capabilities.mediaDevices],
                  ['MediaRecorder API', capabilities.mediaRecorder],
                  ['Battery Status API', capabilities.batteryApi],
                  ['Network Information API', capabilities.networkInfoApi],
                  ['Geolocation API', capabilities.geolocationApi],
                  ['Picture-in-Picture', capabilities.pictureInPicture],
                  ['Fullscreen API', capabilities.fullscreenApi],
                  ['Native BarcodeDetector', capabilities.barcodeDetector],
                  ['StorageManager.estimate()', capabilities.storageManager],
                  ['Secure context (HTTPS / localhost)', capabilities.isSecureContext],
                ] as const
              ).map(([label, supported]) => (
                <div key={label} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="text-slate-700 dark:text-slate-300">{label}</span>
                  <span
                    className={`font-medium ${
                      supported
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {supported ? 'Supported' : 'Unsupported'}
                  </span>
                </div>
              ))}
              <div className="py-2.5">
                <div className="text-slate-700 dark:text-slate-300">
                  Supported MediaRecorder formats ({capabilities.supportedMimeTypes.length})
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 break-all">
                  {capabilities.supportedMimeTypes.length > 0
                    ? capabilities.supportedMimeTypes.join(', ')
                    : 'None detected in this browser.'}
                </div>
              </div>
            </div>
          </Panel>
        </div>
      </div>
    </AppShell>
  );
}
