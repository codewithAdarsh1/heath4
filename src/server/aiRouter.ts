import { GoogleGenAI } from '@google/genai';

export type AiProviderName = 'gemini' | 'groq';
export type TtsProviderName = 'elevenlabs' | 'gemini';
export type SttProviderName = 'elevenlabs' | 'groq' | 'gemini';

// Shared Gemini clients (Interactions API)
export const geminiAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

export const geminiAudioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
    timeout: 15000,
  },
});

// Per-provider circuit breakers so one rate-limited/stalled provider never hangs the app
const cooldownUntil: Record<'gemini' | 'groq' | 'elevenlabs', number> = {
  gemini: 0,
  groq: 0,
  elevenlabs: 0,
};
const timeoutStreak: Record<'gemini' | 'groq' | 'elevenlabs', number> = {
  gemini: 0,
  groq: 0,
  elevenlabs: 0,
};

export function isProviderCoolingDown(name: 'gemini' | 'groq' | 'elevenlabs'): boolean {
  return Date.now() < cooldownUntil[name];
}

export function noteProviderSuccess(name: 'gemini' | 'groq' | 'elevenlabs') {
  timeoutStreak[name] = 0;
}

export function noteProviderError(name: 'gemini' | 'groq' | 'elevenlabs', err: unknown) {
  const msg = String(err instanceof Error ? err.message : err || '');
  if (/429|rate limit|too many requests|quota|resource_exhausted/i.test(msg)) {
    const ms = /per day|free tier|daily/i.test(msg) ? 5 * 60 * 1000 : 45 * 1000;
    cooldownUntil[name] = Date.now() + ms;
    return;
  }
  if (/401|403|invalid api key|unauthorized/i.test(msg)) {
    cooldownUntil[name] = Date.now() + 2 * 60 * 1000;
    return;
  }
  if (/timed out|timeout|abort/i.test(msg)) {
    timeoutStreak[name] += 1;
    if (timeoutStreak[name] >= 2) {
      cooldownUntil[name] = Date.now() + 30 * 1000;
      timeoutStreak[name] = 0;
    }
  }
}

export function getProviderStatus(env: NodeJS.ProcessEnv = process.env) {
  return {
    geminiConfigured: Boolean(env.GEMINI_API_KEY && !env.GEMINI_API_KEY.startsWith('MY_')),
    groqConfigured: Boolean(env.GROQ_API_KEY && env.GROQ_API_KEY.trim().length > 8),
    elevenLabsConfigured: Boolean(env.ELEVENLABS_API_KEY && env.ELEVENLABS_API_KEY.trim().length > 8),
  };
}

export function resolveAiProviderOrder(
  status: ReturnType<typeof getProviderStatus>,
  cooling: Partial<Record<AiProviderName, boolean>> = {},
  options: { hasImage?: boolean } = {},
): AiProviderName[] {
  const order: AiProviderName[] = [];
  // For text & live voice chat, Groq answers in ~1-2s vs slow cold Gemini responses.
  // For image/PDF vision analysis, keep Gemini first for highest medical OCR accuracy.
  if (!options.hasImage && status.groqConfigured && !cooling.groq) {
    order.push('groq');
    if (status.geminiConfigured && !cooling.gemini) order.push('gemini');
    return order;
  }
  if (status.geminiConfigured && !cooling.gemini) order.push('gemini');
  if (status.groqConfigured && !cooling.groq) order.push('groq');
  return order;
}

export function resolveTtsProviderOrder(
  status: ReturnType<typeof getProviderStatus>,
  cooling: Partial<Record<TtsProviderName, boolean>> = {},
): TtsProviderName[] {
  const order: TtsProviderName[] = [];
  if (status.elevenLabsConfigured && !cooling.elevenlabs) order.push('elevenlabs');
  if (status.geminiConfigured && !cooling.gemini) order.push('gemini');
  return order;
}

