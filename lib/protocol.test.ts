import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PairingRateLimiter,
  ReplayGuard,
  assembleSignalingChunks,
  chunkSignalingPayload,
  classifyConnectionQuality,
  formatBytes,
  formatDuration,
  isCommandAuthorized,
  shortenDeviceId,
  validateDataChannelEnvelope,
  validateSignalingPayload,
} from './protocol';
import {
  canTransitionPhase,
  diagnoseIceFailure,
} from './webrtc/connection-state';

test('validateDataChannelEnvelope accepts valid v1 message and rejects wrong session', () => {
  const validMsg = {
    protocolVersion: 1,
    messageId: 'msg_12345678',
    sessionId: 'sess_abcd',
    senderDeviceId: 'dev_1234567890',
    type: 'command',
    timestamp: Date.now(),
    nonce: 'nonce_12345678',
    payload: { command: 'session:ping' },
  };
  const ok = validateDataChannelEnvelope(validMsg, 'sess_abcd', 'dev_1234567890');
  assert.equal(ok.ok, true);

  const wrongSession = validateDataChannelEnvelope(validMsg, 'sess_other', 'dev_1234567890');
  assert.equal(wrongSession.ok, false);

  const wrongSender = validateDataChannelEnvelope(validMsg, 'sess_abcd', 'dev_other_9999');
  assert.equal(wrongSender.ok, false);
});

test('validateSignalingPayload rejects expired payloads', () => {
  const now = 1_700_000_000_000;
  const expired = {
    protocolVersion: 1,
    kind: 'pairing_invite',
    messageId: 'msg_1234',
    roomId: 'ABCD-1234',
    sessionId: 'sess_1234',
    senderDeviceId: 'dev_123456',
    senderDeviceName: 'Host Phone',
    senderRole: 'host',
    senderPublicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'a', y: 'b' },
    createdAt: now - 10_000,
    expiresAt: now - 1,
  };
  const res = validateSignalingPayload(expired, now);
  assert.equal(res.ok, false);

  const fresh = { ...expired, expiresAt: now + 60_000 };
  assert.equal(validateSignalingPayload(fresh, now).ok, true);
});

test('ReplayGuard blocks duplicate messageId+nonce and stale timestamps', () => {
  const guard = new ReplayGuard(60_000, 100);
  const now = 1_700_000_000_000;
  assert.equal(guard.checkAndRecord('m1', 'n1', now, now), true);
  assert.equal(guard.checkAndRecord('m1', 'n1', now, now + 1000), false);
  assert.equal(guard.checkAndRecord('m2', 'n2', now - 120_000, now), false);
  assert.equal(guard.checkAndRecord('m2', 'n2', now, now), true);
});

test('PairingRateLimiter enforces window limit', () => {
  const limiter = new PairingRateLimiter(3, 10_000);
  const t = 1_000_000;
  assert.equal(limiter.allow(t).allowed, true);
  assert.equal(limiter.allow(t + 100).allowed, true);
  assert.equal(limiter.allow(t + 200).allowed, true);
  const blocked = limiter.allow(t + 300);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterMs > 0);
  assert.equal(limiter.allow(t + 10_500).allowed, true);
});

test('chunkSignalingPayload and assembleSignalingChunks round-trip without truncation', () => {
  const raw = JSON.stringify({ sdp: 'v=0\r\n' + 'a=candidate:'.repeat(120) });
  const chunks = chunkSignalingPayload(raw, 'tx_01', 200);
  assert.ok(chunks.length > 3);

  const partial = assembleSignalingChunks(chunks.slice(0, chunks.length - 1));
  assert.equal(partial.complete, false);
  if (!partial.complete) {
    assert.deepEqual(partial.missing, [chunks.length - 1]);
  }

  // Reassembled out-of-order
  const shuffled = [...chunks].reverse();
  const full = assembleSignalingChunks(shuffled);
  assert.equal(full.complete, true);
  if (full.complete) {
    assert.equal(full.payload, raw);
  }
});

