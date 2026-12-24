'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  CircleDot,
  Crosshair,
  Eye,
  MapPin,
  Mic,
  MicOff,
  Moon,
  OctagonX,
  Pause,
  Play,
  QrCode,
  Square,
  Sun,
  SwitchCamera,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useApp } from '@/components/providers/app-provider';
import { AudioLevelMeter } from '@/components/ui/audio-meter';
import { MotionZoneOverlay } from '@/components/ui/motion-zone-overlay';
import {
  Button,
  Panel,
  PanelHeader,
  ToggleSwitch,
} from '@/components/ui/primitives';
import { QrDisplay } from '@/components/ui/qr-display';
import { QrScanner } from '@/components/ui/qr-scanner';
import { useWakeLock } from '@/hooks/use-wake-lock';
import {
  clearSignalFromLocationHash,
  readSignalFromLocationHash,
} from '@/lib/webrtc/compact-codec';
import {
  applySafeAdvancedConstraint,
  enumerateMediaDevices,
  readCameraCapabilities,
  requestCameraStream,
  requestMicrophoneStream,
  selectSupportedMimeType,
  stopStreamTracks,
} from '@/lib/webrtc/media-stream';
import { createPairingInvitation, parseSignalingEnvelope } from '@/lib/webrtc/signaling';
import { describePhase } from '@/lib/webrtc/connection-state';
import {
  PairingRateLimiter,
  formatBytes,
  formatDuration,
  isCommandAuthorized,
  remoteCommandPayloadSchema,
  shortenDeviceId,
} from '@/lib/protocol';
import { generateSecureId, sha256Hex } from '@/lib/crypto/identity';
import { collectLocalTelemetry } from '@/lib/device/telemetry';
import { LocalMotionDetector } from '@/lib/media/motion-detector';
import type {
  CameraCapabilitySnapshot,
  LocationSnapshot,
  PairingInviteRecord,
  PeerConnectionPhase,
  PermissionProfile,
  SignalingPayload,
  TrustedDevice,
  WebRTCStatsSnapshot,
} from '@/lib/types';

interface PendingViewerRequest {
  rawOffer: string;
  offerPayload: SignalingPayload;
  signatureValid: boolean | null;
  knownTrusted: TrustedDevice | null;
}

interface ActiveViewerPeer {
  deviceId: string;
  deviceName: string;
  sessionId: string;
  phase: PeerConnectionPhase;
  stats: WebRTCStatsSnapshot | null;
  verified: boolean;
}

