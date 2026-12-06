import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { CustomEase } from 'gsap/CustomEase';
import { DrawSVGPlugin } from 'gsap/DrawSVGPlugin';
import { Flip } from 'gsap/Flip';
import { MotionPathPlugin } from 'gsap/MotionPathPlugin';
import { ScrollToPlugin } from 'gsap/ScrollToPlugin';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';

let registered = false;

if (!registered) {
  gsap.registerPlugin(
    ScrollTrigger,
    Flip,
    SplitText,
    DrawSVGPlugin,
    MotionPathPlugin,
    ScrollToPlugin,
    CustomEase,
    useGSAP,
  );
  if (typeof window !== 'undefined') {
    CustomEase.create('ehOut', '0.22,1,0.36,1');
  }
  registered = true;
}

export const EASE = {
  out: typeof window !== 'undefined' ? 'ehOut' : 'power3.out',
  inOut: 'power3.inOut',
  pop: 'back.out(1.6)',
} as const;

export const DUR = {
  xs: 0.18,
  sm: 0.3,
  md: 0.5,
  lg: 0.8,
} as const;

export const STAGGER = {
  list: 0.05,
  grid: 0.06,
  words: (wordCount: number) => Math.min(0.03, 0.9 / Math.max(1, wordCount)),
} as const;

export const DIST = {
  y: 14,
  x: 12,
  scale: 0.96,
} as const;

export {
  gsap,
  useGSAP,
  ScrollTrigger,
  Flip,
  SplitText,
  DrawSVGPlugin,
  MotionPathPlugin,
  ScrollToPlugin,
  CustomEase,
};
