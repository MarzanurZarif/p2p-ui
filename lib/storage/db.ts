'use client';

import Dexie, { type Table } from 'dexie';
import type {
  AppSettingsGroup,
  DeviceIdentity,
  EventRecord,
  GeneralSettings,
  LocationSettings,
  MotionSettings,
  NetworkSettings,
  PairingInviteRecord,
  PermissionProfile,
  RecordingRecord,
  RecordingSettings,
  SessionRecord,
  TrustedDevice,
} from '@/lib/types';

export interface StoredCryptoKeyRecord {
  id: string; // 'identity_private' | 'identity_public'
  key: CryptoKey;
  storedAt: number;
}

export interface FallbackBlobRecord {
  id: string;
  blob: Blob;
  mimeType: string;
  size: number;
  createdAt: number;
}

class P2PMonitorDB extends Dexie {
  deviceIdentity!: Table<DeviceIdentity, string>;
  cryptoKeys!: Table<StoredCryptoKeyRecord, string>;
  trustedDevices!: Table<TrustedDevice, string>;
  pairingInvites!: Table<PairingInviteRecord, string>;
  sessions!: Table<SessionRecord, string>;
  permissionProfiles!: Table<PermissionProfile, string>;
  recordings!: Table<RecordingRecord, string>;
  events!: Table<EventRecord, string>;
  appSettings!: Table<AppSettingsGroup, string>;
  recordingBlobs!: Table<FallbackBlobRecord, string>;

  constructor() {
    super('p2p_monitor_local_db');

    this.version(1).stores({
      deviceIdentity: 'id, lastActiveAt',
      cryptoKeys: 'id',
      trustedDevices: 'id, deviceId, role, pairedAt, lastConnectedAt, revokedAt',
      pairingInvites: 'id, roomId, status, createdAt, expiresAt',
      sessions: 'id, roomId, hostDeviceId, viewerDeviceId, startedAt, connectionStatus',
      permissionProfiles: 'id, deviceId',
      recordings: 'id, sessionId, deviceId, recordingType, startTime, bookmarked',
      events: 'id, sessionId, deviceId, eventType, timestamp',
      appSettings: 'id, category',
      recordingBlobs: 'id, createdAt',
    });

    // Future schema migration slot (v2 adds storageLocation index)
    this.version(2)
      .stores({
        deviceIdentity: 'id, lastActiveAt',
        cryptoKeys: 'id',
        trustedDevices: 'id, deviceId, role, pairedAt, lastConnectedAt, revokedAt',
        pairingInvites: 'id, roomId, status, createdAt, expiresAt',
        sessions: 'id, roomId, hostDeviceId, viewerDeviceId, startedAt, connectionStatus',
        permissionProfiles: 'id, deviceId',
        recordings: 'id, sessionId, deviceId, recordingType, startTime, bookmarked, storageLocation',
        events: 'id, sessionId, deviceId, eventType, timestamp',
        appSettings: 'id, category',
        recordingBlobs: 'id, createdAt',
      })
      .upgrade(async (tx) => {
        await tx
          .table('recordings')
          .toCollection()
          .modify((rec: Partial<RecordingRecord>) => {
            if (!rec.integrityStatus) rec.integrityStatus = 'verified';
            if (!rec.storageLocation) rec.storageLocation = 'indexeddb';
          });
      });

    // v3 ensures existing v1/v2 browser databases gain the createdAt index on pairingInvites
    this.version(3).stores({
      deviceIdentity: 'id, lastActiveAt',
      cryptoKeys: 'id',
      trustedDevices: 'id, deviceId, role, pairedAt, lastConnectedAt, revokedAt',
      pairingInvites: 'id, roomId, status, createdAt, expiresAt',
      sessions: 'id, roomId, hostDeviceId, viewerDeviceId, startedAt, connectionStatus',
      permissionProfiles: 'id, deviceId',
      recordings: 'id, sessionId, deviceId, recordingType, startTime, bookmarked, storageLocation',
      events: 'id, sessionId, deviceId, eventType, timestamp',
      appSettings: 'id, category',
      recordingBlobs: 'id, createdAt',
    });
  }
}

let dbInstance: P2PMonitorDB | null = null;

export function isIndexedDBAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

export function getDB(): P2PMonitorDB | null {
  if (!isIndexedDBAvailable()) return null;
  if (!dbInstance) {
    dbInstance = new P2PMonitorDB();
  }
  return dbInstance;
}

