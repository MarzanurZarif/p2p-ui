'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Check,
  Pencil,
  ShieldBan,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useApp } from '@/components/providers/app-provider';
import {
  Button,
  EmptyState,
  Panel,
  PanelHeader,
  ToggleSwitch,
} from '@/components/ui/primitives';
import { shortenDeviceId } from '@/lib/protocol';
import type { PermissionProfile, TrustedDevice } from '@/lib/types';

export function TrustedDevicesView() {
  const {
    trustedDevices,
    sessions,
    renameTrustedDevice,
    updateTrustedPermissions,
    revokeTrustedDevice,
    deleteTrustedDevice,
  } = useApp();

  const [filter, setFilter] = useState<'all' | 'active' | 'revoked'>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingNameId, setEditingNameId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return trustedDevices.filter((d) => {
      if (filter === 'active' && d.revokedAt) return false;
      if (filter === 'revoked' && !d.revokedAt) return false;
      if (
        q &&
        !d.deviceName.toLowerCase().includes(q) &&
        !d.deviceId.toLowerCase().includes(q) &&
        !d.browserInfo.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [trustedDevices, filter, search]);

  const selectedDevice: TrustedDevice | null = useMemo(
    () => trustedDevices.find((d) => d.id === selectedId) ?? filtered[0] ?? null,
    [trustedDevices, selectedId, filtered]
  );

  const deviceHistory = useMemo(() => {
    if (!selectedDevice) return [];
    return sessions.filter(
      (s) =>
        s.hostDeviceId === selectedDevice.deviceId ||
        s.viewerDeviceId === selectedDevice.deviceId
    );
  }, [selectedDevice, sessions]);

  const handlePermissionToggle = async (
    device: TrustedDevice,
    key: keyof Omit<PermissionProfile, 'id' | 'deviceId'>,
    val: boolean
  ) => {
    await updateTrustedPermissions(device.id, {
      ...device.permissionProfile,
      [key]: val,
    });
  };

  const commitRename = async (id: string) => {
    if (nameDraft.trim()) {
      await renameTrustedDevice(id, nameDraft);
    }
    setEditingNameId(null);
    setNameDraft('');
  };

  return (
    <AppShell
      title="Trusted Devices"
      subtitle="Cryptographic peer bindings, per-device permissions, and trust revocation"
      actions={
        <Link
          href="/host"
          className="inline-flex min-h-[38px] items-center rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 dark:bg-sky-500 dark:text-slate-950 whitespace-nowrap shrink-0"
        >
          Pair new device
        </Link>
      }
    >
      <div className="space-y-6">
        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 dark:border-[#1C2532] dark:bg-[#10161F]">
            {(['all', 'active', 'revoked'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === tab
                    ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, ID, or browser…"
            aria-label="Search trusted devices"
            className="w-full sm:w-64 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/50 dark:border-[#1C2532] dark:bg-[#10161F] dark:text-slate-100"
          />
        </div>

        {trustedDevices.length === 0 ? (
          <Panel>
            <EmptyState
              icon={<ShieldCheck className="h-6 w-6" />}
              title="No trusted devices paired yet"
              description="Create a pairing invitation in Host mode or scan a Host QR code in Viewer mode. Once verified, peers stay trusted across reloads without re-entering Room IDs."
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Link
                    href="/host"
                    className="inline-flex min-h-[38px] items-center rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 dark:bg-sky-500 dark:text-slate-950"
                  >
                    Create Host invite
                  </Link>
                  <Link
                    href="/viewer"
                    className="inline-flex min-h-[38px] items-center rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#243040] dark:text-slate-200 dark:hover:bg-[#161E29]"
                  >
                    Pair as Viewer
                  </Link>
                </div>
              }
            />
          </Panel>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Device list */}
            <div className="lg:col-span-7">
              <Panel>
                <PanelHeader
                  title={`Paired devices (${filtered.length})`}
                  description="Select a device to inspect metadata, edit permissions, or revoke trust"
                />
                {filtered.length === 0 ? (
                  <div className="px-5 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                    No devices match the current filter.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-[#1C2532]">
                    {filtered.map((device) => {
                      const isSelected = selectedDevice?.id === device.id;
                      const isEditing = editingNameId === device.id;
                      return (
                        <div
                          key={device.id}
                          className={`px-5 py-4 transition-colors ${
                            isSelected
                              ? 'bg-sky-50/60 dark:bg-[#132030]/60'
                              : 'hover:bg-slate-50 dark:hover:bg-[#141C27]'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              {isEditing ? (
                                <div className="flex items-center gap-2">
                                  <input
                                    type="text"
                                    value={nameDraft}
                                    onChange={(e) => setNameDraft(e.target.value)}
                                    aria-label="New device name"
                                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-sm text-slate-900 dark:border-[#243040] dark:bg-[#0B1017] dark:text-slate-100"
                                  />
                                  <Button
                                    size="sm"
                                    variant="primary"
                                    onClick={() => commitRename(device.id)}
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setEditingNameId(null)}
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </Button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setSelectedId(device.id)}
                                  className="text-left cursor-pointer"
                                >
                                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                    {device.deviceName}
                                  </div>
                                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                                    <span className="font-mono tabular-nums">
                                      {shortenDeviceId(device.deviceId)}
                                    </span>{' '}
                                    · {device.role === 'host' ? 'Host' : 'Viewer'} ·{' '}
                                    {device.revokedAt ? 'Revoked' : device.lastKnownStatus}
                                  </div>
                                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                    {device.deviceType} · {device.browserInfo} · {device.osInfo}
                                  </div>
                                </button>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {!device.revokedAt && (
                                <Link
                                  href={
                                    device.role === 'host'
                                      ? `/viewer?connect=${encodeURIComponent(device.deviceId)}`
                                      : '/host'
                                  }
                                  className="inline-flex min-h-[34px] items-center rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#243040] dark:text-slate-200 dark:hover:bg-[#161E29]"
                                >
                                  Connect
                                </Link>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                aria-label={`Rename ${device.deviceName}`}
                                onClick={() => {
                                  setEditingNameId(device.id);
                                  setNameDraft(device.deviceName);
                                }}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                aria-label={`View details for ${device.deviceName}`}
                                onClick={() => setSelectedId(device.id)}
                              >
                                Details
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Panel>
            </div>

            {/* Selected device details & permissions */}
            <div className="lg:col-span-5">
              {selectedDevice && (
                <Panel>
                  <PanelHeader
                    title={selectedDevice.deviceName}
                    description={`Paired ${new Date(selectedDevice.pairedAt).toLocaleDateString()} · ${
                      selectedDevice.revokedAt ? 'Trust revoked' : 'Trusted peer'
                    }`}
                  />
                  <div className="space-y-5 p-5">
                    <dl className="grid grid-cols-2 gap-3 text-xs">
                      <div>
                        <dt className="text-slate-500 dark:text-slate-400">Device ID</dt>
                        <dd className="mt-0.5 font-mono tabular-nums text-slate-900 dark:text-slate-100 break-all">
                          {selectedDevice.deviceId}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500 dark:text-slate-400">Last connected</dt>
                        <dd className="mt-0.5 text-slate-900 dark:text-slate-100">
                          {selectedDevice.lastConnectedAt
                            ? new Date(selectedDevice.lastConnectedAt).toLocaleString()
                            : 'Never'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500 dark:text-slate-400">Platform</dt>
                        <dd className="mt-0.5 text-slate-900 dark:text-slate-100">
                          {selectedDevice.osInfo} · {selectedDevice.deviceType}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500 dark:text-slate-400">Browser</dt>
                        <dd className="mt-0.5 text-slate-900 dark:text-slate-100">
                          {selectedDevice.browserInfo}
                        </dd>
                      </div>
                    </dl>

                    <div className="border-t border-slate-200 pt-4 dark:border-[#1C2532]">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-1">
                        Granted permissions
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
                        Changes apply immediately to future commands and active sessions.
                      </p>
                      <div className="divide-y divide-slate-100 dark:divide-[#18212D]">
                        {(
                          [
                            ['camera', 'Camera stream', 'Allow video track access'],
                            ['microphone', 'Microphone audio', 'Allow Host audio streaming'],
                            ['twoWayAudio', 'Two-way audio / PTT', 'Allow Viewer voice transmission'],
                            ['location', 'Location sharing', 'Share GPS coordinates when enabled'],
                            ['telemetry', 'Device telemetry', 'Battery, network, and storage metrics'],
                            [
                              'remoteCameraControls',
                              'Remote camera controls',
                              'Switch camera, zoom, focus, exposure, torch',
                            ],
                            [
                              'recordingAccess',
                              'Recording metadata',
                              'Share recording status and event summaries',
                            ],
                          ] as const
                        ).map(([key, label, desc]) => (
                          <ToggleSwitch
                            key={key}
                            label={label}
                            description={desc}
                            checked={Boolean(selectedDevice.permissionProfile[key])}
                            disabled={Boolean(selectedDevice.revokedAt)}
                            onChange={(val) =>
                              handlePermissionToggle(selectedDevice, key, val)
                            }
                          />
                        ))}
                      </div>
                    </div>

                    <div className="border-t border-slate-200 pt-4 dark:border-[#1C2532]">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-2">
                        Connection history ({deviceHistory.length})
                      </h3>
                      {deviceHistory.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          No recorded sessions with this peer yet.
                        </p>
                      ) : (
                        <ul className="space-y-1.5 text-xs">
                          {deviceHistory.slice(0, 5).map((s) => (
                            <li
                              key={s.id}
                              className="flex items-center justify-between gap-2 text-slate-600 dark:text-slate-300"
                            >
                              <span>{new Date(s.startedAt).toLocaleString()}</span>
                              <span className="font-mono text-[11px]">{s.connectionStatus}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4 dark:border-[#1C2532]">
                      {!selectedDevice.revokedAt && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => revokeTrustedDevice(selectedDevice.id)}
                        >
                          <ShieldBan className="h-3.5 w-3.5" />
                          Revoke trust
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => deleteTrustedDevice(selectedDevice.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete binding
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
