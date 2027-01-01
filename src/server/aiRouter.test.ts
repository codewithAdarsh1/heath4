import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractJsonObject,
  getProviderStatus,
  resolveAiProviderOrder,
  resolveElevenLabsVoiceId,
  resolveSttProviderOrder,
  resolveTtsProviderOrder,
  selectGroqModels,
} from './aiRouter';

test('getProviderStatus ignores placeholder GEMINI_API_KEY values', () => {
  const status = getProviderStatus({
    GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
    GROQ_API_KEY: '',
    ELEVENLABS_API_KEY: '',
  } as NodeJS.ProcessEnv);
  assert.equal(status.geminiConfigured, false);
  assert.equal(status.groqConfigured, false);
  assert.equal(status.elevenLabsConfigured, false);
});

test('resolveAiProviderOrder routes fast text to Groq and vision images to Gemini with cross-fallback', () => {
  const both = { geminiConfigured: true, groqConfigured: true, elevenLabsConfigured: false };
  assert.deepEqual(resolveAiProviderOrder(both), ['groq', 'gemini']);
  assert.deepEqual(resolveAiProviderOrder(both, {}, { hasImage: true }), ['gemini', 'groq']);
  assert.deepEqual(resolveAiProviderOrder(both, { gemini: true }, { hasImage: true }), ['groq']);
  assert.deepEqual(resolveAiProviderOrder(both, { groq: true }), ['gemini']);
  assert.deepEqual(
    resolveAiProviderOrder({ geminiConfigured: false, groqConfigured: true, elevenLabsConfigured: false }),
    ['groq'],
  );
});

test('resolveTtsProviderOrder prefers ElevenLabs and falls back to Gemini TTS', () => {
  const both = { geminiConfigured: true, groqConfigured: false, elevenLabsConfigured: true };
  assert.deepEqual(resolveTtsProviderOrder(both), ['elevenlabs', 'gemini']);
  assert.deepEqual(resolveTtsProviderOrder(both, { elevenlabs: true }), ['gemini']);
});

test('resolveSttProviderOrder prefers ElevenLabs Scribe, then Groq Whisper, then Gemini', () => {
  const all = { geminiConfigured: true, groqConfigured: true, elevenLabsConfigured: true };
  assert.deepEqual(resolveSttProviderOrder(all), ['elevenlabs', 'groq', 'gemini']);
  assert.deepEqual(resolveSttProviderOrder(all, { elevenlabs: true }), ['groq', 'gemini']);
  assert.deepEqual(resolveSttProviderOrder(all, { elevenlabs: true, groq: true }), ['gemini']);
});

test('selectGroqModels prefers active vision/chat models and skips retired ones', () => {
  const vision = selectGroqModels(true, ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'whisper-large-v3-turbo']);
  assert.deepEqual(vision, ['qwen/qwen3.8-27b']);
  const chat = selectGroqModels(false, ['openai/gpt-oss-120b', 'whisper-large-v3-turbo'], new Set());
  assert.deepEqual(chat, ['openai/gpt-oss-120b']);
  const noDecommissioned = selectGroqModels(true);
  assert.equal(noDecommissioned.includes('llama-3.2-11b-vision-preview'), false);
  assert.equal(noDecommissioned.includes('meta-llama/llama-4-scout-17b-16e-instruct'), false);
});

test('resolveElevenLabsVoiceId validates voice ID format and falls back safely', () => {
  assert.equal(resolveElevenLabsVoiceId({ ELEVENLABS_VOICE_ID: 'abc123XYZ789' } as NodeJS.ProcessEnv), 'abc123XYZ789');
  assert.equal(resolveElevenLabsVoiceId({ ELEVENLABS_VOICE_ID: '../bad' } as NodeJS.ProcessEnv), 'EXAVITQu4vr4xnSDxMaL');
});

test('extractJsonObject parses fenced and prose-wrapped JSON payloads', () => {
  const fenced = '```json\n{"reply":"Hello","ok":true}\n```';
  assert.deepEqual(extractJsonObject(fenced), { reply: 'Hello', ok: true });
  const noisy = 'Here is the result:\n{"reply":"Namaste","count":2}\nThanks!';
  assert.deepEqual(extractJsonObject(noisy), { reply: 'Namaste', count: 2 });
  assert.equal(extractJsonObject('not json at all'), null);
});
