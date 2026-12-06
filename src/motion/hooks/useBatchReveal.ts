import type { RefObject } from 'react';
import { DUR, EASE, STAGGER, ScrollTrigger, gsap, useGSAP } from '../gsap';
import { getReducedMotion } from '../motionOK';

/**
 * Batch-reveals rows or cards as they scroll into the viewport using ScrollTrigger.batch().
 */
export function useBatchReveal(
  containerRef: RefObject<HTMLElement | null>,
  selector = '[data-batch-row]',
  deps: unknown[] = [],
): void {
  useGSAP(
    () => {
      const container = containerRef.current;
      if (!container || getReducedMotion()) return;

      const items = Array.from(container.querySelectorAll<HTMLElement>(selector));
      if (items.length === 0) return;

      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.set(items, { opacity: 0, y: 14 });
        const triggers = ScrollTrigger.batch(items, {
          start: 'top 90%',
          once: true,
          onEnter: (batch) => {
            gsap.to(batch, {
              opacity: 1,
              y: 0,
              duration: DUR.md,
              stagger: STAGGER.list,
              ease: EASE.out,
              clearProps: 'opacity,transform',
            });
          },
        });

        ScrollTrigger.refresh();
        return () => {
          triggers.forEach((t) => t.kill());
        };
      });

      return () => mm.revert();
    },
    { scope: containerRef, dependencies: deps, revertOnUpdate: true },
  );
}
