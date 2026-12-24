'use client';

import { ManagedPeerConnection, type PeerSessionCallbacks } from './peer-connection';
import type { LogicalChannelName } from './data-channel';
import type {
  ConnectionRole,
  DataChannelEnvelope,
  DeviceIdentity,
  NetworkSettings,
} from '@/lib/types';

/**
 * Multi-peer manager maintaining strictly isolated RTCPeerConnections
 * for multiple trusted Hosts and multiple concurrent Viewers.
 */
export class PeerManager {
  private peers = new Map<string, ManagedPeerConnection>();

  createPeer(options: {
    peerId: string;
    sessionId: string;
    roomId: string;
    role: ConnectionRole;
    identity: DeviceIdentity;
    privateKey: CryptoKey | null;
    networkSettings: NetworkSettings;
    pairingSecret?: string;
    expectedRemoteDeviceId?: string;
    remotePublicKeyJwk?: JsonWebKey;
    callbacks?: PeerSessionCallbacks;
  }): ManagedPeerConnection {
    const existing = this.peers.get(options.peerId);
    if (existing) {
      existing.close();
      this.peers.delete(options.peerId);
    }

    const peer = new ManagedPeerConnection({
      ...options,
      callbacks: {
        ...options.callbacks,
        onClosed: () => {
          this.peers.delete(options.peerId);
          options.callbacks?.onClosed?.();
        },
      },
    });
    this.peers.set(options.peerId, peer);
    return peer;
  }

  get(peerId: string): ManagedPeerConnection | undefined {
    return this.peers.get(peerId);
  }

  list(): ManagedPeerConnection[] {
    return Array.from(this.peers.values());
  }

  activeCount(): number {
    return this.list().filter((p) => p.currentPhase === 'connected').length;
  }

  broadcast(
    channel: LogicalChannelName,
    type: DataChannelEnvelope['type'],
    payload: Record<string, unknown>,
    predicate?: (peer: ManagedPeerConnection) => boolean
  ) {
    for (const peer of this.peers.values()) {
      if (!predicate || predicate(peer)) {
        peer.sendEnvelope(channel, type, payload);
      }
    }
  }

  closePeer(peerId: string, reason?: string) {
    const peer = this.peers.get(peerId);
    if (peer) {
      peer.close(reason);
      this.peers.delete(peerId);
    }
  }

  closeAll(reason?: string) {
    for (const peer of Array.from(this.peers.values())) {
      peer.close(reason);
    }
    this.peers.clear();
  }
}
