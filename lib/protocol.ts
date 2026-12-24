import { z } from 'zod';
import type {
  ConnectionQuality,
  DataChannelEnvelope,
  PermissionProfile,
  RemoteCommandType,
  SignalingChunk,
  SignalingPayload,
} from './types';

export const PROTOCOL_VERSION = 1 as const;
export const MAX_QR_CHUNK_CHARS = 700;
export const MAX_MESSAGE_AGE_MS = 5 * 60 * 1000; // 5 minutes replay window

const jwkSchema = z
  .object({
    kty: z.string(),
    crv: z.string().optional(),
    x: z.string().optional(),
    y: z.string().optional(),
    ext: z.boolean().optional(),
    key_ops: z.array(z.string()).optional(),
  })
  .passthrough();

export const dataChannelEnvelopeSchema = z.object({
  protocolVersion: z.literal(1),
  messageId: z.string().min(8).max(128),
  sessionId: z.string().min(4).max(128),
  senderDeviceId: z.string().min(8).max(128),
  type: z.enum([
    'telemetry',
    'command',
    'command_ack',
    'event',
    'recording_meta',
    'heartbeat',
    'identity_challenge',
    'identity_proof',
    'permission_sync',
    'session_terminate',
  ]),
  timestamp: z.number().finite().positive(),
  nonce: z.string().min(8).max(128),
  payload: z.record(z.string(), z.unknown()),
});

export const remoteCommandPayloadSchema = z.object({
  command: z.enum([
    'camera:switch',
    'camera:set_resolution',
    'camera:set_fps',
    'camera:set_zoom',
    'camera:set_focus',
    'camera:lock_focus',
    'camera:set_torch',
    'camera:set_exposure',
    'camera:restart',
    'audio:request_ptt',
    'audio:release_ptt',
    'session:ping',
  ]),
  params: z.record(z.string(), z.unknown()).optional(),
});

export const signalingPayloadSchema = z.object({
  protocolVersion: z.literal(1),
  kind: z.enum(['pairing_invite', 'offer', 'answer', 'ice', 'reject', 'terminate']),
  messageId: z.string().min(6).max(128),
  roomId: z.string().min(4).max(64),
  sessionId: z.string().min(4).max(128),
  senderDeviceId: z.string().min(6).max(128),
  senderDeviceName: z.string().min(1).max(80),
  senderRole: z.enum(['host', 'viewer']),
  senderPublicKeyJwk: jwkSchema,
  createdAt: z.number().finite().positive(),
  expiresAt: z.number().finite().positive(),
  encrypted: z.boolean().optional(),
  ciphertext: z.string().optional(),
  iv: z.string().optional(),
  sdp: z
    .object({
      type: z.enum(['offer', 'answer', 'pranswer', 'rollback']),
      sdp: z.string().optional(),
    })
    .optional(),
  candidates: z
    .array(
      z.object({
        candidate: z.string().optional(),
        sdpMid: z.string().nullable().optional(),
        sdpMLineIndex: z.number().nullable().optional(),
        usernameFragment: z.string().nullable().optional(),
      })
    )
    .optional(),
  pairingSecret: z.string().min(12).max(128).optional(),
  browserInfo: z.string().max(120).optional(),
  osInfo: z.string().max(120).optional(),
  deviceType: z.string().max(40).optional(),
  reason: z.string().max(240).optional(),
  signature: z.string().max(512).optional(),
});

export const signalingChunkSchema = z.object({
  v: z.literal(1),
  id: z.string().min(4).max(32),
  idx: z.number().int().min(0),
  total: z.number().int().min(1).max(50),
  data: z.string().min(1),
});

export function validateDataChannelEnvelope(
  raw: unknown,
  expectedSessionId?: string,
  expectedSenderId?: string
): { ok: true; value: DataChannelEnvelope } | { ok: false; error: string } {
  const parsed = dataChannelEnvelopeSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: 'Malformed message envelope.' };
  }
  const msg = parsed.data as DataChannelEnvelope;
  if (expectedSessionId && msg.sessionId !== expectedSessionId) {
    return { ok: false, error: 'Session ID mismatch.' };
  }
  if (expectedSenderId && msg.senderDeviceId !== expectedSenderId) {
    return { ok: false, error: 'Unexpected sender device identity.' };
  }
  return { ok: true, value: msg };
}

export function validateSignalingPayload(
  raw: unknown,
  nowMs: number = Date.now()
): { ok: true; value: SignalingPayload } | { ok: false; error: string } {
  const parsed = signalingPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: 'Invalid signaling payload format or protocol version.' };
  }
  const payload = parsed.data as SignalingPayload;
  if (payload.expiresAt < nowMs) {
    return { ok: false, error: 'Signaling payload has expired.' };
  }
  return { ok: true, value: payload };
}

export function isCommandAuthorized(
  command: RemoteCommandType,
  permissions: PermissionProfile
): boolean {
  if (command === 'session:ping') return true;
  if (command.startsWith('camera:')) {
    return permissions.camera && permissions.remoteCameraControls;
  }
  if (command.startsWith('audio:')) {
    return permissions.microphone && permissions.twoWayAudio;
  }
  return false;
}

/**
 * Replay protection window using seen nonces + message timestamp skew validation.
 */
export class ReplayGuard {
  private seen = new Map<string, number>();
  private maxAgeMs: number;
  private maxEntries: number;

  constructor(maxAgeMs = MAX_MESSAGE_AGE_MS, maxEntries = 2000) {
    this.maxAgeMs = maxAgeMs;
    this.maxEntries = maxEntries;
  }

