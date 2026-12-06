import { useRef, type RefObject } from 'react';
import { EASE, gsap, useGSAP } from '../gsap';
import { getReducedMotion } from '../motionOK';

export interface SlidingIndicatorOptions {
  mode?: 'vertical' | 'horizontal' | 'underline';
  indicatorSelector?: string;
  activeSelector?: string;
  duration?: number;
}

/**
 * Animates a single sliding background pill or underline between active controls
 * inside containerRef, using ResizeObserver to resync without tweening when
 * surrounding layout shifts (e.g., expanding chat sub-tabs in the sidebar).
 */
export function useSlidingIndicator(
  containerRef: RefObject<HTMLElement | null>,
  activeKey: unknown,
  options: SlidingIndicatorOptions = {},
): void {
  const {
    mode = 'horizontal',
    indicatorSelector = '[data-nav-indicator]',
    activeSelector = '[data-slide-active="true"]',
    duration = 0.45,
  } = options;

  const hadIndicatorRef = useRef(false);

  useGSAP(
    () => {
      const container = containerRef.current;
      if (!container) {
        hadIndicatorRef.current = false;
        return;
      }

      const indicator = container.querySelector<HTMLElement>(indicatorSelector);
      const activeEl = container.querySelector<HTMLElement>(activeSelector);
      if (!indicator) {
        hadIndicatorRef.current = false;
        return;
      }

      const applyPosition = (immediate: boolean) => {
        const target = container.querySelector<HTMLElement>(activeSelector);
        if (!target) {
          gsap.set(indicator, { opacity: 0 });
          return;
        }

        const reduced = getReducedMotion();
        const useImmediate = immediate || reduced;

        const props: gsap.TweenVars =
          mode === 'vertical'
            ? {
                y: target.offsetTop,
                height: target.offsetHeight,
                opacity: 1,
              }
            : mode === 'underline'
              ? {
                  x: target.offsetLeft,
                  width: target.offsetWidth,
                  opacity: 1,
                }
              : {
                  x: target.offsetLeft,
                  y: target.offsetTop,
                  width: target.offsetWidth,
                  height: target.offsetHeight,
                  opacity: 1,
                };

        if (useImmediate) {
          gsap.set(indicator, props);
        } else {
          gsap.to(indicator, {
            ...props,
            duration,
            ease: EASE.out,
            overwrite: 'auto',
          });
        }
      };

      const isFirstPlacement = !hadIndicatorRef.current;
      applyPosition(isFirstPlacement || !activeEl);
      hadIndicatorRef.current = true;

      let ro: ResizeObserver | undefined;
      if (typeof ResizeObserver !== 'undefined') {
        let initialCheck = true;
        ro = new ResizeObserver(() => {
          if (initialCheck) {
            initialCheck = false;
            return;
          }
          applyPosition(true);
        });
        ro.observe(container);
        if (activeEl) ro.observe(activeEl);
      }

      return () => {
        ro?.disconnect();
      };
    },
    { scope: containerRef, dependencies: [activeKey, mode] },
  );
}
