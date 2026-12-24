'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  DEFAULT_GENERAL_SETTINGS,
  DEFAULT_LOCATION_SETTINGS,
  DEFAULT_MOTION_SETTINGS,
  DEFAULT_NETWORK_SETTINGS,
  DEFAULT_RECORDING_SETTINGS,
  getDB,
  isIndexedDBAvailable,
} from '@/lib/storage/db';
import {
  deleteRecordingBlob,
  getStorageQuota,
  saveRecordingBlob,
} from '@/lib/storage/opfs';
import {
  generateIdentityKeyPair,
  generateSecureId,
} from '@/lib/crypto/identity';
import { selectRecordingsForStorageCap } from '@/lib/protocol';
import {
  detectBrowserEnvironment,
  detectCapabilities,
} from '@/lib/device/capabilities';
import { PeerManager } from '@/lib/webrtc/peer-manager';
import type {
  CapabilityReport,
  DeviceIdentity,
  EventRecord,
  GeneralSettings,
  LocationSettings,
  MonitoringEventType,
  MotionSettings,
  NetworkSettings,
  PairingInviteRecord,
  PermissionProfile,
  RecordingRecord,
  RecordingSettings,
  RecordingType,
  SessionRecord,
  TrustedDevice,
} from '@/lib/types';

interface ActiveHostBannerState {
  active: boolean;
  paused: boolean;
  micTransmitting: boolean;
  recording: boolean;
  monitoring: boolean;
  viewerCount: number;
  startedAt: number | null;
}

interface AppContextValue {
  initialized: boolean;
  storageAvailable: boolean;
  identityRecoveredWarning: boolean;
  capabilities: CapabilityReport;
  identity: DeviceIdentity | null;
  privateKey: CryptoKey | null;
  trustedDevices: TrustedDevice[];
  pairingInvites: PairingInviteRecord[];
  sessions: SessionRecord[];
  recordings: RecordingRecord[];
  events: EventRecord[];
  storageQuota: { usageBytes: number; quotaBytes: number; opfsSupported: boolean };

  generalSettings: GeneralSettings;
  networkSettings: NetworkSettings;
  recordingSettings: RecordingSettings;
  motionSettings: MotionSettings;
  locationSettings: LocationSettings;

  hostStatus: ActiveHostBannerState;
  setHostStatus: React.Dispatch<React.SetStateAction<ActiveHostBannerState>>;
  emergencyStopTrigger: number;
  triggerEmergencyStop: () => void;

  activeConnectionCount: number;
  setActiveConnectionCount: (count: number) => void;
  peerManager: PeerManager;

  updateDeviceName: (name: string) => Promise<void>;
  regenerateIdentity: () => Promise<void>;
  upsertTrustedDevice: (device: TrustedDevice) => Promise<void>;
  renameTrustedDevice: (id: string, name: string) => Promise<void>;
  updateTrustedPermissions: (id: string, permissions: PermissionProfile) => Promise<void>;
  revokeTrustedDevice: (id: string) => Promise<void>;
  deleteTrustedDevice: (id: string) => Promise<void>;

  savePairingInvite: (invite: PairingInviteRecord) => Promise<void>;
  updatePairingInviteStatus: (
    id: string,
    status: PairingInviteRecord['status']
  ) => Promise<void>;

  upsertSession: (session: SessionRecord) => Promise<void>;
  logEvent: (
    eventType: MonitoringEventType,
    summary: string,
    sessionId?: string,
    metadata?: EventRecord['metadata']
  ) => Promise<void>;

  saveRecordingWithBlob: (options: {
    sessionId: string;
    deviceId: string;
    sourceDeviceName: string;
    recordingType: RecordingType;
    blob: Blob;
    startTime: number;
    endTime: number;
    thumbnailDataUrl?: string;
    label?: string;
  }) => Promise<RecordingRecord>;
  updateRecordingMeta: (
    id: string,
    patch: Partial<Pick<RecordingRecord, 'bookmarked' | 'label' | 'notes'>>
  ) => Promise<void>;
  deleteRecording: (id: string) => Promise<void>;
  runRetentionCleanup: () => Promise<number>;

  updateSettings: <K extends 'general' | 'network' | 'recording' | 'motion' | 'location'>(
    category: K,
    settings:
      | GeneralSettings
      | NetworkSettings
      | RecordingSettings
      | MotionSettings
      | LocationSettings
  ) => Promise<void>;

