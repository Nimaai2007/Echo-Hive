import type { RefObject } from 'react';
import { EASE, gsap, useGSAP } from '../gsap';
import { getReducedMotion } from '../motionOK';

/**
 * Draws a clean horizontal strike-through gradient line using background-size
 * instead of CSS text-decoration: line-through, and softens text opacity.
 */
export function useStrike(
  targetRef: RefObject<HTMLElement | null>,
  active: boolean,
  delay = 0.3,
): void {
  useGSAP(
    () => {
      const el = targetRef.current;
      if (!el) return;

      if (!active) {
        gsap.set(el, { clearProps: 'backgroundImage,backgroundRepeat,backgroundPosition,backgroundSize,opacity' });
        return;
      }

      gsap.set(el, {
        backgroundImage: 'linear-gradient(currentColor, currentColor)',
        backgroundRepeat: 'no-repeat',
        backgroundPosition: '0 55%',
        backgroundSize: getReducedMotion() ? '100% 1.5px' : '0% 1.5px',
        opacity: getReducedMotion() ? 0.55 : 1,
      });

      if (getReducedMotion()) return;

      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.to(el, {
          backgroundSize: '100% 1.5px',
          opacity: 0.55,
          duration: 0.6,
          delay,
          ease: EASE.out,
          scrollTrigger: {
            trigger: el,
            start: 'top 92%',
            once: true,
          },
        });
      });

      return () => mm.revert();
    },
    { scope: targetRef, dependencies: [active, delay] },
  );
}
