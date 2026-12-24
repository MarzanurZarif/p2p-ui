'use client';

import { generateSecureId } from '@/lib/crypto/identity';
import { PROTOCOL_VERSION } from '@/lib/protocol';
import type { DataChannelEnvelope } from '@/lib/types';

export type LogicalChannelName =
  | 'telemetry'
  | 'commands'
  | 'events'
  | 'recording-meta'
  | 'heartbeat';

export interface LogicalChannelConfig {
  label: LogicalChannelName;
  options: RTCDataChannelInit;
}

export const LOGICAL_CHANNELS: LogicalChannelConfig[] = [
  // Frequent telemetry prefers low latency over head-of-line blocking
  { label: 'telemetry', options: { ordered: false, maxRetransmits: 0 } },
  // Commands and session events must arrive reliably and in order
  { label: 'commands', options: { ordered: true } },
  { label: 'events', options: { ordered: true } },
  { label: 'recording-meta', options: { ordered: true } },
  // Heartbeats use unreliable unordered delivery to reflect real link health
  { label: 'heartbeat', options: { ordered: false, maxRetransmits: 0 } },
];

export function createEnvelope(
  sessionId: string,
  senderDeviceId: string,
  type: DataChannelEnvelope['type'],
  payload: Record<string, unknown>
): DataChannelEnvelope {
  return {
    protocolVersion: PROTOCOL_VERSION,
    messageId: generateSecureId('m', 8),
    sessionId,
    senderDeviceId,
    type,
    timestamp: Date.now(),
    nonce: generateSecureId('n', 8),
    payload,
  };
}
