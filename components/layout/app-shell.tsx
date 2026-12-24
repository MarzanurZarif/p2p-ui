'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  Camera,
  Clock,
  Film,
  LayoutDashboard,
  Menu,
  Monitor,
  Moon,
  OctagonX,
  Settings,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTheme } from '@/components/providers/theme-provider';
import { useApp } from '@/components/providers/app-provider';
import { shortenDeviceId } from '@/lib/protocol';

const NAV_ITEMS = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/host', label: 'Host', icon: Camera },
  { href: '/viewer', label: 'Viewer', icon: Monitor },
  { href: '/trusted-devices', label: 'Trusted Devices', icon: ShieldCheck },
  { href: '/sessions', label: 'Sessions', icon: Clock },
  { href: '/recordings', label: 'Recordings', icon: Film },
  { href: '/settings', label: 'Settings', icon: Settings },
] as const;

export function AppShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();
  const {
    identity,
    hostStatus,
    triggerEmergencyStop,
    storageAvailable,
    identityRecoveredWarning,
  } = useApp();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="min-h-screen flex bg-[#F6F8FB] text-[#0F172A] dark:bg-[#090D12] dark:text-[#E6EDF3]">
      {/* Desktop sidebar */}
      <aside className="hidden lg:sticky lg:top-0 lg:h-screen lg:flex lg:w-[244px] lg:shrink-0 lg:flex-col border-r border-slate-200 bg-white dark:border-[#1C2532] dark:bg-[#0C1118]">
        <div className="flex h-16 items-center gap-2.5 px-5 border-b border-slate-200 dark:border-[#1C2532]">
          <Link
            href="/"
            className="flex items-center gap-2.5 text-base font-semibold tracking-tight text-slate-900 dark:text-[#E6EDF3] whitespace-nowrap shrink-0"
          >
            <Activity className="h-5 w-5 text-sky-600 dark:text-sky-400" strokeWidth={2} />
            <span>P2P Monitor</span>
          </Link>
        </div>

        <nav aria-label="Primary" className="flex-1 space-y-1 px-3 py-4 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0',
                  active
                    ? 'bg-sky-50 text-sky-700 dark:bg-[#132030] dark:text-sky-300'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-[#121923] dark:hover:text-slate-100'
                )}
              >
                <Icon className="h-4 w-4 shrink-0" strokeWidth={1.9} />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 px-4 py-4 dark:border-[#1C2532]">
          <div className="text-xs font-medium text-slate-900 dark:text-slate-200 truncate">
            {identity?.deviceName ?? 'Initializing device...'}
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 truncate">
            {identity ? shortenDeviceId(identity.id) : 'Generating Web Crypto key'}
          </div>
        </div>
      </aside>

      {/* Mobile slide-over navigation */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex w-64 max-w-[82vw] flex-col border-r border-slate-200 bg-white dark:border-[#1C2532] dark:bg-[#0C1118]">
            <div className="flex h-16 items-center justify-between px-4 border-b border-slate-200 dark:border-[#1C2532]">
              <div className="flex items-center gap-2 text-base font-semibold tracking-tight">
                <Activity className="h-5 w-5 text-sky-600 dark:text-sky-400" />
                <span>P2P Monitor</span>
              </div>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-[#161E29]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav aria-label="Mobile navigation" className="flex-1 space-y-1 px-3 py-4">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active =
                  item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={cn(
                      'flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                      active
                        ? 'bg-sky-50 text-sky-700 dark:bg-[#132030] dark:text-sky-300'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#121923]'
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-6 dark:border-[#1C2532] dark:bg-[#090D12]/95">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 lg:hidden dark:border-[#1C2532] dark:text-slate-200 dark:hover:bg-[#161E29]"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight text-slate-900 dark:text-[#E6EDF3]">
                {title}
              </h1>
              {subtitle && (
                <p className="hidden sm:block truncate text-xs text-slate-500 dark:text-slate-400">
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {actions}
            {hostStatus.active && (
              <button
                type="button"
                onClick={triggerEmergencyStop}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <OctagonX className="h-4 w-4 shrink-0" />
                <span>Stop Sharing</span>
              </button>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-[#1C2532] dark:text-slate-300 dark:hover:bg-[#161E29] shrink-0 cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Honest transparent sharing banner when Host is actively sharing */}
        {hostStatus.active && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-900 sm:px-6 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200">
            <div className="flex items-center gap-2">
              <span className="inline-block h-2 w-2 rounded-full bg-red-600 dark:bg-red-400" aria-hidden="true" />
              <span className="font-medium">
                {hostStatus.paused ? 'Host sharing paused' : 'Host sharing active'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {hostStatus.viewerCount} viewer{hostStatus.viewerCount === 1 ? '' : 's'} connected
              </span>
              {hostStatus.micTransmitting && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium">Microphone transmitting</span>
                </>
              )}
              {hostStatus.recording && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium">Local recording active</span>
                </>
              )}
              {hostStatus.monitoring && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Motion monitoring on</span>
                </>
              )}
            </div>
            <Link
              href="/host"
              className="font-medium underline underline-offset-2 hover:text-red-700 dark:hover:text-red-100 whitespace-nowrap"
            >
              Open Host controls
            </Link>
          </div>
        )}

        {!storageAvailable && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 sm:px-6 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
            IndexedDB storage is unavailable in this browser context. Device bindings and session history will not persist across reloads.
          </div>
        )}

        {identityRecoveredWarning && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 sm:px-6 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
            Your stored private key could not be recovered, so a new local device identity was generated. Previously paired devices will need to re-pair once.
          </div>
        )}

        <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
