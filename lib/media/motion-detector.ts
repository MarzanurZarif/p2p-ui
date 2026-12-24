'use client';

import type { MotionSettings } from '@/lib/types';

export interface MotionAnalysisResult {
  scorePercent: number;
  changedPixels: number;
  totalSampledPixels: number;
  triggered: boolean;
  thumbnailDataUrl?: string;
}

/**
 * Pure local browser motion detector using downscaled canvas frame differencing.
 * No AI object recognition claims — strictly pixel-luminance delta analysis.
 */
export class LocalMotionDetector {
  private sampleCanvas: HTMLCanvasElement;
  private sampleCtx: CanvasRenderingContext2D | null;
  private prevFrame: Uint8ClampedArray | null = null;
  private consecutiveHits = 0;
  private lastEventAt = 0;
  private width = 160;
  private height = 90;

  constructor(width = 160, height = 90) {
    this.width = width;
    this.height = height;
    this.sampleCanvas = document.createElement('canvas');
    this.sampleCanvas.width = width;
    this.sampleCanvas.height = height;
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
  }

  reset() {
    this.prevFrame = null;
    this.consecutiveHits = 0;
  }

  analyzeFrame(
    video: HTMLVideoElement,
    settings: MotionSettings,
    nowMs = Date.now(),
    diffCanvas?: HTMLCanvasElement | null
  ): MotionAnalysisResult | null {
    if (!this.sampleCtx || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }

    this.sampleCtx.drawImage(video, 0, 0, this.width, this.height);
    const frame = this.sampleCtx.getImageData(0, 0, this.width, this.height).data;

    if (!this.prevFrame || this.prevFrame.length !== frame.length) {
      this.prevFrame = new Uint8ClampedArray(frame);
      return { scorePercent: 0, changedPixels: 0, totalSampledPixels: 0, triggered: false };
    }

    const activeZones = settings.zones.filter((z) => z.enabled);
    // Adjust threshold inversely by sensitivity (higher sensitivity = lower required delta)
    const effectiveThreshold = Math.max(
      8,
      Math.round(settings.pixelThreshold * (1.35 - settings.sensitivity / 120))
    );

    const diffCtx = diffCanvas?.getContext('2d') ?? null;
    let diffImgData: ImageData | null = null;
    if (diffCanvas && diffCtx) {
      if (diffCanvas.width !== this.width) diffCanvas.width = this.width;
      if (diffCanvas.height !== this.height) diffCanvas.height = this.height;
      diffImgData = diffCtx.createImageData(this.width, this.height);
    }

    let changedPixels = 0;
    let totalSampledPixels = 0;

    for (let y = 0; y < this.height; y++) {
      const ny = y / this.height;
      for (let x = 0; x < this.width; x++) {
        const nx = x / this.width;
        if (activeZones.length > 0) {
          let inside = false;
          for (let z = 0; z < activeZones.length; z++) {
            const zone = activeZones[z];
            if (nx >= zone.x && nx <= zone.x + zone.w && ny >= zone.y && ny <= zone.y + zone.h) {
              inside = true;
              break;
            }
          }
          if (!inside) continue;
        }

        const idx = (y * this.width + x) * 4;
        const currLuma = frame[idx] * 0.299 + frame[idx + 1] * 0.587 + frame[idx + 2] * 0.114;
        const prevLuma =
          this.prevFrame[idx] * 0.299 +
          this.prevFrame[idx + 1] * 0.587 +
          this.prevFrame[idx + 2] * 0.114;

        totalSampledPixels++;
        if (Math.abs(currLuma - prevLuma) >= effectiveThreshold) {
          changedPixels++;
          if (diffImgData) {
            diffImgData.data[idx] = 245; // amber highlight
            diffImgData.data[idx + 1] = 158;
            diffImgData.data[idx + 2] = 11;
            diffImgData.data[idx + 3] = 175;
          }
        }
      }
    }

    if (diffCtx && diffImgData) {
      diffCtx.putImageData(diffImgData, 0, 0);
    }

    this.prevFrame.set(frame);

    const scorePercent =
      totalSampledPixels > 0 ? Number(((changedPixels / totalSampledPixels) * 100).toFixed(2)) : 0;

    let triggered = false;
    if (scorePercent >= settings.areaThresholdPercent) {
      this.consecutiveHits++;
      if (
        this.consecutiveHits >= Math.max(1, settings.consecutiveFrames) &&
        nowMs - this.lastEventAt >= settings.minEventIntervalMs
      ) {
        triggered = true;
        this.lastEventAt = nowMs;
        this.consecutiveHits = 0;
      }
    } else {
      this.consecutiveHits = 0;
    }

    let thumbnailDataUrl: string | undefined;
    if (triggered) {
      thumbnailDataUrl = this.captureThumbnail(video);
    }

    return {
      scorePercent,
      changedPixels,
      totalSampledPixels,
      triggered,
      thumbnailDataUrl,
    };
  }

  captureThumbnail(video: HTMLVideoElement, targetWidth = 320): string | undefined {
    try {
      const ratio = video.videoHeight / Math.max(1, video.videoWidth);
      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = Math.round(targetWidth * ratio);
      const ctx = canvas.getContext('2d');
      if (!ctx) return undefined;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.72);
    } catch {
      return undefined;
    }
  }
}

export function captureVideoScreenshot(video: HTMLVideoElement): Promise<{
  blob: Blob;
  thumbnailDataUrl: string;
  width: number;
  height: number;
} | null> {
  return new Promise((resolve) => {
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      resolve(null);
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      resolve(null);
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 320;
    thumbCanvas.height = Math.round(320 * (video.videoHeight / video.videoWidth));
    thumbCanvas.getContext('2d')?.drawImage(video, 0, 0, thumbCanvas.width, thumbCanvas.height);
    const thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.75);

    canvas.toBlob(
      (blob) => {
        if (!blob) {
          resolve(null);
          return;
        }
        resolve({
          blob,
          thumbnailDataUrl,
          width: canvas.width,
          height: canvas.height,
        });
      },
      'image/png',
      0.95
    );
  });
}
