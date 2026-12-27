import React from 'react';
import {
  AbsoluteFill,
  Audio,
  OffthreadVideo,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { TransitionSeries, linearTiming } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { IntroScene } from './IntroScene';
import { OutroScene } from './OutroScene';
import { Grain, Grade, Vignette } from './MotionPrimitives';
import { ChapterBadgeOverlay, SubtitleCue, SubtitleOverlay } from './SubtitleOverlay';
import { theme } from './theme';

export interface ClipItem {
  id: string;
  title: string;
  act: string;
  clipPublicPath: string; // e.g. "clips/01_kapten_bima_beraksi.mp4"
  durationInFrames: number;
  isFirstInAct: boolean;
  isLastClip: boolean;
  cues: SubtitleCue[];
}

export interface FilmManifestProps {
  projectTitle: string;
  projectSubtitle: string;
  fps: number;
  introFrames: number;
  outroFrames: number;
  transitionFrames: number;
  enableIntro: boolean;
  enableOutro: boolean;
  enableSubtitles: boolean;
  enableChapterBadges: boolean;
  enableSfx: boolean;
  clips: ClipItem[];
  lessons?: string[];
  closingNote?: string;
}

const EndTitleOverlayOnLastClip: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const showAt = Math.max(20, durationInFrames - Math.round(fps * 4.5));
  if (frame < showAt) return null;

  const p = spring({
    frame: Math.max(0, frame - showAt),
    fps,
    config: theme.spring.smooth,
  });

  return (
    <AbsoluteFill
      style={{
        pointerEvents: 'none',
        justifyContent: 'flex-start',
        alignItems: 'center',
        paddingTop: 72,
      }}
    >
      <div
        style={{
          opacity: p,
          transform: `translateY(${interpolate(p, [0, 1], [-24, 0], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          })}px) scale(${interpolate(p, [0, 1], [0.94, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          })})`,
          fontFamily: theme.fonts.display,
          fontSize: 64,
          fontWeight: 700,
          color: theme.colors.text,
          textShadow: '0 6px 26px rgba(0,0,0,0.65)',
          letterSpacing: '0.02em',
        }}
      >
        TAMAT — Terima Kasih Ayah &amp; Ibu
      </div>
    </AbsoluteFill>
  );
};

const ClipScene: React.FC<{
  clip: ClipItem;
  enableSubtitles: boolean;
  enableChapterBadges: boolean;
}> = ({ clip, enableSubtitles, enableChapterBadges }) => {
  return (
    <AbsoluteFill style={{ backgroundColor: theme.colors.bg }}>
      <OffthreadVideo
        src={staticFile(clip.clipPublicPath)}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
        }}
      />
      {enableChapterBadges && clip.isFirstInAct ? (
        <ChapterBadgeOverlay actLabel={clip.act} sceneTitle={clip.title} />
      ) : null}
      {clip.isLastClip ? <EndTitleOverlayOnLastClip /> : null}
      {enableSubtitles && clip.cues.length > 0 ? <SubtitleOverlay cues={clip.cues} /> : null}
      <Grade intensity={0.07} />
      <Grain opacity={0.028} />
      <Vignette />
    </AbsoluteFill>
  );
};

export const FilmComposition: React.FC<FilmManifestProps> = (props) => {
  const {
    projectTitle,
    projectSubtitle,
    introFrames,
    outroFrames,
    transitionFrames,
    enableIntro,
    enableOutro,
    enableSubtitles,
    enableChapterBadges,
    enableSfx,
    clips,
    lessons,
    closingNote,
  } = props;

  // Build SFX cue frames at Intro start, each Act transition, and Outro start
  const sfxOffsets: Array<{ frame: number; src: string; volume: number }> = [];
  let cursor = 0;

  if (enableIntro) {
    sfxOffsets.push({ frame: 2, src: 'sfx/pop.wav', volume: 0.45 });
    cursor += introFrames - transitionFrames;
  }

  clips.forEach((c, idx) => {
    const useTransition = idx > 0 && c.isFirstInAct;
    if (useTransition && enableSfx) {
      sfxOffsets.push({ frame: Math.max(0, cursor - 3), src: 'sfx/whoosh.wav', volume: 0.42 });
    }
    cursor += c.durationInFrames - (c.isFirstInAct && idx > 0 ? transitionFrames : 0);
  });

  if (enableOutro && enableSfx) {
    sfxOffsets.push({ frame: Math.max(0, cursor - transitionFrames), src: 'sfx/pop.wav', volume: 0.42 });
  }

  const seriesChildren: React.ReactNode[] = [];

  if (enableIntro) {
    seriesChildren.push(
      <TransitionSeries.Sequence key="intro" durationInFrames={introFrames}>
        <IntroScene title={projectTitle} subtitle={projectSubtitle} />
      </TransitionSeries.Sequence>
    );
  }

  clips.forEach((clip, idx) => {
    const needsTransition =
      (idx === 0 && enableIntro) || (idx > 0 && clip.isFirstInAct);
    if (needsTransition) {
      seriesChildren.push(
        <TransitionSeries.Transition
          key={`tr-${clip.id}`}
          presentation={fade()}
          timing={linearTiming({ durationInFrames: transitionFrames })}
        />
      );
    }
    seriesChildren.push(
      <TransitionSeries.Sequence key={clip.id} durationInFrames={clip.durationInFrames}>
        <ClipScene
          clip={clip}
          enableSubtitles={enableSubtitles}
          enableChapterBadges={enableChapterBadges}
        />
      </TransitionSeries.Sequence>
    );
  });

  if (enableOutro) {
    if (seriesChildren.length > 0) {
      seriesChildren.push(
        <TransitionSeries.Transition
          key="tr-outro"
          presentation={fade()}
          timing={linearTiming({ durationInFrames: transitionFrames })}
        />
      );
    }
    seriesChildren.push(
      <TransitionSeries.Sequence key="outro" durationInFrames={outroFrames}>
        <OutroScene lessons={lessons} closingNote={closingNote} />
      </TransitionSeries.Sequence>
    );
  }

  return (
    <AbsoluteFill style={{ backgroundColor: theme.colors.bg }}>
      <TransitionSeries>{seriesChildren}</TransitionSeries>

      {enableSfx
        ? sfxOffsets.map((s, i) => (
            <Sequence key={i} from={s.frame}>
              <Audio src={staticFile(s.src)} volume={s.volume} />
            </Sequence>
          ))
        : null}
    </AbsoluteFill>
  );
};
