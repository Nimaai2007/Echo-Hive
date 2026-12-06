import type React from 'react';
import { useCallback, useState } from 'react';
import { isMotionEnabled, supportsFinePointer } from '../motionOK';

/**
 * Lightweight CSS-variable pointer-tracked radial highlight overlay that preserves
 * existing button/card padding, radius, and border geometry pixel-for-pixel.
 */
export function useSpotlight(color = 'rgba(196, 125, 65, 0.18)', radius = 220) {
  const [coords, setCoords] = useState<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (!isMotionEnabled() || !supportsFinePointer()) return;
    if (e.pointerType === 'touch') return;
    const rect = e.currentTarget.getBoundingClientRect();
    setCoords({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      active: true,
    });
  }, []);

  const handlePointerLeave = useCallback(() => {
    setCoords((prev) => (prev.active ? { ...prev, active: false } : prev));
  }, []);

  const spotlightStyle: React.CSSProperties = coords.active
    ? {
        backgroundImage: `radial-gradient(${radius}px circle at ${coords.x}px ${coords.y}px, ${color}, transparent 72%)`,
      }
    : {};

  return {
    spotlightHandlers: {
      onPointerMove: handlePointerMove,
      onPointerLeave: handlePointerLeave,
    },
    spotlightStyle,
    spotlightActive: coords.active,
  };
}