export function HostView() {
  const {
    identity,
    privateKey,
    capabilities,
    trustedDevices,
    networkSettings,
    recordingSettings,
    motionSettings,
    locationSettings,
    storageQuota,
    peerManager,
    hostStatus,
    setHostStatus,
    emergencyStopTrigger,
    triggerEmergencyStop,
    setActiveConnectionCount,
    upsertTrustedDevice,
    savePairingInvite,
    updatePairingInviteStatus,
    upsertSession,
    logEvent,
    saveRecordingWithBlob,
    updateSettings,
  } = useApp();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const diffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<BlobPart[]>([]);
  const recordingStartRef = useRef<number>(0);
  const recordingModeRef = useRef<'manual' | 'continuous' | 'motion'>('manual');
  const rollingRestartRef = useRef(false);
  const segmentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startRecordingRef = useRef<((mode: 'manual' | 'continuous' | 'motion') => Promise<void>) | null>(null);
  const executeRemoteCommandRef = useRef<
    ((senderDeviceId: string, commandRaw: unknown) => Promise<{ ok: boolean; detail: string }>) | null
  >(null);
  const motionDetectorRef = useRef<LocalMotionDetector | null>(null);
  const motionStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const geoWatchIdRef = useRef<number | null>(null);
  const rateLimiterRef = useRef(new PairingRateLimiter(10, 60_000));
  const lastEmergencySeenRef = useRef(emergencyStopTrigger);
  const sessionStartedAtRef = useRef<number | null>(null);
  const hashCheckedRef = useRef(false);

  const wakeLock = useWakeLock();

  const [tab, setTab] = useState<'controls' | 'pairing' | 'camera' | 'motion' | 'recording' | 'privacy'>('controls');
  const [devices, setDevices] = useState<{ cameras: MediaDeviceInfo[]; microphones: MediaDeviceInfo[] }>({
    cameras: [],
    microphones: [],
  });
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [selectedMicId, setSelectedMicId] = useState('');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('environment');
  const [resolution, setResolution] = useState<{ w: number; h: number }>({ w: 1280, h: 720 });
  const [targetFps, setTargetFps] = useState(30);
  const [echoCancellation, setEchoCancellation] = useState(true);
  const [noiseSuppression, setNoiseSuppression] = useState(true);
  const [autoGainControl, setAutoGainControl] = useState(true);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraCaps, setCameraCaps] = useState<CameraCapabilitySnapshot>({ supported: false });
  const [zoomVal, setZoomVal] = useState<number | null>(null);
  const [exposureVal, setExposureVal] = useState<number | null>(null);
  const [torchOn, setTorchOn] = useState(false);
  const [focusLocked, setFocusLocked] = useState(false);

  const [micActive, setMicActive] = useState(false);
  const [localMicStream, setLocalMicStream] = useState<MediaStream | null>(null);
  const [remoteAudioStream, setRemoteAudioStream] = useState<MediaStream | null>(null);
  const [remoteAudioMuted, setRemoteAudioMuted] = useState(false);
  const [sharingActive, setSharingActive] = useState(false);
  const [sharingPaused, setSharingPaused] = useState(false);
  const [monitoringActive, setMonitoringActive] = useState(false);
  const [dimMode, setDimMode] = useState(false);
  const [uptimeMs, setUptimeMs] = useState(0);

  const [isRecording, setIsRecording] = useState(false);
  const [recDurationMs, setRecDurationMs] = useState(0);
  const [recBytes, setRecBytes] = useState(0);

  const [motionScore, setMotionScore] = useState(0);
  const [motionCount, setMotionCount] = useState(0);
  const [lastMotionAt, setLastMotionAt] = useState<number | null>(null);
  const [editingZones, setEditingZones] = useState(false);
  const [showMotionDiff, setShowMotionDiff] = useState(true);

  const [locationSnapshot, setLocationSnapshot] = useState<LocationSnapshot | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Pairing & signaling state
  const [activeInvite, setActiveInvite] = useState<PairingInviteRecord | null>(null);
  const [activeInviteSecret, setActiveInviteSecret] = useState<string>('');
  const [inviteQrString, setInviteQrString] = useState<string>('');
  const [quickOfferPayload, setQuickOfferPayload] = useState<string>('');
  const [quickOfferPeerId, setQuickOfferPeerId] = useState<string>('');
  const [quickOfferRoomId, setQuickOfferRoomId] = useState<string>('');
  const [pendingRequest, setPendingRequest] = useState<PendingViewerRequest | null>(null);
  const [answerPayload, setAnswerPayload] = useState<string>('');
  const [connectedViewers, setConnectedViewers] = useState<ActiveViewerPeer[]>([]);

  // Refresh media device list
  const refreshDevices = useCallback(async () => {
    const list = await enumerateMediaDevices();
    setDevices({ cameras: list.cameras, microphones: list.microphones });
    if (!selectedCameraId && list.cameras[0]?.deviceId) {
      setSelectedCameraId(list.cameras[0].deviceId);
    }
    if (!selectedMicId && list.microphones[0]?.deviceId) {
      setSelectedMicId(list.microphones[0].deviceId);
    }
  }, [selectedCameraId, selectedMicId]);

  useEffect(() => {
    let active = true;
    enumerateMediaDevices().then((list) => {
      if (!active) return;
      setDevices({ cameras: list.cameras, microphones: list.microphones });
      setSelectedCameraId((prev) => prev || list.cameras[0]?.deviceId || '');
      setSelectedMicId((prev) => prev || list.microphones[0]?.deviceId || '');
    });
    return () => {
      active = false;
    };
  }, []);

  // Sync top-level emergency banner state
  useEffect(() => {
    setHostStatus({
      active: sharingActive,
      paused: sharingPaused,
      micTransmitting: sharingActive && !sharingPaused && micActive,
      recording: isRecording,
      monitoring: monitoringActive,
      viewerCount: connectedViewers.filter((v) => v.phase === 'connected').length,
      startedAt: sessionStartedAtRef.current,
    });
    setActiveConnectionCount(connectedViewers.filter((v) => v.phase === 'connected').length);
  }, [
    sharingActive,
    sharingPaused,
    micActive,
    isRecording,
    monitoringActive,
    connectedViewers,
    setHostStatus,
    setActiveConnectionCount,
  ]);

  // Attach incoming Viewer audio stream to local <audio> element for two-way voice
  useEffect(() => {
    const el = remoteAudioRef.current;
    if (!el) return;
    el.srcObject = remoteAudioStream;
    if (remoteAudioStream && !remoteAudioMuted) {
      void el.play().catch(() => {});
    }
  }, [remoteAudioStream, remoteAudioMuted]);

  const stopAllHostMedia = useCallback(() => {
    rollingRestartRef.current = false;
    if (segmentTimerRef.current) {
      clearTimeout(segmentTimerRef.current);
      segmentTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    if (motionStopTimerRef.current) {
      clearTimeout(motionStopTimerRef.current);
      motionStopTimerRef.current = null;
    }
    if (geoWatchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(geoWatchIdRef.current);
      geoWatchIdRef.current = null;
    }
    stopStreamTracks(cameraStreamRef.current);
    cameraStreamRef.current = null;
    stopStreamTracks(micStreamRef.current);
    micStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
    void wakeLock.release();

    setCameraActive(false);
    setMicActive(false);
    setLocalMicStream(null);
    setRemoteAudioStream(null);
    setSharingActive(false);
    setSharingPaused(false);
    setMonitoringActive(false);
    setDimMode(false);
    setIsRecording(false);
    setTorchOn(false);
    setFocusLocked(false);
    setConnectedViewers([]);
    sessionStartedAtRef.current = null;
  }, [wakeLock]);

  // Respond to global emergency stop button
  useEffect(() => {
    if (emergencyStopTrigger !== lastEmergencySeenRef.current) {
      lastEmergencySeenRef.current = emergencyStopTrigger;
      stopAllHostMedia();
      setFeedback('Emergency Stop Sharing executed — camera, microphone, location, and WebRTC links halted.');
    }
  }, [emergencyStopTrigger, stopAllHostMedia]);

  // Cleanup media on unmount
  useEffect(() => {
    return () => {
      rollingRestartRef.current = false;
      if (segmentTimerRef.current) clearTimeout(segmentTimerRef.current);
      if (geoWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(geoWatchIdRef.current);
      }
      if (motionStopTimerRef.current) clearTimeout(motionStopTimerRef.current);
      stopStreamTracks(cameraStreamRef.current);
      stopStreamTracks(micStreamRef.current);
    };
  }, []);

  // Uptime + recording timer
  useEffect(() => {
    if (!sharingActive && !isRecording) return;
    const timer = setInterval(() => {
      if (sharingActive && sessionStartedAtRef.current) {
        setUptimeMs(Date.now() - sessionStartedAtRef.current);
      }
      if (isRecording && recordingStartRef.current) {
        setRecDurationMs(Date.now() - recordingStartRef.current);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [sharingActive, isRecording]);

  const getCombinedStream = useCallback(() => {
    const tracks: MediaStreamTrack[] = [];
    cameraStreamRef.current?.getVideoTracks().forEach((t) => tracks.push(t));
    micStreamRef.current?.getAudioTracks().forEach((t) => tracks.push(t));
    return new MediaStream(tracks);
  }, []);

  const attachTracksToAllViewers = useCallback(() => {
    const stream = getCombinedStream();
    for (const peer of peerManager.list()) {
      peer.attachLocalStream(stream);
    }
  }, [getCombinedStream, peerManager]);

  const startCamera = useCallback(
    async (overrideFacing?: 'user' | 'environment', overrideDeviceId?: string) => {
      setErrorMsg(null);
      if (!capabilities.mediaDevices) {
        setErrorMsg('Camera API (navigator.mediaDevices.getUserMedia) is unavailable in this browser.');
        return false;
      }
      try {
        stopStreamTracks(cameraStreamRef.current);
        const stream = await requestCameraStream({
          deviceId: overrideDeviceId ?? (overrideFacing ? undefined : selectedCameraId || undefined),
          facingMode: overrideFacing ?? facingMode,
          width: resolution.w,
          height: resolution.h,
          frameRate: targetFps,
        });
        cameraStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        const track = stream.getVideoTracks()[0] ?? null;
        const caps = readCameraCapabilities(track);
        setCameraCaps(caps);
        setZoomVal(caps.zoom?.current ?? caps.zoom?.min ?? null);
        setExposureVal(caps.exposureCompensation?.current ?? 0);
        setCameraActive(true);
        void refreshDevices();
        if (sharingActive) attachTracksToAllViewers();
        return true;
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? `Camera unavailable: ${err.message}`
            : 'Camera access was denied or no camera device was found.'
        );
        return false;
      }
    },
    [
      capabilities.mediaDevices,
      selectedCameraId,
      facingMode,
      resolution.w,
      resolution.h,
      targetFps,
      refreshDevices,
      sharingActive,
      attachTracksToAllViewers,
    ]
  );

  const stopCamera = useCallback(() => {
    stopStreamTracks(cameraStreamRef.current);
    cameraStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraActive(false);
    setTorchOn(false);
    setCameraCaps({ supported: false });
  }, []);

  const toggleMic = useCallback(async () => {
    setErrorMsg(null);
    if (micActive) {
      stopStreamTracks(micStreamRef.current);
      micStreamRef.current = null;
      setLocalMicStream(null);
      setMicActive(false);
      return;
    }
    if (!capabilities.mediaDevices) {
      setErrorMsg('Microphone API is unsupported in this browser.');
      return;
    }
    try {
      const stream = await requestMicrophoneStream({
        deviceId: selectedMicId || undefined,
        echoCancellation,
        noiseSuppression,
        autoGainControl,
      });
      micStreamRef.current = stream;
      setLocalMicStream(stream);
      setMicActive(true);
      if (sharingActive) attachTracksToAllViewers();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? `Microphone unavailable: ${err.message}` : 'Microphone permission denied.'
      );
    }
  }, [
    micActive,
    capabilities.mediaDevices,
    selectedMicId,
    echoCancellation,
    noiseSuppression,
    autoGainControl,
    sharingActive,
    attachTracksToAllViewers,
  ]);

  const stopRecording = useCallback(() => {
    rollingRestartRef.current = false;
    if (segmentTimerRef.current) {
      clearTimeout(segmentTimerRef.current);
      segmentTimerRef.current = null;
    }
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
    if (motionStopTimerRef.current) {
      clearTimeout(motionStopTimerRef.current);
      motionStopTimerRef.current = null;
    }
  }, []);

  const startRecording = useCallback(
    async (mode: 'manual' | 'continuous' | 'motion') => {
      setErrorMsg(null);
      if (!capabilities.mediaRecorder) {
        setErrorMsg('MediaRecorder API is not supported on this browser.');
        return;
      }
      if (!cameraStreamRef.current && !micStreamRef.current) {
        const started = await startCamera();
        if (!started) return;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        return;
      }
      const tracks: MediaStreamTrack[] = [];
      cameraStreamRef.current?.getVideoTracks().forEach((t) => tracks.push(t));
      if (recordingSettings.includeAudio) {
        micStreamRef.current?.getAudioTracks().forEach((t) => tracks.push(t));
      }
      if (tracks.length === 0) {
        setErrorMsg('Enable camera or microphone before starting a recording.');
        return;
      }

      const stream = new MediaStream(tracks);
      const mimeType = selectSupportedMimeType(recordingSettings.preferredMimeType);
      recordingChunksRef.current = [];
      recordingModeRef.current = mode;
      recordingStartRef.current = Date.now();
      setRecBytes(0);
      setRecDurationMs(0);

      try {
        const recorder = new MediaRecorder(stream, {
          ...(mimeType ? { mimeType } : {}),
          videoBitsPerSecond: recordingSettings.videoBitsPerSecond,
        });
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) {
            recordingChunksRef.current.push(ev.data);
            setRecBytes((b) => b + ev.data.size);
          }
        };
        recorder.onstop = async () => {
          const endTime = Date.now();
          const finalMime = recorder.mimeType || mimeType || 'video/webm';
          const blob = new Blob(recordingChunksRef.current, { type: finalMime });
          recordingChunksRef.current = [];
          setIsRecording(false);
          if (segmentTimerRef.current) {
            clearTimeout(segmentTimerRef.current);
            segmentTimerRef.current = null;
          }
          const shouldRollNext = rollingRestartRef.current;
          rollingRestartRef.current = false;

          if (blob.size > 0 && identity) {
            const thumb =
              videoRef.current && motionDetectorRef.current
                ? motionDetectorRef.current.captureThumbnail(videoRef.current)
                : undefined;
            const saved = await saveRecordingWithBlob({
              sessionId: 'host_local',
              deviceId: identity.id,
              sourceDeviceName: identity.deviceName,
              recordingType: recordingModeRef.current,
              blob,
              startTime: recordingStartRef.current,
              endTime,
              thumbnailDataUrl: thumb,
              label: `Host ${recordingModeRef.current} segment`,
            });
            peerManager.broadcast('recording-meta', 'recording_meta', {
              recordingId: saved.id,
              recordingType: saved.recordingType,
              fileSize: saved.fileSize,
              durationMs: saved.durationMs,
              startTime: saved.startTime,
            });
            void logEvent('recording_stopped', `Saved local ${saved.recordingType} segment (${formatBytes(saved.fileSize)}).`);
            setFeedback(`Saved ${saved.recordingType} segment (${formatBytes(saved.fileSize)}) to ${saved.storageLocation.toUpperCase()}.`);
          }

          if (shouldRollNext && (cameraStreamRef.current || micStreamRef.current)) {
            setTimeout(() => {
              void startRecordingRef.current?.('continuous');
            }, 150);
          }
        };
        recorder.start(1000);
        mediaRecorderRef.current = recorder;
        setIsRecording(true);
        void logEvent('recording_started', `Started local ${mode} recording.`);

        // Schedule automatic rolling segment rotation for continuous recordings
        if (mode === 'continuous') {
          const segMs = Math.max(1, recordingSettings.segmentMinutes || 5) * 60_000;
          if (segmentTimerRef.current) clearTimeout(segmentTimerRef.current);
          segmentTimerRef.current = setTimeout(() => {
            if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
              rollingRestartRef.current = true;
              mediaRecorderRef.current.stop();
            }
          }, segMs);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to start MediaRecorder.');
      }
    },
    [
      capabilities.mediaRecorder,
      startCamera,
      recordingSettings,
      identity,
      saveRecordingWithBlob,
      peerManager,
      logEvent,
    ]
  );

  useEffect(() => {
    startRecordingRef.current = startRecording;
  }, [startRecording]);

  // Motion detection loop
  useEffect(() => {
    if (!motionSettings.enabled || !cameraActive) return;
    if (!motionDetectorRef.current) {
      motionDetectorRef.current = new LocalMotionDetector(160, 90);
    }
    motionDetectorRef.current.reset();

    const interval = setInterval(() => {
      const video = videoRef.current;
      const detector = motionDetectorRef.current;
      if (!video || !detector) return;
      const result = detector.analyzeFrame(video, motionSettings, Date.now(), diffCanvasRef.current);
      if (!result) return;
      setMotionScore(result.scorePercent);
      if (result.triggered) {
        setMotionCount((c) => c + 1);
        setLastMotionAt(Date.now());
        void logEvent(
          'motion_detected',
          `Motion detected (${result.scorePercent.toFixed(1)}% frame delta).`,
          'host_local',
          { scorePercent: result.scorePercent }
        );
        peerManager.broadcast('events', 'event', {
          eventType: 'motion_detected',
          summary: `Motion detected (${result.scorePercent.toFixed(1)}% delta)`,
          timestamp: Date.now(),
          thumbnailDataUrl: result.thumbnailDataUrl ?? null,
        });

        if (recordingSettings.mode === 'motion') {
          if (!isRecording) {
            void startRecording('motion');
          }
          if (motionStopTimerRef.current) clearTimeout(motionStopTimerRef.current);
          motionStopTimerRef.current = setTimeout(() => {
            stopRecording();
          }, Math.max(3, recordingSettings.postEventSeconds) * 1000);
        }
      }
    }, 350);

    return () => clearInterval(interval);
  }, [
    motionSettings,
    cameraActive,
    isRecording,
    recordingSettings.mode,
    recordingSettings.postEventSeconds,
    logEvent,
    peerManager,
    startRecording,
    stopRecording,
  ]);

  // Location sharing toggle effect (explicit consent only)
  useEffect(() => {
    if (!locationSettings.enabled) {
      if (geoWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(geoWatchIdRef.current);
        geoWatchIdRef.current = null;
      }
      return;
    }
    if (!capabilities.geolocationApi) {
      return;
    }
    let lastPush = 0;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastPush < Math.max(2000, locationSettings.updateIntervalMs - 500)) return;
        lastPush = now;
        setLocationSnapshot({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          speed: pos.coords.speed,
          heading: pos.coords.heading,
          timestamp: pos.timestamp,
          shared: true,
        });
      },
      (err) => {
        setLocationError(`Location unavailable: ${err.message}`);
      },
      {
        enableHighAccuracy: locationSettings.highAccuracy,
        maximumAge: 5000,
        timeout: 10000,
      }
    );
    geoWatchIdRef.current = watchId;
    return () => {
      navigator.geolocation.clearWatch(watchId);
      geoWatchIdRef.current = null;
    };
  }, [
    locationSettings.enabled,
    locationSettings.updateIntervalMs,
    locationSettings.highAccuracy,
    capabilities.geolocationApi,
  ]);

  // Periodic telemetry broadcast to connected Viewers
  useEffect(() => {
    if (!sharingActive || !identity) return;
    const timer = setInterval(async () => {
      if (peerManager.activeCount() === 0 || sharingPaused) return;
      const track = cameraStreamRef.current?.getVideoTracks()[0] ?? null;
      const settings = track?.getSettings();
      const snapshot = await collectLocalTelemetry({
        deviceName: identity.deviceName,
        uptimeMs: sessionStartedAtRef.current ? Date.now() - sessionStartedAtRef.current : 0,
        cameraState: {
          active: cameraActive,
          facingMode: settings?.facingMode,
          width: settings?.width,
          height: settings?.height,
          frameRate: settings?.frameRate ? Math.round(settings.frameRate) : undefined,
          label: track?.label || undefined,
          capabilities: cameraCaps,
        },
        audioState: {
          micActive,
          transmitting: micActive && !sharingPaused,
          echoCancellation,
          noiseSuppression,
          autoGainControl,
        },
        recordingState: {
          active: isRecording,
          mode: isRecording ? recordingModeRef.current : 'idle',
          durationMs: recDurationMs,
          bytesWritten: recBytes,
        },
        motionState: {
          enabled: motionSettings.enabled,
          lastScore: motionScore,
          lastEventAt: lastMotionAt,
          eventCount: motionCount,
        },
        location: locationSettings.enabled ? locationSnapshot : null,
      });

      peerManager.broadcast('telemetry', 'telemetry', snapshot as unknown as Record<string, unknown>);
    }, 2500);
    return () => clearInterval(timer);
  }, [
    sharingActive,
    sharingPaused,
    identity,
    peerManager,
    cameraActive,
    cameraCaps,
    micActive,
    echoCancellation,
    noiseSuppression,
    autoGainControl,
    isRecording,
    recDurationMs,
    recBytes,
    motionSettings.enabled,
    motionScore,
    lastMotionAt,
    motionCount,
    locationSettings.enabled,
    locationSnapshot,
  ]);

  const handleStartHosting = async () => {
    setErrorMsg(null);
    if (!cameraActive) {
      await startCamera();
    }
    sessionStartedAtRef.current = Date.now();
    setSharingActive(true);
    setSharingPaused(false);
    setFeedback('Host mode active. Create a pairing invitation or import a trusted Viewer offer.');
  };

  const handleTogglePause = () => {
    const nextPaused = !sharingPaused;
    setSharingPaused(nextPaused);
    cameraStreamRef.current?.getTracks().forEach((t) => (t.enabled = !nextPaused));
    micStreamRef.current?.getTracks().forEach((t) => (t.enabled = !nextPaused));
    void logEvent(nextPaused ? 'sharing_paused' : 'sharing_resumed', nextPaused ? 'Host paused sharing.' : 'Host resumed sharing.');
  };

  const handleToggleMonitoringMode = async () => {
    if (monitoringActive) {
      setMonitoringActive(false);
      await updateSettings('motion', { ...motionSettings, enabled: false });
      stopRecording();
      setFeedback('Monitoring mode stopped.');
      return;
    }
    const camOk = cameraActive || (await startCamera());
    if (!camOk) return;
    setMonitoringActive(true);
    sessionStartedAtRef.current = sessionStartedAtRef.current ?? Date.now();
    setSharingActive(true);
    await updateSettings('motion', { ...motionSettings, enabled: true });
    if (recordingSettings.mode === 'continuous') {
      await startRecording('continuous');
    }
    setFeedback('Monitoring mode active (stays active only while this browser tab remains open).');
  };

  const handleCreateInvite = async () => {
    if (!identity) return;
    setErrorMsg(null);
    const created = await createPairingInvitation(identity, privateKey);
    await savePairingInvite(created.record);
    setActiveInvite(created.record);
    setActiveInviteSecret(created.plaintextSecret);
    setInviteQrString(created.serialized);
    setAnswerPayload('');
    await logEvent('pairing_created', `Created pairing invitation for room ${created.record.roomId}.`);
    setTab('pairing');
  };

  const handleRevokeInvite = async () => {
    if (!activeInvite) return;
    await updatePairingInviteStatus(activeInvite.id, 'revoked');
    setActiveInvite(null);
    setActiveInviteSecret('');
    setInviteQrString('');
    setPendingRequest(null);
    setFeedback('Pairing invitation revoked and invalidated.');
  };

  const handleIncomingSignal = useCallback(
    async (raw: string) => {
      setErrorMsg(null);
      const check = rateLimiterRef.current.allow();
      if (!check.allowed) {
        setErrorMsg(`Too many pairing attempts. Wait ${Math.ceil(check.retryAfterMs / 1000)}s and try again.`);
        return;
      }
      const parsed = await parseSignalingEnvelope(raw, activeInviteSecret || undefined);
      if (!parsed.ok) {
        setErrorMsg(parsed.error);
        return;
      }

      // 2-scan Host-initiated pairing flow: Viewer sends back an SDP Answer
      if (parsed.payload.kind === 'answer') {
        const peer = peerManager.get(quickOfferPeerId);
        if (!peer) {
          setErrorMsg('Create a Quick 2-Scan Offer first before importing a Viewer answer.');
          return;
        }
        const known = trustedDevices.find((d) => d.deviceId === parsed.payload.senderDeviceId) ?? null;
        if (known?.revokedAt) {
          setErrorMsg(`Rejected connection from revoked device "${known.deviceName}".`);
          peerManager.closePeer(quickOfferPeerId, 'Revoked Viewer');
          setQuickOfferPayload('');
          setQuickOfferPeerId('');
          return;
        }
        try {
          const { remoteAnswer } = await peer.acceptAnswer(raw);
          const permId = known?.permissionProfile.id ?? generateSecureId('perm', 6);
          const viewerRecord: TrustedDevice = {
            id: known?.id ?? generateSecureId('td', 8),
            deviceId: remoteAnswer.senderDeviceId,
            deviceName: known?.deviceName ?? remoteAnswer.senderDeviceName,
            role: 'viewer',
            publicKeyJwk: remoteAnswer.senderPublicKeyJwk,
            fingerprint: (await sha256Hex(JSON.stringify(remoteAnswer.senderPublicKeyJwk))).slice(0, 16),
            deviceType: remoteAnswer.deviceType ?? 'unknown',
            browserInfo: remoteAnswer.browserInfo ?? 'Unknown',
            osInfo: remoteAnswer.osInfo ?? 'Unknown',
            pairedAt: known?.pairedAt ?? Date.now(),
            lastConnectedAt: Date.now(),
            lastKnownStatus: 'online',
            permissionProfile: known?.permissionProfile ?? {
              id: permId,
              deviceId: remoteAnswer.senderDeviceId,
              camera: true,
              microphone: true,
              location: false,
              telemetry: true,
              remoteCameraControls: true,
              recordingAccess: true,
              twoWayAudio: true,
            },
            revokedAt: null,
          };
          await upsertTrustedDevice(viewerRecord);
          setConnectedViewers((prev) =>
            prev.map((v) =>
              v.deviceId === quickOfferPeerId
                ? { ...v, deviceId: viewerRecord.deviceId, deviceName: viewerRecord.deviceName }
                : v
            )
          );
          setQuickOfferPayload('');
          setQuickOfferPeerId('');
          if (!sharingActive) {
            sessionStartedAtRef.current = Date.now();
            setSharingActive(true);
          }
          await logEvent('pairing_approved', `Accepted 2-scan Answer from Viewer ${viewerRecord.deviceName}.`);
          setFeedback(`Viewer "${viewerRecord.deviceName}" answer accepted — establishing direct encrypted connection.`);
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to accept Viewer answer.');
        }
        return;
      }

      if (parsed.payload.kind !== 'offer') {
        setErrorMsg('Expected a Viewer WebRTC offer or 2-scan answer payload.');
        return;
      }
      const known = trustedDevices.find((d) => d.deviceId === parsed.payload.senderDeviceId) ?? null;
      if (known?.revokedAt) {
        setErrorMsg(`Rejected connection from revoked device "${known.deviceName}".`);
        void logEvent('pairing_rejected', `Blocked connection attempt from revoked device ${known.deviceName}.`);
        return;
      }
      setPendingRequest({
        rawOffer: raw,
        offerPayload: parsed.payload,
        signatureValid: parsed.signatureValid,
        knownTrusted: known,
      });
    },
    [
      activeInviteSecret,
      logEvent,
      peerManager,
      quickOfferPeerId,
      sharingActive,
      trustedDevices,
      upsertTrustedDevice,
    ]
  );

  // Auto-read shareable #signal= fragment when opening a pairing link directly
  useEffect(() => {
    if (hashCheckedRef.current) return;
    hashCheckedRef.current = true;
    const fromHash = readSignalFromLocationHash();
    if (!fromHash) return;
    clearSignalFromLocationHash();
    const raf = requestAnimationFrame(() => {
      setTab('pairing');
      void handleIncomingSignal(fromHash);
    });
    return () => cancelAnimationFrame(raf);
  }, [handleIncomingSignal]);

  const executeRemoteCommand = useCallback(
    async (senderDeviceId: string, commandRaw: unknown): Promise<{ ok: boolean; detail: string }> => {
      const peerDevice = trustedDevices.find((d) => d.deviceId === senderDeviceId);
      if (!peerDevice || peerDevice.revokedAt) {
        return { ok: false, detail: 'Unauthorized or revoked peer.' };
      }
      const parsed = remoteCommandPayloadSchema.safeParse(commandRaw);
      if (!parsed.success) {
        return { ok: false, detail: 'Malformed command payload.' };
      }
      const { command, params } = parsed.data;
      if (!isCommandAuthorized(command, peerDevice.permissionProfile)) {
        return { ok: false, detail: `Command ${command} is not permitted for this Viewer.` };
      }

      const track = cameraStreamRef.current?.getVideoTracks()[0] ?? null;
      switch (command) {
        case 'session:ping':
          return { ok: true, detail: 'pong' };
        case 'camera:switch': {
          const next = facingMode === 'user' ? 'environment' : 'user';
          setFacingMode(next);
          const ok = await startCamera(next);
          return { ok, detail: ok ? `Switched to ${next} camera` : 'Camera switch failed' };
        }
        case 'camera:restart': {
          const ok = await startCamera();
          return { ok, detail: ok ? 'Camera restarted' : 'Camera restart failed' };
        }
        case 'camera:set_zoom': {
          if (!track || typeof params?.value !== 'number') return { ok: false, detail: 'Zoom unsupported' };
          const res = await applySafeAdvancedConstraint(track, { zoom: params.value });
          if (res.ok) setZoomVal(params.value);
          return { ok: res.ok, detail: res.ok ? `Zoom set to ${params.value}` : res.error ?? 'Failed' };
        }
        case 'camera:set_torch': {
          if (!track) return { ok: false, detail: 'No active camera' };
          const enabled = Boolean(params?.enabled);
          const res = await applySafeAdvancedConstraint(track, { torch: enabled });
          if (res.ok) setTorchOn(enabled);
          return { ok: res.ok, detail: res.ok ? `Torch ${enabled ? 'on' : 'off'}` : res.error ?? 'Unsupported' };
        }
        case 'camera:set_exposure': {
          if (!track || typeof params?.value !== 'number') return { ok: false, detail: 'Exposure unsupported' };
          const res = await applySafeAdvancedConstraint(track, { exposureCompensation: params.value });
          if (res.ok) setExposureVal(params.value);
          return { ok: res.ok, detail: res.ok ? 'Exposure updated' : res.error ?? 'Unsupported' };
        }
        case 'camera:lock_focus': {
          if (!track) return { ok: false, detail: 'No active camera' };
          const lock = Boolean(params?.locked);
          const res = await applySafeAdvancedConstraint(track, { focusMode: lock ? 'manual' : 'continuous' });
          if (res.ok) setFocusLocked(lock);
          return { ok: res.ok, detail: res.ok ? `Focus ${lock ? 'locked' : 'auto'}` : res.error ?? 'Unsupported' };
        }
        case 'camera:set_resolution': {
          if (typeof params?.width !== 'number' || typeof params?.height !== 'number') {
            return { ok: false, detail: 'Invalid resolution' };
          }
          setResolution({ w: params.width, h: params.height });
          if (track) {
            await track.applyConstraints({
              width: { ideal: params.width },
              height: { ideal: params.height },
            });
          }
          return { ok: true, detail: `Resolution requested: ${params.width}x${params.height}` };
        }
        case 'camera:set_fps': {
          if (typeof params?.fps !== 'number') return { ok: false, detail: 'Invalid FPS' };
          setTargetFps(params.fps);
          if (track) {
            await track.applyConstraints({ frameRate: { ideal: params.fps } });
          }
          return { ok: true, detail: `FPS requested: ${params.fps}` };
        }
        default:
          return { ok: true, detail: `${command} acknowledged` };
      }
    },
    [trustedDevices, facingMode, startCamera]
  );

  useEffect(() => {
    executeRemoteCommandRef.current = executeRemoteCommand;
  }, [executeRemoteCommand]);

  const handleApprovePending = async () => {
    if (!pendingRequest || !identity) return;
    setErrorMsg(null);
    const { offerPayload, rawOffer, knownTrusted } = pendingRequest;

    try {
      // Save or refresh trusted Viewer binding
      const permId = knownTrusted?.permissionProfile.id ?? generateSecureId('perm', 6);
      const permissions: PermissionProfile = knownTrusted?.permissionProfile ?? {
        id: permId,
        deviceId: offerPayload.senderDeviceId,
        camera: true,
        microphone: true,
        location: false,
        telemetry: true,
        remoteCameraControls: true,
        recordingAccess: true,
        twoWayAudio: true,
      };
      const viewerRecord: TrustedDevice = {
        id: knownTrusted?.id ?? generateSecureId('td', 8),
        deviceId: offerPayload.senderDeviceId,
        deviceName: knownTrusted?.deviceName ?? offerPayload.senderDeviceName,
        role: 'viewer',
        publicKeyJwk: offerPayload.senderPublicKeyJwk,
        fingerprint: (await sha256Hex(JSON.stringify(offerPayload.senderPublicKeyJwk))).slice(0, 16),
        deviceType: offerPayload.deviceType ?? 'unknown',
        browserInfo: offerPayload.browserInfo ?? 'Unknown',
        osInfo: offerPayload.osInfo ?? 'Unknown',
        pairedAt: knownTrusted?.pairedAt ?? Date.now(),
        lastConnectedAt: Date.now(),
        lastKnownStatus: 'online',
        permissionProfile: permissions,
        revokedAt: null,
      };
      await upsertTrustedDevice(viewerRecord);

      if (activeInvite) {
        await updatePairingInviteStatus(activeInvite.id, 'used');
      }

      const peer = peerManager.createPeer({
        peerId: viewerRecord.deviceId,
        sessionId: offerPayload.sessionId,
        roomId: offerPayload.roomId,
        role: 'host',
        identity,
        privateKey,
        networkSettings,
        pairingSecret: activeInviteSecret || undefined,
        expectedRemoteDeviceId: viewerRecord.deviceId,
        remotePublicKeyJwk: viewerRecord.publicKeyJwk,
        callbacks: {
          onPhaseChange: (phase) => {
            setConnectedViewers((prev) => {
              const exists = prev.some((v) => v.deviceId === viewerRecord.deviceId);
              if (!exists) {
                return [
                  ...prev,
                  {
                    deviceId: viewerRecord.deviceId,
                    deviceName: viewerRecord.deviceName,
                    sessionId: offerPayload.sessionId,
                    phase,
                    stats: null,
                    verified: false,
                  },
                ];
              }
              return prev.map((v) =>
                v.deviceId === viewerRecord.deviceId ? { ...v, phase } : v
              );
            });
            if (phase === 'connected') {
              void logEvent('connection_established', `Viewer ${viewerRecord.deviceName} connected.`);
              void upsertSession({
                id: offerPayload.sessionId,
                roomId: offerPayload.roomId,
                hostDeviceId: identity.id,
                viewerDeviceId: viewerRecord.deviceId,
                remoteDeviceName: viewerRecord.deviceName,
                role: 'host',
                startedAt: Date.now(),
                endedAt: null,
                durationMs: 0,
                connectionStatus: 'active',
                connectionQuality: 'unknown',
              });
            }
          },
          onStats: (stats) => {
            setConnectedViewers((prev) =>
              prev.map((v) =>
                v.deviceId === viewerRecord.deviceId ? { ...v, stats } : v
              )
            );
          },
          onIdentityVerified: (_, verified) => {
            setConnectedViewers((prev) =>
              prev.map((v) =>
                v.deviceId === viewerRecord.deviceId ? { ...v, verified } : v
              )
            );
            void logEvent(
              verified ? 'identity_verified' : 'identity_mismatch',
              verified
                ? `Verified cryptographic identity of ${viewerRecord.deviceName}.`
                : `Identity verification failed for ${viewerRecord.deviceName}.`
            );
          },
          onRemoteStream: (stream) => {
            const audioTracks = stream.getAudioTracks();
            if (audioTracks.length > 0) {
              setRemoteAudioStream(new MediaStream(audioTracks));
            }
          },
          onMessage: async (channel, env) => {
            if (channel === 'commands' && env.type === 'command') {
              const fn = executeRemoteCommandRef.current;
              const result = fn
                ? await fn(env.senderDeviceId, env.payload)
                : { ok: false, detail: 'Command handler unavailable.' };
              peer.sendEnvelope('commands', 'command_ack', {
                inReplyTo: env.messageId,
                ...result,
              });
              void logEvent('remote_command', `Command from ${viewerRecord.deviceName}: ${result.detail}`);
            }
          },
          onClosed: () => {
            setConnectedViewers((prev) => prev.filter((v) => v.deviceId !== viewerRecord.deviceId));
            setRemoteAudioStream(null);
            void logEvent('connection_closed', `Viewer ${viewerRecord.deviceName} disconnected.`);
          },
        },
      });

      const localStream = getCombinedStream();
      if (localStream.getTracks().length > 0) {
        peer.attachLocalStream(localStream);
      }

      const { answerPayload: generatedAnswer } = await peer.acceptOfferAndCreateAnswer(rawOffer);
      setAnswerPayload(generatedAnswer);
      setPendingRequest(null);
      if (!sharingActive) {
        sessionStartedAtRef.current = Date.now();
        setSharingActive(true);
      }
      await logEvent('pairing_approved', `Approved Viewer ${viewerRecord.deviceName} and generated WebRTC answer.`);
      setFeedback('Answer ready — send the answer QR or share link back to the Viewer to complete the direct link.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to process Viewer offer.');
    }
  };

  // 2-scan fast pairing: Host creates Offer directly (no separate invite step)
  const handleCreateQuickOffer = async () => {
    if (!identity) return;
    setErrorMsg(null);
    const roomId = `P2P-${generateSecureId('', 2).toUpperCase().slice(0, 4)}`;
    const sessionId = generateSecureId('sess', 10);
    const tempPeerId = generateSecureId('viewer', 6);
    setQuickOfferRoomId(roomId);
    setQuickOfferPeerId(tempPeerId);
    setTab('pairing');

    const peer = peerManager.createPeer({
      peerId: tempPeerId,
      sessionId,
      roomId,
      role: 'host',
      identity,
      privateKey,
      networkSettings,
      callbacks: {
        onPhaseChange: (phase) => {
          setConnectedViewers((prev) => {
            const exists = prev.some((v) => v.sessionId === sessionId);
            if (!exists && (phase === 'connecting' || phase === 'connected' || phase === 'verifying')) {
              return [
                ...prev,
                {
                  deviceId: tempPeerId,
                  deviceName: `Viewer (${roomId})`,
                  sessionId,
                  phase,
                  stats: null,
                  verified: false,
                },
              ];
            }
            return prev.map((v) => (v.sessionId === sessionId ? { ...v, phase } : v));
          });
          if (phase === 'connected') {
            void logEvent('connection_established', `Viewer connected via 2-scan pairing (Room ${roomId}).`);
          }
        },
        onRemoteStream: (stream) => {
          const audioTracks = stream.getAudioTracks();
          if (audioTracks.length > 0) {
            setRemoteAudioStream(new MediaStream(audioTracks));
          }
        },
        onStats: (stats) => {
          setConnectedViewers((prev) =>
            prev.map((v) => (v.sessionId === sessionId ? { ...v, stats } : v))
          );
        },
        onIdentityVerified: (remoteId, verified) => {
          setConnectedViewers((prev) =>
            prev.map((v) =>
              v.sessionId === sessionId ? { ...v, deviceId: remoteId, verified } : v
            )
          );
        },
        onMessage: async (channel, env) => {
          if (channel === 'commands' && env.type === 'command') {
            const fn = executeRemoteCommandRef.current;
            const result = fn
              ? await fn(env.senderDeviceId, env.payload)
              : { ok: false, detail: 'Command handler unavailable.' };
            peer.sendEnvelope('commands', 'command_ack', {
              inReplyTo: env.messageId,
              ...result,
            });
          }
        },
        onClosed: () => {
          setConnectedViewers((prev) => prev.filter((v) => v.sessionId !== sessionId));
          setRemoteAudioStream(null);
        },
      },
    });

    const localStream = getCombinedStream();
    if (localStream.getTracks().length > 0) {
      peer.attachLocalStream(localStream);
    }

    try {
      const offer = await peer.createOfferPayload();
      setQuickOfferPayload(offer);
      if (!sharingActive) {
        sessionStartedAtRef.current = Date.now();
        setSharingActive(true);
      }
      await logEvent('pairing_created', `Generated 2-scan Quick Offer for Room ${roomId}.`);
      setFeedback('2-scan Offer ready — scan or share this link with the Viewer, then import the Viewer Answer below.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create Quick Offer.');
    }
  };

  const handleRejectPending = async () => {
    if (!pendingRequest) return;
    await logEvent(
      'pairing_rejected',
      `Rejected pairing request from ${pendingRequest.offerPayload.senderDeviceName}.`
    );
    setPendingRequest(null);
    setFeedback('Incoming pairing request rejected.');
  };

  const handleCameraConstraint = async (kind: 'zoom' | 'exposure' | 'torch' | 'focus', value: number | boolean) => {
    const track = cameraStreamRef.current?.getVideoTracks()[0];
    if (!track) return;
    if (kind === 'zoom' && typeof value === 'number') {
      const r = await applySafeAdvancedConstraint(track, { zoom: value });
      if (r.ok) setZoomVal(value);
      else setErrorMsg(r.error ?? 'Zoom unsupported.');
    } else if (kind === 'exposure' && typeof value === 'number') {
      const r = await applySafeAdvancedConstraint(track, { exposureCompensation: value });
      if (r.ok) setExposureVal(value);
      else setErrorMsg(r.error ?? 'Exposure unsupported.');
    } else if (kind === 'torch' && typeof value === 'boolean') {
      const r = await applySafeAdvancedConstraint(track, { torch: value });
      if (r.ok) setTorchOn(value);
      else setErrorMsg(r.error ?? 'Torch unsupported.');
    } else if (kind === 'focus' && typeof value === 'boolean') {
      const r = await applySafeAdvancedConstraint(track, { focusMode: value ? 'manual' : 'continuous' });
      if (r.ok) setFocusLocked(value);
      else setErrorMsg(r.error ?? 'Focus lock unsupported.');
    }
  };

  return (
    <AppShell
      title="Host Mode"
      subtitle="Share authorized camera, microphone, location, telemetry, and local recording"
      actions={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="primary" onClick={handleCreateQuickOffer}>
            <QrCode className="h-3.5 w-3.5" />
            Quick 2-Scan Pair
          </Button>
        </div>
      }
    >
      {/* Hidden audio output element for incoming Viewer two-way voice */}
      <audio ref={remoteAudioRef} autoPlay playsInline muted={remoteAudioMuted} className="hidden" />

      <div className="space-y-6">
        {feedback && (
          <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-200">
            {feedback}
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

        {/* Primary status strip */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 dark:border-[#1C2532] dark:bg-[#10161F]">
            <div className="text-xs text-slate-500 dark:text-slate-400">Hosting status</div>
            <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
              {sharingActive ? (sharingPaused ? 'Paused' : 'Active') : 'Standby'}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              Uptime {formatDuration(uptimeMs)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 dark:border-[#1C2532] dark:bg-[#10161F]">
            <div className="text-xs text-slate-500 dark:text-slate-400">Connected Viewers</div>
            <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {connectedViewers.filter((v) => v.phase === 'connected').length} / {connectedViewers.length}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {activeInvite ? `Room ${activeInvite.roomId}` : 'No active invite'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 dark:border-[#1C2532] dark:bg-[#10161F]">
            <div className="text-xs text-slate-500 dark:text-slate-400">Capture state</div>
            <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
              {cameraActive ? 'Camera on' : 'Camera off'} · {micActive ? 'Mic live' : 'Mic muted'}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {locationSettings.enabled ? 'Location sharing on' : 'Location off'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 dark:border-[#1C2532] dark:bg-[#10161F]">
            <div className="text-xs text-slate-500 dark:text-slate-400">Recorder & motion</div>
            <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
              {isRecording ? `REC ${formatDuration(recDurationMs)}` : 'Recorder idle'}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              {motionSettings.enabled ? `Motion ${motionScore.toFixed(1)}% (${motionCount})` : `Storage ${formatBytes(storageQuota.usageBytes)}`}
            </div>
          </div>
        </div>

        {/* Sub-navigation tabs */}
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 dark:border-[#1C2532] dark:bg-[#10161F]">
          {(
            [
              ['controls', 'Live Preview'],
              ['pairing', 'Pairing & Viewers'],
              ['camera', 'Camera & Audio'],
              ['motion', 'Motion Detection'],
              ['recording', 'Recording'],
              ['privacy', 'Location & Privacy'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                tab === id
                  ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'controls' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="lg:col-span-8">
              <Panel>
                <PanelHeader
                  title="Local Host preview"
                  description="Preview before sharing. Nothing transmits until you explicitly approve a Viewer."
                />
                <div className="p-4 space-y-4">
                  <div className="relative aspect-video overflow-hidden rounded-lg border border-slate-200 bg-black dark:border-[#243040]">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      autoPlay
                      className="h-full w-full object-cover"
                    />
                    <MotionZoneOverlay
                      zones={motionSettings.zones}
                      editing={editingZones}
                      showDiff={showMotionDiff && motionSettings.enabled}
                      diffCanvasRef={diffCanvasRef}
                      onChangeZones={(zones) =>
                        void updateSettings('motion', { ...motionSettings, zones })
                      }
                    />
                    {!cameraActive && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6">
                        <CameraOff className="h-8 w-8 text-slate-600 mb-2" />
                        <p className="text-sm font-medium text-slate-300">Camera preview stopped</p>
                        <p className="mt-1 text-xs text-slate-500">
                          Click Start Camera or Start Hosting to request browser camera permission.
                        </p>
                      </div>
                    )}
                    {micActive && (
                      <div className="pointer-events-none absolute left-3 top-3 rounded bg-red-600/90 px-2 py-1 text-[11px] font-medium text-white">
                        Microphone transmitting
                      </div>
                    )}
                    {remoteAudioStream && !remoteAudioMuted && (
                      <div className="pointer-events-none absolute left-3 bottom-3 rounded bg-sky-600/90 px-2 py-1 text-[11px] font-medium text-white">
                        Viewer audio live
                      </div>
                    )}
                    {isRecording && (
                      <div className="pointer-events-none absolute right-3 top-3 rounded bg-red-600/90 px-2 py-1 font-mono text-[11px] tabular-nums text-white">
                        REC {formatDuration(recDurationMs)} · {formatBytes(recBytes)}
                      </div>
                    )}
                  </div>

                  {/* Live Web Audio RMS meters */}
                  {(micActive || remoteAudioStream) && (
                    <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-[#243040] dark:bg-[#0B1017]">
                      {micActive && <AudioLevelMeter stream={localMicStream} label="Host mic" />}
                      {remoteAudioStream && (
                        <div className="flex items-center gap-3">
                          <AudioLevelMeter stream={remoteAudioStream} label="Viewer voice" />
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setRemoteAudioMuted((m) => !m)}
                          >
                            {remoteAudioMuted ? (
                              <VolumeX className="h-3.5 w-3.5" />
                            ) : (
                              <Volume2 className="h-3.5 w-3.5" />
                            )}
                            {remoteAudioMuted ? 'Unmute Viewer' : 'Mute Viewer'}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    {!sharingActive ? (
                      <Button variant="primary" onClick={handleStartHosting}>
                        <Play className="h-4 w-4" />
                        Start Hosting
                      </Button>
                    ) : (
                      <>
                        <Button variant="outline" onClick={handleTogglePause}>
                          {sharingPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                          {sharingPaused ? 'Resume Sharing' : 'Pause Sharing'}
                        </Button>
                        <Button variant="danger" onClick={triggerEmergencyStop}>
                          <OctagonX className="h-4 w-4" />
                          Stop Hosting
                        </Button>
                      </>
                    )}
                    {!cameraActive ? (
                      <Button variant="outline" onClick={() => startCamera()}>
                        <Camera className="h-4 w-4" />
                        Preview camera
                      </Button>
                    ) : (
                      <Button variant="outline" onClick={stopCamera}>
                        <CameraOff className="h-4 w-4" />
                        Stop camera
                      </Button>
                    )}
                    <Button variant={micActive ? 'danger' : 'outline'} onClick={toggleMic}>
                      {micActive ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
                      {micActive ? 'Mute mic' : 'Enable mic'}
                    </Button>
                    {!isRecording ? (
                      <Button variant="outline" onClick={() => startRecording('manual')}>
                        <CircleDot className="h-4 w-4" />
                        Record clip
                      </Button>
                    ) : (
                      <Button variant="danger" onClick={stopRecording}>
                        <Square className="h-4 w-4" />
                        Stop recording
                      </Button>
                    )}
                    <Button
                      variant={editingZones ? 'primary' : 'outline'}
                      onClick={() => setEditingZones((v) => !v)}
                    >
                      <Crosshair className="h-4 w-4" />
                      {editingZones ? 'Done zones' : 'Edit zones'}
                    </Button>
                    <Button
                      variant={showMotionDiff ? 'outline' : 'ghost'}
                      onClick={() => setShowMotionDiff((v) => !v)}
                    >
                      <Eye className="h-4 w-4" />
                      {showMotionDiff ? 'Hide diff' : 'Show diff'}
                    </Button>
                  </div>
                </div>
              </Panel>
            </div>

            <div className="lg:col-span-4 space-y-6">
              <Panel>
                <PanelHeader
                  title="Monitoring mode"
                  description="Active only while this browser tab remains open"
                />
                <div className="p-5 space-y-3">
                  <ToggleSwitch
                    label="Enable monitoring mode"
                    description="Starts camera, local motion detection, and configured recording policy."
                    checked={monitoringActive}
                    onChange={handleToggleMonitoringMode}
                  />
                  <ToggleSwitch
                    label="Keep screen awake (Wake Lock)"
                    description={
                      wakeLock.supported
                        ? 'Prevents spare phones or tablets from dimming and suspending capture.'
                        : 'Screen Wake Lock API is unsupported on this browser.'
                    }
                    checked={wakeLock.active}
                    disabled={!wakeLock.supported}
                    onChange={(next) => {
                      if (next) void wakeLock.acquire();
                      else void wakeLock.release();
                    }}
                  />
                  {wakeLock.error && (
                    <p className="text-[11px] text-amber-600 dark:text-amber-400">{wakeLock.error}</p>
                  )}
                  <div className="pt-1">
                    <Button size="sm" variant="outline" onClick={() => setDimMode(true)}>
                      <Moon className="h-3.5 w-3.5" />
                      Dim screen (battery saver)
                    </Button>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Browsers suspend timers and media streams if this tab is closed or killed by the OS. Dim mode keeps a clear status indicator visible and wakes on tap.
                  </p>
                </div>
              </Panel>

              <Panel>
                <PanelHeader
                  title="Connected Viewers"
                  action={
                    <Button size="sm" variant="ghost" onClick={() => setTab('pairing')}>
                      <Users className="h-3.5 w-3.5" />
                      Manage
                    </Button>
                  }
                />
                {connectedViewers.length === 0 ? (
                  <div className="px-5 py-6 text-xs text-slate-500 dark:text-slate-400">
                    No Viewers connected yet. Create a Pairing Session to invite a Viewer.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-[#1C2532]">
                    {connectedViewers.map((v) => (
                      <div key={v.deviceId} className="px-5 py-3 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {v.deviceName}
                          </div>
                          <div className="text-slate-500 dark:text-slate-400">
                            {describePhase(v.phase)}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => peerManager.closePeer(v.deviceId, 'Disconnected by Host.')}
                        >
                          Kick
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </Panel>
            </div>
          </div>
        )}

        {tab === 'pairing' && (
          <div className="space-y-6">
            <Panel>
              <PanelHeader
                title="Fast 2-scan pairing (Offer-embedded)"
                description="Host creates a compressed WebRTC Offer directly — Viewer scans once and sends back an Answer"
                action={
                  quickOfferPayload ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        peerManager.closePeer(quickOfferPeerId, 'Cancelled quick offer.');
                        setQuickOfferPayload('');
                        setQuickOfferPeerId('');
                      }}
                    >
                      Cancel offer
                    </Button>
                  ) : (
                    <Button size="sm" variant="primary" onClick={handleCreateQuickOffer}>
                      Generate Quick Offer
                    </Button>
                  )
                }
              />
              <div className="p-5">
                {quickOfferPayload ? (
                  <QrDisplay
                    payload={quickOfferPayload}
                    targetPath="/viewer"
                    title={`Scan or share with Viewer${quickOfferRoomId ? ` (Room ${quickOfferRoomId})` : ''}`}
                    subtitle="Viewer scans this single offer QR (or opens the #signal= share link) and returns an Answer below."
                  />
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Recommended for fastest pairing: cuts the handshake from 3 QR scans down to 2, with gzip compression and one-click shareable links.
                  </p>
                )}
              </div>
            </Panel>

            <Panel>
              <PanelHeader
                title="Classic 3-step pairing invitation (with secret)"
                description="Generates a cryptographically random Room ID and single-use AES-GCM pairing secret (expires in 10 minutes)"
                action={
                  activeInvite ? (
                    <Button size="sm" variant="danger" onClick={handleRevokeInvite}>
                      Revoke invite
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={handleCreateInvite}>
                      Create Pairing Invite
                    </Button>
                  )
                }
              />
              <div className="p-5">
                {inviteQrString && activeInvite ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
                      <span>
                        Room ID:{' '}
                        <strong className="font-mono text-slate-900 dark:text-slate-100">
                          {activeInvite.roomId}
                        </strong>
                      </span>
                      <span>·</span>
                      <span>
                        Expires: {new Date(activeInvite.expiresAt).toLocaleTimeString()}
                      </span>
                      <span>·</span>
                      <span>Status: {activeInvite.status}</span>
                    </div>
                    <QrDisplay
                      payload={inviteQrString}
                      targetPath="/viewer"
                      title="Share with Viewer device"
                      subtitle="The pairing secret is never saved in plaintext on disk — only its SHA-256 hash is persisted."
                    />
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Use when you want an extra single-use AES-GCM encrypted invite exchange.
                  </p>
                )}
              </div>
            </Panel>

            <Panel>
              <PanelHeader
                title="Import Viewer Answer (2-scan) or Offer (3-step)"
                description="Accepts raw JSON, gzip p2p1: payloads, or #signal= shareable links"
              />
              <div className="p-5 space-y-4">
                <QrScanner
                  label="Viewer SDP Answer or Offer"
                  submitLabel="Process payload"
                  onPayload={handleIncomingSignal}
                />

                {pendingRequest && (
                  <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-4 space-y-3 dark:border-sky-900/50 dark:bg-sky-950/30">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Approval required: {pendingRequest.offerPayload.senderDeviceName}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                      <div>
                        Device ID:{' '}
                        <span className="font-mono tabular-nums">
                          {shortenDeviceId(pendingRequest.offerPayload.senderDeviceId)}
                        </span>
                      </div>
                      <div>
                        Trust status:{' '}
                        {pendingRequest.knownTrusted
                          ? 'Previously paired trusted device'
                          : 'New unknown device (will be saved as trusted on approval)'}
                      </div>
                      <div>
                        Signature:{' '}
                        {pendingRequest.signatureValid === true
                          ? 'Verified ECDSA P-256'
                          : 'Unsigned'}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="primary" onClick={handleApprovePending}>
                        Approve & generate answer
                      </Button>
                      <Button size="sm" variant="danger" onClick={handleRejectPending}>
                        Reject
                      </Button>
                    </div>
                  </div>
                )}

                {answerPayload && (
                  <div className="border-t border-slate-200 pt-4 dark:border-[#1C2532]">
                    <QrDisplay
                      payload={answerPayload}
                      targetPath="/viewer"
                      title="Send this SDP Answer back to the Viewer"
                      subtitle="Once the Viewer imports this answer, the direct encrypted WebRTC connection establishes automatically."
                    />
                  </div>
                )}
              </div>
            </Panel>
          </div>
        )}

        {tab === 'camera' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Panel>
              <PanelHeader
                title="Camera settings"
                description="Device selection, resolution, frame rate, and hardware capabilities"
              />
              <div className="p-5 space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Camera device
                  </label>
                  <select
                    value={selectedCameraId}
                    onChange={(e) => {
                      setSelectedCameraId(e.target.value);
                      if (cameraActive) void startCamera(undefined, e.target.value);
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-[#243040] dark:bg-[#0B1017] dark:text-slate-100"
                  >
                    <option value="">Default camera</option>
                    {devices.cameras.map((cam, idx) => (
                      <option key={cam.deviceId || idx} value={cam.deviceId}>
                        {cam.label || `Camera ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Resolution
                    </label>
                    <select
                      value={`${resolution.w}x${resolution.h}`}
                      onChange={(e) => {
                        const [w, h] = e.target.value.split('x').map(Number);
                        setResolution({ w, h });
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-[#243040] dark:bg-[#0B1017]"
                    >
                      <option value="640x480">640 x 480</option>
                      <option value="1280x720">1280 x 720</option>
                      <option value="1920x1080">1920 x 1080</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Frame rate
                    </label>
                    <select
                      value={targetFps}
                      onChange={(e) => setTargetFps(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-[#243040] dark:bg-[#0B1017]"
                    >
                      <option value={15}>15 FPS</option>
                      <option value={24}>24 FPS</option>
                      <option value={30}>30 FPS</option>
                      <option value={60}>60 FPS</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const next = facingMode === 'user' ? 'environment' : 'user';
                      setFacingMode(next);
                      if (cameraActive) void startCamera(next);
                    }}
                  >
                    <SwitchCamera className="h-3.5 w-3.5" />
                    Switch ({facingMode === 'user' ? 'Front' : 'Back'})
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => startCamera()}>
                    Apply & restart preview
                  </Button>
                </div>

                <div className="border-t border-slate-200 pt-4 space-y-3 dark:border-[#1C2532]">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Hardware camera controls (MediaTrackCapabilities)
                  </div>

                  {/* Zoom */}
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">Zoom</span>
                      <span className="font-mono text-slate-500">
                        {cameraCaps.zoom ? `${zoomVal ?? cameraCaps.zoom.min}x` : 'Unsupported'}
                      </span>
                    </div>
                    <input
                      type="range"
                      disabled={!cameraCaps.zoom}
                      min={cameraCaps.zoom?.min ?? 1}
                      max={cameraCaps.zoom?.max ?? 1}
                      step={cameraCaps.zoom?.step ?? 0.1}
                      value={zoomVal ?? cameraCaps.zoom?.min ?? 1}
                      onChange={(e) => handleCameraConstraint('zoom', Number(e.target.value))}
                      className="w-full disabled:opacity-40"
                    />
                  </div>

                  {/* Exposure */}
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">Exposure compensation</span>
                      <span className="font-mono text-slate-500">
                        {cameraCaps.exposureCompensation ? `${exposureVal ?? 0}` : 'Unsupported'}
                      </span>
                    </div>
                    <input
                      type="range"
                      disabled={!cameraCaps.exposureCompensation}
                      min={cameraCaps.exposureCompensation?.min ?? -2}
                      max={cameraCaps.exposureCompensation?.max ?? 2}
                      step={cameraCaps.exposureCompensation?.step ?? 0.1}
                      value={exposureVal ?? 0}
                      onChange={(e) => handleCameraConstraint('exposure', Number(e.target.value))}
                      className="w-full disabled:opacity-40"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant={torchOn ? 'primary' : 'outline'}
                      disabled={!cameraCaps.torch}
                      onClick={() => handleCameraConstraint('torch', !torchOn)}
                    >
                      Torch {cameraCaps.torch ? (torchOn ? 'on' : 'off') : '(unsupported)'}
                    </Button>
                    <Button
                      size="sm"
                      variant={focusLocked ? 'primary' : 'outline'}
                      disabled={!cameraCaps.focusMode?.includes('manual')}
                      onClick={() => handleCameraConstraint('focus', !focusLocked)}
                    >
                      {focusLocked ? 'Unlock focus' : 'Lock focus'}
                    </Button>
                  </div>
                </div>
              </div>
            </Panel>

            <Panel>
              <PanelHeader
                title="Microphone & audio"
                description="Explicit audio capture with clear transmission indicator"
              />
              <div className="p-5 space-y-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Microphone input
                  </label>
                  <select
                    value={selectedMicId}
                    onChange={(e) => setSelectedMicId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-[#243040] dark:bg-[#0B1017]"
                  >
                    <option value="">Default microphone</option>
                    {devices.microphones.map((m, idx) => (
                      <option key={m.deviceId || idx} value={m.deviceId}>
                        {m.label || `Microphone ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                <ToggleSwitch
                  label="Echo cancellation"
                  checked={echoCancellation}
                  onChange={setEchoCancellation}
                />
                <ToggleSwitch
                  label="Noise suppression"
                  checked={noiseSuppression}
                  onChange={setNoiseSuppression}
                />
                <ToggleSwitch
                  label="Automatic gain control"
                  checked={autoGainControl}
                  onChange={setAutoGainControl}
                />

                <div className="pt-2">
                  <Button variant={micActive ? 'danger' : 'primary'} onClick={toggleMic}>
                    {micActive ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
                    {micActive ? 'Stop microphone' : 'Enable microphone'}
                  </Button>
                </div>
              </div>
            </Panel>
          </div>
        )}

        {tab === 'motion' && (
          <Panel>
            <PanelHeader
              title="Local motion detection"
              description="Processed locally via canvas luminance frame differencing — no AI object recognition or cloud uploads"
            />
            <div className="p-5 space-y-5">
              <ToggleSwitch
                label="Enable motion detection"
                description="Analyzes live Host camera frames approximately 3 times per second."
                checked={motionSettings.enabled}
                onChange={(val) => updateSettings('motion', { ...motionSettings, enabled: val })}
              />

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">Sensitivity</span>
                    <span className="font-mono tabular-nums">{motionSettings.sensitivity}%</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={100}
                    value={motionSettings.sensitivity}
                    onChange={(e) =>
                      updateSettings('motion', {
                        ...motionSettings,
                        sensitivity: Number(e.target.value),
                      })
                    }
                    className="w-full"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">Area threshold</span>
                    <span className="font-mono tabular-nums">{motionSettings.areaThresholdPercent}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={25}
                    step={0.5}
                    value={motionSettings.areaThresholdPercent}
                    onChange={(e) =>
                      updateSettings('motion', {
                        ...motionSettings,
                        areaThresholdPercent: Number(e.target.value),
                      })
                    }
                    className="w-full"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">Cooldown (ms)</span>
                    <span className="font-mono tabular-nums">{motionSettings.minEventIntervalMs}</span>
                  </div>
                  <input
                    type="number"
                    min={1000}
                    max={60000}
                    step={1000}
                    value={motionSettings.minEventIntervalMs}
                    onChange={(e) =>
                      updateSettings('motion', {
                        ...motionSettings,
                        minEventIntervalMs: Math.max(1000, Number(e.target.value) || 5000),
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-[#243040] dark:bg-[#0B1017]"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-[#243040] dark:bg-[#0B1017]">
                <div className="flex items-center justify-between text-xs">
                  <span>Current frame change score</span>
                  <span className="font-mono tabular-nums">
                    {motionScore.toFixed(2)}% · {motionCount} events
                  </span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-[#1E2A3A]">
                  <div
                    style={{ width: `${Math.min(100, motionScore * 4)}%` }}
                    className="h-full bg-amber-500 transition-[width]"
                  />
                </div>
              </div>

              <div className="border-t border-slate-200 pt-4 space-y-3 dark:border-[#1C2532]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Detection zones ({motionSettings.zones.length})
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      When zones are defined, only motion inside enabled rectangles triggers alerts.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setShowMotionDiff(true);
                        setEditingZones(true);
                        setTab('controls');
                      }}
                    >
                      <Crosshair className="h-3.5 w-3.5" />
                      Edit zones on preview
                    </Button>
                    {motionSettings.zones.length > 0 && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => updateSettings('motion', { ...motionSettings, zones: [] })}
                      >
                        Reset to full frame
                      </Button>
                    )}
                  </div>
                </div>
                {motionSettings.zones.length > 0 && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {motionSettings.zones.map((z) => (
                      <div
                        key={z.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-[#243040] dark:bg-[#0B1017]"
                      >
                        <div>
                          <div className="font-medium text-slate-900 dark:text-slate-100">{z.label}</div>
                          <div className="font-mono text-[10px] text-slate-500">
                            x:{Math.round(z.x * 100)}% y:{Math.round(z.y * 100)}% · {Math.round(z.w * 100)}×{Math.round(z.h * 100)}%
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              updateSettings('motion', {
                                ...motionSettings,
                                zones: motionSettings.zones.map((item) =>
                                  item.id === z.id ? { ...item, enabled: !item.enabled } : item
                                ),
                              })
                            }
                          >
                            {z.enabled ? 'Disable' : 'Enable'}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              updateSettings('motion', {
                                ...motionSettings,
                                zones: motionSettings.zones.filter((item) => item.id !== z.id),
                              })
                            }
                          >
                            Delete
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </Panel>
        )}

        {tab === 'recording' && (
          <Panel>
            <PanelHeader
              title="Local recording settings"
              description="Uses MediaRecorder API and saves directly to OPFS or IndexedDB"
            />
            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Recording mode
                  </label>
                  <select
                    value={recordingSettings.mode}
                    onChange={(e) =>
                      updateSettings('recording', {
                        ...recordingSettings,
                        mode: e.target.value as 'manual' | 'continuous' | 'motion',
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-[#243040] dark:bg-[#0B1017]"
                  >
                    <option value="manual">Manual recording</option>
                    <option value="continuous">Continuous recording</option>
                    <option value="motion">Motion-triggered recording</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Container / codec
                  </label>
                  <select
                    value={recordingSettings.preferredMimeType}
                    onChange={(e) =>
                      updateSettings('recording', {
                        ...recordingSettings,
                        preferredMimeType: e.target.value,
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-[#243040] dark:bg-[#0B1017]"
                  >
                    <option value="">Auto (best supported)</option>
                    {capabilities.supportedMimeTypes.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Video bitrate (kbps)
                  </label>
                  <input
                    type="number"
                    min={250}
                    max={8000}
                    step={250}
                    value={Math.round(recordingSettings.videoBitsPerSecond / 1000)}
                    onChange={(e) =>
                      updateSettings('recording', {
                        ...recordingSettings,
                        videoBitsPerSecond: Math.max(250_000, (Number(e.target.value) || 1500) * 1000),
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-[#243040] dark:bg-[#0B1017]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Post-event duration (seconds)
                  </label>
                  <input
                    type="number"
                    min={3}
                    max={120}
                    value={recordingSettings.postEventSeconds}
                    onChange={(e) =>
                      updateSettings('recording', {
                        ...recordingSettings,
                        postEventSeconds: Math.max(3, Number(e.target.value) || 10),
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-[#243040] dark:bg-[#0B1017]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Rolling segment length (minutes)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={recordingSettings.segmentMinutes}
                    onChange={(e) =>
                      updateSettings('recording', {
                        ...recordingSettings,
                        segmentMinutes: Math.max(1, Math.min(60, Number(e.target.value) || 5)),
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-[#243040] dark:bg-[#0B1017]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Max local storage cap (MB)
                  </label>
                  <input
                    type="number"
                    min={50}
                    max={10000}
                    step={50}
                    value={recordingSettings.maxStorageMB}
                    onChange={(e) =>
                      updateSettings('recording', {
                        ...recordingSettings,
                        maxStorageMB: Math.max(50, Number(e.target.value) || 512),
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs dark:border-[#243040] dark:bg-[#0B1017]"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Continuous sessions rotate into rolling segments to bound RAM usage. When total saved clips exceed the storage cap, the oldest unbookmarked segments are evicted automatically.
              </p>

              <ToggleSwitch
                label="Include microphone audio in recordings"
                checked={recordingSettings.includeAudio}
                onChange={(val) =>
                  updateSettings('recording', { ...recordingSettings, includeAudio: val })
                }
              />

              <div className="flex flex-wrap gap-2 pt-2">
                {!isRecording ? (
                  <Button variant="primary" onClick={() => startRecording(recordingSettings.mode)}>
                    <CircleDot className="h-4 w-4" />
                    Start {recordingSettings.mode} recording
                  </Button>
                ) : (
                  <Button variant="danger" onClick={stopRecording}>
                    <Square className="h-4 w-4" />
                    Stop recording ({formatDuration(recDurationMs)})
                  </Button>
                )}
              </div>
            </div>
          </Panel>
        )}

        {tab === 'privacy' && (
          <Panel>
            <PanelHeader
              title="Location sharing & privacy controls"
              description="No location, audio, or camera data is collected without explicit Host activation"
            />
            <div className="p-5 space-y-4">
              <ToggleSwitch
                label="Share live Geolocation"
                description="Uses browser Geolocation API only while enabled and only for Viewers granted location permission."
                checked={locationSettings.enabled}
                disabled={!capabilities.geolocationApi}
                onChange={(val) =>
                  updateSettings('location', { ...locationSettings, enabled: val })
                }
              />
              {locationError && (
                <p className="text-xs text-red-600 dark:text-red-400">{locationError}</p>
              )}
              {locationSnapshot && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs dark:border-[#243040] dark:bg-[#0B1017]">
                  <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                    <MapPin className="h-4 w-4 text-sky-500" />
                    Current fix
                  </div>
                  <div className="mt-2 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    Lat {locationSnapshot.latitude.toFixed(6)}, Lng {locationSnapshot.longitude.toFixed(6)} · ±{Math.round(locationSnapshot.accuracy)}m ·{' '}
                    {new Date(locationSnapshot.timestamp).toLocaleTimeString()}
                  </div>
                </div>
              )}

              <div className="border-t border-slate-200 pt-4 dark:border-[#1C2532]">
                <Button variant="danger" onClick={triggerEmergencyStop}>
                  <OctagonX className="h-4 w-4" />
                  Emergency Stop Sharing
                </Button>
                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Immediately closes all peer connections, stops camera/microphone tracks, cancels geolocation tracking, and stops local recording.
                </p>
              </div>
            </div>
          </Panel>
        )}
      </div>

      {/* Honest low-brightness OLED Dim Screen Mode overlay for spare mobile Hosts */}
      {dimMode && (
        <div
          role="button"
          tabIndex={0}
          onClick={() => setDimMode(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') setDimMode(false);
          }}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black p-6 text-center cursor-pointer select-none"
        >
          <Sun className="h-6 w-6 text-slate-600 mb-3" />
          <div className="text-sm font-medium text-slate-400">
            Host monitoring active
          </div>
          <div className="mt-1 font-mono text-xs text-slate-600">
            {cameraActive ? 'Camera on' : 'Camera off'} · {micActive ? 'Mic live' : 'Mic muted'}
            {isRecording ? ` · REC ${formatDuration(recDurationMs)}` : ''}
            {wakeLock.active ? ' · Wake Lock held' : ''}
          </div>
          <div className="mt-6 text-[11px] text-slate-600">
            Tap anywhere to wake screen
          </div>
        </div>
      )}
    </AppShell>
  );
}
