'use client';

import { detectBrowserEnvironment } from './capabilities';
import { getStorageQuota } from '@/lib/storage/opfs';
import type {
  CameraCapabilitySnapshot,
  LocationSnapshot,
  TelemetrySnapshot,
} from '@/lib/types';

interface BatteryManagerLike {
  level: number;
  charging: boolean;
  chargingTime: number;
  dischargingTime: number;
}

interface NetworkInfoLike {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
  type?: string;
}

export async function collectLocalTelemetry(options: {
  deviceName: string;
  uptimeMs: number;
  includeStorage?: boolean;
  cameraState?: {
    active: boolean;
    facingMode?: string;
    width?: number;
    height?: number;
    frameRate?: number;
    label?: string;
    capabilities?: CameraCapabilitySnapshot;
  } | null;
  audioState?: {
    micActive: boolean;
    transmitting: boolean;
    echoCancellation?: boolean;
    noiseSuppression?: boolean;
    autoGainControl?: boolean;
  } | null;
  recordingState?: {
    active: boolean;
    mode: 'manual' | 'continuous' | 'motion' | 'idle';
    durationMs: number;
    bytesWritten: number;
  } | null;
  motionState?: {
    enabled: boolean;
    lastScore: number;
    lastEventAt: number | null;
    eventCount: number;
  } | null;
  location?: LocationSnapshot | null;
}): Promise<TelemetrySnapshot> {
  const env = detectBrowserEnvironment();
  const nav = navigator as Navigator & {
    getBattery?: () => Promise<BatteryManagerLike>;
    connection?: NetworkInfoLike;
  };

  let battery: TelemetrySnapshot['battery'] = null;
  if (typeof nav.getBattery === 'function') {
    try {
      const bm = await nav.getBattery();
      battery = {
        level: Math.round(bm.level * 100),
        charging: bm.charging,
        chargingTime: Number.isFinite(bm.chargingTime) ? bm.chargingTime : null,
        dischargingTime: Number.isFinite(bm.dischargingTime) ? bm.dischargingTime : null,
      };
    } catch {
      battery = null;
    }
  }

  let network: TelemetrySnapshot['network'] = null;
  if (nav.connection) {
    network = {
      effectiveType: nav.connection.effectiveType,
      downlinkMbps: nav.connection.downlink,
      rttMs: nav.connection.rtt,
      saveData: nav.connection.saveData,
      type: nav.connection.type,
    };
  }

  const storage = options.includeStorage !== false ? await getStorageQuota() : null;

  return {
    capturedAt: Date.now(),
    uptimeMs: options.uptimeMs,
    deviceName: options.deviceName,
    browserInfo: env.browserInfo,
    osInfo: env.osInfo,
    deviceType: env.deviceType,
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    battery,
    network,
    screen: {
      width: typeof window !== 'undefined' ? window.screen.width : 0,
      height: typeof window !== 'undefined' ? window.screen.height : 0,
      pixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio : 1,
      orientation:
        typeof screen !== 'undefined' && screen.orientation?.type
          ? screen.orientation.type
          : 'unknown',
    },
    storage,
    camera: options.cameraState ?? null,
    audio: options.audioState ?? null,
    recording: options.recordingState ?? null,
    motion: options.motionState ?? null,
    location: options.location?.shared ? options.location : null,
  };
}
