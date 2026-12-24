'use client';

import {
  LOGICAL_CHANNELS,
  createEnvelope,
  type LogicalChannelName,
} from './data-channel';
import { buildIceServers, summarizeCandidateTypes, waitForIceGathering } from './ice-manager';
import { buildSignalingEnvelope, parseSignalingEnvelope } from './signaling';
import { diagnoseIceFailure } from './connection-state';
import { WebRTCStatsMonitor } from './stats-monitor';
import {
  ReplayGuard,
  validateDataChannelEnvelope,
} from '@/lib/protocol';
import { generateSecureId, signPayload, verifySignature } from '@/lib/crypto/identity';
import type {
  ConnectionRole,
  DataChannelEnvelope,
  DeviceIdentity,
  NetworkSettings,
  PeerConnectionPhase,
  SignalingPayload,
  WebRTCStatsSnapshot,
} from '@/lib/types';

export interface PeerSessionCallbacks {
  onPhaseChange?: (phase: PeerConnectionPhase, detail?: string) => void;
  onRemoteStream?: (stream: MediaStream) => void;
  onMessage?: (channel: LogicalChannelName, envelope: DataChannelEnvelope) => void;
  onStats?: (stats: WebRTCStatsSnapshot) => void;
  onIdentityVerified?: (remoteDeviceId: string, verified: boolean) => void;
  onDiagnostic?: (message: string) => void;
  onClosed?: () => void;
}

export class ManagedPeerConnection {
  readonly peerId: string;
  readonly sessionId: string;
  readonly roomId: string;
  readonly role: ConnectionRole;

  private pc: RTCPeerConnection;
  private channels = new Map<LogicalChannelName, RTCDataChannel>();
  private replayGuard = new ReplayGuard();
  private statsMonitor = new WebRTCStatsMonitor();
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private phase: PeerConnectionPhase = 'idle';
  private remoteStream = new MediaStream();
  private identity: DeviceIdentity;
  private privateKey: CryptoKey | null;
  private networkSettings: NetworkSettings;
  private callbacks: PeerSessionCallbacks;
  private pairingSecret?: string;
  private expectedRemoteDeviceId?: string;
  private remotePublicKeyJwk?: JsonWebKey;
  private pendingChallengeNonce: string | null = null;
  private remoteIdentityVerified = false;
  private lastCandidates: RTCIceCandidateInit[] = [];

  constructor(options: {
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
  }) {
    this.peerId = options.peerId;
    this.sessionId = options.sessionId;
    this.roomId = options.roomId;
    this.role = options.role;
    this.identity = options.identity;
    this.privateKey = options.privateKey;
    this.networkSettings = options.networkSettings;
    this.pairingSecret = options.pairingSecret;
    this.expectedRemoteDeviceId = options.expectedRemoteDeviceId;
    this.remotePublicKeyJwk = options.remotePublicKeyJwk;
    this.callbacks = options.callbacks ?? {};

    const iceServers = buildIceServers(options.networkSettings);
    this.pc = new RTCPeerConnection({ iceServers });

    this.bindPeerEvents();
  }

  get currentPhase(): PeerConnectionPhase {
    return this.phase;
  }

  get isIdentityVerified(): boolean {
    return this.remoteIdentityVerified;
  }

  get connection(): RTCPeerConnection {
    return this.pc;
  }

  private setPhase(phase: PeerConnectionPhase, detail?: string) {
    this.phase = phase;
    this.callbacks.onPhaseChange?.(phase, detail);
  }

  private createLogicalChannels() {
    for (const cfg of LOGICAL_CHANNELS) {
      const ch = this.pc.createDataChannel(cfg.label, cfg.options);
      this.attachChannelHandlers(cfg.label, ch);
    }
  }