  checkAndRecord(messageId: string, nonce: string, timestampMs: number, nowMs = Date.now()): boolean {
    if (!Number.isFinite(timestampMs)) return false;
    if (Math.abs(nowMs - timestampMs) > this.maxAgeMs) return false;

    this.prune(nowMs);
    const key = `${messageId}:${nonce}`;
    if (this.seen.has(key)) return false;
    this.seen.set(key, nowMs);
    if (this.seen.size > this.maxEntries) {
      const oldestKey = this.seen.keys().next().value;
      if (oldestKey) this.seen.delete(oldestKey);
    }
    return true;
  }

  private prune(nowMs: number) {
    for (const [key, recordedAt] of this.seen.entries()) {
      if (nowMs - recordedAt > this.maxAgeMs) {
        this.seen.delete(key);
      } else {
        break;
      }
    }
  }

  reset() {
    this.seen.clear();
  }
}

/**
 * Local sliding-window rate limiter for pairing and signaling attempts.
 */
export class PairingRateLimiter {
  private attempts: number[] = [];
  private maxAttempts: number;
  private windowMs: number;

  constructor(maxAttempts = 8, windowMs = 60_000) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
  }

  allow(nowMs = Date.now()): { allowed: boolean; retryAfterMs: number } {
    this.attempts = this.attempts.filter((t) => nowMs - t < this.windowMs);
    if (this.attempts.length >= this.maxAttempts) {
      const oldest = this.attempts[0] ?? nowMs;
      return { allowed: false, retryAfterMs: Math.max(0, this.windowMs - (nowMs - oldest)) };
    }
    this.attempts.push(nowMs);
    return { allowed: true, retryAfterMs: 0 };
  }

  reset() {
    this.attempts = [];
  }
}

/**
 * Segmented QR serialization for large SDP/ICE signaling payloads (zero silent truncation).
 */
export function chunkSignalingPayload(
  serializedPayload: string,
  transferId: string,
  chunkSize = MAX_QR_CHUNK_CHARS
): SignalingChunk[] {
  const safeSize = Math.max(120, chunkSize);
  const total = Math.max(1, Math.ceil(serializedPayload.length / safeSize));
  const chunks: SignalingChunk[] = [];
  for (let i = 0; i < total; i++) {
    chunks.push({
      v: 1,
      id: transferId,
      idx: i,
      total,
      data: serializedPayload.slice(i * safeSize, (i + 1) * safeSize),
    });
  }
  return chunks;
}

export function assembleSignalingChunks(
  chunks: SignalingChunk[]
): { complete: true; payload: string } | { complete: false; received: number; total: number; missing: number[] } {
  if (chunks.length === 0) {
    return { complete: false, received: 0, total: 0, missing: [] };
  }
  const transferId = chunks[0].id;
  const total = chunks[0].total;
  const map = new Map<number, string>();
  for (const c of chunks) {
    if (c.id === transferId && c.total === total && c.idx >= 0 && c.idx < total) {
      map.set(c.idx, c.data);
    }
  }
  const missing: number[] = [];
  for (let i = 0; i < total; i++) {
    if (!map.has(i)) missing.push(i);
  }
  if (missing.length > 0) {
    return { complete: false, received: map.size, total, missing };
  }
  let out = '';
  for (let i = 0; i < total; i++) {
    out += map.get(i) ?? '';
  }
  return { complete: true, payload: out };
}

export function classifyConnectionQuality(
  rttMs: number | null,
  packetLossPercent: number | null,
  jitterMs: number | null
): ConnectionQuality {
  if (rttMs === null && packetLossPercent === null && jitterMs === null) {
    return 'unknown';
  }
  const rtt = rttMs ?? 0;
  const loss = packetLossPercent ?? 0;
  const jitter = jitterMs ?? 0;

  if (rtt < 80 && loss < 1 && jitter < 20) return 'excellent';
  if (rtt < 180 && loss < 3 && jitter < 40) return 'good';
  if (rtt < 350 && loss < 7 && jitter < 70) return 'fair';
  return 'poor';
}

export function shortenDeviceId(deviceId: string): string {
  if (!deviceId) return 'Unknown';
  if (deviceId.length <= 14) return deviceId;
  return `${deviceId.slice(0, 6)}…${deviceId.slice(-6)}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 10 || exp === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[exp]}`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '00:00';
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${pad(hours)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

/**
 * Validates that a thumbnail string received over WebRTC DataChannel is strictly
 * a raster image data URL (never svg, javascript:, or remote tracking URL).
 */
export function sanitizeImageDataUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (
    value.startsWith('data:image/jpeg;base64,') ||
    value.startsWith('data:image/png;base64,') ||
    value.startsWith('data:image/webp;base64,')
  ) {
    // Reject absurdly oversized payloads
    return value.length <= 260_000 ? value : null;
  }
  return null;
}

/**
 * Pure helper to determine whether rolling storage eviction should delete older unbookmarked recordings.
 */
export function selectRecordingsForStorageCap<
  T extends { id: string; startTime: number; fileSize: number; bookmarked?: boolean }
>(records: T[], maxStorageBytes: number, incomingBytes = 0): T[] {
  if (maxStorageBytes <= 0) return [];
  let total = records.reduce((sum, r) => sum + Math.max(0, r.fileSize), 0) + Math.max(0, incomingBytes);
  if (total <= maxStorageBytes) return [];

  const candidates = records
    .filter((r) => !r.bookmarked)
    .sort((a, b) => a.startTime - b.startTime);

  const toEvict: T[] = [];
  for (const rec of candidates) {
    if (total <= maxStorageBytes) break;
    toEvict.push(rec);
    total -= Math.max(0, rec.fileSize);
  }
  return toEvict;
}
