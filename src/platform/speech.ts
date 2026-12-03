export function matchingVoice<T extends Pick<SpeechSynthesisVoice, 'lang' | 'localService' | 'default'>>(voices: readonly T[], locale: string): T | undefined {
  const tag = locale.toLowerCase();
  const language = tag.split('-')[0];
  const matching = voices.filter(voice => voice.lang.toLowerCase().split('-')[0] === language);
  return matching.find(voice => voice.lang.toLowerCase() === tag && voice.localService)
    ?? matching.find(voice => voice.lang.toLowerCase() === tag)
    ?? matching.find(voice => voice.localService && voice.default)
    ?? matching.find(voice => voice.localService)
    ?? matching[0];
}

type SpeechEvent = 'playing' | 'stopped' | 'unavailable';

const playback = new WeakMap<SpeechSynthesis, { stop: (report: boolean) => void }>();

export function browserSpeech(host: Pick<Window, 'speechSynthesis'> & { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance }) {
  const synthesis = host.speechSynthesis;
  const Utterance = host.SpeechSynthesisUtterance;
  if (!synthesis || !Utterance) return null;
  let owned: { stop: (report: boolean) => void } | undefined;
  return {
    stop() { owned?.stop(false); },
    play(text: string, locale: string, notify: (event: SpeechEvent) => void, rate = 1) {
      playback.get(synthesis)?.stop(playback.get(synthesis) !== owned);
      try {
        const voices = synthesis.getVoices();
        const voice = matchingVoice(voices, locale);
        if (voices.length && !voice) { notify('unavailable'); return; }
        const utterance = new Utterance(text);
        utterance.lang = locale;
        utterance.rate = rate;
        if (voice) utterance.voice = voice;
        const release = () => {
          utterance.onend = null;
          utterance.onerror = null;
          playback.delete(synthesis);
          owned = undefined;
        };
        const finish = (event: SpeechEvent) => {
          if (owned !== current) return;
          release();
          notify(event);
        };
        const current = {
          stop(report: boolean) {
            release();
            synthesis.cancel();
            if (report) notify('stopped');
          },
        };
        owned = current;
        playback.set(synthesis, current);
        utterance.onend = () => finish('stopped');
        utterance.onerror = () => finish('unavailable');
        notify('playing');
        synthesis.speak(utterance);
      } catch {
        owned?.stop(false);
        notify('unavailable');
      }
    },
  };
}
