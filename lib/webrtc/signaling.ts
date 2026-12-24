'use client';

import {
  decryptWithSecret,
  encryptWithSecret,
  generatePairingSecret,
  generateRoomId,
  generateSecureId,
  sha256Hex,
  signPayload,
  verifySignature,
} from '@/lib/crypto/identity';
import {
  PROTOCOL_VERSION,
  validateSignalingPayload,
} from '@/lib/protocol';
import { decodeSignalingInput } from './compact-codec';
import type {
  ConnectionRole,
  DeviceIdentity,
  PairingInviteRecord,
  SignalingPayload,
} from '@/lib/types';

export const PAIRING_INVITE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const SIGNALING_PAYLOAD_TTL_MS = 5 * 60 * 1000; // 5 minutes

export async function createPairingInvitation(
  identity: DeviceIdentity,
  privateKey: CryptoKey | null
): Promise<{
  record: PairingInviteRecord;
  plaintextSecret: string; // Kept only in memory/QR during active session; never persisted
  qrPayload: SignalingPayload;
  serialized: string;
}> {
  const roomId = generateRoomId();
  const plaintextSecret = generatePairingSecret();
  const secretHash = await sha256Hex(plaintextSecret);
  const now = Date.now();
  const expiresAt = now + PAIRING_INVITE_TTL_MS;
  const sessionId = generateSecureId('sess', 10);

  const record: PairingInviteRecord = {
    id: generateSecureId('inv', 8),
    roomId,
    secretHash,
    createdAt: now,
    expiresAt,
    usedAt: null,
    revokedAt: null,
    status: 'active',
  };

  const qrPayload: SignalingPayload = {
    protocolVersion: PROTOCOL_VERSION,
    kind: 'pairing_invite',
    messageId: generateSecureId('msg', 8),
    roomId,
    sessionId,
    senderDeviceId: identity.id,
    senderDeviceName: identity.deviceName,
    senderRole: 'host',
    senderPublicKeyJwk: identity.publicKeyJwk,
    createdAt: now,
    expiresAt,
    pairingSecret: plaintextSecret,
    browserInfo: identity.browserInfo,
    osInfo: identity.osInfo,
    deviceType: identity.deviceType,
  };

  if (privateKey) {
    qrPayload.signature = await signPayload(
      privateKey,
      canonicalSignableString(qrPayload)
    );
  }

  return {
    record,
    plaintextSecret,
    qrPayload,
    serialized: JSON.stringify(qrPayload),
  };
}

export function canonicalSignableString(payload: SignalingPayload): string {
  return JSON.stringify({
    v: payload.protocolVersion,
    kind: payload.kind,
    messageId: payload.messageId,
    roomId: payload.roomId,
    sessionId: payload.sessionId,
    senderDeviceId: payload.senderDeviceId,
    senderRole: payload.senderRole,
    createdAt: payload.createdAt,
    expiresAt: payload.expiresAt,
    sdpType: payload.sdp?.type ?? null,
    sdpHashLen: payload.sdp?.sdp?.length ?? 0,
  });
}

export async function buildSignalingEnvelope(options: {
  kind: SignalingPayload['kind'];
  roomId: string;
  sessionId: string;
  identity: DeviceIdentity;
  role: ConnectionRole;
  privateKey: CryptoKey | null;
  sdp?: RTCSessionDescriptionInit;
  candidates?: RTCIceCandidateInit[];
  encryptWithPairingSecret?: string;
  reason?: string;
}): Promise<string> {
  const now = Date.now();
  const base: SignalingPayload = {
    protocolVersion: PROTOCOL_VERSION,
    kind: options.kind,
    messageId: generateSecureId('msg', 8),
    roomId: options.roomId,
    sessionId: options.sessionId,
    senderDeviceId: options.identity.id,
    senderDeviceName: options.identity.deviceName,
    senderRole: options.role,
    senderPublicKeyJwk: options.identity.publicKeyJwk,
    createdAt: now,
    expiresAt: now + SIGNALING_PAYLOAD_TTL_MS,
    browserInfo: options.identity.browserInfo,
    osInfo: options.identity.osInfo,
    deviceType: options.identity.deviceType,
    reason: options.reason,
  };

  if (options.encryptWithPairingSecret && (options.sdp || options.candidates)) {
    const inner = JSON.stringify({
      sdp: options.sdp,
      candidates: options.candidates ?? [],
    });
    const encrypted = await encryptWithSecret(inner, options.encryptWithPairingSecret);
    base.encrypted = true;
    base.ciphertext = encrypted.ciphertext;
    base.iv = encrypted.iv;
  } else {
    if (options.sdp) base.sdp = options.sdp;
    if (options.candidates) base.candidates = options.candidates;
  }

  if (options.privateKey) {
    base.signature = await signPayload(options.privateKey, canonicalSignableString(base));
  }

  return JSON.stringify(base);
}

export async function parseSignalingEnvelope(
  rawText: string,
  pairingSecret?: string
): Promise<
  | { ok: true; payload: SignalingPayload; signatureValid: boolean | null }
  | { ok: false; error: string }
> {
  let decodedText: string;
  try {
    decodedText = await decodeSignalingInput(rawText);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to decode compact signaling payload.',
    };
  }

  let json: unknown;
  try {
    json = JSON.parse(decodedText.trim());
  } catch {
    return { ok: false, error: 'Payload is not valid JSON. Copy the complete signaling text or link.' };
  }

  const validated = validateSignalingPayload(json);
  if (!validated.ok) return validated;

  const payload = { ...validated.value };

  let signatureValid: boolean | null = null;
  if (payload.signature) {
    signatureValid = await verifySignature(
      payload.senderPublicKeyJwk,
      canonicalSignableString(payload),
      payload.signature
    );
    if (!signatureValid) {
      return { ok: false, error: 'Cryptographic signature verification failed. Payload rejected.' };
    }
  }

  if (payload.encrypted) {
    if (!pairingSecret || !payload.ciphertext || !payload.iv) {
      return {
        ok: false,
        error: 'This signaling payload is encrypted. Provide the matching pairing secret first.',
      };
    }
    try {
      const decrypted = await decryptWithSecret(payload.ciphertext, payload.iv, pairingSecret);
      const inner = JSON.parse(decrypted) as {
        sdp?: RTCSessionDescriptionInit;
        candidates?: RTCIceCandidateInit[];
      };
      payload.sdp = inner.sdp;
      payload.candidates = inner.candidates ?? [];
      payload.encrypted = false;
    } catch {
      return {
        ok: false,
        error: 'Could not decrypt signaling payload. Verify the pairing secret matches.',
      };
    }
  }

  return { ok: true, payload, signatureValid };
}
