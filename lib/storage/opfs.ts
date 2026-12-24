'use client';

import { getDB } from './db';
import type { StorageBackend } from '@/lib/types';

const RECORDINGS_DIR = 'p2p_monitor_recordings';
const memoryFallback = new Map<string, Blob>();

export function isOpfsSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage !== 'undefined' &&
    typeof navigator.storage.getDirectory === 'function'
  );
}

async function getOpfsDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(RECORDINGS_DIR, { create: true });
}

function sanitizeFileName(fileRef: string): string {
  return fileRef.replace(/[^a-zA-Z0-9._-]/g, '_');
}

export async function saveRecordingBlob(
  fileRef: string,
  blob: Blob
): Promise<{ backend: StorageBackend; size: number }> {
  const safeName = sanitizeFileName(fileRef);

  if (isOpfsSupported()) {
    try {
      const dir = await getOpfsDir();
      const handle = await dir.getFileHandle(safeName, { create: true });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return { backend: 'opfs', size: blob.size };
    } catch {
      // Fall through to IndexedDB
    }
  }

  const db = getDB();
  if (db) {
    try {
      await db.recordingBlobs.put({
        id: safeName,
        blob,
        mimeType: blob.type || 'video/webm',
        size: blob.size,
        createdAt: Date.now(),
      });
      return { backend: 'indexeddb', size: blob.size };
    } catch {
      // Fall through to memory
    }
  }

  memoryFallback.set(safeName, blob);
  return { backend: 'memory', size: blob.size };
}

export async function readRecordingBlob(
  fileRef: string,
  backend: StorageBackend
): Promise<Blob | null> {
  const safeName = sanitizeFileName(fileRef);

  if (backend === 'opfs' && isOpfsSupported()) {
    try {
      const dir = await getOpfsDir();
      const handle = await dir.getFileHandle(safeName);
      return await handle.getFile();
    } catch {
      return null;
    }
  }

  if (backend === 'indexeddb') {
    const db = getDB();
    if (!db) return null;
    try {
      const rec = await db.recordingBlobs.get(safeName);
      return rec?.blob ?? null;
    } catch {
      return null;
    }
  }

  return memoryFallback.get(safeName) ?? null;
}

export async function deleteRecordingBlob(
  fileRef: string,
  backend: StorageBackend
): Promise<void> {
  const safeName = sanitizeFileName(fileRef);

  if (backend === 'opfs' && isOpfsSupported()) {
    try {
      const dir = await getOpfsDir();
      await dir.removeEntry(safeName);
    } catch {
      // Already removed or unavailable
    }
    return;
  }

  if (backend === 'indexeddb') {
    const db = getDB();
    if (db) {
      await db.recordingBlobs.delete(safeName).catch(() => {});
    }
    return;
  }

  memoryFallback.delete(safeName);
}

export async function getStorageQuota(): Promise<{
  usageBytes: number;
  quotaBytes: number;
  opfsSupported: boolean;
}> {
  const opfsSupported = isOpfsSupported();
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      return {
        usageBytes: est.usage ?? 0,
        quotaBytes: est.quota ?? 0,
        opfsSupported,
      };
    } catch {
      return { usageBytes: 0, quotaBytes: 0, opfsSupported };
    }
  }
  return { usageBytes: 0, quotaBytes: 0, opfsSupported };
}