test('isCommandAuthorized strictly enforces Host permission profile', () => {
  const basePerms = {
    id: 'p1',
    deviceId: 'dev_1',
    camera: true,
    microphone: false,
    location: false,
    telemetry: true,
    remoteCameraControls: false,
    recordingAccess: false,
    twoWayAudio: false,
  };
  assert.equal(isCommandAuthorized('session:ping', basePerms), true);
  assert.equal(isCommandAuthorized('camera:set_zoom', basePerms), false);
  assert.equal(isCommandAuthorized('audio:request_ptt', basePerms), false);

  const fullPerms = {
    ...basePerms,
    microphone: true,
    remoteCameraControls: true,
    twoWayAudio: true,
  };
  assert.equal(isCommandAuthorized('camera:set_zoom', fullPerms), true);
  assert.equal(isCommandAuthorized('audio:request_ptt', fullPerms), true);
});

test('classifyConnectionQuality and phase state machine behave accurately', () => {
  assert.equal(classifyConnectionQuality(32, 0.2, 8), 'excellent');
  assert.equal(classifyConnectionQuality(140, 1.5, 25), 'good');
  assert.equal(classifyConnectionQuality(280, 5.0, 55), 'fair');
  assert.equal(classifyConnectionQuality(520, 12, 95), 'poor');
  assert.equal(classifyConnectionQuality(null, null, null), 'unknown');

  assert.equal(canTransitionPhase('idle', 'gathering'), true);
  assert.equal(canTransitionPhase('idle', 'connected'), false);
  assert.equal(canTransitionPhase('connected', 'reconnecting'), true);
  assert.ok(diagnoseIceFailure({ host: 2, srflx: 0, relay: 0 }, false).includes('STUN'));
});

test('formatting helpers handle edge values cleanly', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatDuration(65_000), '01:05');
  assert.equal(formatDuration(3_725_000), '01:02:05');
  assert.equal(shortenDeviceId('dev_1234567890abcdef1234'), 'dev_12…ef1234');
});

import {
  sanitizeImageDataUrl,
  selectRecordingsForStorageCap,
} from './protocol';
import {
  buildShareableSignalUrl,
  extractSignalFromUrlOrText,
} from './webrtc/compact-codec';

test('sanitizeImageDataUrl permits safe raster data URLs and blocks unsafe schemes', () => {
  assert.equal(sanitizeImageDataUrl('data:image/jpeg;base64,/9j/4AAQ'), 'data:image/jpeg;base64,/9j/4AAQ');
  assert.equal(sanitizeImageDataUrl('data:image/png;base64,iVBORw'), 'data:image/png;base64,iVBORw');
  assert.equal(sanitizeImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), null);
  assert.equal(sanitizeImageDataUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeImageDataUrl('https://evil.example/tracker.jpg'), null);
});

test('selectRecordingsForStorageCap evicts oldest unbookmarked clips while preserving bookmarks', () => {
  const clips = [
    { id: 'c1', startTime: 100, fileSize: 400, bookmarked: true },
    { id: 'c2', startTime: 200, fileSize: 400, bookmarked: false },
    { id: 'c3', startTime: 300, fileSize: 400, bookmarked: false },
    { id: 'c4', startTime: 400, fileSize: 400, bookmarked: false },
  ];
  const evicted = selectRecordingsForStorageCap(clips, 1000, 300);
  // Total = 1600 + 300 = 1900; must free >= 900 -> evict c2 (400), c3 (400), c4 (400), never c1 (bookmarked)
  assert.deepEqual(evicted.map((r) => r.id), ['c2', 'c3', 'c4']);
});

test('shareable signal URL fragment round-trips client-side without server query params', () => {
  const compact = 'p2p1:H4sIAAAAAAAAA6tWKkktLgEAXg';
  const url = buildShareableSignalUrl('https://app.example.com/', '/viewer', compact);
  assert.ok(url.startsWith('https://app.example.com/viewer#signal='));
  assert.equal(extractSignalFromUrlOrText(url), compact);
  assert.equal(extractSignalFromUrlOrText('{"kind":"offer"}'), '{"kind":"offer"}');
});
