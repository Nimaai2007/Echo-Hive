import { useEffect, useState } from 'react';
import { gsap } from './gsap';

export function getReducedMotion(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('motion') === 'off') return true;
    if (window.localStorage.getItem('ehMotion') === 'off') return true;
  } catch {
    // Ignore storage/location errors
  }
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

export function isMotionEnabled(): boolean {
  return !getReducedMotion();
}

export function supportsFinePointer(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(hover: hover) and (pointer: fine)').matches ?? false;
}

export function isDesktopViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(min-width: 1024px)').matches ?? window.innerWidth >= 1024;
}

export function hasWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

export function useMotionEnabled(): boolean {
  const [enabled, setEnabled] = useState<boolean>(() => isMotionEnabled());

  useEffect(() => {
    const update = () => setEnabled(isMotionEnabled());
    update();
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    mq?.addEventListener('change', update);
    window.addEventListener('storage', update);
    return () => {
      mq?.removeEventListener('change', update);
      window.removeEventListener('storage', update);
    };
  }, []);

  return enabled;
}

/**
 * Runs a GSAP animation setup inside gsap.matchMedia(), skipping all tweens
 * if OS prefers-reduced-motion, ?motion=off, or localStorage.ehMotion==='off'.
 */
export function withMotionMedia(setup: () => void | (() => void)): () => void {
  if (typeof window === 'undefined') return () => {};
  const mm = gsap.matchMedia();
  let innerCleanup: void | (() => void);

  mm.add(
    {
      reduce: '(prefers-reduced-motion: reduce)',
      ok: '(prefers-reduced-motion: no-preference)',
    },
    (context) => {
      const reduced = Boolean(context.conditions?.reduce) || getReducedMotion();
      if (reduced) return;
      innerCleanup = setup();
      return () => {
        if (typeof innerCleanup === 'function') innerCleanup();
      };
    },
  );

  return () => {
    mm.revert();
  };
}