  private attachChannelHandlers(label: LogicalChannelName, ch: RTCDataChannel) {
    this.channels.set(label, ch);

    ch.onopen = () => {
      if (label === 'commands' && this.remotePublicKeyJwk && !this.remoteIdentityVerified) {
        this.initiateIdentityChallenge();
      }
      if (label === 'heartbeat') {
        this.startHeartbeat();
      }
    };

    ch.onmessage = async (event) => {
      if (typeof event.data !== 'string') return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(event.data);
      } catch {
        return;
      }

      const validated = validateDataChannelEnvelope(
        parsed,
        this.sessionId,
        this.expectedRemoteDeviceId
      );
      if (!validated.ok) return;

      const env = validated.value;
      // Replay protection
      if (!this.replayGuard.checkAndRecord(env.messageId, env.nonce, env.timestamp)) {
        return;
      }

      if (env.type === 'identity_challenge') {
        await this.handleIdentityChallenge(env);
        return;
      }

      if (env.type === 'identity_proof') {
        await this.handleIdentityProof(env);
        return;
      }

      if (env.type === 'session_terminate') {
        this.callbacks.onDiagnostic?.(
          typeof env.payload.reason === 'string'
            ? env.payload.reason
            : 'Remote peer terminated the session.'
        );
        this.close();
        return;
      }

      this.callbacks.onMessage?.(label, env);
    };
  }

  private async initiateIdentityChallenge() {
    const nonce = generateSecureId('chal', 16);
    this.pendingChallengeNonce = nonce;
    this.setPhase('verifying');
    this.sendEnvelope('commands', 'identity_challenge', { challengeNonce: nonce });
  }

  private async handleIdentityChallenge(env: DataChannelEnvelope) {
    const challengeNonce = env.payload.challengeNonce;
    if (typeof challengeNonce !== 'string' || !this.privateKey) return;
    const message = `${this.sessionId}:${this.roomId}:${challengeNonce}`;
    const signature = await signPayload(this.privateKey, message);
    this.sendEnvelope('commands', 'identity_proof', {
      challengeNonce,
      signature,
      deviceId: this.identity.id,
      publicKeyJwk: this.identity.publicKeyJwk,
    });
  }

  private async handleIdentityProof(env: DataChannelEnvelope) {
    const { challengeNonce, signature, deviceId, publicKeyJwk } = env.payload;
    if (
      typeof challengeNonce !== 'string' ||
      challengeNonce !== this.pendingChallengeNonce ||
      typeof signature !== 'string' ||
      typeof deviceId !== 'string'
    ) {
      this.callbacks.onIdentityVerified?.(env.senderDeviceId, false);
      return;
    }

    const keyToUse = (this.remotePublicKeyJwk ?? publicKeyJwk) as JsonWebKey | undefined;
    if (!keyToUse) {
      this.callbacks.onIdentityVerified?.(deviceId, false);
      return;
    }

    const message = `${this.sessionId}:${this.roomId}:${challengeNonce}`;
    const valid = await verifySignature(keyToUse, message, signature);
    this.pendingChallengeNonce = null;
    this.remoteIdentityVerified = valid;
    this.callbacks.onIdentityVerified?.(deviceId, valid);

    if (valid && this.pc.connectionState === 'connected') {
      this.setPhase('connected');
    } else if (!valid) {
      this.setPhase('failed', 'Remote device cryptographic identity verification failed.');
      this.close();
    }
  }

  private bindPeerEvents() {
    this.pc.ondatachannel = (event) => {
      const label = event.channel.label as LogicalChannelName;
      if (LOGICAL_CHANNELS.some((c) => c.label === label)) {
        this.attachChannelHandlers(label, event.channel);
      }
    };

    this.pc.ontrack = (event) => {
      const existingIds = new Set(this.remoteStream.getTracks().map((t) => t.id));
      if (event.streams && event.streams[0]) {
        for (const track of event.streams[0].getTracks()) {
          if (!existingIds.has(track.id)) {
            this.remoteStream.addTrack(track);
          }
        }
      } else if (!existingIds.has(event.track.id)) {
        this.remoteStream.addTrack(event.track);
      }
      this.callbacks.onRemoteStream?.(this.remoteStream);
    };

    this.pc.onconnectionstatechange = () => {
      const state = this.pc.connectionState;
      if (state === 'connected') {
        this.setPhase('connected');
        this.startStatsPolling();
      } else if (state === 'connecting') {
        this.setPhase('connecting');
      } else if (state === 'disconnected') {
        this.setPhase('reconnecting');
      } else if (state === 'failed') {
        const types = summarizeCandidateTypes(this.lastCandidates);
        const diag = diagnoseIceFailure(types, this.networkSettings.useStun);
        this.callbacks.onDiagnostic?.(diag);
        this.setPhase('failed', diag);
        this.stopTimers();
      } else if (state === 'closed') {
        this.setPhase('closed');
        this.stopTimers();
        this.callbacks.onClosed?.();
      }
    };

    this.pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.lastCandidates.push(ev.candidate.toJSON());
      }
    };
  }

  attachLocalStream(stream: MediaStream) {
    const existingSenders = this.pc.getSenders();
    for (const track of stream.getTracks()) {
      const alreadySending = existingSenders.find((s) => s.track?.kind === track.kind);
      if (alreadySending) {
        void alreadySending.replaceTrack(track);
      } else {
        this.pc.addTrack(track, stream);
      }
    }
  }

  async replaceLocalTrack(kind: 'video' | 'audio', track: MediaStreamTrack | null) {
    const sender = this.pc.getSenders().find((s) => s.track?.kind === kind);
    if (sender) {
      await sender.replaceTrack(track);
    } else if (track) {
      this.pc.addTrack(track);
    }
  }

  async createOfferPayload(): Promise<string> {
    this.setPhase('gathering');
    // Whichever peer creates the offer must create the 5 logical data channels upfront
    if (this.channels.size === 0) {
      this.createLogicalChannels();
    }
    const hasVideoTransceiver = this.pc
      .getTransceivers()
      .some((t) => t.receiver.track?.kind === 'video' || t.sender.track?.kind === 'video');
    if (!hasVideoTransceiver) {
      this.pc.addTransceiver('video', { direction: this.role === 'host' ? 'sendonly' : 'recvonly' });
    }
    const hasAudioTransceiver = this.pc
      .getTransceivers()
      .some((t) => t.receiver.track?.kind === 'audio' || t.sender.track?.kind === 'audio');
    if (!hasAudioTransceiver) {
      this.pc.addTransceiver('audio', { direction: 'sendrecv' });
    }

    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    const candidates = await waitForIceGathering(this.pc, this.networkSettings.iceGatheringTimeoutMs);
    this.lastCandidates = candidates;

    const envelope = await buildSignalingEnvelope({
      kind: 'offer',
      roomId: this.roomId,
      sessionId: this.sessionId,
      identity: this.identity,
      role: this.role,
      privateKey: this.privateKey,
      sdp: this.pc.localDescription?.toJSON(),
      candidates,
      encryptWithPairingSecret: this.pairingSecret,
    });

    this.setPhase('offer_ready');
    return envelope;
  }

  async acceptOfferAndCreateAnswer(rawOffer: string): Promise<{
    answerPayload: string;
    remoteOffer: SignalingPayload;
    signatureValid: boolean | null;
  }> {
    this.setPhase('gathering');
    const parsed = await parseSignalingEnvelope(rawOffer, this.pairingSecret);
    if (!parsed.ok) {
      this.setPhase('failed', parsed.error);
      throw new Error(parsed.error);
    }
    const offerPayload = parsed.payload;
    if (offerPayload.kind !== 'offer' || !offerPayload.sdp) {
      throw new Error('Expected a valid WebRTC SDP offer payload.');
    }

    this.expectedRemoteDeviceId = offerPayload.senderDeviceId;
    this.remotePublicKeyJwk = offerPayload.senderPublicKeyJwk;

    await this.pc.setRemoteDescription(offerPayload.sdp);
    if (offerPayload.candidates?.length) {
      for (const c of offerPayload.candidates) {
        try {
          await this.pc.addIceCandidate(c);
          this.lastCandidates.push(c);
        } catch {
          // Ignore incompatible candidate
        }
      }
    }

    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    const candidates = await waitForIceGathering(this.pc, this.networkSettings.iceGatheringTimeoutMs);
    this.lastCandidates.push(...candidates);

    const answerPayload = await buildSignalingEnvelope({
      kind: 'answer',
      roomId: offerPayload.roomId,
      sessionId: offerPayload.sessionId,
      identity: this.identity,
      role: this.role,
      privateKey: this.privateKey,
      sdp: this.pc.localDescription?.toJSON(),
      candidates,
      encryptWithPairingSecret: this.pairingSecret,
    });

    this.setPhase('answer_ready');
    return {
      answerPayload,
      remoteOffer: offerPayload,
      signatureValid: parsed.signatureValid,
    };
  }

  async acceptAnswer(rawAnswer: string): Promise<{
    remoteAnswer: SignalingPayload;
    signatureValid: boolean | null;
  }> {
    const parsed = await parseSignalingEnvelope(rawAnswer, this.pairingSecret);
    if (!parsed.ok) {
      this.setPhase('failed', parsed.error);
      throw new Error(parsed.error);
    }
    const answerPayload = parsed.payload;
    if (answerPayload.kind !== 'answer' || !answerPayload.sdp) {
      throw new Error('Expected a valid WebRTC SDP answer payload.');
    }

    this.expectedRemoteDeviceId = answerPayload.senderDeviceId;
    this.remotePublicKeyJwk = answerPayload.senderPublicKeyJwk;

    this.setPhase('connecting');
    await this.pc.setRemoteDescription(answerPayload.sdp);
    if (answerPayload.candidates?.length) {
      for (const c of answerPayload.candidates) {
        try {
          await this.pc.addIceCandidate(c);
          this.lastCandidates.push(c);
        } catch {
          // ignore
        }
      }
    }

    return {
      remoteAnswer: answerPayload,
      signatureValid: parsed.signatureValid,
    };
  }

  sendEnvelope(
    channelName: LogicalChannelName,
    type: DataChannelEnvelope['type'],
    payload: Record<string, unknown>
  ): boolean {
    const ch = this.channels.get(channelName);
    if (!ch || ch.readyState !== 'open') return false;
    try {
      const envelope = createEnvelope(this.sessionId, this.identity.id, type, payload);
      ch.send(JSON.stringify(envelope));
      return true;
    } catch {
      return false;
    }
  }

  private startStatsPolling() {
    if (this.statsTimer) clearInterval(this.statsTimer);
    this.statsTimer = setInterval(async () => {
      if (this.pc.connectionState !== 'connected') return;
      try {
        const snapshot = await this.statsMonitor.sample(this.pc);
        this.callbacks.onStats?.(snapshot);
      } catch {
        // ignore transient stats error
      }
    }, 1500);
  }

  private startHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    const interval = Math.max(1500, this.networkSettings.heartbeatIntervalMs || 3000);
    this.heartbeatTimer = setInterval(() => {
      this.sendEnvelope('heartbeat', 'heartbeat', { t: Date.now() });
    }, interval);
  }

  private stopTimers() {
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  close(reason?: string) {
    if (reason) {
      this.sendEnvelope('events', 'session_terminate', { reason });
    }
    this.stopTimers();
    for (const ch of this.channels.values()) {
      try {
        ch.close();
      } catch {
        // ignore
      }
    }
    this.channels.clear();
    try {
      this.pc.close();
    } catch {
      // ignore
    }
    this.setPhase('closed');
  }
}
