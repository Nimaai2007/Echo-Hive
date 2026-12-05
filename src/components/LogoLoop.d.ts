import type { CSSProperties, Key, ReactNode } from 'react';

export interface LogoNodeItem {
  node: ReactNode;
  title?: string;
  href?: string;
  hoverColor?: string;
  ariaLabel?: string;
}

export interface LogoImageItem {
  src: string;
  alt?: string;
  srcSet?: string;
  sizes?: string;
  width?: number;
  height?: number;
  title?: string;
  href?: string;
  hoverColor?: string;
}

export type LogoItem = LogoNodeItem | LogoImageItem;

export interface LogoLoopProps<T extends LogoItem = LogoItem> {
  logos: T[];
  speed?: number;
  direction?: 'left' | 'right' | 'up' | 'down';
  width?: number | string;
  logoHeight?: number;
  gap?: number;
  hoverSpeed?: number;
  pauseOnHover?: boolean;
  fadeOut?: boolean;
  fadeOutWidth?: number;
  scaleOnHover?: boolean;
  layout?: 'line' | 'wave' | 'arc' | 'orbit';
  bend?: number;
  focus?: number;
  magnify?: number;
  tiltX?: number;
  tiltY?: number;
  step?: boolean;
  muted?: number;
  labels?: 'none' | 'inline' | 'below' | 'hover';
  draggable?: boolean;
  scrollBoost?: number;
  intro?: boolean;
  renderItem?: (item: T, key: Key) => ReactNode;
  ariaLabel?: string;
  className?: string;
  style?: CSSProperties;
}

export interface LogoLoopComponent {
  <T extends LogoItem = LogoItem>(props: LogoLoopProps<T>): ReactNode;
  displayName?: string;
}

export declare const LogoLoop: LogoLoopComponent;

export default LogoLoop;
