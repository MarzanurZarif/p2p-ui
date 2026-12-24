'use client';

import type { CameraCapabilitySnapshot } from '@/lib/types';

export interface MediaDeviceLists {
  cameras: MediaDeviceInfo[];
  microphones: MediaDeviceInfo[];
  speakers: MediaDeviceInfo[];
}

export async function enumerateMediaDevices(): Promise<MediaDeviceLists> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return { cameras: [], microphones: [], speakers: [] };
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  return {
    cameras: devices.filter((d) => d.kind === 'videoinput'),
    microphones: devices.filter((d) => d.kind === 'audioinput'),
    speakers: devices.filter((d) => d.kind === 'audiooutput'),
  };
}

export async function requestCameraStream(options: {
  deviceId?: string;
  facingMode?: 'user' | 'environment';
  width?: number;
  height?: number;
  frameRate?: number;
}): Promise<MediaStream> {
  const videoConstraints: MediaTrackConstraints = {};
  if (options.deviceId) {
    videoConstraints.deviceId = { exact: options.deviceId };
  } else if (options.facingMode) {
    videoConstraints.facingMode = { ideal: options.facingMode };
  }
  if (options.width) videoConstraints.width = { ideal: options.width };
  if (options.height) videoConstraints.height = { ideal: options.height };
  if (options.frameRate) videoConstraints.frameRate = { ideal: options.frameRate };

  return navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
}

export async function requestMicrophoneStream(options: {
  deviceId?: string;
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
}): Promise<MediaStream> {
  const audioConstraints: MediaTrackConstraints = {
    echoCancellation: options.echoCancellation ?? true,
    noiseSuppression: options.noiseSuppression ?? true,
    autoGainControl: options.autoGainControl ?? true,
  };
  if (options.deviceId) {
    audioConstraints.deviceId = { exact: options.deviceId };
  }
  return navigator.mediaDevices.getUserMedia({ video: false, audio: audioConstraints });
}

type ExtendedCapabilities = MediaTrackCapabilities & {
  zoom?: { min: number; max: number; step: number };
  focusMode?: string[];
  focusDistance?: { min: number; max: number; step: number };
  exposureMode?: string[];
  exposureCompensation?: { min: number; max: number; step: number };
  torch?: boolean;
};

type ExtendedSettings = MediaTrackSettings & {
  zoom?: number;
  focusDistance?: number;
  exposureCompensation?: number;
};

export function readCameraCapabilities(
  videoTrack: MediaStreamTrack | null
): CameraCapabilitySnapshot {
  if (!videoTrack || typeof videoTrack.getCapabilities !== 'function') {
    return { supported: false };
  }
  try {
    const caps = videoTrack.getCapabilities() as ExtendedCapabilities;
    const settings = videoTrack.getSettings() as ExtendedSettings;
    return {
      supported: true,
      zoom: caps.zoom
        ? {
            min: caps.zoom.min,
            max: caps.zoom.max,
            step: caps.zoom.step || 0.1,
            current: settings.zoom,
          }
        : undefined,
      focusMode: Array.isArray(caps.focusMode) ? caps.focusMode : undefined,
      focusDistance: caps.focusDistance
        ? {
            min: caps.focusDistance.min,
            max: caps.focusDistance.max,
            step: caps.focusDistance.step || 0.1,
            current: settings.focusDistance,
          }
        : undefined,
      exposureMode: Array.isArray(caps.exposureMode) ? caps.exposureMode : undefined,
      exposureCompensation: caps.exposureCompensation
        ? {
            min: caps.exposureCompensation.min,
            max: caps.exposureCompensation.max,
            step: caps.exposureCompensation.step || 0.1,
            current: settings.exposureCompensation,
          }
        : undefined,
      torch: caps.torch === true,
      width: caps.width
        ? {
            min: caps.width.min ?? 320,
            max: caps.width.max ?? 1920,
            current: settings.width,
          }
        : undefined,
      height: caps.height
        ? {
            min: caps.height.min ?? 240,
            max: caps.height.max ?? 1080,
            current: settings.height,
          }
        : undefined,
      frameRate: caps.frameRate
        ? {
            min: caps.frameRate.min ?? 1,
            max: caps.frameRate.max ?? 60,
            current: settings.frameRate,
          }
        : undefined,
      facingMode: settings.facingMode,
      deviceLabel: videoTrack.label || undefined,
    };
  } catch {
    return { supported: false };
  }
}

export async function applySafeAdvancedConstraint(
  videoTrack: MediaStreamTrack,
  constraint: Record<string, unknown>
): Promise<{ ok: boolean; error?: string }> {
  try {
    await videoTrack.applyConstraints({
      advanced: [constraint as MediaTrackConstraintSet],
    });
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Constraint not supported by this camera.',
    };
  }
}

export function selectSupportedMimeType(preferred?: string): string {
  if (typeof MediaRecorder === 'undefined') return '';
  if (preferred && MediaRecorder.isTypeSupported(preferred)) return preferred;
  const fallbacks = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  for (const mime of fallbacks) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // continue
    }
  }
  return '';
}

export function stopStreamTracks(stream: MediaStream | null) {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // ignore
    }
  }
}