export const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
  theme: 'dark',
  autoLockMinutes: 0,
  confirmEmergencyStop: false,
};

export const DEFAULT_NETWORK_SETTINGS: NetworkSettings = {
  stunServers: ['stun:stun.l.google.com:19302'],
  useStun: false, // Optional: direct host/LAN ICE works with zero external infra
  iceGatheringTimeoutMs: 4500,
  adaptiveQuality: true,
  heartbeatIntervalMs: 3000,
};

export const DEFAULT_RECORDING_SETTINGS: RecordingSettings = {
  mode: 'manual',
  videoBitsPerSecond: 1_500_000,
  includeAudio: true,
  maxDurationMinutes: 30,
  segmentMinutes: 5,
  retentionDays: 14,
  maxStorageMB: 512,
  preferredMimeType: '',
  postEventSeconds: 10,
};

export const DEFAULT_MOTION_SETTINGS: MotionSettings = {
  enabled: false,
  sensitivity: 55,
  pixelThreshold: 28,
  areaThresholdPercent: 3.5,
  minEventIntervalMs: 5000,
  consecutiveFrames: 2,
  zones: [
    {
      id: 'zone_full',
      label: 'Full Frame',
      x: 0.05,
      y: 0.05,
      w: 0.9,
      h: 0.9,
      enabled: true,
    },
  ],
};

export const DEFAULT_LOCATION_SETTINGS: LocationSettings = {
  enabled: false,
  updateIntervalMs: 10_000,
  highAccuracy: true,
};

export async function exportLocalBackup(): Promise<string> {
  const db = getDB();
  if (!db) throw new Error('IndexedDB is not available in this browser.');
  const [trustedDevices, sessions, events, recordings, appSettings, permissionProfiles] =
    await Promise.all([
      db.trustedDevices.toArray(),
      db.sessions.toArray(),
      db.events.toArray(),
      db.recordings.toArray(),
      db.appSettings.toArray(),
      db.permissionProfiles.toArray(),
    ]);

  // Never export non-extractable private keys or plaintext secrets
  return JSON.stringify(
    {
      schemaVersion: 2,
      exportedAt: Date.now(),
      note: 'Private device identity keys are intentionally excluded from backups.',
      trustedDevices,
      permissionProfiles,
      sessions,
      events,
      recordings: recordings.map((r) => ({ ...r, integrityStatus: r.integrityStatus })),
      appSettings,
    },
    null,
    2
  );
}

export async function importLocalBackup(jsonText: string): Promise<{
  trustedDevices: number;
  sessions: number;
  events: number;
  settings: number;
}> {
  const db = getDB();
  if (!db) throw new Error('IndexedDB is not available in this browser.');

  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== 2) {
    throw new Error('Unsupported backup format or schema version.');
  }

  let tdCount = 0;
  let sessCount = 0;
  let evCount = 0;
  let setCount = 0;

  await db.transaction(
    'rw',
    [db.trustedDevices, db.permissionProfiles, db.sessions, db.events, db.appSettings],
    async () => {
      if (Array.isArray(parsed.trustedDevices)) {
        for (const item of parsed.trustedDevices) {
          if (item && typeof item === 'object' && 'id' in item && 'deviceId' in item) {
            await db.trustedDevices.put(item as TrustedDevice);
            tdCount++;
          }
        }
      }
      if (Array.isArray(parsed.permissionProfiles)) {
        for (const item of parsed.permissionProfiles) {
          if (item && typeof item === 'object' && 'id' in item && 'deviceId' in item) {
            await db.permissionProfiles.put(item as PermissionProfile);
          }
        }
      }
      if (Array.isArray(parsed.sessions)) {
        for (const item of parsed.sessions) {
          if (item && typeof item === 'object' && 'id' in item && 'startedAt' in item) {
            await db.sessions.put(item as SessionRecord);
            sessCount++;
          }
        }
      }
      if (Array.isArray(parsed.events)) {
        for (const item of parsed.events) {
          if (item && typeof item === 'object' && 'id' in item && 'timestamp' in item) {
            await db.events.put(item as EventRecord);
            evCount++;
          }
        }
      }
      if (Array.isArray(parsed.appSettings)) {
        for (const item of parsed.appSettings) {
          if (item && typeof item === 'object' && 'id' in item && 'category' in item) {
            await db.appSettings.put(item as AppSettingsGroup);
            setCount++;
          }
        }
      }
    }
  );

  return {
    trustedDevices: tdCount,
    sessions: sessCount,
    events: evCount,
    settings: setCount,
  };
}
