export function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function pickSweetFemaleVoice(targetLang: string): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const prefix = targetLang.slice(0, 2).toLowerCase();
  const preferredNames = [
    'samantha', 'ava', 'allison', 'aria', 'jenny', 'sonia', 'karen', 'moira', 'tessa',
    'google us english', 'google uk english female', 'google हिन्दी', 'zira', 'hazel',
    'swara', 'neerja', 'hemkala', 'kalpana',
  ];
  const langMatches = voices.filter((v) => v.lang.toLowerCase().startsWith(prefix));
  const pool =
    langMatches.length > 0
      ? langMatches
      : prefix === 'ne'
        ? voices.filter((v) => v.lang.toLowerCase().startsWith('hi'))
        : voices;
  const finalPool = pool.length > 0 ? pool : voices;
  for (const name of preferredNames) {
    const found = finalPool.find((v) => v.name.toLowerCase().includes(name));
    if (found) return found;
  }
  const anyFemale = finalPool.find((v) => /female|woman|girl|natural|neural/i.test(v.name));
  return anyFemale || finalPool[0] || null;
}

/**
 * Reliable camera frame capture — waits briefly for video dimensions on the
 * very first shot so the first image is never silently sent empty.
 */
export async function captureVideoFrameSafe(
  video: HTMLVideoElement | null,
  waitMs = 950,
): Promise<string> {
  if (!video) return '';
  if (!video.videoWidth || !video.videoHeight) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < waitMs) {
      await new Promise((r) => setTimeout(r, 90));
      if (video.videoWidth > 0 && video.videoHeight > 0) break;
    }
  }
  if (!video.videoWidth || !video.videoHeight) return '';
  const maxWidth = 768;
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

/**
 * Compresses an uploaded image file into a crisp JPEG data URL suitable for
 * both Gemini Vision and Groq Vision fallbacks.
 */
export function resizeImageFileToDataUrl(file: File, maxDim = 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const src = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('The selected file is not a valid image.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not encode recorded audio.'));
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.readAsDataURL(blob);
  });
}

/**
 * Prevents duplicate / overlapping transcription lines when recording continuously.
 */
export function normalizeForDedupe(line: string): string {
  return line
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isDuplicateTranscriptLine(existingText: string, incomingLine: string): boolean {
  const normNew = normalizeForDedupe(incomingLine);
  if (!normNew || normNew.length < 2) return true;
  const existingLines = existingText
    .split(/\n+/)
    .slice(-5)
    .map(normalizeForDedupe)
    .filter(Boolean);
  for (const prev of existingLines) {
    if (prev === normNew) return true;
    if (normNew.length >= 12 && prev.includes(normNew)) return true;
    if (prev.length >= 16 && normNew.includes(prev)) continue; // new line expands on previous
  }
  return false;
}

export function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
}
