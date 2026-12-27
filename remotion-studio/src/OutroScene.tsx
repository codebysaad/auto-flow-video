import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { BgMesh, Entrance, Grain, Grade, SparkStar, Vignette, WordReveal } from './MotionPrimitives';
import { theme } from './theme';

export interface OutroProps {
  title?: string;
  lessons?: string[];
  closingNote?: string;
}

export const OutroScene: React.FC<OutroProps> = ({
  title = 'Terima Kasih, Ayah & Ibu',
  lessons = [
    '1. Selalu bicara lembut dan sopan',
    '2. Bantu pekerjaan kecil dengan gembira',
    '3. Selalu doakan Ayah & Ibu setiap hari',
  ],
  closingNote = 'Jangan lupa peluk Ayah & Ibu hari ini ya!',
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const exitP = interpolate(frame, [durationInFrames - 14, durationInFrames - 2], [0, 1], {
    easing: theme.ease.in,
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const exitOpacity = interpolate(exitP, [0, 1], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill>
      <BgMesh />
      <AbsoluteFill
        style={{
          justifyContent: 'center',
          alignItems: 'center',
          paddingInline: 140,
          opacity: exitOpacity,
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
            gap: 28,
            maxWidth: 1380,
          }}
        >
          <SparkStar size={84} delay={2} />

          <Entrance delay={6} distance={22}>
            <div
              style={{
                fontFamily: theme.fonts.body,
                fontSize: 26,
                fontWeight: 700,
                letterSpacing: '0.18em',
                color: theme.colors.accent,
              }}
            >
              TAMAT • PESAN KEBAIKAN HARI INI
            </div>
          </Entrance>

          <WordReveal
            text={title}
            delay={12}
            perWord={4}
            highlightWord="Ayah"
            style={{
              fontFamily: theme.fonts.display,
              fontSize: 82,
              fontWeight: 700,
              lineHeight: 1.08,
              color: theme.colors.text,
            }}
          />

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 16,
              marginTop: 8,
              width: '100%',
              maxWidth: 920,
            }}
          >
            {lessons.map((line, i) => {
              const p = spring({
                frame: Math.max(0, frame - 28 - i * 8),
                fps,
                config: theme.spring.smooth,
              });
              return (
                <div
                  key={i}
                  style={{
                    opacity: p,
                    transform: `translateY(${interpolate(p, [0, 1], [24, 0], {
                      extrapolateLeft: 'clamp',
                      extrapolateRight: 'clamp',
                    })}px) scale(${interpolate(p, [0, 1], [0.95, 1], {
                      extrapolateLeft: 'clamp',
                      extrapolateRight: 'clamp',
                    })})`,
                    fontFamily: theme.fonts.body,
                    fontSize: 32,
                    fontWeight: 600,
                    color: theme.colors.text,
                    background: theme.colors.pillBg,
                    border: `1px solid ${theme.colors.pillBorder}`,
                    borderRadius: 20,
                    padding: '18px 34px',
                  }}
                >
                  {line}
                </div>
              );
            })}
          </div>

          <Entrance delay={58} distance={18}>
            <div
              style={{
                marginTop: 10,
                fontFamily: theme.fonts.display,
                fontSize: 32,
                fontWeight: 600,
                color: theme.colors.accent,
              }}
            >
              {closingNote}
            </div>
          </Entrance>
        </div>
      </AbsoluteFill>
      <Grade intensity={0.12} />
      <Grain opacity={0.04} />
      <Vignette />
    </AbsoluteFill>
  );
};