  refreshAll: () => Promise<void>;
  clearHistory: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

const SSR_EMPTY_CAPABILITIES: CapabilityReport = {
  webrtc: false,
  webCrypto: false,
  cryptoKeyCloning: false,
  indexedDB: false,
  opfs: false,
  mediaDevices: false,
  mediaRecorder: false,
  supportedMimeTypes: [],
  batteryApi: false,
  networkInfoApi: false,
  geolocationApi: false,
  pictureInPicture: false,
  fullscreenApi: false,
  barcodeDetector: false,
  storageManager: false,
  deviceMemoryApi: false,
  hardwareConcurrency: null,
  isSecureContext: false,
};

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [peerManager] = useState(() => new PeerManager());
  const peerManagerRef = useRef<PeerManager>(peerManager);

  const [initialized, setInitialized] = useState(false);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [identityRecoveredWarning, setIdentityRecoveredWarning] = useState(false);
  const [capabilities, setCapabilities] = useState<CapabilityReport>(SSR_EMPTY_CAPABILITIES);
  const [identity, setIdentity] = useState<DeviceIdentity | null>(null);
  const [privateKey, setPrivateKey] = useState<CryptoKey | null>(null);

  const [trustedDevices, setTrustedDevices] = useState<TrustedDevice[]>([]);
  const [pairingInvites, setPairingInvites] = useState<PairingInviteRecord[]>([]);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [recordings, setRecordings] = useState<RecordingRecord[]>([]);
  const [events, setEvents] = useState<EventRecord[]>([]);
  const [storageQuota, setStorageQuota] = useState({
    usageBytes: 0,
    quotaBytes: 0,
    opfsSupported: false,
  });

  const [generalSettings, setGeneralSettings] = useState<GeneralSettings>(DEFAULT_GENERAL_SETTINGS);
  const [networkSettings, setNetworkSettings] = useState<NetworkSettings>(DEFAULT_NETWORK_SETTINGS);
  const [recordingSettings, setRecordingSettings] =
    useState<RecordingSettings>(DEFAULT_RECORDING_SETTINGS);
  const [motionSettings, setMotionSettings] = useState<MotionSettings>(DEFAULT_MOTION_SETTINGS);
  const [locationSettings, setLocationSettings] =
    useState<LocationSettings>(DEFAULT_LOCATION_SETTINGS);

  const [activeConnectionCount, setActiveConnectionCount] = useState(0);
  const [emergencyStopTrigger, setEmergencyStopTrigger] = useState(0);
  const [hostStatus, setHostStatus] = useState<ActiveHostBannerState>({
    active: false,
    paused: false,
    micTransmitting: false,
    recording: false,
    monitoring: false,
    viewerCount: 0,
    startedAt: null,
  });

