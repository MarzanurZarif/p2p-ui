'use client';

import { classifyConnectionQuality } from '@/lib/protocol';
import type { WebRTCStatsSnapshot } from '@/lib/types';

interface PreviousCounters {
  timestamp: number;
  videoBytes: number;
  audioBytes: number;
  packetsReceived: number;
  packetsLost: number;
}

export class WebRTCStatsMonitor {
  private prev: PreviousCounters | null = null;

  reset() {
    this.prev = null;
  }

  async sample(pc: RTCPeerConnection): Promise<WebRTCStatsSnapshot> {
    const report = await pc.getStats();
    let rttMs: number | null = null;
    let jitterMs: number | null = null;
    let frameWidth: number | null = null;
    let frameHeight: number | null = null;
    let framesPerSecond: number | null = null;
    let candidatePairType: string | null = null;

    let videoBytes = 0;
    let audioBytes = 0;
    let packetsReceived = 0;
    let packetsLost = 0;
    let nowTs = Date.now();

    const localCandidates = new Map<string, string>();
    report.forEach((stat) => {
      if (stat.type === 'local-candidate' && typeof stat.candidateType === 'string') {
        localCandidates.set(stat.id, stat.candidateType);
      }
    });

    report.forEach((stat) => {
      if (stat.timestamp) nowTs = Math.max(nowTs, stat.timestamp);

      if (stat.type === 'candidate-pair' && stat.state === 'succeeded') {
        if (typeof stat.currentRoundTripTime === 'number') {
          rttMs = Math.round(stat.currentRoundTripTime * 1000);
        }
        if (stat.localCandidateId) {
          candidatePairType = localCandidates.get(stat.localCandidateId) ?? null;
        }
      }

      if (stat.type === 'inbound-rtp') {
        if (stat.kind === 'video') {
          videoBytes += stat.bytesReceived ?? 0;
          if (typeof stat.frameWidth === 'number') frameWidth = stat.frameWidth;
          if (typeof stat.frameHeight === 'number') frameHeight = stat.frameHeight;
          if (typeof stat.framesPerSecond === 'number') {
            framesPerSecond = Math.round(stat.framesPerSecond);
          }
          if (typeof stat.jitter === 'number') {
            jitterMs = Math.round(stat.jitter * 1000);
          }
        } else if (stat.kind === 'audio') {
          audioBytes += stat.bytesReceived ?? 0;
          if (jitterMs === null && typeof stat.jitter === 'number') {
            jitterMs = Math.round(stat.jitter * 1000);
          }
        }
        packetsReceived += stat.packetsReceived ?? 0;
        packetsLost += stat.packetsLost ?? 0;
      }

      if (stat.type === 'outbound-rtp') {
        if (stat.kind === 'video') {
          videoBytes += stat.bytesSent ?? 0;
          if (frameWidth === null && typeof stat.frameWidth === 'number') {
            frameWidth = stat.frameWidth;
          }
          if (frameHeight === null && typeof stat.frameHeight === 'number') {
            frameHeight = stat.frameHeight;
          }
          if (framesPerSecond === null && typeof stat.framesPerSecond === 'number') {
            framesPerSecond = Math.round(stat.framesPerSecond);
          }
        } else if (stat.kind === 'audio') {
          audioBytes += stat.bytesSent ?? 0;
        }
      }
    });

    let videoBitrateKbps: number | null = null;
    let audioBitrateKbps: number | null = null;
    let packetLossPercent: number | null = null;

    if (this.prev && nowTs > this.prev.timestamp) {
      const dtSec = (nowTs - this.prev.timestamp) / 1000;
      if (dtSec > 0.1) {
        const vDelta = Math.max(0, videoBytes - this.prev.videoBytes);
        const aDelta = Math.max(0, audioBytes - this.prev.audioBytes);
        videoBitrateKbps = Math.round((vDelta * 8) / dtSec / 1000);
        audioBitrateKbps = Math.round((aDelta * 8) / dtSec / 1000);

        const rxDelta = Math.max(0, packetsReceived - this.prev.packetsReceived);
        const lostDelta = Math.max(0, packetsLost - this.prev.packetsLost);
        if (rxDelta + lostDelta > 0) {
          packetLossPercent = Number(((lostDelta / (rxDelta + lostDelta)) * 100).toFixed(2));
        }
      }
    }

    this.prev = {
      timestamp: nowTs,
      videoBytes,
      audioBytes,
      packetsReceived,
      packetsLost,
    };

    const quality = classifyConnectionQuality(rttMs, packetLossPercent, jitterMs);

    return {
      timestamp: Date.now(),
      connectionState: pc.connectionState,
      iceConnectionState: pc.iceConnectionState,
      rttMs,
      packetLossPercent,
      jitterMs,
      videoBitrateKbps,
      audioBitrateKbps,
      frameWidth,
      frameHeight,
      framesPerSecond,
      candidatePairType,
      quality,
    };
  }
}
