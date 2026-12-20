import { useCallback, useEffect, useRef, useState } from 'react';
import { isStudyVoicePreset, studyVoicePresets, type StudyLanguage, type StudyVoice } from '../shared/study-voices.mjs';

interface Pronunciation {
  play(): Promise<void>;
  dispose(): void;
}

function audioPronunciation(bytes: ArrayBuffer, type: string, rate: number): Pronunciation {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const player = new Audio(url);
  player.preservesPitch = false;
  player.playbackRate = rate;
  return {
    play() { player.currentTime = 0; return player.play(); },
    dispose() { player.pause(); URL.revokeObjectURL(url); },
  };
}

type VoiceStatus = 'loading' | 'ready' | 'play' | 'failed' | 'unavailable';

export function useStudyPronunciation(text: string, language: StudyLanguage, voice: StudyVoice, available: boolean | undefined) {
  const source = useRef<Pronunciation | null>(null);
  const sequence = useRef(0);
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState<VoiceStatus>('loading');

  const play = useCallback(async () => {
    const pronunciation = source.current;
    if (!pronunciation) { setRevision(value => value + 1); return; }
    const id = ++sequence.current;
    try {
      await pronunciation.play();
      if (id === sequence.current) setStatus('ready');
    } catch (error) {
      if (id !== sequence.current) return;
      if (error instanceof DOMException && error.name === 'NotAllowedError') setStatus('play');
      else {
        pronunciation.dispose();
        source.current = null;
        setStatus('failed');
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    setStatus('loading');
    if (available === false) setStatus('unavailable');
    if (available) {
      const read = window.shengban?.readStudyWord;
      if (read) {
        const rate = isStudyVoicePreset(voice) ? studyVoicePresets[voice].rate : 1;
        const type = isStudyVoicePreset(voice) ? 'audio/mpeg' : 'audio/wav';
        void read(text, language, voice).then(bytes => {
          if (!active) return;
          source.current = audioPronunciation(bytes, type, rate);
          void play();
        }).catch(() => { if (active) setStatus('failed'); });
      } else setStatus('failed');
    }

    return () => {
      active = false;
      sequence.current++;
      source.current?.dispose();
      source.current = null;
    };
  }, [text, language, voice, available, revision, play]);
  return { status, play };
}
