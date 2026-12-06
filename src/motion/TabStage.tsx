import React, { useRef } from 'react';
import { EASE, SplitText, gsap, useGSAP } from './gsap';
import { getReducedMotion } from './motionOK';

interface TabStageProps {
  tabKey: string;
  children: React.ReactNode;
}

/**
 * Animates top-level sections/cards ([data-anim]) and the view <h1> headline
 * cleanly from depth whenever activeTab changes, then clears all inline transforms
 * so fixed modals/full-screen overlays position accurately.
 */
export function TabStage({ tabKey, children }: TabStageProps) {
  const stageRef = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const container = stageRef.current;
      if (!container || getReducedMotion()) return;

      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const targets = container.querySelectorAll<HTMLElement>('[data-anim]');
        if (targets.length > 0) {
          gsap.from(targets, {
            opacity: 0,
            y: 16,
            duration: 0.55,
            stagger: 0.07,
            ease: EASE.out,
            clearProps: 'opacity,transform',
          });
        }

        const heading = container.querySelector<HTMLElement>('h1');
        let split: SplitText | null = null;
        if (heading && !heading.closest('[data-no-tab-split="true"]') && heading.textContent?.trim()) {
          split = new SplitText(heading, {
            type: 'words,lines',
            mask: 'lines',
          });
          if (split.words.length > 0) {
            gsap.from(split.words, {
              yPercent: 110,
              duration: 0.5,
              stagger: 0.04,
              ease: EASE.out,
              clearProps: 'transform',
              onComplete: () => {
                split?.revert();
              },
            });
          } else {
            split.revert();
          }
        }

        return () => {
          split?.revert();
        };
      });

      return () => mm.revert();
    },
    { scope: stageRef, dependencies: [tabKey], revertOnUpdate: true },
  );

  return (
    <div ref={stageRef} className="w-full">
      {children}
    </div>
  );
}