export function resolveSttProviderOrder(
  status: ReturnType<typeof getProviderStatus>,
  cooling: Partial<Record<SttProviderName, boolean>> = {},
): SttProviderName[] {
  const order: SttProviderName[] = [];
  if (status.elevenLabsConfigured && !cooling.elevenlabs) order.push('elevenlabs');
  if (status.groqConfigured && !cooling.groq) order.push('groq');
  if (status.geminiConfigured && !cooling.gemini) order.push('gemini');
  return order;
}

export function resolveElevenLabsVoiceId(env: NodeJS.ProcessEnv = process.env): string {
  const raw = (env.ELEVENLABS_VOICE_ID || '').trim();
  // Safe allow-pattern for ElevenLabs voice IDs (alphanumeric)
  if (/^[A-Za-z0-9]{10,40}$/.test(raw)) return raw;
  // Default warm multilingual female voice ("Sarah")
  return 'EXAVITQu4vr4xnSDxMaL';
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Extracts a JSON object safely even if a provider wraps output in markdown fences
 * or includes brief leading/trailing commentary.
 */
export function extractJsonObject<T = Record<string, unknown>>(rawText: string): T | null {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;

  // Strip ```json ... ``` fences if present
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(unfenced) as T;
  } catch {
    const start = unfenced.indexOf('{');
    const end = unfenced.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(unfenced.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export interface UnifiedJsonInput {
  systemInstruction: string;
  userText: string;
  imageDataUrl?: string;
  schema: Record<string, unknown>;
  thinkingLevel?: 'minimal' | 'low' | 'medium';
  timeoutMs?: number;
  label?: string;
}

export interface UnifiedJsonResult<T = Record<string, unknown>> {
  data: T;
  provider: AiProviderName;
}

export const GROQ_CHAT_MODELS = [
  'openai/gpt-oss-120b',
  'llama-3.3-70b-versatile',
  'openai/gpt-oss-20b',
  'llama-3.1-8b-instant',
];
export const GROQ_VISION_MODELS = [
  'qwen/qwen3.8-27b',
  'meta-models/muse-spark-open',
];

// Dynamically caches Groq models rejected as decommissioned/unavailable for this process
const retiredGroqModels = new Set<string>();
let cachedGroqModelIds: string[] = [];
let groqModelsFetchedAt = 0;

export function selectGroqModels(
  isVision: boolean,
  availableIds: string[] = [],
  retired: Set<string> = retiredGroqModels,
): string[] {
  const preferred = isVision ? GROQ_VISION_MODELS : GROQ_CHAT_MODELS;
  const activePreferred = preferred.filter(
    (m) => !retired.has(m) && (availableIds.length === 0 || availableIds.includes(m)),
  );
  if (activePreferred.length > 0) return activePreferred;

  if (availableIds.length > 0) {
    if (isVision) {
      return availableIds.filter(
        (id) => !retired.has(id) && /qwen3\.8|muse-spark|vision|vl|multimodal/i.test(id),
      );
    }
    return availableIds.filter(
      (id) => !retired.has(id) && !/whisper|tts|orpheus|guard|safeguard/i.test(id),
    );
  }
  return preferred.filter((m) => !retired.has(m));
}

async function getAvailableGroqModelIds(apiKey: string): Promise<string[]> {
  if (cachedGroqModelIds.length > 0 && Date.now() - groqModelsFetchedAt < 10 * 60 * 1000) {
    return cachedGroqModelIds;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return cachedGroqModelIds;
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    const ids = (json.data || []).map((m) => String(m.id || '').trim()).filter(Boolean);
    if (ids.length > 0) {
      cachedGroqModelIds = ids;
      groqModelsFetchedAt = Date.now();
    }
    return cachedGroqModelIds;
  } catch {
    clearTimeout(timer);
    return cachedGroqModelIds;
  }
}

async function callGroqJson<T>(input: UnifiedJsonInput): Promise<T> {
  const apiKey = (process.env.GROQ_API_KEY || '').trim();
  if (!apiKey) throw new Error('GROQ_API_KEY not configured');

  const availableIds = await getAvailableGroqModelIds(apiKey);
  const models = selectGroqModels(Boolean(input.imageDataUrl), availableIds);
  if (models.length === 0) {
    throw new Error(
      input.imageDataUrl
        ? 'No active Groq vision model is currently available for this account.'
        : 'No active Groq chat model is currently available.',
    );
  }
  const schemaHint = JSON.stringify(input.schema);
  const content: Array<Record<string, unknown>> = [];

  if (input.imageDataUrl && /^data:image\/[a-zA-Z0-9.+-]+;base64,/.test(input.imageDataUrl)) {
    content.push({
      type: 'image_url',
      image_url: { url: input.imageDataUrl },
    });
  }
  content.push({
    type: 'text',
    text: `${input.userText}\n\nReturn ONLY valid JSON matching this JSON Schema (no markdown fences, no extra text):\n${schemaHint}`,
  });

  let lastErr: unknown = null;
  for (const model of models) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? (input.imageDataUrl ? 22000 : 10000));
    try {
      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: `${input.systemInstruction}\nAlways reply strictly with a single valid JSON object.` },
            { role: 'user', content: input.imageDataUrl ? content : String(content[0].text) },
          ],
          response_format: { type: 'json_object' },
          temperature: 0.25,
          max_tokens: 1800,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        if (/decommissioned|no longer supported|model_not_found|does not exist/i.test(errBody)) {
          retiredGroqModels.add(model);
        }
        throw new Error(`Groq ${model} HTTP ${response.status}: ${errBody.slice(0, 180)}`);
      }
      const json = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = json.choices?.[0]?.message?.content || '';
      const parsed = extractJsonObject<T>(raw);
      if (!parsed) throw new Error(`Groq ${model} returned invalid JSON`);
      return parsed;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
    }
  }
  throw lastErr || new Error('All Groq models failed');
}

