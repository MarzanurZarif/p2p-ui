export type ProtocolVersion = 1;

export type ConnectionRole = 'host' | 'viewer';

export type ThemeMode = 'dark' | 'light';

export type PeerConnectionPhase =
  | 'idle'
  | 'gathering'
  | 'offer_ready'
  | 'awaiting_answer'
  | 'answer_ready'
  | 'connecting'
  | 'verifying'
  | 'connected'
  | 'reconnecting'
  | 'failed'
  | 'closed';

export type ConnectionQuality = 'excellent' | 'good' | 'fair' | 'poor' | 'unknown';

export type RecordingType = 'manual' | 'continuous' | 'motion' | 'viewer' | 'screenshot';

export type StorageBackend = 'opfs' | 'indexeddb' | 'memory';

export interface PermissionProfile {
  id: string;
  deviceId: string;
  camera: boolean;
  microphone: boolean;
  location: boolean;
  telemetry: boolean;
  remoteCameraControls: boolean;
  recordingAccess: boolean;
  twoWayAudio: boolean;
}

export interface DeviceIdentity {
  id: string; // SHA-256 fingerprint derived Device ID
  deviceName: string;
  publicKeyJwk: JsonWebKey;
  privateKeyStored: boolean;
  nonExtractable: boolean;
  deviceType: 'desktop' | 'mobile' | 'tablet' | 'unknown';
  browserInfo: string;
  osInfo: string;
  createdAt: number;
  lastActiveAt: number;
}

export interface TrustedDevice {
  id: string;
  deviceId: string;
  deviceName: string;
  role: ConnectionRole; // The remote peer's role relative to us
  publicKeyJwk: JsonWebKey;
  fingerprint: string;
  deviceType: string;
  browserInfo: string;
  osInfo: string;
  pairedAt: number;
  lastConnectedAt: number | null;
  lastKnownStatus: 'online' | 'offline' | 'revoked' | 'unknown';
  permissionProfile: PermissionProfile;
  revokedAt: number | null;
  notes?: string;
}

export interface PairingInviteRecord {
  id: string;
  roomId: string;
  secretHash: string; // SHA-256 hash — plaintext secret never persisted
  createdAt: number;
  expiresAt: number;
  usedAt: number | null;
  revokedAt: number | null;
  requestedByDeviceId?: string;
  status: 'active' | 'used' | 'expired' | 'revoked';
}

export interface SessionRecord {
  id: string;
  roomId: string;
  hostDeviceId: string;
  viewerDeviceId: string;
  remoteDeviceName: string;
  role: ConnectionRole;
  startedAt: number;
  endedAt: number | null;
  durationMs: number;
  connectionStatus: 'active' | 'completed' | 'failed' | 'rejected' | 'revoked';
  connectionQuality: ConnectionQuality;
  diagnosticMessage?: string;
}

export interface RecordingRecord {
  id: string;
  sessionId: string;
  deviceId: string;
  sourceDeviceName: string;
  recordingType: RecordingType;
  fileReference: string;
  storageLocation: StorageBackend;
  mimeType: string;
  startTime: number;
  endTime: number;
  durationMs: number;
  fileSize: number;
  thumbnailDataUrl?: string;
  integrityStatus: 'verified' | 'partial' | 'missing';
  bookmarked?: boolean;
  label?: string;
  notes?: string;
}

export type MonitoringEventType =
  | 'pairing_created'
  | 'pairing_approved'
  | 'pairing_rejected'
  | 'pairing_revoked'
  | 'connection_established'
  | 'connection_failed'
  | 'connection_closed'
  | 'identity_verified'
  | 'identity_mismatch'
  | 'motion_detected'
  | 'recording_started'
  | 'recording_stopped'
  | 'screenshot_captured'
  | 'remote_command'
  | 'emergency_stop'
  | 'permission_changed'
  | 'storage_warning'
  | 'sharing_paused'
  | 'sharing_resumed';

