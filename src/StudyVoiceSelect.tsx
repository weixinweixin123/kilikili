import { useEffect, useState } from 'react';
import { isStudyVoiceFor, isStudyVoicePreset, studyVoicePresets, type StudyLanguage, type StudyVoice, type SystemStudyVoice } from '../shared/study-voices.mjs';
import { FieldSelect } from './FieldSelect';

export function useSystemStudyVoices() {
  const [voices, setVoices] = useState<SystemStudyVoice[]>();
  useEffect(() => {
    let active = true;
    const load = window.shengban?.listSystemStudyVoices;
    if (load) void load().then(result => { if (active) setVoices(result); }).catch(() => { if (active) setVoices([]); });
    else setVoices([]);
    return () => { active = false; };
  }, []);
  return voices;
}

export function StudyVoiceSelect({ label, language, value, systemVoices, onChange }: {
  label: string; language: StudyLanguage; value: StudyVoice; systemVoices: SystemStudyVoice[] | undefined; onChange(value: StudyVoice): void;
}) {
  const installed = (systemVoices ?? []).filter(voice => voice.language === language);
  const missing = !isStudyVoicePreset(value) && !installed.some(({ id }) => id === value);
  return <FieldSelect aria-label={label} title={label} value={value} onChange={event => {
    const selected = event.currentTarget.value;
    if (isStudyVoiceFor(selected, language)) onChange(selected);
  }}>
    <optgroup label="在线朗读">
      {Object.entries(studyVoicePresets).map(([id, preset]) => <option key={id} value={id}>{preset.label}</option>)}
    </optgroup>
    {(installed.length > 0 || missing) && <optgroup label="系统人声">
      {installed.map(({ id, name, gender }) => <option key={id} value={id}>
        {name}{gender === 'Female' ? ' · 女声' : gender === 'Male' ? ' · 男声' : ''}
      </option>)}
      {missing && <option value={value} disabled>{value.split(':').slice(2).join(':')}{systemVoices ? '（本机不可用）' : ''}</option>}
    </optgroup>}
  </FieldSelect>;
}
