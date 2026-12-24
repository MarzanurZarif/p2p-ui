'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Camera as CameraIcon,
  CircleDot,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Monitor,
  PictureInPicture2,
  Radio,
  RotateCcw,
  Square,
  SwitchCamera,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useApp } from '@/components/providers/app-provider';
import { AudioLevelMeter } from '@/components/ui/audio-meter';
import { Button, Panel, PanelHeader } from '@/components/ui/primitives';
import { QrDisplay } from '@/components/ui/qr-display';
import { QrScanner } from '@/components/ui/qr-scanner';
import {
  clearSignalFromLocationHash,
  readSignalFromLocationHash,
} from '@/lib/webrtc/compact-codec';
import { parseSignalingEnvelope } from '@/lib/webrtc/signaling';
import { describePhase } from '@/lib/webrtc/connection-state';
import {
  requestMicrophoneStream,
  selectSupportedMimeType,
  stopStreamTracks,
} from '@/lib/webrtc/media-stream';
import { captureVideoScreenshot } from '@/lib/media/motion-detector';
import {
  formatBytes,
  formatDuration,
  sanitizeImageDataUrl,
  shortenDeviceId,
} from '@/lib/protocol';
import { generateSecureId, sha256Hex } from '@/lib/crypto/identity';
import type {
  PeerConnectionPhase,
  RemoteCommandType,
  SignalingPayload,
  TelemetrySnapshot,
  TrustedDevice,
  WebRTCStatsSnapshot,
} from '@/lib/types';

type InfoTab =
  | 'overview'
  | 'battery'
  | 'network'
  | 'camera'
  | 'audio'
  | 'location'
  | 'storage'
  | 'recordings'
  | 'events'
  | 'security';

const INFO_TABS: { id: InfoTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'battery', label: 'Battery' },
  { id: 'network', label: 'Network' },
  { id: 'camera', label: 'Camera' },
  { id: 'audio', label: 'Audio' },
  { id: 'location', label: 'Location' },
  { id: 'storage', label: 'Storage' },
  { id: 'recordings', label: 'Recordings' },
  { id: 'events', label: 'Events' },
  { id: 'security', label: 'Security' },
];

