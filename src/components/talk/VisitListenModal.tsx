import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Loader2,
  Mic,
  Pause,
  Play,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import type { ConsultAssistResult } from '../../lib/types';
import {
  findCoveredQuestionsLocal,
  suggestAdaptiveVisitQuestions,
} from '../../lib/ragEngine';
import {
  blobToBase64,
  formatTimer,
  isDuplicateTranscriptLine,
  pickSupportedAudioMime,
} from './talkUtils';

interface VisitListenModalProps {
  open: boolean;
  isNe: boolean;
  language: 'en' | 'ne';
  patientId?: string;
  onClose: () => void;
  onRefineAndSave: (transcript: string) => Promise<string>;
}

/**
 * Duplicate-free live doctor visit recorder.
 * Always listens in seamless mixed English/Nepali/Hindi via a single active
 * MediaRecorder -> /api/ai/transcribe engine (ElevenLabs Scribe -> Groq Whisper -> Gemini)
 * with RMS silence gating and overlap deduplication.
 */
export function VisitListenModal({
  open,
  isNe,
  language,
  patientId,
  onClose,
  onRefineAndSave,
}: VisitListenModalProps) {
  const [paused, setPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [lineInput, setLineInput] = useState('');
  const [questions, setQuestions] = useState<string[]>([]);
  const [askedList, setAskedList] = useState<string[]>([]);
  const [assist, setAssist] = useState<ConsultAssistResult | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedTitle, setSavedTitle] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const openRef = useRef(open);
  const pausedRef = useRef(paused);
  const transcriptRef = useRef(transcript);
  const questionsRef = useRef(questions);
  const askedRef = useRef(askedList);

  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRafRef = useRef<number | null>(null);
  const chunkTimerRef = useRef<number | null>(null);
  const segmentHadVoiceRef = useRef(false);
  const analyzeTimerRef = useRef<number | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => { openRef.current = open; }, [open]);
  useEffect(() => { pausedRef.current = paused; }, [paused]);
  useEffect(() => { transcriptRef.current = transcript; }, [transcript]);
  useEffect(() => { questionsRef.current = questions; }, [questions]);
  useEffect(() => { askedRef.current = askedList; }, [askedList]);

  useEffect(() => {
    if (!open || paused) return;
    const id = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [open, paused]);

  useEffect(() => {
    if (open) {
      setPaused(false);
      setElapsed(0);
      setTranscript('');
      setQuestions([]);
      setAskedList([]);
      setAssist(null);
      setSavedTitle(null);
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript]);

  function stopCapture() {
    if (chunkTimerRef.current) {
      window.clearInterval(chunkTimerRef.current);
      chunkTimerRef.current = null;
    }
    if (analyserRafRef.current) {
      cancelAnimationFrame(analyserRafRef.current);
      analyserRafRef.current = null;
    }
    if (recRef.current) {
      const old = recRef.current;
      recRef.current = null;
      try {
        old.ondataavailable = null;
        old.onstop = null;
        if (old.state !== 'inactive') old.stop();
      } catch {
        // ignore
      }
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => { /* ignore */ });
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    segmentHadVoiceRef.current = false;
    setListening(false);
  }

  function scheduleAssist(updatedTranscript: string) {
    if (analyzeTimerRef.current) window.clearTimeout(analyzeTimerRef.current);
    analyzeTimerRef.current = window.setTimeout(() => {
      void runAssist(updatedTranscript);
    }, 650);
  }

  function appendLines(lines: string[]) {
    const prev = transcriptRef.current;
    const additions: string[] = [];
    for (const raw of lines) {
      const cleaned = raw.trim();
      if (!cleaned) continue;
      if (!isDuplicateTranscriptLine(`${prev}\n${additions.join('\n')}`, cleaned)) {
        additions.push(cleaned);
      }
    }
    if (!additions.length) return;
    const next = prev ? `${prev}\n${additions.join('\n')}` : additions.join('\n');
    setTranscript(next);
    transcriptRef.current = next;

    const coveredLocal = findCoveredQuestionsLocal(questionsRef.current, next);
    if (coveredLocal.length > 0) {
      const coveredSet = new Set(coveredLocal.map((q) => q.toLowerCase()));
      setQuestions((curr) => curr.filter((q) => !coveredSet.has(q.toLowerCase())));
      setAskedList((curr) => Array.from(new Set([...curr, ...coveredLocal])));
    } else {
      const suggested = suggestAdaptiveVisitQuestions({
        transcript: next,
        askedQuestions: askedRef.current,
        language,
        maxCount: 3,
      });
      if (questionsRef.current.length === 0 && suggested.length > 0) {
        setQuestions(suggested);
      }
    }
    scheduleAssist(next);
  }

  async function runAssist(fullTranscript: string) {
    if (!fullTranscript.trim() || fullTranscript.trim().split(/\s+/).length < 4) return;
    setAnalyzing(true);
    try {
      const res = await fetch('/api/ai/consult-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: fullTranscript,
          patientId,
          language,
          askedQuestions: askedRef.current,
          currentQuestions: questionsRef.current,
        }),
      });
      if (!res.ok) return;
      const json = (await res.json()) as ConsultAssistResult;
      setAssist(json);
      const answeredSet = new Set((json.answeredQuestions || []).map((q) => q.toLowerCase()));
      if (answeredSet.size > 0) {
        setAskedList((curr) => Array.from(new Set([...curr, ...(json.answeredQuestions || [])])));
      }
      const nextQs = (json.suggestedQuestions || []).filter(
        (q) =>
          !answeredSet.has(q.toLowerCase()) &&
          !askedRef.current.some((a) => a.toLowerCase() === q.toLowerCase()),
      );
      setQuestions(nextQs.slice(0, 3));
    } catch {
      // keep existing suggestions
    } finally {
      setAnalyzing(false);
    }
  }

  async function transcribeChunk(blob: Blob) {
    if (blob.size < 2500 || !openRef.current || pausedRef.current) return;
    try {
      const base64 = await blobToBase64(blob);
      const res = await fetch('/api/ai/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: base64,
          mimeType: blob.type || 'audio/webm',
        }),
      });
      if (!res.ok) return;
      const json = await res.json();
      if (json?.text && openRef.current && !pausedRef.current) {
        appendLines([String(json.text)]);
      }
    } catch {
      // skip transient chunk error cleanly
    }
  }

  async function startSilenceGatedRecorder() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Microphone recording is unavailable in this browser. Type visit lines below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (!openRef.current || pausedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      setListening(true);
      setError(null);

      // Silence gating skips quiet gaps so STT stays fast and hallucination-free
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx: AudioContext = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => { /* ignore */ });
      }
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const bins = new Uint8Array(analyser.frequencyBinCount);

      const monitor = () => {
        if (!openRef.current || !audioCtxRef.current) return;
        analyser.getByteTimeDomainData(bins);
        let sumSq = 0;
        for (let i = 0; i < bins.length; i += 1) {
          const norm = (bins[i] - 128) / 128;
          sumSq += norm * norm;
        }
        if (Math.sqrt(sumSq / bins.length) > 0.025) {
          segmentHadVoiceRef.current = true;
        }
        analyserRafRef.current = requestAnimationFrame(monitor);
      };
      analyserRafRef.current = requestAnimationFrame(monitor);

      const mime = pickSupportedAudioMime();
      const beginSegment = () => {
        if (!streamRef.current || !openRef.current || pausedRef.current) return;
        const localChunks: Blob[] = [];
        segmentHadVoiceRef.current = false;
        try {
          const rec = mime
            ? new MediaRecorder(streamRef.current, { mimeType: mime })
            : new MediaRecorder(streamRef.current);
          rec.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) localChunks.push(ev.data);
          };
          rec.onstop = () => {
            const hadVoice = segmentHadVoiceRef.current;
            if (localChunks.length > 0 && hadVoice) {
              void transcribeChunk(new Blob(localChunks, { type: rec.mimeType || 'audio/webm' }));
            }
          };
          recRef.current = rec;
          rec.start(250);
        } catch {
          // ignore
        }
      };

      beginSegment();
      chunkTimerRef.current = window.setInterval(() => {
        if (!openRef.current || pausedRef.current) return;
        if (recRef.current && recRef.current.state === 'recording') {
          try { recRef.current.stop(); } catch { /* ignore */ }
        }
        beginSegment();
      }, 6500);
    } catch {
      setError('Microphone unavailable — allow mic permission or type lines below.');
    }
  }

  useEffect(() => {
    if (!open || paused) {
      stopCapture();
      return;
    }
    setError(null);
    void startSilenceGatedRecorder();
    return () => stopCapture();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, paused]);

  async function handleSave() {
    if (!transcript.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const title = await onRefineAndSave(transcript);
      setSavedTitle(title);
      setPaused(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refine this visit note yet.');
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Full-screen visit recording"
      className="fixed inset-0 z-50 flex flex-col bg-[#fafbfb] text-[var(--color-ink)]"
    >
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#e8eeeb] bg-white px-5 py-3.5 sm:px-7">
        <div className="flex items-center gap-3">
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              paused ? 'bg-amber-500' : listening ? 'animate-pulse bg-[var(--color-accent)]' : 'bg-slate-300'
            }`}
          />
          <div>
            <p className="text-[15px] font-semibold">
              {paused
                ? isNe ? 'रोकिएको' : 'Visit paused'
                : error && !listening
                  ? isNe ? 'टाइपिङ मोड' : 'Typing mode'
                  : isNe ? 'लाइभ लेखिँदैछ…' : 'Transcribing live'}{' '}
              · <span className="tabular-nums">{formatTimer(elapsed)}</span>
            </p>
            <p className="text-[11.5px] text-[var(--color-ink-subtle)]">
              {error && !listening && !paused
                ? isNe
                  ? 'माइक उपलब्ध छैन — तल नोट लेख्नुहोस्'
                  : 'Microphone unavailable — type visit lines below'
                : isNe
                  ? 'कुराकानी स्वतः सफा रूपमा नोट हुन्छ'
                  : 'Automatic duplicate-free visit notes'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-line)] bg-white px-3.5 py-1.5 text-[12.5px] font-medium hover:border-[var(--color-ink)]"
          >
            {paused ? <Play className="h-3.5 w-3.5" aria-hidden="true" /> : <Pause className="h-3.5 w-3.5" aria-hidden="true" />}
            <span>{paused ? (isNe ? 'सुरु' : 'Resume') : isNe ? 'रोक्नुहोस्' : 'Pause'}</span>
          </button>

          <button
            type="button"
            disabled={saving || !transcript.trim()}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-accent)] px-4 py-1.5 text-[12.5px] font-semibold text-white hover:bg-[var(--color-accent-hover)] disabled:opacity-45"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
            <span>{isNe ? 'नोट सेभ' : 'Refine & Save'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              stopCapture();
              onClose();
            }}
            aria-label="Close visit recording"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--color-line)] bg-white text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="grid flex-1 gap-5 overflow-y-auto p-5 lg:grid-cols-[1.3fr_0.9fr] sm:p-7">
        {/* Live Transcript Pane */}
        <section className="flex flex-col rounded-2xl border border-[#e6ece9] bg-white p-5">
          <p className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--color-ink-subtle)]">
            {isNe ? 'पूरा कुराकानी नोट' : 'Full live transcript'}
          </p>

          <div className="mt-3 flex-1 space-y-2.5 overflow-y-auto pr-1 text-[14.5px] leading-relaxed">
            {!transcript ? (
              <div className="flex h-full min-h-[200px] flex-col items-center justify-center text-center text-[var(--color-ink-subtle)]">
                <Mic className="mb-3 h-7 w-7 opacity-40" aria-hidden="true" />
                <p className="max-w-sm text-[14px]">
                  {isNe
                    ? 'स्वाभाविक रूपमा बोल्नुहोस् — तपाईं र डाक्टरबीचको कुराकानी यहाँ लेखिन्छ।'
                    : 'Speak naturally — every sentence between you and the doctor is captured cleanly without duplicates.'}
                </p>
              </div>
            ) : (
              transcript.split('\n').map((line, i) => (
                <p key={`${i}-${line.slice(0, 12)}`} className="rounded-xl bg-[#f7faf8] px-3.5 py-2">
                  {line}
                </p>
              ))
            )}
            <div ref={endRef} />
          </div>

          {error && (
            <p className="mt-3 rounded-xl border border-[#e5e9e7] bg-[#f6f8f7] px-3.5 py-2 text-[12.5px] text-[var(--color-ink-muted)]">
              {error}
            </p>
          )}
          {savedTitle && (
            <p className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[#eef7f3] px-3.5 py-2 text-[13px] font-medium text-[var(--color-accent)]">
              <Check className="h-4 w-4" aria-hidden="true" />
              <span>Saved to Care Notes: {savedTitle}</span>
            </p>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!lineInput.trim()) return;
              appendLines([lineInput.trim()]);
              setLineInput('');
            }}
            className="mt-4 flex items-center gap-2 border-t border-[#eff3f1] pt-3"
          >
            <input
              value={lineInput}
              onChange={(e) => setLineInput(e.target.value)}
              placeholder={isNe ? 'वाक्य थप्नुहोस्…' : 'Add a line manually (e.g. Doctor: Take Cetamol after food)…'}
              className="h-10 flex-1 rounded-full border border-[var(--color-line)] bg-[#fafbfb] px-4 text-[13.5px] focus:border-[var(--color-accent)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!lineInput.trim()}
              className="inline-flex h-10 items-center gap-1 rounded-full bg-[var(--color-ink)] px-4 text-[13px] font-medium text-white disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add</span>
            </button>
          </form>
        </section>

        {/* Adaptive Questions & Live Clinical Summary */}
        <aside className="space-y-4">
          <div className="rounded-2xl border border-[#e6ece9] bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--color-ink-subtle)]">
                {isNe ? 'डाक्टरलाई सोध्न सकिने प्रश्न' : 'Suggested questions'}
              </p>
              {analyzing && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--color-accent)]" aria-hidden="true" />}
            </div>

            {questions.length === 0 ? (
              <p className="mt-3 text-[13.5px] text-[var(--color-ink-subtle)]">
                {isNe
                  ? 'कुराकानी अनुसार जरूरी प्रश्नहरू मात्र स्वतः देखिनेछन् र सोधिसकेपछि हराउनेछन्।'
                  : 'Only genuinely useful follow-up questions appear here — and vanish automatically once discussed.'}
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {questions.map((q) => (
                  <li
                    key={q}
                    className="flex items-start justify-between gap-2 rounded-xl border border-[#e4ece8] bg-[#f8fbf9] px-3.5 py-2.5 text-[13.5px]"
                  >
                    <span>{q}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setQuestions((curr) => curr.filter((x) => x !== q));
                        setAskedList((curr) => [...curr, q]);
                      }}
                      aria-label={`Mark question as asked: ${q}`}
                      className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#d6e2dc] bg-white text-[var(--color-accent)] hover:bg-[#eef7f3]"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {assist && (assist.summary || assist.keyConcerns?.length > 0 || assist.recommendedAction) && (
            <div className="rounded-2xl border border-[#e6ece9] bg-white p-5 text-[13.5px]">
              <p className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--color-ink-subtle)]">
                {isNe ? 'संक्षेप नोट' : 'Live summary'}
              </p>
              {assist.summary && (
                <p className="mt-2 leading-relaxed text-[var(--color-ink)]">{assist.summary}</p>
              )}
              {assist.keyConcerns?.length > 0 && (
                <p className="mt-2.5 text-[var(--color-ink-muted)]">
                  <strong>{isNe ? 'मुख्य बुँदा:' : 'Key points:'}</strong> {assist.keyConcerns.join(', ')}
                </p>
              )}
              {assist.recommendedAction && (
                <p className="mt-1.5 text-[var(--color-ink-muted)]">
                  <strong>{isNe ? 'अबको कदम:' : 'Next step:'}</strong> {assist.recommendedAction}
                </p>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>,
    document.body,
  );
}