async function callGeminiJson<T>(input: UnifiedJsonInput): Promise<T> {
  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY not configured');
  const blocks: Array<Record<string, unknown>> = [];
  if (input.imageDataUrl) {
    const match = input.imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (match) {
      blocks.push({ type: 'image', mime_type: match[1], data: match[2] });
    }
  }
  blocks.push({ type: 'text', text: input.userText });

  const interaction = await withTimeout(
    geminiAi.interactions.create({
      model: 'gemini-helium',
      input: blocks as any,
      system_instruction: input.systemInstruction,
      generation_config: { thinking_level: input.thinkingLevel || 'minimal' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: input.schema as any,
      },
      store: false,
    }),
    input.timeoutMs ?? (input.imageDataUrl ? 26000 : 15000),
    input.label || 'gemini-json',
  );

  const parsed = extractJsonObject<T>(interaction.output_text || '');
  if (!parsed) throw new Error('Gemini returned empty or invalid JSON');
  return parsed;
}

/**
 * Resilient multi-provider JSON generation:
 * Tries Gemini first -> automatically falls back to Groq (including Vision!) if Gemini
 * is missing, rate-limited, or times out.
 */
export async function generateStructuredJsonWithFallback<T = Record<string, unknown>>(
  input: UnifiedJsonInput,
): Promise<UnifiedJsonResult<T>> {
  const status = getProviderStatus();
  const order = resolveAiProviderOrder(
    status,
    {
      gemini: isProviderCoolingDown('gemini'),
      groq: isProviderCoolingDown('groq'),
    },
    { hasImage: Boolean(input.imageDataUrl) },
  );

  if (order.length === 0) {
    throw new Error('No AI provider available (configure GEMINI_API_KEY or GROQ_API_KEY in Settings > Secrets).');
  }

  let lastError: unknown = null;
  for (const provider of order) {
    try {
      const data =
        provider === 'gemini'
          ? await callGeminiJson<T>(input)
          : await callGroqJson<T>(input);
      noteProviderSuccess(provider);
      return { data, provider };
    } catch (err) {
      noteProviderError(provider, err);
      lastError = err;
      console.warn(`[aiRouter] ${provider} failed for ${input.label || 'request'}:`, err instanceof Error ? err.message : err);
    }
  }
  throw lastError || new Error('All AI providers failed');
}

