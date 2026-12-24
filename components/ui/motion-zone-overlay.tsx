'use client';

import React, { useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { generateSecureId } from '@/lib/crypto/identity';
import type { MotionZone } from '@/lib/types';

/**
 * Interactive pointer-drag overlay for creating, toggling, and deleting
 * normalized (0..1) motion detection zones directly over the Host video preview.
 */
export function MotionZoneOverlay({
  zones,
  editing,
  showDiff,
  diffCanvasRef,
  onChangeZones,
}: {
  zones: MotionZone[];
  editing: boolean;
  showDiff: boolean;
  diffCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  onChangeZones: (next: MotionZone[]) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);

  const getNormalizedPoint = (e: React.PointerEvent) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!editing) return;
    if ((e.target as HTMLElement).closest('button')) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragStart(pt);
    setDragCurrent(pt);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!editing || !dragStart) return;
    const pt = getNormalizedPoint(e);
    if (pt) setDragCurrent(pt);
  };

  const handlePointerUp = () => {
    if (!editing || !dragStart || !dragCurrent) return;
    const x = Math.min(dragStart.x, dragCurrent.x);
    const y = Math.min(dragStart.y, dragCurrent.y);
    const w = Math.abs(dragCurrent.x - dragStart.x);
    const h = Math.abs(dragCurrent.y - dragStart.y);

    setDragStart(null);
    setDragCurrent(null);

    if (w >= 0.06 && h >= 0.06) {
      const nextZone: MotionZone = {
        id: generateSecureId('zone', 4),
        label: `Zone ${zones.length + 1}`,
        x: Number(x.toFixed(3)),
        y: Number(y.toFixed(3)),
        w: Number(w.toFixed(3)),
        h: Number(h.toFixed(3)),
        enabled: true,
      };
      onChangeZones([...zones, nextZone]);
    }
  };

  const draftRect =
    dragStart && dragCurrent
      ? {
          left: `${Math.min(dragStart.x, dragCurrent.x) * 100}%`,
          top: `${Math.min(dragStart.y, dragCurrent.y) * 100}%`,
          width: `${Math.abs(dragCurrent.x - dragStart.x) * 100}%`,
          height: `${Math.abs(dragCurrent.y - dragStart.y) * 100}%`,
        }
      : null;

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className={`absolute inset-0 ${
        editing ? 'cursor-crosshair touch-none' : 'pointer-events-none'
      }`}
    >
      {/* Live pixel-diff canvas overlay */}
      <canvas
        ref={diffCanvasRef}
        className={`absolute inset-0 h-full w-full pointer-events-none transition-opacity ${
          showDiff ? 'opacity-80' : 'opacity-0'
        }`}
      />

      {/* Saved zones */}
      {(editing || showDiff) &&
        zones.map((zone) => (
          <div
            key={zone.id}
            style={{
              left: `${zone.x * 100}%`,
              top: `${zone.y * 100}%`,
              width: `${zone.w * 100}%`,
              height: `${zone.h * 100}%`,
            }}
            className={`absolute border ${
              zone.enabled
                ? 'border-sky-400 bg-sky-500/10'
                : 'border-dashed border-slate-400/60 bg-slate-500/5'
            }`}
          >
            {editing && (
              <div className="pointer-events-auto flex items-center gap-1 bg-black/75 px-1.5 py-0.5 text-[10px] text-white w-fit">
                <button
                  type="button"
                  onClick={() =>
                    onChangeZones(
                      zones.map((z) => (z.id === zone.id ? { ...z, enabled: !z.enabled } : z))
                    )
                  }
                  className="hover:text-sky-300 cursor-pointer"
                >
                  {zone.label} {zone.enabled ? '(on)' : '(off)'}
                </button>
                <button
                  type="button"
                  aria-label={`Delete ${zone.label}`}
                  onClick={() => onChangeZones(zones.filter((z) => z.id !== zone.id))}
                  className="text-red-300 hover:text-red-200 cursor-pointer"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                </button>
              </div>
            )}
          </div>
        ))}

      {/* Dragging draft rectangle */}
      {draftRect && (
        <div
          style={draftRect}
          className="absolute border border-amber-400 bg-amber-400/15 pointer-events-none"
        />
      )}

      {editing && (
        <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/75 px-2 py-1 text-[11px] text-white">
          Drag on preview to add a motion detection zone
        </div>
      )}
    </div>
  );
}
