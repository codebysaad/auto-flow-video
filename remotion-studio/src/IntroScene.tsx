import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BgMesh, Entrance, Grain, Grade, SparkStar, Vignette, WordReveal } from './MotionPrimitives';
import { theme } from './theme';

export interface IntroProps {
  title: string;
  subtitle: string;
  badge?: string;
}

export const IntroScene: React.FC<IntroProps> = ({
  title,
  subtitle,
  badge = 'CERITA ANAK PENUH HIKMAH',
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  // Fast exit at the end of intro (~10 frames)
  const exitP = interpolate(frame, [durationInFrames - 12, durationInFrames - 2], [0, 1], {
    easing: theme.ease.in,
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const exitOpacity = interpolate(exitP, [0, 1], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const exitY = interpolate(exitP, [0, 1], [0, -34], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const badgeP = spring({ frame: Math.max(0, frame - 8), fps, config: theme.spring.snappy });

  return (
    <AbsoluteFill>
      <BgMesh />
      <AbsoluteFill
        style={{
          justifyContent: 'center',
          alignItems: 'center',
          paddingInline: 140,
          opacity: exitOpacity,
          transform: `translateY(${exitY}px)`,
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
            gap: 24,
          }}
        >
          <SparkStar size={108} delay={2} />

          <div
            style={{
              opacity: badgeP,
              transform: `translateY(${interpolate(badgeP, [0, 1], [20, 0], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              })}px)`,
              fontFamily: theme.fonts.body,
              fontSize: 24,
              fontWeight: 700,
              letterSpacing: '0.16em',
              color: theme.colors.accent,
              padding: '10px 26px',
              borderRadius: 999,
              border: `1px solid ${theme.colors.pillBorder}`,
              background: 'rgba(56, 189, 248, 0.1)',
            }}
          >
            {badge}
          </div>

          <WordReveal
            text={title}
            delay={14}
            perWord={4}
            highlightWord="Pahlawan"
            style={{
              fontFamily: theme.fonts.display,
              fontSize: 96,
              fontWeight: 700,
              lineHeight: 1.06,
              letterSpacing: '-0.02em',
              color: theme.colors.text,
              maxWidth: 1420,
            }}
          />

          <Entrance delay={34} distance={24}>
            <p
              style={{
                margin: 0,
                fontFamily: theme.fonts.body,
                fontSize: 34,
                fontWeight: 400,
                color: theme.colors.textDim,
                maxWidth: 1080,
              }}
            >
              {subtitle}
            </p>
          </Entrance>
        </div>
      </AbsoluteFill>
      <Grade intensity={0.12} />
      <Grain opacity={0.04} />
      <Vignette />
    </AbsoluteFill>
  );
};