export interface EventRecord {
  id: string;
  sessionId: string;
  deviceId: string;
  eventType: MonitoringEventType;
  timestamp: number;
  summary: string;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface AppSettingsGroup {
  id: string; // category key
  category: 'general' | 'network' | 'camera' | 'audio' | 'recording' | 'motion' | 'location' | 'privacy';
  settings: Record<string, unknown>;
  updatedAt: number;
}

export interface GeneralSettings {
  theme: ThemeMode;
  autoLockMinutes: number;
  confirmEmergencyStop: boolean;
}

export interface NetworkSettings {
  stunServers: string[]; // Empty array allowed for local/host-only ICE
  useStun: boolean;
  iceGatheringTimeoutMs: number;
  adaptiveQuality: boolean;
  heartbeatIntervalMs: number;
}

export interface RecordingSettings {
  mode: 'manual' | 'continuous' | 'motion';
  videoBitsPerSecond: number;
  includeAudio: boolean;
  maxDurationMinutes: number;
  segmentMinutes: number;
  retentionDays: number;
  maxStorageMB: number;
  preferredMimeType: string;
  postEventSeconds: number;
}

export interface MotionZone {
  id: string;
  label: string;
  x: number; // 0..1 normalized
  y: number; // 0..1 normalized
  w: number; // 0..1 normalized
  h: number; // 0..1 normalized
  enabled: boolean;
}

export interface MotionSettings {
  enabled: boolean;
  sensitivity: number; // 1..100
  pixelThreshold: number; // 10..80
  areaThresholdPercent: number; // 0.5..30
  minEventIntervalMs: number;
  consecutiveFrames: number;
  zones: MotionZone[];
}

export interface LocationSettings {
  enabled: boolean;
  updateIntervalMs: number;
  highAccuracy: boolean;
}

export interface CameraCapabilitySnapshot {
  supported: boolean;
  zoom?: { min: number; max: number; step: number; current?: number };
  focusMode?: string[];
  focusDistance?: { min: number; max: number; step: number; current?: number };
  exposureMode?: string[];
  exposureCompensation?: { min: number; max: number; step: number; current?: number };
  torch?: boolean;
  width?: { min: number; max: number; current?: number };
  height?: { min: number; max: number; current?: number };
  frameRate?: { min: number; max: number; current?: number };
  facingMode?: string;
  deviceLabel?: string;
}

export interface LocationSnapshot {
  latitude: number;
  longitude: number;
  accuracy: number;
  speed: number | null;
  heading: number | null;
  timestamp: number;
  shared: boolean;
}

export interface TelemetrySnapshot {
  capturedAt: number;
  uptimeMs: number;
  deviceName: string;
  browserInfo: string;
  osInfo: string;
  deviceType: string;
  online: boolean;
  battery?: {
    level: number; // 0..100
    charging: boolean;
    chargingTime: number | null;
    dischargingTime: number | null;
  } | null;
  network?: {
    effectiveType?: string;
    downlinkMbps?: number;
    rttMs?: number;
    saveData?: boolean;
    type?: string;
  } | null;
  screen: {
    width: number;
    height: number;
    pixelRatio: number;
    orientation: string;
  };
  storage?: {
    usageBytes: number;
    quotaBytes: number;
    opfsSupported: boolean;
  } | null;
  camera?: {
    active: boolean;
    facingMode?: string;
    width?: number;
    height?: number;
    frameRate?: number;
    label?: string;
    capabilities?: CameraCapabilitySnapshot;
  } | null;
  audio?: {
    micActive: boolean;
    transmitting: boolean;
    echoCancellation?: boolean;
    noiseSuppression?: boolean;
    autoGainControl?: boolean;
  } | null;
  recording?: {
    active: boolean;
    mode: 'manual' | 'continuous' | 'motion' | 'idle';
    durationMs: number;
    bytesWritten: number;
  } | null;
  motion?: {
    enabled: boolean;
    lastScore: number;
    lastEventAt: number | null;
    eventCount: number;
  } | null;
  location?: LocationSnapshot | null;
}

export interface WebRTCStatsSnapshot {
  timestamp: number;
  connectionState: string;
  iceConnectionState: string;
  rttMs: number | null;
  packetLossPercent: number | null;
  jitterMs: number | null;
  videoBitrateKbps: number | null;
  audioBitrateKbps: number | null;
  frameWidth: number | null;
  frameHeight: number | null;
  framesPerSecond: number | null;
  candidatePairType: string | null;
  quality: ConnectionQuality;
}

export interface CapabilityReport {
  webrtc: boolean;
  webCrypto: boolean;
  cryptoKeyCloning: boolean;
  indexedDB: boolean;
  opfs: boolean;
  mediaDevices: boolean;
  mediaRecorder: boolean;
  supportedMimeTypes: string[];
  batteryApi: boolean;
  networkInfoApi: boolean;
  geolocationApi: boolean;
  pictureInPicture: boolean;
  fullscreenApi: boolean;
  barcodeDetector: boolean;
  storageManager: boolean;
  deviceMemoryApi: boolean;
  hardwareConcurrency: number | null;
  isSecureContext: boolean;
}

export type RemoteCommandType =
  | 'camera:switch'
  | 'camera:set_resolution'
  | 'camera:set_fps'
  | 'camera:set_zoom'
  | 'camera:set_focus'
  | 'camera:lock_focus'
  | 'camera:set_torch'
  | 'camera:set_exposure'
  | 'camera:restart'
  | 'audio:request_ptt'
  | 'audio:release_ptt'
  | 'session:ping';

export interface DataChannelEnvelope {
  protocolVersion: ProtocolVersion;
  messageId: string;
  sessionId: string;
  senderDeviceId: string;
  type:
    | 'telemetry'
    | 'command'
    | 'command_ack'
    | 'event'
    | 'recording_meta'
    | 'heartbeat'
    | 'identity_challenge'
    | 'identity_proof'
    | 'permission_sync'
    | 'session_terminate';
  timestamp: number;
  nonce: string;
  payload: Record<string, unknown>;
}

export interface SignalingPayload {
  protocolVersion: ProtocolVersion;
  kind: 'pairing_invite' | 'offer' | 'answer' | 'ice' | 'reject' | 'terminate';
  messageId: string;
  roomId: string;
  sessionId: string;
  senderDeviceId: string;
  senderDeviceName: string;
  senderRole: ConnectionRole;
  senderPublicKeyJwk: JsonWebKey;
  createdAt: number;
  expiresAt: number;
  encrypted?: boolean;
  ciphertext?: string;
  iv?: string;
  sdp?: RTCSessionDescriptionInit;
  candidates?: RTCIceCandidateInit[];
  pairingSecret?: string; // Only inside QR invite (never persisted on Host in plaintext)
  browserInfo?: string;
  osInfo?: string;
  deviceType?: string;
  reason?: string;
  signature?: string;
}

export interface SignalingChunk {
  v: 1;
  id: string; // transfer id
  idx: number; // 0-based index
  total: number;
  data: string;
}