export function ViewerView() {
  const {
    identity,
    privateKey,
    capabilities,
    trustedDevices,
    networkSettings,
    peerManager,
    setActiveConnectionCount,
    upsertTrustedDevice,
    upsertSession,
    logEvent,
    saveRecordingWithBlob,
  } = useApp();

  const trustedHosts = useMemo(
    () => trustedDevices.filter((d) => d.role === 'host' && !d.revokedAt),
    [trustedDevices]
  );

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const viewerMicStreamRef = useRef<MediaStream | null>(null);
  const viewerRecorderRef = useRef<MediaRecorder | null>(null);
  const viewerChunksRef = useRef<BlobPart[]>([]);
  const viewerRecStartRef = useRef<number>(0);
  const zoomDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exposureDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hashCheckedRef = useRef(false);

  const [selectedHostId, setSelectedHostId] = useState<string>('');
  const [infoTab, setInfoTab] = useState<InfoTab>('overview');
  const [pairingSecret, setPairingSecret] = useState<string>('');
  const [activeRoomId, setActiveRoomId] = useState<string>('');
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [activePeerId, setActivePeerId] = useState<string>('');
  const [activeHostName, setActiveHostName] = useState<string>('');
  const [offerPayload, setOfferPayload] = useState<string>('');
  const [answerPayload, setAnswerPayload] = useState<string>('');
  const [phase, setPhase] = useState<PeerConnectionPhase>('idle');
  const [diagnostic, setDiagnostic] = useState<string | null>(null);
  const [identityVerified, setIdentityVerified] = useState<boolean>(false);
  const [stats, setStats] = useState<WebRTCStatsSnapshot | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [hostEvents, setHostEvents] = useState<
    Array<{ summary: string; timestamp: number; type: string; thumbnailDataUrl?: string | null }>
  >([]);
  const [previewEvent, setPreviewEvent] = useState<{
    summary: string;
    timestamp: number;
    thumbnailDataUrl: string;
  } | null>(null);
  const [hostRecordingsMeta, setHostRecordingsMeta] = useState<
    Array<{ recordingId: string; recordingType: string; fileSize: number; durationMs: number; startTime: number }>
  >([]);

  const [muted, setMuted] = useState(true);
  const [micTransmitting, setMicTransmitting] = useState(false);
  const [viewerMicStream, setViewerMicStream] = useState<MediaStream | null>(null);
  const [pttActive, setPttActive] = useState(false);
  const [zoomDraft, setZoomDraft] = useState<number | null>(null);
  const [exposureDraft, setExposureDraft] = useState<number | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recDurationMs, setRecDurationMs] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [nowTick, setNowTick] = useState<number>(0);

  const effectiveHostId = selectedHostId || trustedHosts[0]?.deviceId || '';

  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 10_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isRecording) return;
    const t = setInterval(() => {
      setRecDurationMs(Date.now() - viewerRecStartRef.current);
    }, 1000);
    return () => clearInterval(t);
  }, [isRecording]);

  useEffect(() => {
    setActiveConnectionCount(phase === 'connected' ? 1 : 0);
  }, [phase, setActiveConnectionCount]);

  useEffect(() => {
    return () => {
      if (zoomDebounceRef.current) clearTimeout(zoomDebounceRef.current);
      if (exposureDebounceRef.current) clearTimeout(exposureDebounceRef.current);
      stopStreamTracks(viewerMicStreamRef.current);
    };
  }, []);

  const createOfferForTarget = useCallback(
    async (opts: {
      roomId: string;
      sessionId: string;
      peerDeviceId?: string;
      peerName?: string;
      peerPublicKeyJwk?: JsonWebKey;
      secret?: string;
    }) => {
      if (!identity) return;
      setErrorMsg(null);
      setDiagnostic(null);

      const targetPeerId = opts.peerDeviceId || generateSecureId('host', 6);
      setActiveRoomId(opts.roomId);
      setActiveSessionId(opts.sessionId);
      setActivePeerId(targetPeerId);
      setActiveHostName(opts.peerName || `Room ${opts.roomId}`);

      const peer = peerManager.createPeer({
        peerId: targetPeerId,
        sessionId: opts.sessionId,
        roomId: opts.roomId,
        role: 'viewer',
        identity,
        privateKey,
        networkSettings,
        pairingSecret: opts.secret || undefined,
        expectedRemoteDeviceId: opts.peerDeviceId,
        remotePublicKeyJwk: opts.peerPublicKeyJwk,
        callbacks: {
          onPhaseChange: (nextPhase, detail) => {
            setPhase(nextPhase);
            if (detail) setDiagnostic(detail);
            if (nextPhase === 'connected') {
              void logEvent('connection_established', `Connected to Host ${opts.peerName || opts.roomId}.`);
              void upsertSession({
                id: opts.sessionId,
                roomId: opts.roomId,
                hostDeviceId: opts.peerDeviceId || targetPeerId,
                viewerDeviceId: identity.id,
                remoteDeviceName: opts.peerName || `Room ${opts.roomId}`,
                role: 'viewer',
                startedAt: Date.now(),
                endedAt: null,
                durationMs: 0,
                connectionStatus: 'active',
                connectionQuality: 'unknown',
              });
            }
          },
          onRemoteStream: (stream) => {
            if (videoRef.current) {
              videoRef.current.srcObject = stream;
              void videoRef.current.play().catch(() => {});
            }
          },
          onStats: (snap) => setStats(snap),
          onIdentityVerified: (_, verified) => {
            setIdentityVerified(verified);
            void logEvent(
              verified ? 'identity_verified' : 'identity_mismatch',
              verified
                ? 'Host cryptographic identity verified.'
                : 'Host identity verification failed — connection terminated.'
            );
          },
          onDiagnostic: (msg) => setDiagnostic(msg),
          onMessage: (channel, env) => {
            if (channel === 'telemetry' && env.type === 'telemetry') {
              setTelemetry(env.payload as unknown as TelemetrySnapshot);
            } else if (channel === 'events' && env.type === 'event') {
              const safeThumb = sanitizeImageDataUrl(env.payload.thumbnailDataUrl);
              setHostEvents((prev) =>
                [
                  {
                    type: String(env.payload.eventType ?? 'event'),
                    summary: String(env.payload.summary ?? 'Host event'),
                    timestamp: Number(env.payload.timestamp ?? Date.now()),
                    thumbnailDataUrl: safeThumb,
                  },
                  ...prev,
                ].slice(0, 50)
              );
            } else if (channel === 'recording-meta' && env.type === 'recording_meta') {
              setHostRecordingsMeta((prev) =>
                [
                  {
                    recordingId: String(env.payload.recordingId ?? ''),
                    recordingType: String(env.payload.recordingType ?? 'manual'),
                    fileSize: Number(env.payload.fileSize ?? 0),
                    durationMs: Number(env.payload.durationMs ?? 0),
                    startTime: Number(env.payload.startTime ?? Date.now()),
                  },
                  ...prev,
                ].slice(0, 50)
              );
            } else if (channel === 'commands' && env.type === 'command_ack') {
              setFeedback(String(env.payload.detail ?? 'Command acknowledged'));
            }
          },
          onClosed: () => {
            setPhase('closed');
            setIdentityVerified(false);
          },
        },
      });

      try {
        const offer = await peer.createOfferPayload();
        setOfferPayload(offer);
        setFeedback('WebRTC offer generated — send the QR or payload to the Host device to approve and answer.');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to create WebRTC offer.');
      }
    },
    [identity, privateKey, networkSettings, peerManager, logEvent, upsertSession]
  );

  const handleImportHostAnswer = useCallback(
    async (raw: string) => {
      setErrorMsg(null);
      const peer = peerManager.get(activePeerId);
      if (!peer) {
        setErrorMsg('Generate an offer first before importing a Host answer.');
        return;
      }
      try {
        const { remoteAnswer } = await peer.acceptAnswer(raw);
        const existing = trustedDevices.find((d) => d.deviceId === remoteAnswer.senderDeviceId);
        const record: TrustedDevice = {
          id: existing?.id ?? generateSecureId('td', 8),
          deviceId: remoteAnswer.senderDeviceId,
          deviceName: existing?.deviceName ?? remoteAnswer.senderDeviceName,
          role: 'host',
          publicKeyJwk: remoteAnswer.senderPublicKeyJwk,
          fingerprint: (await sha256Hex(JSON.stringify(remoteAnswer.senderPublicKeyJwk))).slice(0, 16),
          deviceType: remoteAnswer.deviceType ?? 'unknown',
          browserInfo: remoteAnswer.browserInfo ?? 'Unknown',
          osInfo: remoteAnswer.osInfo ?? 'Unknown',
          pairedAt: existing?.pairedAt ?? Date.now(),
          lastConnectedAt: Date.now(),
          lastKnownStatus: 'online',
          permissionProfile: existing?.permissionProfile ?? {
            id: generateSecureId('perm', 6),
            deviceId: remoteAnswer.senderDeviceId,
            camera: true,
            microphone: true,
            location: true,
            telemetry: true,
            remoteCameraControls: true,
            recordingAccess: true,
            twoWayAudio: true,
          },
          revokedAt: null,
        };
        await upsertTrustedDevice(record);
        setActiveHostName(record.deviceName);
        setFeedback('Answer imported — establishing direct encrypted WebRTC connection.');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to import Host answer.');
      }
    },
    [activePeerId, peerManager, trustedDevices, upsertTrustedDevice]
  );

  // Unified handler: accepts 2-scan Host Offer, 3-step Pairing Invite, or Host SDP Answer
  const handleIncomingSignal = useCallback(
    async (raw: string) => {
      if (!identity) return;
      setErrorMsg(null);
      const parsed = await parseSignalingEnvelope(raw);
      if (!parsed.ok) {
        setErrorMsg(parsed.error);
        return;
      }
      const incoming: SignalingPayload = parsed.payload;

      if (incoming.kind === 'answer') {
        await handleImportHostAnswer(raw);
        return;
      }

      if (incoming.kind === 'offer') {
        // 2-scan Host-initiated Offer: Viewer creates Answer immediately
        const known = trustedDevices.find((d) => d.deviceId === incoming.senderDeviceId);
        if (known?.revokedAt) {
          setErrorMsg(`Blocked connection from revoked Host "${known.deviceName}".`);
          return;
        }
        setActiveRoomId(incoming.roomId);
        setActiveSessionId(incoming.sessionId);
        setActivePeerId(incoming.senderDeviceId);
        setActiveHostName(known?.deviceName ?? incoming.senderDeviceName);
        setOfferPayload('');

        const peer = peerManager.createPeer({
          peerId: incoming.senderDeviceId,
          sessionId: incoming.sessionId,
          roomId: incoming.roomId,
          role: 'viewer',
          identity,
          privateKey,
          networkSettings,
          expectedRemoteDeviceId: incoming.senderDeviceId,
          remotePublicKeyJwk: incoming.senderPublicKeyJwk,
          callbacks: {
            onPhaseChange: (nextPhase, detail) => {
              setPhase(nextPhase);
              if (detail) setDiagnostic(detail);
              if (nextPhase === 'connected') {
                void logEvent('connection_established', `Connected to Host ${incoming.senderDeviceName} (2-scan).`);
                void upsertSession({
                  id: incoming.sessionId,
                  roomId: incoming.roomId,
                  hostDeviceId: incoming.senderDeviceId,
                  viewerDeviceId: identity.id,
                  remoteDeviceName: known?.deviceName ?? incoming.senderDeviceName,
                  role: 'viewer',
                  startedAt: Date.now(),
                  endedAt: null,
                  durationMs: 0,
                  connectionStatus: 'active',
                  connectionQuality: 'unknown',
                });
              }
            },
            onRemoteStream: (stream) => {
              if (videoRef.current) {
                videoRef.current.srcObject = stream;
                void videoRef.current.play().catch(() => {});
              }
            },
            onStats: (snap) => setStats(snap),
            onIdentityVerified: (_, verified) => {
              setIdentityVerified(verified);
            },
            onDiagnostic: (msg) => setDiagnostic(msg),
            onMessage: (channel, env) => {
              if (channel === 'telemetry' && env.type === 'telemetry') {
                setTelemetry(env.payload as unknown as TelemetrySnapshot);
              } else if (channel === 'events' && env.type === 'event') {
                const safeThumb = sanitizeImageDataUrl(env.payload.thumbnailDataUrl);
                setHostEvents((prev) =>
                  [
                    {
                      type: String(env.payload.eventType ?? 'event'),
                      summary: String(env.payload.summary ?? 'Host event'),
                      timestamp: Number(env.payload.timestamp ?? Date.now()),
                      thumbnailDataUrl: safeThumb,
                    },
                    ...prev,
                  ].slice(0, 50)
                );
              } else if (channel === 'recording-meta' && env.type === 'recording_meta') {
                setHostRecordingsMeta((prev) =>
                  [
                    {
                      recordingId: String(env.payload.recordingId ?? ''),
                      recordingType: String(env.payload.recordingType ?? 'manual'),
                      fileSize: Number(env.payload.fileSize ?? 0),
                      durationMs: Number(env.payload.durationMs ?? 0),
                      startTime: Number(env.payload.startTime ?? Date.now()),
                    },
                    ...prev,
                  ].slice(0, 50)
                );
              } else if (channel === 'commands' && env.type === 'command_ack') {
                setFeedback(String(env.payload.detail ?? 'Command acknowledged'));
              }
            },
            onClosed: () => {
              setPhase('closed');
              setIdentityVerified(false);
            },
          },
        });

        try {
          const { answerPayload: generatedAnswer } = await peer.acceptOfferAndCreateAnswer(raw);
          const record: TrustedDevice = {
            id: known?.id ?? generateSecureId('td', 8),
            deviceId: incoming.senderDeviceId,
            deviceName: known?.deviceName ?? incoming.senderDeviceName,
            role: 'host',
            publicKeyJwk: incoming.senderPublicKeyJwk,
            fingerprint: (await sha256Hex(JSON.stringify(incoming.senderPublicKeyJwk))).slice(0, 16),
            deviceType: incoming.deviceType ?? 'unknown',
            browserInfo: incoming.browserInfo ?? 'Unknown',
            osInfo: incoming.osInfo ?? 'Unknown',
            pairedAt: known?.pairedAt ?? Date.now(),
            lastConnectedAt: Date.now(),
            lastKnownStatus: 'online',
            permissionProfile: known?.permissionProfile ?? {
              id: generateSecureId('perm', 6),
              deviceId: incoming.senderDeviceId,
              camera: true,
              microphone: true,
              location: true,
              telemetry: true,
              remoteCameraControls: true,
              recordingAccess: true,
              twoWayAudio: true,
            },
            revokedAt: null,
          };
          await upsertTrustedDevice(record);
          setAnswerPayload(generatedAnswer);
          setFeedback('2-scan Answer generated — send this Answer QR or share link back to the Host to connect.');
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to process Host offer.');
        }
        return;
      }

      if (incoming.kind !== 'pairing_invite') {
        setErrorMsg('Expected a Host 2-scan offer, pairing_invite, or SDP answer payload.');
        return;
      }
      const secret = incoming.pairingSecret ?? '';
      setPairingSecret(secret);
      setAnswerPayload('');

      await createOfferForTarget({
        roomId: incoming.roomId,
        sessionId: incoming.sessionId,
        peerDeviceId: incoming.senderDeviceId,
        peerName: incoming.senderDeviceName,
        peerPublicKeyJwk: incoming.senderPublicKeyJwk,
        secret,
      });
    },
    [
      createOfferForTarget,
      handleImportHostAnswer,
      identity,
      logEvent,
      networkSettings,
      peerManager,
      privateKey,
      trustedDevices,
      upsertSession,
      upsertTrustedDevice,
    ]
  );

  // Auto-read shareable #signal= fragment when opening a pairing link directly
  useEffect(() => {
    if (hashCheckedRef.current || !identity) return;
    hashCheckedRef.current = true;
    const fromHash = readSignalFromLocationHash();
    if (!fromHash) return;
    clearSignalFromLocationHash();
    const raf = requestAnimationFrame(() => {
      void handleIncomingSignal(fromHash);
    });
    return () => cancelAnimationFrame(raf);
  }, [identity, handleIncomingSignal]);

  const handleReconnectTrustedHost = async () => {
    const host = trustedHosts.find((h) => h.deviceId === effectiveHostId);
    if (!host) {
      setErrorMsg('Select a paired Host device first.');
      return;
    }
    const roomId = `REC-${generateSecureId('', 2).toUpperCase().slice(0, 4)}`;
    const sessionId = generateSecureId('sess', 10);
    setPairingSecret('');
    setAnswerPayload('');
    await createOfferForTarget({
      roomId,
      sessionId,
      peerDeviceId: host.deviceId,
      peerName: host.deviceName,
      peerPublicKeyJwk: host.publicKeyJwk,
    });
  };

  const sendRemoteCommand = (command: RemoteCommandType, params?: Record<string, unknown>) => {
    const peer = peerManager.get(activePeerId);
    if (!peer) {
      setErrorMsg('Connect to a Host before sending remote commands.');
      return;
    }
    const ok = peer.sendEnvelope('commands', 'command', { command, params });
    if (!ok) {
      setErrorMsg('Command channel is not open yet.');
    }
  };

  const handleToggleViewerMic = async (pushToTalkMode = false) => {
    if (micTransmitting) {
      stopStreamTracks(viewerMicStreamRef.current);
      viewerMicStreamRef.current = null;
      setViewerMicStream(null);
      const peer = peerManager.get(activePeerId);
      if (peer) await peer.replaceLocalTrack('audio', null);
      setMicTransmitting(false);
      setPttActive(false);
      return;
    }
    if (!capabilities.mediaDevices) {
      setErrorMsg('Microphone API is unavailable in this browser.');
      return;
    }
    try {
      const stream = await requestMicrophoneStream({
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      });
      viewerMicStreamRef.current = stream;
      setViewerMicStream(stream);
      const peer = peerManager.get(activePeerId);
      const track = stream.getAudioTracks()[0];
      if (peer && track) {
        await peer.replaceLocalTrack('audio', track);
      }
      setMicTransmitting(true);
      setPttActive(pushToTalkMode);
    } catch {
      setErrorMsg('Microphone permission denied.');
    }
  };

  const handleScreenshot = async () => {
    if (!videoRef.current || !identity) return;
    const shot = await captureVideoScreenshot(videoRef.current);
    if (!shot) {
      setErrorMsg('No active video frame available for screenshot capture.');
      return;
    }
    const saved = await saveRecordingWithBlob({
      sessionId: activeSessionId || 'viewer_local',
      deviceId: identity.id,
      sourceDeviceName: activeHostName || 'Host',
      recordingType: 'screenshot',
      blob: shot.blob,
      startTime: Date.now(),
      endTime: Date.now(),
      thumbnailDataUrl: shot.thumbnailDataUrl,
      label: `Screenshot · ${activeHostName || 'Host'}`,
    });
    void logEvent('screenshot_captured', `Captured Viewer screenshot (${formatBytes(saved.fileSize)}).`);
    setFeedback(`Screenshot saved locally (${formatBytes(saved.fileSize)}).`);
  };

  const handleToggleViewerRecording = () => {
    if (isRecording && viewerRecorderRef.current) {
      viewerRecorderRef.current.stop();
      return;
    }
    const stream = videoRef.current?.srcObject as MediaStream | null;
    if (!stream || stream.getTracks().length === 0) {
      setErrorMsg('No active remote stream to record.');
      return;
    }
    if (!capabilities.mediaRecorder) {
      setErrorMsg('MediaRecorder API is unavailable on this browser.');
      return;
    }
    const mimeType = selectSupportedMimeType();
    viewerChunksRef.current = [];
    viewerRecStartRef.current = Date.now();
    const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) viewerChunksRef.current.push(e.data);
    };
    rec.onstop = async () => {
      const end = Date.now();
      const blob = new Blob(viewerChunksRef.current, { type: rec.mimeType || 'video/webm' });
      setIsRecording(false);
      if (blob.size > 0 && identity) {
        const saved = await saveRecordingWithBlob({
          sessionId: activeSessionId || 'viewer_local',
          deviceId: identity.id,
          sourceDeviceName: activeHostName || 'Host',
          recordingType: 'viewer',
          blob,
          startTime: viewerRecStartRef.current,
          endTime: end,
          label: `Viewer clip · ${activeHostName || 'Host'}`,
        });
        setFeedback(`Saved Viewer-side recording (${formatBytes(saved.fileSize)}).`);
      }
    };
    rec.start(1000);
    viewerRecorderRef.current = rec;
    setIsRecording(true);
  };

  const handleFullscreen = async () => {
    if (!videoRef.current?.requestFullscreen) {
      setErrorMsg('Fullscreen API is unsupported on this device.');
      return;
    }
    await videoRef.current.requestFullscreen().catch(() => {});
  };

  const handlePiP = async () => {
    const v = videoRef.current as (HTMLVideoElement & { requestPictureInPicture?: () => Promise<unknown> }) | null;
    if (!capabilities.pictureInPicture || !v?.requestPictureInPicture) {
      setErrorMsg('Picture-in-Picture is unsupported in this browser.');
      return;
    }
    await v.requestPictureInPicture().catch(() => {});
  };

  const handleDisconnect = () => {
    peerManager.closePeer(activePeerId, 'Disconnected by Viewer.');
    stopStreamTracks(viewerMicStreamRef.current);
    viewerMicStreamRef.current = null;
    setViewerMicStream(null);
    if (videoRef.current) videoRef.current.srcObject = null;
    setMicTransmitting(false);
    setPttActive(false);
    setPhase('closed');
    setOfferPayload('');
    setAnswerPayload('');
    setIdentityVerified(false);
  };

  const locationAgeSec =
    telemetry?.location && nowTick > 0
      ? Math.max(0, Math.round((nowTick - telemetry.location.timestamp) / 1000))
      : null;

  return (
    <AppShell
      title="Viewer Mode"
      subtitle="Connect to paired Hosts, monitor live WebRTC streams, and inspect authorized telemetry"
      actions={
        phase === 'connected' ? (
          <Button size="sm" variant="danger" onClick={handleDisconnect}>
            Disconnect
          </Button>
        ) : (
          <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400">
            {describePhase(phase)}
          </span>
        )
      }
    >
      <div className="space-y-6">
        {feedback && (
          <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-200">
            {feedback}
          </div>
        )}
        {diagnostic && phase === 'failed' && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
            <strong>ICE diagnostic:</strong> {diagnostic}
          </div>
        )}
        {errorMsg && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-900 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200"
          >
            {errorMsg}
          </div>
        )}

        {/* Live Monitoring Viewport */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <Panel>
              <PanelHeader
                title={activeHostName || 'Live monitoring viewport'}
                description={`${describePhase(phase)}${
                  identityVerified ? ' · Identity verified' : ''
                }`}
                action={
                  stats && (
                    <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {stats.frameWidth && stats.frameHeight
                        ? `${stats.frameWidth}x${stats.frameHeight}`
                        : '—'}{' '}
                      · {stats.framesPerSecond ?? '—'} FPS · {stats.rttMs ?? '—'} ms RTT
                    </span>
                  )
                }
              />
              <div className="p-4 space-y-4">
                <div className="relative aspect-video overflow-hidden rounded-lg border border-slate-200 bg-black dark:border-[#243040]">
                  <video
                    ref={videoRef}
                    playsInline
                    autoPlay
                    muted={muted}
                    className="h-full w-full object-contain"
                  />
                  {phase !== 'connected' && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
                      <Monitor className="h-9 w-9 text-slate-600 mb-2" />
                      <p className="text-sm font-medium text-slate-200">
                        {phase === 'idle' || phase === 'closed'
                          ? 'No active remote stream'
                          : describePhase(phase)}
                      </p>
                      <p className="mt-1 max-w-md text-xs text-slate-400">
                        Scan a Host pairing QR code below or reconnect to a previously paired Host device.
                      </p>
                    </div>
                  )}
                  {micTransmitting && (
                    <div className="absolute left-3 top-3 rounded bg-red-600/90 px-2 py-1 text-[11px] font-medium text-white">
                      {pttActive ? 'Push-to-talk transmitting' : 'Microphone transmitting'}
                    </div>
                  )}
                  {isRecording && (
                    <div className="absolute right-3 top-3 rounded bg-red-600/90 px-2 py-1 font-mono text-[11px] tabular-nums text-white">
                      Viewer REC {formatDuration(recDurationMs)}
                    </div>
                  )}
                </div>

                {micTransmitting && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 dark:border-[#243040] dark:bg-[#0B1017]">
                    <AudioLevelMeter stream={viewerMicStream} label="Your microphone" />
                  </div>
                )}

                {/* Controls toolbar */}
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => setMuted((m) => !m)}>
                    {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                    {muted ? 'Unmute' : 'Mute'}
                  </Button>
                  <Button
                    size="sm"
                    variant={micTransmitting && !pttActive ? 'danger' : 'outline'}
                    onClick={() => handleToggleViewerMic(false)}
                  >
                    {micTransmitting && !pttActive ? (
                      <Mic className="h-3.5 w-3.5" />
                    ) : (
                      <MicOff className="h-3.5 w-3.5" />
                    )}
                    {micTransmitting && !pttActive ? 'Stop mic' : 'Two-way audio'}
                  </Button>
                  <Button
                    size="sm"
                    variant={pttActive ? 'danger' : 'outline'}
                    onMouseDown={() => {
                      if (!micTransmitting) void handleToggleViewerMic(true);
                    }}
                    onMouseUp={() => {
                      if (pttActive) void handleToggleViewerMic(true);
                    }}
                    onClick={() => {
                      if (phase !== 'connected') {
                        setErrorMsg('Connect to a Host to use push-to-talk.');
                      }
                    }}
                  >
                    <Radio className="h-3.5 w-3.5" />
                    Push-to-talk
                  </Button>
                  <Button size="sm" variant="outline" onClick={handleScreenshot}>
                    <CameraIcon className="h-3.5 w-3.5" />
                    Screenshot
                  </Button>
                  <Button
                    size="sm"
                    variant={isRecording ? 'danger' : 'outline'}
                    onClick={handleToggleViewerRecording}
                  >
                    {isRecording ? (
                      <Square className="h-3.5 w-3.5" />
                    ) : (
                      <CircleDot className="h-3.5 w-3.5" />
                    )}
                    {isRecording ? 'Stop clip' : 'Record Viewer clip'}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={handlePiP}>
                    <PictureInPicture2 className="h-3.5 w-3.5" />
                    PiP
                  </Button>
                  <Button size="sm" variant="ghost" onClick={handleFullscreen}>
                    <Maximize2 className="h-3.5 w-3.5" />
                    Fullscreen
                  </Button>
                </div>
              </div>
            </Panel>
          </div>

          {/* Remote Camera Controls */}
          <div className="lg:col-span-4 space-y-6">
            <Panel>
              <PanelHeader
                title="Remote camera controls"
                description="All commands are permission-validated by the Host"
              />
              <div className="p-5 space-y-3">
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={phase !== 'connected'}
                    onClick={() => sendRemoteCommand('camera:switch')}
                  >
                    <SwitchCamera className="h-3.5 w-3.5" />
                    Switch camera
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={phase !== 'connected'}
                    onClick={() => sendRemoteCommand('camera:restart')}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Restart
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={phase !== 'connected' || !telemetry?.camera?.capabilities?.torch}
                    onClick={() => sendRemoteCommand('camera:set_torch', { enabled: true })}
                  >
                    Torch on
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={
                      phase !== 'connected' ||
                      !telemetry?.camera?.capabilities?.focusMode?.includes('manual')
                    }
                    onClick={() => sendRemoteCommand('camera:lock_focus', { locked: true })}
                  >
                    <Lock className="h-3.5 w-3.5" />
                    Lock focus
                  </Button>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={phase !== 'connected'}
                    onClick={() =>
                      sendRemoteCommand('camera:set_resolution', { width: 1280, height: 720 })
                    }
                  >
                    720p
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={phase !== 'connected'}
                    onClick={() =>
                      sendRemoteCommand('camera:set_resolution', { width: 640, height: 480 })
                    }
                  >
                    480p
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={phase !== 'connected'}
                    onClick={() => sendRemoteCommand('camera:set_fps', { fps: 30 })}
                  >
                    30 FPS
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={phase !== 'connected'}
                    onClick={() => sendRemoteCommand('camera:set_fps', { fps: 15 })}
                  >
                    15 FPS
                  </Button>
                </div>

                {/* Interactive Zoom slider driven by Host camera capabilities */}
                <div className="border-t border-slate-200 pt-3 space-y-2.5 dark:border-[#1C2532]">
                  {(() => {
                    const zoomCap = telemetry?.camera?.capabilities?.zoom;
                    const supported = Boolean(zoomCap && phase === 'connected');
                    const value = zoomDraft ?? zoomCap?.current ?? zoomCap?.min ?? 1;
                    return (
                      <div className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-slate-600 dark:text-slate-400">Zoom</span>
                          <span className="font-mono tabular-nums text-slate-500">
                            {phase !== 'connected'
                              ? 'Connect Host'
                              : zoomCap
                                ? `${Number(value).toFixed(1)}x`
                                : 'Unsupported'}
                          </span>
                        </div>
                        <input
                          type="range"
                          aria-label="Remote camera zoom"
                          disabled={!supported}
                          min={zoomCap?.min ?? 1}
                          max={zoomCap?.max ?? 1}
                          step={zoomCap?.step ?? 0.1}
                          value={value}
                          onChange={(e) => {
                            const next = Number(e.target.value);
                            setZoomDraft(next);
                            if (zoomDebounceRef.current) clearTimeout(zoomDebounceRef.current);
                            zoomDebounceRef.current = setTimeout(() => {
                              sendRemoteCommand('camera:set_zoom', { value: next });
                            }, 120);
                          }}
                          className="w-full disabled:opacity-40"
                        />
                      </div>
                    );
                  })()}

                  {(() => {
                    const expCap = telemetry?.camera?.capabilities?.exposureCompensation;
                    const supported = Boolean(expCap && phase === 'connected');
                    const value = exposureDraft ?? expCap?.current ?? 0;
                    return (
                      <div className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-slate-600 dark:text-slate-400">Exposure</span>
                          <span className="font-mono tabular-nums text-slate-500">
                            {phase !== 'connected'
                              ? 'Connect Host'
                              : expCap
                                ? `${Number(value).toFixed(1)} EV`
                                : 'Unsupported'}
                          </span>
                        </div>
                        <input
                          type="range"
                          aria-label="Remote camera exposure"
                          disabled={!supported}
                          min={expCap?.min ?? -2}
                          max={expCap?.max ?? 2}
                          step={expCap?.step ?? 0.1}
                          value={value}
                          onChange={(e) => {
                            const next = Number(e.target.value);
                            setExposureDraft(next);
                            if (exposureDebounceRef.current) clearTimeout(exposureDebounceRef.current);
                            exposureDebounceRef.current = setTimeout(() => {
                              sendRemoteCommand('camera:set_exposure', { value: next });
                            }, 120);
                          }}
                          className="w-full disabled:opacity-40"
                        />
                      </div>
                    );
                  })()}
                </div>

                <div className="border-t border-slate-200 pt-3 text-[11px] text-slate-500 dark:border-[#1C2532] dark:text-slate-400">
                  {phase === 'connected'
                    ? 'Unsupported hardware controls stay disabled automatically based on Host capabilities.'
                    : 'Connect to an authorized Host to enable remote controls.'}
                </div>
              </div>
            </Panel>

            {/* Quick trusted host list */}
            <Panel>
              <PanelHeader
                title="Trusted Hosts"
                action={
                  <Link
                    href="/trusted-devices"
                    className="text-xs font-medium text-sky-700 hover:underline dark:text-sky-400"
                  >
                    Manage
                  </Link>
                }
              />
              <div className="p-4 space-y-3">
                {trustedHosts.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No previously paired Host devices yet. Scan a Host pairing QR code below.
                  </p>
                ) : (
                  <>
                    <select
                      value={effectiveHostId}
                      onChange={(e) => setSelectedHostId(e.target.value)}
                      aria-label="Select trusted Host"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-[#243040] dark:bg-[#0B1017]"
                    >
                      {trustedHosts.map((h) => (
                        <option key={h.id} value={h.deviceId}>
                          {h.deviceName} ({shortenDeviceId(h.deviceId)})
                        </option>
                      ))}
                    </select>
                    <Button size="sm" variant="primary" onClick={handleReconnectTrustedHost}>
                      Reconnect (generate offer)
                    </Button>
                  </>
                )}
              </div>
            </Panel>
          </div>
        </div>

        {/* Serverless Pairing & Reconnection Signaling */}
        <Panel>
          <PanelHeader
            title="Serverless WebRTC signaling handshake"
            description="Supports 2-scan Host Quick Offers, classic 3-step invites, gzip payloads, and #signal= share links"
          />
          <div className="p-5 space-y-6">
            <QrScanner
              label="Step 1 · Scan or paste Host Offer (2-scan) or Pairing Invite (3-step)"
              submitLabel="Process Host payload"
              onPayload={handleIncomingSignal}
            />

            {answerPayload && (
              <div className="border-t border-slate-200 pt-5 space-y-3 dark:border-[#1C2532]">
                <QrDisplay
                  payload={answerPayload}
                  targetPath="/host"
                  title={`Step 2 · Send this Answer back to Host${activeRoomId ? ` (Room ${activeRoomId})` : ''}`}
                  subtitle="Host scans this Answer QR (or opens the share link) to finish the 2-scan connection."
                />
              </div>
            )}

            {offerPayload && (
              <div className="border-t border-slate-200 pt-5 space-y-5 dark:border-[#1C2532]">
                <QrDisplay
                  payload={offerPayload}
                  targetPath="/host"
                  title={`Step 2 · Send this WebRTC Offer to Host${activeRoomId ? ` (Room ${activeRoomId})` : ''}`}
                  subtitle="Have the Host approve your request and generate an SDP Answer."
                />
                <div className="border-t border-slate-200 pt-5 dark:border-[#1C2532]">
                  <QrScanner
                    label="Step 3 · Scan or paste Host SDP Answer"
                    submitLabel="Complete connection"
                    onPayload={handleImportHostAnswer}
                  />
                </div>
              </div>
            )}
          </div>
        </Panel>

        {/* 10 Device Information Tabs */}
        <Panel>
          <PanelHeader
            title="Host device information"
            description="Only telemetry explicitly authorized and shared by the Host appears here"
          />
          <div className="border-b border-slate-200 px-4 py-2 overflow-x-auto dark:border-[#1C2532]">
            <div className="flex items-center gap-1 min-w-max">
              {INFO_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setInfoTab(t.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                    infoTab === t.id
                      ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="p-5 text-xs">
            {infoTab === 'overview' && (
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Host name</dt>
                  <dd className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                    {telemetry?.deviceName ?? (activeHostName || 'Not connected')}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Platform</dt>
                  <dd className="mt-1 text-slate-900 dark:text-slate-100">
                    {telemetry ? `${telemetry.osInfo} · ${telemetry.browserInfo}` : 'Waiting for Host'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Session uptime</dt>
                  <dd className="mt-1 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {telemetry ? formatDuration(telemetry.uptimeMs) : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Connection quality</dt>
                  <dd className="mt-1 capitalize text-slate-900 dark:text-slate-100">
                    {stats?.quality ?? 'unknown'}
                  </dd>
                </div>
              </dl>
            )}

            {infoTab === 'battery' && (
              telemetry?.battery ? (
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div>
                    <dt className="text-slate-500">Charge level</dt>
                    <dd className="mt-1 font-mono text-lg tabular-nums">{telemetry.battery.level}%</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Charging</dt>
                    <dd className="mt-1">{telemetry.battery.charging ? 'Plugged in' : 'On battery'}</dd>
                  </div>
                </dl>
              ) : (
                <p className="text-slate-500 dark:text-slate-400">
                  Battery Status API data is either not yet received or unsupported by the Host browser.
                </p>
              )
            )}

            {infoTab === 'network' && (
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div>
                  <dt className="text-slate-500">WebRTC RTT</dt>
                  <dd className="mt-1 font-mono tabular-nums">{stats?.rttMs ?? '—'} ms</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Jitter</dt>
                  <dd className="mt-1 font-mono tabular-nums">{stats?.jitterMs ?? '—'} ms</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Packet loss</dt>
                  <dd className="mt-1 font-mono tabular-nums">{stats?.packetLossPercent ?? '—'}%</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Video / Audio bitrate</dt>
                  <dd className="mt-1 font-mono tabular-nums">
                    {stats?.videoBitrateKbps ?? '—'} / {stats?.audioBitrateKbps ?? '—'} kbps
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">ICE candidate type</dt>
                  <dd className="mt-1 font-mono">{stats?.candidatePairType ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Host connection hint</dt>
                  <dd className="mt-1">
                    {telemetry?.network?.effectiveType ?? 'Unavailable on Host browser'}
                  </dd>
                </div>
              </dl>
            )}

            {infoTab === 'camera' && (
              telemetry?.camera ? (
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div>
                    <dt className="text-slate-500">Status</dt>
                    <dd className="mt-1">{telemetry.camera.active ? 'Active' : 'Stopped'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Resolution</dt>
                    <dd className="mt-1 font-mono tabular-nums">
                      {telemetry.camera.width ?? '—'} x {telemetry.camera.height ?? '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Frame rate</dt>
                    <dd className="mt-1 font-mono tabular-nums">{telemetry.camera.frameRate ?? '—'} FPS</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Facing</dt>
                    <dd className="mt-1">{telemetry.camera.facingMode ?? 'Unknown'}</dd>
                  </div>
                </dl>
              ) : (
                <p className="text-slate-500 dark:text-slate-400">No camera telemetry received yet.</p>
              )
            )}

            {infoTab === 'audio' && (
              telemetry?.audio ? (
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div>
                    <dt className="text-slate-500">Host microphone</dt>
                    <dd className="mt-1">{telemetry.audio.micActive ? 'Active' : 'Muted'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Echo cancellation</dt>
                    <dd className="mt-1">{telemetry.audio.echoCancellation ? 'On' : 'Off'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Noise suppression</dt>
                    <dd className="mt-1">{telemetry.audio.noiseSuppression ? 'On' : 'Off'}</dd>
                  </div>
                </dl>
              ) : (
                <p className="text-slate-500 dark:text-slate-400">No audio telemetry received yet.</p>
              )
            )}

            {infoTab === 'location' && (
              telemetry?.location ? (
                <div className="space-y-1.5">
                  <div className="font-mono tabular-nums text-sm text-slate-900 dark:text-slate-100">
                    {telemetry.location.latitude.toFixed(6)}, {telemetry.location.longitude.toFixed(6)}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400">
                    Accuracy ±{Math.round(telemetry.location.accuracy)}m ·{' '}
                    {locationAgeSec !== null && locationAgeSec > 45
                      ? `Stale (${locationAgeSec}s ago)`
                      : `Fresh (${locationAgeSec ?? 0}s ago)`}
                  </div>
                </div>
              ) : (
                <p className="text-slate-500 dark:text-slate-400">
                  Location is not being shared by the Host.
                </p>
              )
            )}

            {infoTab === 'storage' && (
              telemetry?.storage ? (
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                  <div>
                    <dt className="text-slate-500">Used quota</dt>
                    <dd className="mt-1 font-mono tabular-nums">
                      {formatBytes(telemetry.storage.usageBytes)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Total quota</dt>
                    <dd className="mt-1 font-mono tabular-nums">
                      {formatBytes(telemetry.storage.quotaBytes)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">OPFS supported</dt>
                    <dd className="mt-1">{telemetry.storage.opfsSupported ? 'Yes' : 'No (IndexedDB)'}</dd>
                  </div>
                </dl>
              ) : (
                <p className="text-slate-500 dark:text-slate-400">No storage telemetry received yet.</p>
              )
            )}

            {infoTab === 'recordings' && (
              hostRecordingsMeta.length === 0 ? (
                <p className="text-slate-500 dark:text-slate-400">
                  No Host recording notifications received during this session. Viewer-side captures are stored in your local Recordings page.
                </p>
              ) : (
                <ul className="divide-y divide-slate-200 dark:divide-[#1C2532]">
                  {hostRecordingsMeta.map((m) => (
                    <li key={m.recordingId} className="flex items-center justify-between py-2.5">
                      <span>{m.recordingType} clip</span>
                      <span className="font-mono tabular-nums text-slate-500">
                        {formatBytes(m.fileSize)} · {formatDuration(m.durationMs)}
                      </span>
                    </li>
                  ))}
                </ul>
              )
            )}

            {infoTab === 'events' && (
              hostEvents.length === 0 ? (
                <p className="text-slate-500 dark:text-slate-400">
                  No Host event notifications received during this session. Motion thumbnails sent by the Host appear here automatically.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {hostEvents.map((e, i) => (
                    <div
                      key={`${e.timestamp}-${i}`}
                      className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:border-[#243040] dark:bg-[#0B1017]"
                    >
                      {e.thumbnailDataUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewEvent({
                              summary: e.summary,
                              timestamp: e.timestamp,
                              thumbnailDataUrl: e.thumbnailDataUrl!,
                            })
                          }
                          className="block w-full bg-black cursor-pointer focus:outline-none focus:ring-2 focus:ring-sky-500"
                        >
                          <img
                            src={e.thumbnailDataUrl}
                            alt={e.summary}
                            className="aspect-video w-full object-cover"
                          />
                        </button>
                      ) : null}
                      <div className="p-3 flex items-start justify-between gap-2">
                        <span className="text-slate-800 dark:text-slate-200 leading-snug">
                          {e.summary}
                        </span>
                        <span className="font-mono text-[10px] tabular-nums text-slate-500 shrink-0">
                          {new Date(e.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}

            {infoTab === 'security' && (
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <dt className="text-slate-500">Identity verification</dt>
                  <dd className="mt-1">
                    {identityVerified
                      ? 'Verified via ECDSA P-256 challenge/proof'
                      : 'Pending active peer verification'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Media transport encryption</dt>
                  <dd className="mt-1">WebRTC DTLS-SRTP (end-to-end encrypted between peers)</dd>
                </div>
                <div>
                  <dt className="text-slate-500">DataChannel validation</dt>
                  <dd className="mt-1">Protocol v1 schema check + replay nonce window</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Signaling encryption</dt>
                  <dd className="mt-1">
                    {pairingSecret ? 'AES-GCM encrypted with pairing secret' : 'Signed with ECDSA P-256'}
                  </dd>
                </div>
              </dl>
            )}
          </div>
        </Panel>
      </div>

      {/* Motion event thumbnail preview lightbox */}
      {previewEvent && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Motion event snapshot"
          onClick={() => setPreviewEvent(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl overflow-hidden rounded-xl border border-slate-700 bg-[#10161F] shadow-2xl"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#1C2532]">
              <div className="text-xs text-slate-200">
                <div className="font-medium">{previewEvent.summary}</div>
                <div className="font-mono text-[10px] text-slate-400">
                  {new Date(previewEvent.timestamp).toLocaleString()}
                </div>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setPreviewEvent(null)}>
                <X className="h-4 w-4" />
                Close
              </Button>
            </div>
            <img
              src={previewEvent.thumbnailDataUrl}
              alt={previewEvent.summary}
              className="w-full max-h-[70vh] object-contain bg-black"
            />
          </div>
        </div>
      )}
    </AppShell>
  );
}