/**
 * Plain short text helper with Gemini -> Groq fallback (e.g., doctor reply summaries).
 */
export async function generatePlainTextWithFallback(input: {
  systemInstruction: string;
  userText: string;
  timeoutMs?: number;
  label?: string;
}): Promise<{ text: string; provider: AiProviderName }> {
  const status = getProviderStatus();
  const order = resolveAiProviderOrder(
    status,
    {
      gemini: isProviderCoolingDown('gemini'),
      groq: isProviderCoolingDown('groq'),
    },
    { hasImage: false },
  );

  let lastError: unknown = null;
  for (const provider of order) {
    try {
      if (provider === 'gemini') {
        const interaction = await withTimeout(
          geminiAi.interactions.create({
            model: 'gemini-helium',
            input: input.userText,
            system_instruction: input.systemInstruction,
            generation_config: { thinking_level: 'minimal' },
            store: false,
          }),
          input.timeoutMs ?? 4500,
          input.label || 'gemini-text',
        );
        const text = String(interaction.output_text || '').trim();
        if (!text) throw new Error('Empty Gemini text');
        noteProviderSuccess('gemini');
        return { text, provider: 'gemini' };
      }

      const apiKey = (process.env.GROQ_API_KEY || '').trim();
      const availableIds = await getAvailableGroqModelIds(apiKey);
      const chatModels = selectGroqModels(false, availableIds);
      let groqErr: unknown = null;
      for (const model of chatModels) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 8000);
        try {
          const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model,
              messages: [
                { role: 'system', content: input.systemInstruction },
                { role: 'user', content: input.userText },
              ],
              temperature: 0.2,
              max_tokens: 300,
            }),
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (!response.ok) {
            const errBody = await response.text().catch(() => '');
            if (/decommissioned|no longer supported|model_not_found|does not exist/i.test(errBody)) {
              retiredGroqModels.add(model);
            }
            throw new Error(`Groq text ${model} HTTP ${response.status}`);
          }
          const json = (await response.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const text = String(json.choices?.[0]?.message?.content || '').trim();
          if (!text) throw new Error('Empty Groq text');
          noteProviderSuccess('groq');
          return { text, provider: 'groq' };
        } catch (err) {
          clearTimeout(timer);
          groqErr = err;
        }
      }
      throw groqErr || new Error('No active Groq chat model available');
    } catch (err) {
      noteProviderError(provider, err);
      lastError = err;
    }
  }
  throw lastError || new Error('No text AI provider available');
}

/**
 * Automatic Multilingual Speech-to-Text (always mixed English, Nepali, and Hindi!)
 * Fallback chain: ElevenLabs Scribe (scribe_v2 -> scribe_v1) -> Groq Whisper v3 Turbo -> Gemini 3.5 Transcribe.
 */