  const loadDatabaseState = useCallback(async () => {
    const db = getDB();
    if (!db) {
      setStorageAvailable(false);
      return;
    }

    const [
      identities,
      storedPrivate,
      devices,
      invites,
      sessList,
      recList,
      evList,
      settingsList,
      quota,
    ] = await Promise.all([
      db.deviceIdentity.toArray(),
      db.cryptoKeys.get('identity_private'),
      db.trustedDevices.orderBy('pairedAt').reverse().toArray(),
      db.pairingInvites.orderBy('createdAt').reverse().toArray(),
      db.sessions.orderBy('startedAt').reverse().toArray(),
      db.recordings.orderBy('startTime').reverse().toArray(),
      db.events.orderBy('timestamp').reverse().limit(300).toArray(),
      db.appSettings.toArray(),
      getStorageQuota(),
    ]);

    const env = detectBrowserEnvironment();
    let currentIdentity = identities[0] ?? null;
    let currentPrivateKey: CryptoKey | null = storedPrivate?.key ?? null;

    if (!currentIdentity || !currentPrivateKey) {
      const hadExistingIdentity = Boolean(currentIdentity && !currentPrivateKey);
      if (hadExistingIdentity) {
        setIdentityRecoveredWarning(true);
      }

      const generated = await generateIdentityKeyPair();
      const defaultName =
        env.osInfo !== 'Unknown OS'
          ? `${env.osInfo} ${env.deviceType === 'mobile' ? 'Mobile' : env.deviceType === 'tablet' ? 'Tablet' : 'Workstation'}`
          : 'This Device';

      currentIdentity = {
        id: generated.deviceId,
        deviceName: currentIdentity?.deviceName || defaultName,
        publicKeyJwk: generated.publicKeyJwk,
        privateKeyStored: true,
        nonExtractable: generated.nonExtractable,
        deviceType: env.deviceType,
        browserInfo: env.browserInfo,
        osInfo: env.osInfo,
        createdAt: Date.now(),
        lastActiveAt: Date.now(),
      };
      currentPrivateKey = generated.privateKey;

      await db.deviceIdentity.clear();
      await db.deviceIdentity.put(currentIdentity);
      try {
        await db.cryptoKeys.put({
          id: 'identity_private',
          key: generated.privateKey,
          storedAt: Date.now(),
        });
        await db.cryptoKeys.put({
          id: 'identity_public',
          key: generated.publicKey,
          storedAt: Date.now(),
        });
      } catch {
        // Structured cloning of CryptoKey may be blocked in restricted contexts
        currentIdentity.privateKeyStored = false;
        await db.deviceIdentity.put(currentIdentity);
      }
    } else {
      currentIdentity = {
        ...currentIdentity,
        lastActiveAt: Date.now(),
        browserInfo: env.browserInfo,
        osInfo: env.osInfo,
      };
      await db.deviceIdentity.put(currentIdentity);
    }

    // Expire overdue active invites
    const now = Date.now();
    const updatedInvites: PairingInviteRecord[] = [];
    for (const inv of invites) {
      if (inv.status === 'active' && inv.expiresAt < now) {
        const exp: PairingInviteRecord = { ...inv, status: 'expired' };
        await db.pairingInvites.put(exp);
        updatedInvites.push(exp);
      } else {
        updatedInvites.push(inv);
      }
    }

    setIdentity(currentIdentity);
    setPrivateKey(currentPrivateKey);
    setTrustedDevices(devices);
    setPairingInvites(updatedInvites);
    setSessions(sessList);
    setRecordings(recList);
    setEvents(evList);
    setStorageQuota(quota);

    for (const grp of settingsList) {
      if (grp.category === 'general') {
        setGeneralSettings({ ...DEFAULT_GENERAL_SETTINGS, ...(grp.settings as Partial<GeneralSettings>) });
      } else if (grp.category === 'network') {
        setNetworkSettings({ ...DEFAULT_NETWORK_SETTINGS, ...(grp.settings as Partial<NetworkSettings>) });
      } else if (grp.category === 'recording') {
        setRecordingSettings({
          ...DEFAULT_RECORDING_SETTINGS,
          ...(grp.settings as Partial<RecordingSettings>),
        });
      } else if (grp.category === 'motion') {
        setMotionSettings({ ...DEFAULT_MOTION_SETTINGS, ...(grp.settings as Partial<MotionSettings>) });
      } else if (grp.category === 'location') {
        setLocationSettings({
          ...DEFAULT_LOCATION_SETTINGS,
          ...(grp.settings as Partial<LocationSettings>),
        });
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const caps = detectCapabilities();
      if (!active) return;
      setCapabilities(caps);
      if (!isIndexedDBAvailable()) {
        setStorageAvailable(false);
        setInitialized(true);
        return;
      }
      try {
        await loadDatabaseState();
      } catch (err) {
        console.warn('IndexedDB initialization fell back to session memory:', err);
        setStorageAvailable(false);
        try {
          const env = detectBrowserEnvironment();
          const generated = await generateIdentityKeyPair();
          if (active) {
            setIdentity({
              id: generated.deviceId,
              deviceName:
                env.osInfo !== 'Unknown OS'
                  ? `${env.osInfo} ${env.deviceType === 'mobile' ? 'Mobile' : 'Workstation'}`
                  : 'This Device',
              publicKeyJwk: generated.publicKeyJwk,
              privateKeyStored: false,
              nonExtractable: generated.nonExtractable,
              deviceType: env.deviceType,
              browserInfo: env.browserInfo,
              osInfo: env.osInfo,
              createdAt: Date.now(),
              lastActiveAt: Date.now(),
            });
            setPrivateKey(generated.privateKey);
          }
        } catch {
          // ignore crypto fallback failure
        }
      } finally {
        if (active) setInitialized(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadDatabaseState]);

  const logEvent = useCallback(
    async (
      eventType: MonitoringEventType,
      summary: string,
      sessionId = 'local',
      metadata?: EventRecord['metadata']
    ) => {
      const ev: EventRecord = {
        id: generateSecureId('ev', 8),
        sessionId,
        deviceId: identity?.id ?? 'local',
        eventType,
        timestamp: Date.now(),
        summary,
        metadata,
      };
      setEvents((prev) => [ev, ...prev].slice(0, 300));
      const db = getDB();
      if (db) {
        await db.events.put(ev).catch(() => {});
      }
    },
    [identity?.id]
  );

  const updateDeviceName = useCallback(
    async (name: string) => {
      const trimmed = name.trim().slice(0, 60);
      if (!trimmed || !identity) return;
      const updated = { ...identity, deviceName: trimmed, lastActiveAt: Date.now() };
      setIdentity(updated);
      const db = getDB();
      if (db) await db.deviceIdentity.put(updated);
    },
    [identity]
  );

  const regenerateIdentity = useCallback(async () => {
    const db = getDB();
    const env = detectBrowserEnvironment();
    const generated = await generateIdentityKeyPair();
    const newIdentity: DeviceIdentity = {
      id: generated.deviceId,
      deviceName: identity?.deviceName || `${env.osInfo} Device`,
      publicKeyJwk: generated.publicKeyJwk,
      privateKeyStored: true,
      nonExtractable: generated.nonExtractable,
      deviceType: env.deviceType,
      browserInfo: env.browserInfo,
      osInfo: env.osInfo,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
    };
    setIdentity(newIdentity);
    setPrivateKey(generated.privateKey);
    setIdentityRecoveredWarning(false);

    if (db) {
      await db.deviceIdentity.clear();
      await db.deviceIdentity.put(newIdentity);
      await db.cryptoKeys.put({
        id: 'identity_private',
        key: generated.privateKey,
        storedAt: Date.now(),
      });
      await db.cryptoKeys.put({
        id: 'identity_public',
        key: generated.publicKey,
        storedAt: Date.now(),
      });
    }
    await logEvent('identity_verified', 'Regenerated local cryptographic device identity. Previously paired peers must re-pair.');
  }, [identity?.deviceName, logEvent]);

  const upsertTrustedDevice = useCallback(async (device: TrustedDevice) => {
    setTrustedDevices((prev) => {
      const idx = prev.findIndex((d) => d.id === device.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = device;
        return next;
      }
      return [device, ...prev];
    });
    const db = getDB();
    if (db) {
      await db.trustedDevices.put(device);
      await db.permissionProfiles.put(device.permissionProfile);
    }
  }, []);

  const renameTrustedDevice = useCallback(
    async (id: string, name: string) => {
      const trimmed = name.trim().slice(0, 60);
      if (!trimmed) return;
      const existing = trustedDevices.find((d) => d.id === id);
      if (!existing) return;
      await upsertTrustedDevice({ ...existing, deviceName: trimmed });
    },
    [trustedDevices, upsertTrustedDevice]
  );

  const updateTrustedPermissions = useCallback(
    async (id: string, permissions: PermissionProfile) => {
      const existing = trustedDevices.find((d) => d.id === id);
      if (!existing) return;
      await upsertTrustedDevice({ ...existing, permissionProfile: permissions });
      peerManagerRef.current?.broadcast('commands', 'permission_sync', { permissions });
      await logEvent(
        'permission_changed',
        `Updated permission profile for ${existing.deviceName}.`,
        'local',
        { targetDeviceId: existing.deviceId }
      );
    },
    [trustedDevices, upsertTrustedDevice, logEvent]
  );

  const revokeTrustedDevice = useCallback(
    async (id: string) => {
      const existing = trustedDevices.find((d) => d.id === id);
      if (!existing) return;
      const updated: TrustedDevice = {
        ...existing,
        revokedAt: Date.now(),
        lastKnownStatus: 'revoked',
        permissionProfile: {
          ...existing.permissionProfile,
          camera: false,
          microphone: false,
          location: false,
          telemetry: false,
          remoteCameraControls: false,
          recordingAccess: false,
          twoWayAudio: false,
        },
      };
      await upsertTrustedDevice(updated);
      peerManagerRef.current?.closePeer(existing.deviceId, 'Device trust was revoked by Host.');
      await logEvent('pairing_revoked', `Revoked trust for ${existing.deviceName}.`);
    },
    [trustedDevices, upsertTrustedDevice, logEvent]
  );

  const deleteTrustedDevice = useCallback(
    async (id: string) => {
      const existing = trustedDevices.find((d) => d.id === id);
      setTrustedDevices((prev) => prev.filter((d) => d.id !== id));
      const db = getDB();
      if (db) {
        await db.trustedDevices.delete(id);
        if (existing) {
          await db.permissionProfiles.delete(existing.permissionProfile.id);
        }
      }
      if (existing) {
        peerManagerRef.current?.closePeer(existing.deviceId, 'Local binding deleted.');
        await logEvent('pairing_revoked', `Deleted local trusted binding for ${existing.deviceName}.`);
      }
    },
    [trustedDevices, logEvent]
  );

  const savePairingInvite = useCallback(async (invite: PairingInviteRecord) => {
    setPairingInvites((prev) => [invite, ...prev]);
    const db = getDB();
    if (db) await db.pairingInvites.put(invite);
  }, []);

  const updatePairingInviteStatus = useCallback(
    async (id: string, status: PairingInviteRecord['status']) => {
      setPairingInvites((prev) =>
        prev.map((inv) =>
          inv.id === id
            ? {
                ...inv,
                status,
                usedAt: status === 'used' ? Date.now() : inv.usedAt,
                revokedAt: status === 'revoked' ? Date.now() : inv.revokedAt,
              }
            : inv
        )
      );
      const db = getDB();
      if (db) {
        const existing = await db.pairingInvites.get(id);
        if (existing) {
          await db.pairingInvites.put({
            ...existing,
            status,
            usedAt: status === 'used' ? Date.now() : existing.usedAt,
            revokedAt: status === 'revoked' ? Date.now() : existing.revokedAt,
          });
        }
      }
    },
    []
  );

  const upsertSession = useCallback(async (session: SessionRecord) => {
    setSessions((prev) => {
      const idx = prev.findIndex((s) => s.id === session.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = session;
        return next;
      }
      return [session, ...prev];
    });
    const db = getDB();
    if (db) await db.sessions.put(session);
  }, []);

  const saveRecordingWithBlob = useCallback(
    async (options: {
      sessionId: string;
      deviceId: string;
      sourceDeviceName: string;
      recordingType: RecordingType;
      blob: Blob;
      startTime: number;
      endTime: number;
      thumbnailDataUrl?: string;
      label?: string;
    }): Promise<RecordingRecord> => {
      const id = generateSecureId('rec', 8);
      const ext = options.blob.type.includes('png')
        ? 'png'
        : options.blob.type.includes('mp4')
          ? 'mp4'
          : 'webm';
      const fileReference = `${id}.${ext}`;
      const saved = await saveRecordingBlob(fileReference, options.blob);

      const record: RecordingRecord = {
        id,
        sessionId: options.sessionId,
        deviceId: options.deviceId,
        sourceDeviceName: options.sourceDeviceName,
        recordingType: options.recordingType,
        fileReference,
        storageLocation: saved.backend,
        mimeType: options.blob.type || (ext === 'png' ? 'image/png' : 'video/webm'),
        startTime: options.startTime,
        endTime: options.endTime,
        durationMs: Math.max(0, options.endTime - options.startTime),
        fileSize: saved.size,
        thumbnailDataUrl: options.thumbnailDataUrl,
        integrityStatus: 'verified',
        bookmarked: false,
        label: options.label,
      };

      const db = getDB();
      const maxBytes = Math.max(10, recordingSettings.maxStorageMB || 512) * 1024 * 1024;
      const toEvict = selectRecordingsForStorageCap(recordings, maxBytes, saved.size);
      if (toEvict.length > 0) {
        const evictedIds = new Set(toEvict.map((r) => r.id));
        for (const old of toEvict) {
          if (db) await db.recordings.delete(old.id).catch(() => {});
          await deleteRecordingBlob(old.fileReference, old.storageLocation);
        }
        setRecordings((prev) => [record, ...prev.filter((r) => !evictedIds.has(r.id))]);
      } else {
        setRecordings((prev) => [record, ...prev]);
      }
      if (db) await db.recordings.put(record);
      const quota = await getStorageQuota();
      setStorageQuota(quota);
      return record;
    },
    [recordings, recordingSettings.maxStorageMB]
  );

  const updateRecordingMeta = useCallback(
    async (
      id: string,
      patch: Partial<Pick<RecordingRecord, 'bookmarked' | 'label' | 'notes'>>
    ) => {
      setRecordings((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
      const db = getDB();
      if (db) {
        const existing = await db.recordings.get(id);
        if (existing) await db.recordings.put({ ...existing, ...patch });
      }
    },
    []
  );

  const deleteRecording = useCallback(async (id: string) => {
    let target: RecordingRecord | undefined;
    setRecordings((prev) => {
      target = prev.find((r) => r.id === id);
      return prev.filter((r) => r.id !== id);
    });
    const db = getDB();
    if (db) {
      if (!target) target = await db.recordings.get(id);
      await db.recordings.delete(id);
    }
    if (target) {
      await deleteRecordingBlob(target.fileReference, target.storageLocation);
    }
    const quota = await getStorageQuota();
    setStorageQuota(quota);
  }, []);

  const runRetentionCleanup = useCallback(async (): Promise<number> => {
    const cutoff = Date.now() - recordingSettings.retentionDays * 24 * 60 * 60 * 1000;
    const toDelete = recordings.filter((r) => !r.bookmarked && r.startTime < cutoff);
    for (const r of toDelete) {
      await deleteRecording(r.id);
    }
    return toDelete.length;
  }, [recordings, recordingSettings.retentionDays, deleteRecording]);

  const updateSettings = useCallback(
    async <K extends 'general' | 'network' | 'recording' | 'motion' | 'location'>(
      category: K,
      settings:
        | GeneralSettings
        | NetworkSettings
        | RecordingSettings
        | MotionSettings
        | LocationSettings
    ) => {
      if (category === 'general') setGeneralSettings(settings as GeneralSettings);
      else if (category === 'network') setNetworkSettings(settings as NetworkSettings);
      else if (category === 'recording') setRecordingSettings(settings as RecordingSettings);
      else if (category === 'motion') setMotionSettings(settings as MotionSettings);
      else if (category === 'location') setLocationSettings(settings as LocationSettings);

      const db = getDB();
      if (db) {
        await db.appSettings.put({
          id: category,
          category,
          settings: settings as unknown as Record<string, unknown>,
          updatedAt: Date.now(),
        });
      }
    },
    []
  );

  const triggerEmergencyStop = useCallback(() => {
    peerManagerRef.current?.closeAll('Emergency stop activated by Host.');
    setActiveConnectionCount(0);
    setHostStatus({
      active: false,
      paused: false,
      micTransmitting: false,
      recording: false,
      monitoring: false,
      viewerCount: 0,
      startedAt: null,
    });
    setEmergencyStopTrigger((n) => n + 1);
    void logEvent('emergency_stop', 'Emergency Stop Sharing triggered — all active peers and streams terminated.');
  }, [logEvent]);

  const clearHistory = useCallback(async () => {
    setSessions([]);
    setEvents([]);
    const db = getDB();
    if (db) {
      await db.sessions.clear();
      await db.events.clear();
    }
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      initialized,
      storageAvailable,
      identityRecoveredWarning,
      capabilities,
      identity,
      privateKey,
      trustedDevices,
      pairingInvites,
      sessions,
      recordings,
      events,
      storageQuota,
      generalSettings,
      networkSettings,
      recordingSettings,
      motionSettings,
      locationSettings,
      hostStatus,
      setHostStatus,
      emergencyStopTrigger,
      triggerEmergencyStop,
      activeConnectionCount,
      setActiveConnectionCount,
      peerManager,
      updateDeviceName,
      regenerateIdentity,
      upsertTrustedDevice,
      renameTrustedDevice,
      updateTrustedPermissions,
      revokeTrustedDevice,
      deleteTrustedDevice,
      savePairingInvite,
      updatePairingInviteStatus,
      upsertSession,
      logEvent,
      saveRecordingWithBlob,
      updateRecordingMeta,
      deleteRecording,
      runRetentionCleanup,
      updateSettings,
      refreshAll: loadDatabaseState,
      clearHistory,
    }),
    [
      initialized,
      storageAvailable,
      identityRecoveredWarning,
      capabilities,
      identity,
      privateKey,
      trustedDevices,
      pairingInvites,
      sessions,
      recordings,
      events,
      storageQuota,
      generalSettings,
      networkSettings,
      recordingSettings,
      motionSettings,
      locationSettings,
      hostStatus,
      emergencyStopTrigger,
      triggerEmergencyStop,
      activeConnectionCount,
      updateDeviceName,
      regenerateIdentity,
      upsertTrustedDevice,
      renameTrustedDevice,
      updateTrustedPermissions,
      revokeTrustedDevice,
      deleteTrustedDevice,
      savePairingInvite,
      updatePairingInviteStatus,
      upsertSession,
      logEvent,
      saveRecordingWithBlob,
      updateRecordingMeta,
      deleteRecording,
      runRetentionCleanup,
      updateSettings,
      loadDatabaseState,
      clearHistory,
      peerManager,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
