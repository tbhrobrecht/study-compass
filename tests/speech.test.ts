import { describe, expect, it, vi } from 'vitest';
import { browserSpeech, matchingVoice } from '../src/platform/speech';

function voice(lang: string, localService = true, isDefault = false): SpeechSynthesisVoice {
  return { lang, localService, default: isDefault, name: lang, voiceURI: lang };
}

function mockSpeech(initialVoices: SpeechSynthesisVoice[] = []) {
  class Utterance {
    lang = '';
    voice?: SpeechSynthesisVoice;
    onend?: () => void;
    onerror?: () => void;
    constructor(readonly text: string) {}
  }
  const getVoices = vi.fn(() => initialVoices);
  const speak = vi.fn<(utterance: Utterance) => void>();
  const cancel = vi.fn();
  const adapter = browserSpeech({
    speechSynthesis: { getVoices, speak, cancel } as unknown as SpeechSynthesis,
    SpeechSynthesisUtterance: Utterance as unknown as typeof SpeechSynthesisUtterance,
  })!;
  return { adapter, getVoices, speak, cancel };
}

describe('browser speech', () => {
  it('prefers an exact local voice, falls back to the base language, and skips other languages', () => {
    const local = voice('fr-FR');
    expect(matchingVoice([voice('fr-FR', false), voice('en-GB'), local], 'fr-fr')).toBe(local);
    const fallback = voice('fr-CA', true, true);
    expect(matchingVoice([voice('fr-BE'), fallback], 'fr-FR')).toBe(fallback);
    expect(matchingVoice([voice('en')], 'fr-FR')).toBeUndefined();
  });

  it('handles missing APIs and missing matching voices', () => {
    expect(browserSpeech({ speechSynthesis: {} as SpeechSynthesis })).toBeNull();
    const { adapter, speak } = mockSpeech([voice('en-GB')]);
    const status = vi.fn();
    adapter.play('Pardon', 'fr-FR', status);
    expect(status).toHaveBeenCalledWith('unavailable');
    expect(speak).not.toHaveBeenCalled();
  });

  it('sets the utterance language while voices load, then finds new voices when replayed', () => {
    const { adapter, getVoices, speak } = mockSpeech();
    const status = vi.fn();
    adapter.play('Pardon', 'fr-FR', status);
    const first = speak.mock.calls[0][0];
    expect(first).toMatchObject({ text: 'Pardon', lang: 'fr-FR', rate: 1 });
    first.onerror?.();
    expect(status).toHaveBeenLastCalledWith('unavailable');
    getVoices.mockReturnValue([voice('fr-CA')]);
    adapter.play('Pardon', 'fr-FR', status, 0.65);
    const second = speak.mock.calls[1][0];
    expect(second).toMatchObject({ rate: 0.65 });
    expect(second.voice?.lang).toBe('fr-CA');
    second.onend?.();
    expect(status).toHaveBeenLastCalledWith('stopped');
  });

  it('cancels on stop or replay and ignores stale callbacks', () => {
    const { adapter, speak, cancel } = mockSpeech();
    const status = vi.fn();
    adapter.play('Bonjour', 'fr-FR', status);
    adapter.play('Hi', 'en', status);
    speak.mock.calls[0][0].onerror?.();
    expect(status.mock.calls).toEqual([['playing'], ['playing']]);
    adapter.stop();
    speak.mock.calls[1][0].onend?.();
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(status.mock.calls).toEqual([['playing'], ['playing']]);
  });
});
