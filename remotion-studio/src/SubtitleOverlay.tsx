import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { theme } from './theme';

export interface SubtitleWord {
  word: string;
  start: number;
  end: number;
}

export interface SubtitleCue {
  speaker?: string;
  text: string;
  start: number;
  end: number;
  words?: SubtitleWord[];
}

export const SubtitleOverlay: React.FC<{ cues: SubtitleCue[] }> = ({ cues }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const nowSec = frame / fps;

  const active = cues.find((c) => nowSec >= c.start && nowSec <= c.end + 0.14);
  if (!active) return null;

  const cueStartFrame = Math.round(active.start * fps);
  const cueEndFrame = Math.round((active.end + 0.12) * fps);
  const localFrame = Math.max(0, frame - cueStartFrame);

  const enterP = spring({
    frame: localFrame,
    fps,
    config: theme.spring.snappy,
  });

  const exitP = interpolate(frame, [Math.max(cueStartFrame + 4, cueEndFrame - 6), cueEndFrame], [1, 0], {
    easing: theme.ease.in,
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const opacity = enterP * exitP;
  const translateY = interpolate(enterP, [0, 1], [16, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const words = active.words && active.words.length > 0
    ? active.words
    : active.text.split(/\s+/).map((w) => ({ word: w, start: active.start, end: active.end }));

  return (
    <AbsoluteFill
      style={{
        pointerEvents: 'none',
        justifyContent: 'flex-end',
        alignItems: 'center',
        paddingBottom: 68,
        paddingInline: 140,
      }}
    >
      <div
        style={{
          opacity,
          transform: `translateY(${translateY}px) scale(${interpolate(enterP, [0, 1], [0.95, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          })})`,
          background: theme.colors.pillBg,
          border: `1px solid ${theme.colors.pillBorder}`,
          borderRadius: 24,
          padding: '16px 34px',
          boxShadow: '0 18px 42px rgba(0, 0, 0, 0.45)',
          backdropFilter: 'blur(8px)',
          maxWidth: 1420,
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 6,
        }}
      >
        {active.speaker ? (
          <span
            style={{
              fontFamily: theme.fonts.body,
              fontSize: 20,
              fontWeight: 700,
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
              color: theme.colors.accent,
            }}
          >
            {active.speaker}
          </span>
        ) : null}

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'center',
            columnGap: 12,
            rowGap: 6,
            fontFamily: theme.fonts.display,
            fontSize: 40,
            fontWeight: 600,
            lineHeight: 1.24,
            color: theme.colors.text,
          }}
        >
          {words.map((w, i) => {
            const isActive = nowSec >= w.start - 0.04 && nowSec <= w.end + 0.08;
            const isSpoken = nowSec > w.end + 0.08;
            return (
              <span
                key={`${w.word}-${i}`}
                style={{
                  color: isActive
                    ? theme.colors.primary
                    : isSpoken
                    ? theme.colors.text
                    : theme.colors.textDim,
                  textShadow: isActive ? `0 0 22px ${theme.colors.glow}` : undefined,
                  transform: isActive ? 'scale(1.06)' : 'scale(1)',
                }}
              >
                {w.word}
              </span>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const ChapterBadgeOverlay: React.FC<{ actLabel: string; sceneTitle: string }> = ({
  actLabel,
  sceneTitle,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const showUntil = Math.round(fps * 3.0);
  if (frame > showUntil) return null;

  const enterP = spring({ frame: Math.max(0, frame - 6), fps, config: theme.spring.smooth });
  const exitP = interpolate(frame, [showUntil - 10, showUntil], [1, 0], {
    easing: theme.ease.in,
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill
      style={{
        pointerEvents: 'none',
        justifyContent: 'flex-start',
        alignItems: 'flex-start',
        paddingTop: 46,
        paddingLeft: 56,
      }}
    >
      <div
        style={{
          opacity: enterP * exitP,
          transform: `translateY(${interpolate(enterP, [0, 1], [-18, 0], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          })}px)`,
          background: theme.colors.pillBg,
          border: `1px solid ${theme.colors.pillBorder}`,
          borderRadius: 999,
          padding: '10px 24px',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <span
          style={{
            width: 10,
            height: 10,
            borderRadius: '50%',
            background: theme.colors.primary,
          }}
        />
        <span
          style={{
            fontFamily: theme.fonts.body,
            fontSize: 22,
            fontWeight: 700,
            color: theme.colors.text,
          }}
        >
          {actLabel}
        </span>
        <span
          style={{
            fontFamily: theme.fonts.body,
            fontSize: 21,
            fontWeight: 400,
            color: theme.colors.textDim,
          }}
        >
          • {sceneTitle}
        </span>
      </div>
    </AbsoluteFill>
  );
};
