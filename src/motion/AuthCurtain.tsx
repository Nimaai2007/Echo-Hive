import React, { useEffect, useRef } from 'react';
import { EASE, gsap, useGSAP } from './gsap';
import { getReducedMotion } from './motionOK';

interface AuthCurtainProps {
  active: boolean;
  onComplete: () => void;
}

/**
 * Full-screen institutional depth curtain displayed immediately on successful login
 * so LoginView never flashes out abruptly; reveals the workspace via clip-path wipe.
 */
export function AuthCurtain({ active, onComplete }: AuthCurtainProps) {
  const curtainRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (active && getReducedMotion()) {
      onComplete();
    }
  }, [active, onComplete]);

  useGSAP(
    () => {
      if (!active || getReducedMotion()) return;
      const el = curtainRef.current;
      if (!el) return;

      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const mark = el.querySelector('.eh-curtain-mark');
        const rings = el.querySelectorAll('.eh-curtain-ring');

        gsap.set(el, { clipPath: 'inset(0 0 0% 0)' });

        const tl = gsap.timeline({
          onComplete: () => onComplete(),
        });

        if (mark) {
          tl.fromTo(
            mark,
            { scale: 0.9, opacity: 0.85 },
            { scale: 1, opacity: 1, duration: 0.35, ease: EASE.out },
          );
        }
        if (rings.length > 0) {
          tl.fromTo(
            rings,
            { scale: 0.6, opacity: 0.5 },
            { scale: 2.2, opacity: 0, duration: 0.55, stagger: 0.12, ease: EASE.out },
            0.06,
          );
        }
        tl.to(
          el,
          {
            clipPath: 'inset(0 0 100% 0)',
            duration: 0.7,
            ease: EASE.out,
          },
          0.38,
        );
      });

      return () => mm.revert();
    },
    { scope: curtainRef, dependencies: [active] },
  );

  if (!active || getReducedMotion()) return null;

  return (
    <div
      ref={curtainRef}
      aria-hidden="true"
      className="fixed inset-0 z-[60] bg-[#0C3320] flex items-center justify-center pointer-events-auto"
    >
      <div className="relative flex items-center justify-center">
        <span className="eh-curtain-ring pointer-events-none absolute w-16 h-16 rounded-2xl border border-[#8CC1A1]" />
        <span className="eh-curtain-ring pointer-events-none absolute w-16 h-16 rounded-2xl border border-[#8CC1A1]" />
        <div className="eh-curtain-mark relative z-10 w-12 h-12 rounded-xl bg-[#FFF9EE] text-[#0C3320] font-display font-bold text-base tracking-tight flex items-center justify-center shadow-lg">
          EH
        </div>
      </div>
    </div>
  );
}
