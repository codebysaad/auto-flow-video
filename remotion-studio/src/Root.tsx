import React from 'react';
import { AbsoluteFill, Audio, Composition, Sequence, staticFile } from 'remotion';
import { FilmComposition, FilmManifestProps } from './FilmComposition';
import { IntroScene } from './IntroScene';
import { OutroScene } from './OutroScene';
import manifest from './manifest.json';

const typedManifest = manifest as unknown as FilmManifestProps;

export function calcTotalFrames(m: FilmManifestProps): number {
  let total = 0;
  let transitions = 0;

  if (m.enableIntro) {
    total += m.introFrames;
    if (m.clips.length > 0) transitions += 1;
  }

  m.clips.forEach((c, idx) => {
    total += c.durationInFrames;
    if (idx > 0 && c.isFirstInAct) transitions += 1;
  });

  if (m.enableOutro) {
    total += m.outroFrames;
    if (m.clips.length > 0) transitions += 1;
  }

  return Math.max(24, total - transitions * m.transitionFrames);
}

export interface IntroStandaloneProps {
  projectTitle: string;
  projectSubtitle: string;
  enableSfx?: boolean;
}

const IntroOnlyComp: React.FC<IntroStandaloneProps> = ({
  projectTitle,
  projectSubtitle,
  enableSfx = true,
}) => {
  return (
    <AbsoluteFill>
      <IntroScene title={projectTitle} subtitle={projectSubtitle} />
      <Sequence from={2}>
        <Audio src={staticFile('sfx/pop.wav')} volume={enableSfx ? 0.45 : 0} />
      </Sequence>
    </AbsoluteFill>
  );
};

export interface OutroStandaloneProps {
  title?: string;
  lessons?: string[];
  closingNote?: string;
  enableSfx?: boolean;
}

const OutroOnlyComp: React.FC<OutroStandaloneProps> = ({
  title = 'Terima Kasih, Ayah & Ibu',
  lessons,
  closingNote,
  enableSfx = true,
}) => {
  return (
    <AbsoluteFill>
      <OutroScene title={title} lessons={lessons} closingNote={closingNote} />
      <Sequence from={2}>
        <Audio src={staticFile('sfx/pop.wav')} volume={enableSfx ? 0.42 : 0} />
      </Sequence>
    </AbsoluteFill>
  );
};

export const RemotionRoot: React.FC = () => {
  const durationInFrames = calcTotalFrames(typedManifest);
  const fps = typedManifest.fps || 24;
  return (
    <>
      <Composition
        id="FilmFinal"
        component={FilmComposition as unknown as React.FC<Record<string, unknown>>}
        durationInFrames={durationInFrames}
        fps={fps}
        width={1920}
        height={1080}
        defaultProps={typedManifest as unknown as Record<string, unknown>}
      />
      <Composition
        id="IntroOnly"
        component={IntroOnlyComp as unknown as React.FC<Record<string, unknown>>}
        durationInFrames={typedManifest.introFrames || 96}
        fps={fps}
        width={1920}
        height={1080}
        defaultProps={{
          projectTitle: typedManifest.projectTitle || 'Pahlawan Super di Rumah Bima',
          projectSubtitle:
            typedManifest.projectSubtitle || 'Kisah Hangat Berbakti kepada Ayah & Ibu',
          enableSfx: typedManifest.enableSfx ?? true,
        }}
      />
      <Composition
        id="OutroOnly"
        component={OutroOnlyComp as unknown as React.FC<Record<string, unknown>>}
        durationInFrames={typedManifest.outroFrames || 144}
        fps={fps}
        width={1920}
        height={1080}
        defaultProps={{
          title: 'Terima Kasih, Ayah & Ibu',
          lessons: typedManifest.lessons,
          closingNote: typedManifest.closingNote,
          enableSfx: typedManifest.enableSfx ?? true,
        }}
      />
    </>
  );
};
