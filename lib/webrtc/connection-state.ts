import type { PeerConnectionPhase } from '@/lib/types';

export const ALLOWED_PHASE_TRANSITIONS: Record<PeerConnectionPhase, PeerConnectionPhase[]> = {
  idle: ['gathering', 'connecting', 'closed'],
  gathering: ['offer_ready', 'answer_ready', 'failed', 'closed'],
  offer_ready: ['awaiting_answer', 'connecting', 'failed', 'closed'],
  awaiting_answer: ['connecting', 'failed', 'closed'],
  answer_ready: ['connecting', 'failed', 'closed'],
  connecting: ['verifying', 'connected', 'reconnecting', 'failed', 'closed'],
  verifying: ['connected', 'failed', 'closed'],
  connected: ['reconnecting', 'failed', 'closed'],
  reconnecting: ['connecting', 'connected', 'failed', 'closed'],
  failed: ['idle', 'gathering', 'connecting', 'closed'],
  closed: ['idle', 'gathering'],
};

export function canTransitionPhase(
  from: PeerConnectionPhase,
  to: PeerConnectionPhase
): boolean {
  if (from === to) return true;
  return ALLOWED_PHASE_TRANSITIONS[from]?.includes(to) ?? false;
}

export function describePhase(phase: PeerConnectionPhase): string {
  switch (phase) {
    case 'idle':
      return 'Ready to pair or reconnect';
    case 'gathering':
      return 'Gathering local ICE candidates';
    case 'offer_ready':
      return 'Offer ready — share QR or payload with Host';
    case 'awaiting_answer':
      return 'Waiting for Host SDP answer';
    case 'answer_ready':
      return 'Answer ready — share QR or payload with Viewer';
    case 'connecting':
      return 'Establishing direct WebRTC peer link';
    case 'verifying':
      return 'Verifying cryptographic device identity';
    case 'connected':
      return 'Direct encrypted P2P connection active';
    case 'reconnecting':
      return 'ICE link interrupted — attempting recovery';
    case 'failed':
      return 'Direct connection failed — inspect ICE diagnostics';
    case 'closed':
      return 'Session closed';
  }
}

export function diagnoseIceFailure(
  candidateTypes: { host: number; srflx: number; relay: number },
  useStun: boolean
): string {
  if (candidateTypes.host === 0 && candidateTypes.srflx === 0) {
    return 'No network candidates were gathered. Check that this browser permits local WebRTC networking and retry.';
  }
  if (!useStun && candidateTypes.srflx === 0) {
    return 'Only local (host) candidates were exchanged. Devices on different networks usually require enabling optional STUN in Settings, and symmetric NATs may block direct P2P without a TURN relay.';
  }
  if (candidateTypes.relay === 0) {
    return 'Direct connection failed across the current NAT or firewall configuration. Ensure both devices share a reachable LAN/Wi-Fi network or enable a STUN server. Restrictive corporate/cellular NATs cannot be traversed without TURN infrastructure.';
  }
  return 'ICE negotiation timed out before media transport became active. Generate a fresh offer/answer exchange and ensure neither tab was suspended.';
}