export async function transcribeAudioWithFallback(input: {
  audioBase64: string;
  mimeType: string;
  languageMode?: 'auto' | 'en' | 'ne' | 'hi';
}): Promise<{ text: string; provider: SttProviderName | 'none' }> {
  const status = getProviderStatus();
  const cleanMime = input.mimeType.split(';')[0].trim() || 'audio/webm';
  const ext = cleanMime.includes('mp4')
    ? 'm4a'
    : cleanMime.includes('ogg')
      ? 'ogg'
      : cleanMime.includes('wav')
        ? 'wav'
        : 'webm';

  const order = resolveSttProviderOrder(status, {
    elevenlabs: isProviderCoolingDown('elevenlabs'),
    groq: isProviderCoolingDown('groq'),
    gemini: isProviderCoolingDown('gemini'),
  });

  const promptHint =
    'Medical health conversation in mixed English, Nepali (नेपाली), and Hindi (हिन्दी). Preserve medicine names like Thyronorm, Paracetamol, Cetamol, Tegrital, Metformin, Amlodipine, Ibuprofen, ORS clearly.';

  for (const provider of order) {
    try {
      if (provider === 'elevenlabs') {
        const apiKey = (process.env.ELEVENLABS_API_KEY || '').trim();
        const bytes = Buffer.from(input.audioBase64, 'base64');
        const models = ['scribe_v2', 'scribe_v1'];
        let lastElErr: unknown = null;
        for (const modelId of models) {
          const form = new FormData();
          form.append('file', new Blob([bytes], { type: cleanMime }), `speech.${ext}`);
          form.append('model_id', modelId);
          form.append('tag_audio_events', 'false');
          form.append('timestamps_granularity', 'none');
          // Leave language_code unset so ElevenLabs Scribe auto-detects mixed EN/NE/HI seamlessly.

          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 9500);
          try {
            const response = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
              method: 'POST',
              headers: { 'xi-api-key': apiKey },
              body: form,
              signal: controller.signal,
            });
            clearTimeout(timer);
            if (!response.ok) {
              const errMsg = `ElevenLabs STT ${modelId} HTTP ${response.status}`;
              lastElErr = new Error(errMsg);
              if (response.status === 401 || response.status === 403 || response.status === 429) {
                throw lastElErr;
              }
              continue;
            }
            const json = (await response.json()) as { text?: string };
            const text = sanitizeTranscript(String(json.text || ''));
            noteProviderSuccess('elevenlabs');
            return { text, provider: 'elevenlabs' };
          } catch (err) {
            clearTimeout(timer);
            lastElErr = err;
            if (/401|403|429/.test(String(err))) throw err;
          }
        }
        throw lastElErr || new Error('ElevenLabs STT unavailable');
      }

      if (provider === 'groq') {
        const apiKey = (process.env.GROQ_API_KEY || '').trim();
        const bytes = Buffer.from(input.audioBase64, 'base64');
        const form = new FormData();
        form.append('file', new Blob([bytes], { type: cleanMime }), `speech.${ext}`);
        form.append('model', 'whisper-large-v3-turbo');
        form.append('prompt', promptHint);
        form.append('temperature', '0');
        // Always leave language unset so Whisper auto-detects mixed EN/NE/HI speech.

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 9000);
        try {
          const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}` },
            body: form,
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (!response.ok) {
            throw new Error(`Groq Whisper HTTP ${response.status}`);
          }
          const json = (await response.json()) as { text?: string };
          const text = sanitizeTranscript(String(json.text || ''));
          noteProviderSuccess('groq');
          return { text, provider: 'groq' };
        } catch (err) {
          clearTimeout(timer);
          throw err;
        }
      }

      // Gemini dedicated transcription fallback (always auto mixed EN/NE/HI)
      const interaction = await withTimeout(
        geminiAudioAi.interactions.create({
          model: 'gemini-3.5-transcribe',
          input: [
            { type: 'audio', mime_type: cleanMime, data: input.audioBase64 },
            {
              type: 'text',
              text: 'Transcribe ONLY the clearly spoken words verbatim. The speaker naturally mixes English, Nepali, and Hindi. Transcribe each word faithfully in its natural script (keep English medicine names in Latin). If there is only silence or noise, return an empty string.',
            },
          ] as any,
          store: false,
        }),
        9500,
        'gemini-transcribe',
      );
      noteProviderSuccess('gemini');
      return { text: sanitizeTranscript(interaction.output_text || ''), provider: 'gemini' };
    } catch (err) {
      noteProviderError(provider, err);
      console.warn(`[transcribe] ${provider} skipped:`, err instanceof Error ? err.message : err);
    }
  }

  return { text: '', provider: 'none' };
}

function sanitizeTranscript(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
  if (
    !cleaned ||
    /^(silence|no speech|inaudible|\[silence\]|\[noise\]|thank you for watching\.?|thanks for watching\.?|subtitles by.*|n\/a|\.+)$/i.test(
      cleaned,
    )
  ) {
    return '';
  }
  return cleaned;
}

/**
 * Natural Multilingual TTS:
 * ElevenLabs (flash_v2_5 -> multilingual_v2) primary when ELEVENLABS_API_KEY is set,
 * falling back seamlessly to Gemini 3.8 Flash Lite TTS.
 */
export async function synthesizeSpeechWithFallback(input: {
  text: string;
  language: 'en' | 'ne' | 'hi' | 'mixed';
  voice?: string;
}): Promise<{ mimeType: string; data: string; voice: string; provider: TtsProviderName } | null> {
  const status = getProviderStatus();
  const order = resolveTtsProviderOrder(status, {
    elevenlabs: isProviderCoolingDown('elevenlabs'),
    gemini: isProviderCoolingDown('gemini'),
  });

  const clean = input.text.trim().slice(0, 900);
  if (!clean) return null;

  for (const provider of order) {
    try {
      if (provider === 'elevenlabs') {
        const apiKey = (process.env.ELEVENLABS_API_KEY || '').trim();
        const voiceId = resolveElevenLabsVoiceId();
        const models = ['eleven_flash_v2_5', 'eleven_multilingual_v2'];
        for (const modelId of models) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 7500);
          try {
            const response = await fetch(
              `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
              {
                method: 'POST',
                headers: {
                  'xi-api-key': apiKey,
                  'Content-Type': 'application/json',
                  Accept: 'audio/mpeg',
                },
                body: JSON.stringify({
                  text: clean,
                  model_id: modelId,
                  voice_settings: {
                    stability: 0.45,
                    similarity_boost: 0.78,
                    style: 0.25,
                    use_speaker_boost: true,
                  },
                }),
                signal: controller.signal,
              },
            );
            clearTimeout(timer);
            if (!response.ok) {
              throw new Error(`ElevenLabs ${modelId} HTTP ${response.status}`);
            }
            const buf = Buffer.from(await response.arrayBuffer());
            if (buf.length < 200) throw new Error('ElevenLabs returned empty audio');
            noteProviderSuccess('elevenlabs');
            return {
              mimeType: 'audio/mpeg',
              data: buf.toString('base64'),
              voice: voiceId,
              provider: 'elevenlabs',
            };
          } catch (err) {
            clearTimeout(timer);
            if (/401|403|429/.test(String(err))) throw err;
          }
        }
        throw new Error('ElevenLabs models unavailable');
      }

      // Gemini TTS fallback
      const allowedVoices = new Set(['Aoede', 'Leda', 'Kore', 'Zephyr']);
      const selectedVoice = input.voice && allowedVoices.has(input.voice) ? input.voice : 'Aoede';
      const speechLocale =
        input.language === 'ne'
          ? 'ne-NP'
          : input.language === 'hi'
            ? 'hi-IN'
            : 'en-US';
      const interaction = await withTimeout(
        geminiAudioAi.interactions.create({
          model: 'gemini-3.8-flash-lite-tts',
          input: [
            {
              type: 'text',
              text: clean,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: 'Sweet, gentle, warm young female voice, natural friendly tone, caring and soothing',
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [{ language: speechLocale, voice: selectedVoice }],
          },
          store: false,
        }),
        5500,
        'gemini-tts',
      );
      const audio = interaction.output_audio;
      if (!audio?.data) throw new Error('Gemini TTS empty output');
      noteProviderSuccess('gemini');
      return {
        mimeType: audio.mime_type || 'audio/wav',
        data: audio.data,
        voice: selectedVoice,
        provider: 'gemini',
      };
    } catch (err) {
      noteProviderError(provider, err);
      console.warn(`[tts] ${provider} failed:`, err instanceof Error ? err.message : err);
    }
  }

  return null;
}
