'use client';

import React, { useMemo, useState } from 'react';
import { Clock, Trash2 } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useApp } from '@/components/providers/app-provider';
import { Button, EmptyState, Panel, PanelHeader } from '@/components/ui/primitives';
import { formatDuration, shortenDeviceId } from '@/lib/protocol';

export function SessionsView() {
  const { sessions, events, clearHistory } = useApp();
  const [tab, setTab] = useState<'sessions' | 'events'>('sessions');
  const [search, setSearch] = useState('');

  const filteredSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sessions.filter((s) => {
      if (!q) return true;
      return (
        s.remoteDeviceName.toLowerCase().includes(q) ||
        s.roomId.toLowerCase().includes(q) ||
        s.connectionStatus.toLowerCase().includes(q)
      );
    });
  }, [sessions, search]);

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((e) => {
      if (!q) return true;
      return (
        e.summary.toLowerCase().includes(q) ||
        e.eventType.toLowerCase().includes(q)
      );
    });
  }, [events, search]);

  return (
    <AppShell
      title="Sessions"
      subtitle="Local session history and unified security and monitoring events"
      actions={
        (sessions.length > 0 || events.length > 0) && (
          <Button size="sm" variant="outline" onClick={clearHistory}>
            <Trash2 className="h-3.5 w-3.5" />
            Clear history
          </Button>
        )
      }
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 dark:border-[#1C2532] dark:bg-[#10161F]">
            <button
              type="button"
              onClick={() => setTab('sessions')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'sessions'
                  ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              Sessions ({sessions.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('events')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'events'
                  ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              Event timeline ({events.length})
            </button>
          </div>

          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tab === 'sessions' ? 'Search sessions…' : 'Search events…'}
            aria-label="Filter history"
            className="w-full sm:w-64 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/50 dark:border-[#1C2532] dark:bg-[#10161F] dark:text-slate-100"
          />
        </div>

        {tab === 'sessions' ? (
          <Panel>
            <PanelHeader
              title="Session records"
              description="Stored exclusively in IndexedDB on this browser"
            />
            {filteredSessions.length === 0 ? (
              <EmptyState
                icon={<Clock className="h-5 w-5" />}
                title="No matching sessions"
                description="Completed and attempted peer connections will appear here automatically."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-500 dark:border-[#1C2532] dark:text-slate-400">
                    <tr>
                      <th className="px-5 py-3 font-medium">Peer</th>
                      <th className="px-4 py-3 font-medium">Role</th>
                      <th className="px-4 py-3 font-medium">Room</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Quality</th>
                      <th className="px-4 py-3 font-medium">Started</th>
                      <th className="px-5 py-3 font-medium text-right">Duration</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#1C2532]">
                    {filteredSessions.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-[#141C27]">
                        <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                          {s.remoteDeviceName}
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300 capitalize">
                          {s.role}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {s.roomId}
                        </td>
                        <td className="px-4 py-3 text-slate-700 dark:text-slate-200 capitalize">
                          {s.connectionStatus}
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300 capitalize">
                          {s.connectionQuality}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {new Date(s.startedAt).toLocaleString()}
                        </td>
                        <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                          {formatDuration(s.durationMs)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        ) : (
          <Panel>
            <PanelHeader
              title="Unified event timeline"
              description="Pairing approvals, identity checks, motion triggers, recordings, and emergency stops"
            />
            {filteredEvents.length === 0 ? (
              <EmptyState
                icon={<Clock className="h-5 w-5" />}
                title="No events recorded"
                description="Security and monitoring activity will be logged locally as you use Host and Viewer modes."
              />
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-[#1C2532]">
                {filteredEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5"
                  >
                    <div className="min-w-0">
                      <div className="text-sm text-slate-900 dark:text-slate-100">{ev.summary}</div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {ev.eventType.replace(/_/g, ' ')} ·{' '}
                        <span className="font-mono tabular-nums">
                          {shortenDeviceId(ev.deviceId)}
                        </span>
                      </div>
                    </div>
                    <div className="shrink-0 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {new Date(ev.timestamp).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        )}
      </div>
    </AppShell>
  );
}
