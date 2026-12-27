import { Easing } from 'remotion';
import { loadFont as loadFredoka } from '@remotion/google-fonts/Fredoka';
import { loadFont as loadJakarta } from '@remotion/google-fonts/PlusJakartaSans';

const fredoka = loadFredoka('normal', {
  weights: ['600', '700'],
  subsets: ['latin'],
});

const jakarta = loadJakarta('normal', {
  weights: ['400', '600', '700'],
  subsets: ['latin'],
});

export const theme = {
  colors: {
    bg: '#16110D',
    bgAlt: '#241B14',
    primary: '#F59E0B', // Warm Golden Amber — single hero color per frame
    accent: '#38BDF8', // Soft Sky Blue accent
    text: '#FFFBEB',
    textDim: '#D6C7B2',
    pillBg: 'rgba(20, 15, 11, 0.82)',
    pillBorder: 'rgba(255, 251, 235, 0.14)',
    glow: 'rgba(245, 158, 11, 0.42)',
  },
  fonts: {
    display: fredoka.fontFamily,
    body: jakarta.fontFamily,
  },
  ease: {
    out: Easing.bezier(0.16, 1, 0.3, 1),
    inOut: Easing.bezier(0.83, 0, 0.17, 1),
    in: Easing.bezier(0.7, 0, 0.84, 0),
  },
  spring: {
    snappy: { damping: 14, stiffness: 165, mass: 0.6 },
    smooth: { damping: 20, stiffness: 90, mass: 1 },
    bouncy: { damping: 11, stiffness: 170, mass: 0.7 },
  },
} as const;
