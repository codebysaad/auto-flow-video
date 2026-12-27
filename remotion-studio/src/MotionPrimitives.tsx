import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { theme } from './theme';

export const BgMesh: React.FC = () => {
  const frame = useCurrentFrame();
  const d1 = Math.sin(frame / 55) * 48;
  const d2 = Math.cos(frame / 70) * 38;
  return (
    <AbsoluteFill style={{ background: theme.colors.bg }}>
      <div
        style={{
          position: 'absolute',
          width: 1200,
          height: 1200,
          borderRadius: '50%',
          top: -460,
          left: -280 + d1,
          filter: 'blur(70px)',
          background: `radial-gradient(circle, ${theme.colors.primary}33, transparent 62%)`,
        }}
      />
      <div
        style={{
          position: 'absolute',
          width: 960,
          height: 960,
          borderRadius: '50%',
          bottom: -420,
          right: -240 - d2,
          filter: 'blur(80px)',
          background: `radial-gradient(circle, ${theme.colors.accent}24, transparent 65%)`,
        }}
      />
    </AbsoluteFill>
  );
};

export const Grade: React.FC<{ intensity?: number }> = ({ intensity = 0.08 }) => (
  <AbsoluteFill style={{ pointerEvents: 'none' }}>
    <AbsoluteFill
      style={{
        backgroundColor: theme.colors.primary,
        mixBlendMode: 'soft-light',
        opacity: intensity,
      }}
    />
    <AbsoluteFill
      style={{
        background:
          'linear-gradient(180deg, rgba(0,0,0,0.08) 0%, transparent 22%, transparent 74%, rgba(0,0,0,0.22) 100%)',
      }}
    />
  </AbsoluteFill>
);

export const Grain: React.FC<{ opacity?: number }> = ({ opacity = 0.035 }) => {
  const frame = useCurrentFrame();
  const noise = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='220'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2'/%3E%3C/filter%3E%3Crect width='220' height='220' filter='url(%23n)' opacity='0.45'/%3E%3C/svg%3E")`;
  return (
    <AbsoluteFill
      style={{
        pointerEvents: 'none',
        backgroundImage: noise,
        backgroundSize: '220px',
        backgroundPosition: `${(frame * 7) % 220}px ${(frame * 13) % 220}px`,
        opacity,
        mixBlendMode: 'overlay',
      }}
    />
  );
};

export const Vignette: React.FC = () => (
  <AbsoluteFill
    style={{
      pointerEvents: 'none',
      background: 'radial-gradient(ellipse at center, transparent 60%, rgba(12, 8, 5, 0.28) 100%)',
    }}
  />
);

export const Entrance: React.FC<{
  delay?: number;
  distance?: number;
  children: React.ReactNode;
}> = ({ delay = 0, distance = 36, children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({
    frame: Math.max(0, frame - delay),
    fps,
    config: theme.spring.smooth,
  });
  return (
    <div
      style={{
        opacity: p,
        transform: `translateY(${interpolate(p, [0, 1], [distance, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        })}px) scale(${interpolate(p, [0, 1], [0.94, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        })})`,
      }}
    >
      {children}
    </div>
  );
};

export const WordReveal: React.FC<{
  text: string;
  delay?: number;
  perWord?: number;
  highlightWord?: string;
  style?: React.CSSProperties;
}> = ({ text, delay = 0, perWord = 3, highlightWord, style }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'center',
        columnGap: 18,
        rowGap: 8,
        ...style,
      }}
    >
      {text.split(' ').map((word, i) => {
        const p = spring({
          frame: Math.max(0, frame - delay - i * perWord),
          fps,
          config: theme.spring.snappy,
        });
        const isHero =
          highlightWord &&
          word.toLowerCase().replace(/[^\w]/g, '') === highlightWord.toLowerCase();
        return (
          <span
            key={`${word}-${i}`}
            style={{
              display: 'inline-block',
              opacity: p,
              color: isHero ? theme.colors.primary : undefined,
              textShadow: isHero ? `0 0 42px ${theme.colors.glow}` : undefined,
              transform: `translateY(${interpolate(p, [0, 1], [28, 0], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              })}px) scale(${interpolate(p, [0, 1], [0.92, 1], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              })})`,
            }}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
};

export const SparkStar: React.FC<{ size?: number; delay?: number }> = ({
  size = 96,
  delay = 2,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({
    frame: Math.max(0, frame - delay),
    fps,
    config: theme.spring.bouncy,
  });
  const rot = interpolate(p, [0, 1], [-100, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const breathe = 1 + Math.sin(frame / 20) * 0.03;

  return (
    <div
      style={{
        width: size,
        height: size,
        display: 'grid',
        placeItems: 'center',
        opacity: p,
        transform: `scale(${p * breathe}) rotate(${rot}deg)`,
        filter: `drop-shadow(0 0 ${Math.round(size * 0.25)}px ${theme.colors.glow})`,
      }}
    >
      <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
        <path
          d="M50 6 L61 35 L92 38 L68 58 L75 89 L50 72 L25 89 L32 58 L8 38 L39 35 Z"
          fill={theme.colors.primary}
          stroke={theme.colors.text}
          strokeWidth="3"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
};
