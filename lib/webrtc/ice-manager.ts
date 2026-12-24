'use client';

import type { NetworkSettings } from '@/lib/types';

export function buildIceServers(networkSettings: NetworkSettings): RTCIceServer[] {
  if (!networkSettings.useStun || !networkSettings.stunServers.length) {
    // Empty iceServers enables direct host/mDNS LAN connectivity without external servers
    return [];
  }
  const validUrls = networkSettings.stunServers
    .map((s) => s.trim())
    .filter((s) => s.startsWith('stun:') || s.startsWith('stuns:'));
  if (validUrls.length === 0) return [];
  return [{ urls: validUrls }];
}

export function summarizeCandidateTypes(candidates: RTCIceCandidateInit[]): {
  host: number;
  srflx: number;
  relay: number;
  other: number;
} {
  let host = 0;
  let srflx = 0;
  let relay = 0;
  let other = 0;
  for (const c of candidates) {
    const line = c.candidate ?? '';
    if (line.includes(' typ host')) host++;
    else if (line.includes(' typ srflx')) srflx++;
    else if (line.includes(' typ relay')) relay++;
    else if (line.length > 0) other++;
  }
  return { host, srflx, relay, other };
}

export async function waitForIceGathering(
  pc: RTCPeerConnection,
  timeoutMs = 4500
): Promise<RTCIceCandidateInit[]> {
  const gathered: RTCIceCandidateInit[] = [];

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      pc.removeEventListener('icecandidate', onCandidate);
      pc.removeEventListener('icegatheringstatechange', onStateChange);
      clearTimeout(timer);
      resolve(gathered);
    };

    const onCandidate = (ev: RTCPeerConnectionIceEvent) => {
      if (ev.candidate) {
        gathered.push(ev.candidate.toJSON());
      } else {
        finish();
      }
    };

    const onStateChange = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };

    pc.addEventListener('icecandidate', onCandidate);
    pc.addEventListener('icegatheringstatechange', onStateChange);

    if (pc.iceGatheringState === 'complete') {
      finish();
      return;
    }

    const timer = setTimeout(finish, Math.max(1200, timeoutMs));
  });
}
