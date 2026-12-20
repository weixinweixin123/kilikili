const { execFile } = require('node:child_process');
const path = require('node:path');
const { promisify } = require('node:util');
const { isStudyVoiceFor, studyLanguages } = require('../shared/study-voices.mjs');

const exec = promisify(execFile);
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const preamble = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
`;

const discovery = String.raw`
$voices = @()
try {
    $runtime = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]
    $voices += @($runtime::AllVoices | Where-Object Language -Match '^(en|ja)(-|$)' | ForEach-Object {
        @{ name = $_.DisplayName; locale = $_.Language; gender = $_.Gender.ToString(); engine = 'winrt' }
    })
} catch { }
try {
    Add-Type -AssemblyName System.Speech
    $synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
    try {
        $voices += @($synth.GetInstalledVoices() | Where-Object Enabled | ForEach-Object VoiceInfo |
            Where-Object { $_.Culture.Name -match '^(en|ja)(-|$)' } | ForEach-Object {
                @{ name = $_.Name; locale = $_.Culture.Name; gender = $_.Gender.ToString(); engine = 'sapi' }
            })
    } finally { $synth.Dispose() }
} catch { }
ConvertTo-Json -InputObject $voices -Compress
`;

const synthesis = String.raw`
$buffer = [IO.MemoryStream]::new()
try {
    if ($env:KILIKILI_STUDY_VOICE_ENGINE -eq 'sapi') {
        Add-Type -AssemblyName System.Speech
        $synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
        try {
            $synth.SelectVoice($env:KILIKILI_STUDY_VOICE_NAME)
            if ($synth.Voice.Name -cne $env:KILIKILI_STUDY_VOICE_NAME -or $synth.Voice.Culture.Name -ne $env:KILIKILI_STUDY_VOICE_LOCALE) {
                throw 'Requested voice is unavailable'
            }
            $synth.SetOutputToWaveStream($buffer)
            $synth.Speak($env:KILIKILI_STUDY_VOICE_TEXT)
        } finally { $synth.Dispose() }
    } else {
        Add-Type -AssemblyName System.Runtime.WindowsRuntime
        $synth = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]::new()
        try {
            $voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object {
                $_.DisplayName -ceq $env:KILIKILI_STUDY_VOICE_NAME -and $_.Language -eq $env:KILIKILI_STUDY_VOICE_LOCALE
            } | Select-Object -First 1
            if (!$voice) { throw 'Requested voice is unavailable' }
            $synth.Voice = $voice
            $streamType = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]
            $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
                $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1
            } | Select-Object -First 1
            $operation = $synth.SynthesizeTextToStreamAsync($env:KILIKILI_STUDY_VOICE_TEXT)
            $stream = $asTask.MakeGenericMethod($streamType).Invoke($null, @($operation)).GetAwaiter().GetResult()
            $reader = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
            try { $reader.CopyTo($buffer) } finally { $reader.Dispose() }
        } finally { $synth.Dispose() }
    }
    [Convert]::ToBase64String($buffer.ToArray())
} finally { $buffer.Dispose() }
`;

async function run(script, parameters) {
  const encoded = Buffer.from(preamble + script, 'utf16le').toString('base64');
  const { stdout } = await exec(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    env: { ...process.env, ...parameters }, windowsHide: true, timeout: 8000, maxBuffer: 3 * 1024 * 1024,
  });
  return stdout.trim();
}

let voiceList;
let listTime = 0;

async function availableVoices() {
  if (process.platform !== 'win32') return [];
  if (!voiceList || Date.now() - listTime > 30_000) {
    listTime = Date.now();
    voiceList = run(discovery).then(raw => {
      const voices = new Map();
      for (const { name, locale, gender, engine } of JSON.parse(raw)) {
        const language = locale.split('-', 1)[0].toLowerCase();
        const id = `system:${locale}:${name}`;
        if (studyLanguages.includes(language) && isStudyVoiceFor(id, language) && !voices.has(id)) {
          voices.set(id, { id, name, language, gender, locale, engine });
        }
      }
      return [...voices.values()];
    }).catch(error => { voiceList = undefined; throw error; });
  }
  return voiceList;
}

async function listSystemStudyVoices() {
  return (await availableVoices()).map(({ id, name, language, gender }) => ({ id, name, language, gender }));
}

async function readSystemStudyWord(word, id) {
  const voice = (await availableVoices()).find(voice => voice.id === id);
  if (!voice) throw new Error('当前设备没有安装这个人声');
  const encoded = await run(synthesis, {
    KILIKILI_STUDY_VOICE_ENGINE: voice.engine, KILIKILI_STUDY_VOICE_NAME: voice.name,
    KILIKILI_STUDY_VOICE_TEXT: word, KILIKILI_STUDY_VOICE_LOCALE: voice.locale,
  });
  const data = Buffer.from(encoded, 'base64');
  if (data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WAVE') throw new Error('系统人声音频无效');
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}

module.exports = { listSystemStudyVoices, readSystemStudyWord };
