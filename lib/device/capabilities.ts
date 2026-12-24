'use client';

import type { CapabilityReport } from '@/lib/types';

const CANDIDATE_MIME_TYPES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=h264,opus',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4',
];

export function detectBrowserEnvironment(): {
  browserInfo: string;
  osInfo: string;
  deviceType: 'desktop' | 'mobile' | 'tablet' | 'unknown';
} {
  if (typeof navigator === 'undefined') {
    return { browserInfo: 'Unknown', osInfo: 'Unknown', deviceType: 'unknown' };
  }
  const ua = navigator.userAgent;

  let browserInfo = 'Unknown Browser';
  if (ua.includes('Edg/')) {
    const m = ua.match(/Edg\/([\d.]+)/);
    browserInfo = `Edge ${m?.[1] ?? ''}`.trim();
  } else if (ua.includes('Chrome/') && !ua.includes('Edg/')) {
    const m = ua.match(/Chrome\/([\d.]+)/);
    browserInfo = `Chrome ${m?.[1]?.split('.')[0] ?? ''}`.trim();
  } else if (ua.includes('Firefox/')) {
    const m = ua.match(/Firefox\/([\d.]+)/);
    browserInfo = `Firefox ${m?.[1]?.split('.')[0] ?? ''}`.trim();
  } else if (ua.includes('Safari/') && !ua.includes('Chrome/')) {
    const m = ua.match(/Version\/([\d.]+)/);
    browserInfo = `Safari ${m?.[1] ?? ''}`.trim();
  }

  let osInfo = 'Unknown OS';
  if (/Windows NT 10\.0/.test(ua)) osInfo = 'Windows 10/11';
  else if (/Mac OS X/.test(ua)) osInfo = 'macOS';
  else if (/Android/.test(ua)) osInfo = 'Android';
  else if (/iPhone|iPad|iPod/.test(ua)) osInfo = 'iOS';
  else if (/Linux/.test(ua)) osInfo = 'Linux';
  else if (/CrOS/.test(ua)) osInfo = 'ChromeOS';

  let deviceType: 'desktop' | 'mobile' | 'tablet' | 'unknown' = 'desktop';
  if (/iPad|Tablet/.test(ua)) deviceType = 'tablet';
  else if (/Mobi|Android|iPhone|iPod/.test(ua)) deviceType = 'mobile';

  return { browserInfo, osInfo, deviceType };
}

export function detectCapabilities(): CapabilityReport {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      webrtc: false,
      webCrypto: false,
      cryptoKeyCloning: false,
      indexedDB: false,
      opfs: false,
      mediaDevices: false,
      mediaRecorder: false,
      supportedMimeTypes: [],
      batteryApi: false,
      networkInfoApi: false,
      geolocationApi: false,
      pictureInPicture: false,
      fullscreenApi: false,
      barcodeDetector: false,
      storageManager: false,
      deviceMemoryApi: false,
      hardwareConcurrency: null,
      isSecureContext: false,
    };
  }

  const nav = navigator as Navigator & {
    getBattery?: () => Promise<unknown>;
    connection?: unknown;
    deviceMemory?: number;
  };

  const supportedMimeTypes =
    typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
      ? CANDIDATE_MIME_TYPES.filter((mime) => {
          try {
            return MediaRecorder.isTypeSupported(mime);
          } catch {
            return false;
          }
        })
      : [];

  return {
    webrtc: typeof RTCPeerConnection !== 'undefined',
    webCrypto: typeof crypto !== 'undefined' && typeof crypto.subtle !== 'undefined',
    cryptoKeyCloning: typeof indexedDB !== 'undefined' && typeof CryptoKey !== 'undefined',
    indexedDB: typeof indexedDB !== 'undefined',
    opfs:
      typeof navigator.storage !== 'undefined' &&
      typeof navigator.storage.getDirectory === 'function',
    mediaDevices:
      typeof navigator.mediaDevices !== 'undefined' &&
      typeof navigator.mediaDevices.getUserMedia === 'function',
    mediaRecorder: typeof MediaRecorder !== 'undefined',
    supportedMimeTypes,
    batteryApi: typeof nav.getBattery === 'function',
    networkInfoApi: Boolean(nav.connection),
    geolocationApi: typeof navigator.geolocation !== 'undefined',
    pictureInPicture:
      typeof document !== 'undefined' &&
      Boolean((document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled),
    fullscreenApi:
      typeof document !== 'undefined' &&
      typeof document.documentElement?.requestFullscreen === 'function',
    barcodeDetector: 'BarcodeDetector' in window,
    storageManager:
      typeof navigator.storage !== 'undefined' && typeof navigator.storage.estimate === 'function',
    deviceMemoryApi: typeof nav.deviceMemory === 'number',
    hardwareConcurrency:
      typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : null,
    isSecureContext: window.isSecureContext,
  };
}
