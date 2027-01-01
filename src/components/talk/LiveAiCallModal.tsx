import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, RefObject } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  ImagePlus,
  Mic,
  MicOff,
  Pause,
  PhoneOff,
  Play,
  Send,
  Sparkles,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ChatTurn } from '../../lib/types';
import {
  blobToBase64,
  formatTimer,
  pickSupportedAudioMime,
  resizeImageFileToDataUrl,
} from './talkUtils';

interface LiveAiCallModalProps {
  open: boolean;
  isNe: boolean;
  callElapsed: number;
  callMuted: boolean;
  callPaused: boolean;
  callCameraOn: boolean;
  callCameraError: string | null;
  autoSpeak: boolean;
  sending: boolean;
  speakingId: string | null;
  latestAiTurn: ChatTurn | null;
  callVideoRef: RefObject<HTMLVideoElement | null>;
  onToggleCamera: () => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onToggleSpeaker: () => void;
  onInterruptSpeech: () => void;
  onSendMessage: (
    text: string,
    options?: { explicitImageDataUrl?: string; captureCam?: boolean },
  ) => Promise<void>;
  onEndCall: () => void;
}

/**
 * Full-screen AI Voice & Camera Call overlay.
 *
 * Always understands mixed English, Nepali, and Hindi automatically using
 * VAD-gated MediaRecorder -> /api/ai/transcribe (ElevenLabs Scribe -> Groq Whisper -> Gemini).
 *
 * Key reliability fixes:
 * - Per-recorder local chunk array prevents end-of-speech flushes from wiping recorded audio.
 * - Keeps MediaStream + AudioContext alive while unpaused/unmuted so turns never pop or drop first words.
 * - Dedicated Pause/Resume, tap-to-interrupt orb, Push-to-talk option, and in-call image upload.
 */
export function LiveAiCallModal({
  open,
  isNe,
  callElapsed,
  callMuted,
  callPaused,
  callCameraOn,
  callCameraError,
  autoSpeak,
  sending,
  speakingId,
  latestAiTurn,
  callVideoRef,
  onToggleCamera,
  onToggleMute,
  onTogglePause,
  onToggleSpeaker,
  onInterruptSpeech,
  onSendMessage,
  onEndCall,
}: LiveAiCallModalProps) {
  const [pushToTalk, setPushToTalk] = useState(false);
  const [holdingTalk, setHoldingTalk] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [callNotice, setCallNotice] = useState<string | null>(null);
  const [callDraft, setCallDraft] = useState('');
  const [level, setLevel] = useState(0);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRafRef = useRef<number | null>(null);
  const speechActiveRef = useRef(false);
  const lastVoiceAtRef = useRef(0);
  const utteranceStartRef = useRef(0);
  const startingRef = useRef(false);

  const openRef = useRef(open);
  const mutedRef = useRef(callMuted);
  const pausedRef = useRef(callPaused);
  const speakingRef = useRef(Boolean(speakingId));
  const sendingRef = useRef(sending);
  const transcribingRef = useRef(transcribing);
  const pushToTalkRef = useRef(pushToTalk);
  const holdingRef = useRef(holdingTalk);
  const cameraOnRef = useRef(callCameraOn);

  useEffect(() => { openRef.current = open; }, [open]);
  useEffect(() => { mutedRef.current = callMuted; }, [callMuted]);
  useEffect(() => { pausedRef.current = callPaused; }, [callPaused]);
  useEffect(() => { speakingRef.current = Boolean(speakingId); }, [speakingId]);
  useEffect(() => { sendingRef.current = sending; }, [sending]);
  useEffect(() => { transcribingRef.current = transcribing; }, [transcribing]);
  useEffect(() => { pushToTalkRef.current = pushToTalk; }, [pushToTalk]);
  useEffect(() => { holdingRef.current = holdingTalk; }, [holdingTalk]);
  useEffect(() => { cameraOnRef.current = callCameraOn; }, [callCameraOn]);

  useEffect(() => {
    if (!open) {
      setCallNotice(null);
      setLiveTranscript('');
      setHoldingTalk(false);
      setCallDraft('');
    }
  }, [open]);

  function stopRecorderOnly(discard = false) {
    if (recorderRef.current) {
      const old = recorderRef.current;
      recorderRef.current = null;
      try {
        if (discard) {
          old.ondataavailable = null;
          old.onstop = null;
        }
        if (old.state !== 'inactive') old.stop();
      } catch {
        // ignore
      }
    }
    if (discard) {
      speechActiveRef.current = false;
    }
  }

  function stopAllMic() {
    if (analyserRafRef.current) {
      cancelAnimationFrame(analyserRafRef.current);
      analyserRafRef.current = null;
    }
    stopRecorderOnly(true);
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => { /* ignore */ });
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    speechActiveRef.current = false;
    startingRef.current = false;
    setListening(false);
    setLevel(0);
    setLiveTranscript('');
  }

  async function transcribeBlobAndSend(blob: Blob) {
    if (blob.size < 1800) return;
    if (!openRef.current || mutedRef.current || pausedRef.current) return;
    setTranscribing(true);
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
      const text = String(json?.text || '').trim();
      if (text && openRef.current && !pausedRef.current && !mutedRef.current) {
        setLiveTranscript(text);
        await onSendMessage(text, { captureCam: cameraOnRef.current });
        setLiveTranscript('');
      }
    } catch {
      // keep call active silently on transient hiccup
    } finally {
      setTranscribing(false);
    }
  }

  function startSegmentRecorder(forceSendOnStop = false) {
    if (!streamRef.current || !openRef.current || mutedRef.current || pausedRef.current) return;
    const mime = pickSupportedAudioMime();
    // Local chunk buffer per recorder instance so async onstop never loses audio
    const localChunks: Blob[] = [];
    let hadSpeech = forceSendOnStop;

    try {
      const rec = mime
        ? new MediaRecorder(streamRef.current, { mimeType: mime })
        : new MediaRecorder(streamRef.current);

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          localChunks.push(ev.data);
          if (speechActiveRef.current) hadSpeech = true;
        }
      };

      rec.onstop = () => {
        const shouldSend = hadSpeech || speechActiveRef.current;
        if (localChunks.length > 0 && shouldSend) {
          const full = new Blob(localChunks, { type: rec.mimeType || 'audio/webm' });
          speechActiveRef.current = false;
          void transcribeBlobAndSend(full);
        }
      };

      recorderRef.current = rec;
      rec.start(250);
      utteranceStartRef.current = Date.now();
    } catch {
      // ignore unsupported transient state
    }
  }

  async function ensureMicStream() {
    if (streamRef.current || startingRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setCallNotice('Voice input is unavailable in this browser — type or share a photo below.');
      return;
    }
    if (!openRef.current || mutedRef.current || pausedRef.current) return;

    startingRef.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (!openRef.current || mutedRef.current || pausedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        startingRef.current = false;
        return;
      }
      streamRef.current = stream;
      setListening(true);
      setCallNotice(null);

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

      if (!pushToTalkRef.current || holdingRef.current) {
        startSegmentRecorder();
      }

      const tick = () => {
        if (!openRef.current || !audioCtxRef.current || !streamRef.current) return;
        analyser.getByteTimeDomainData(bins);
        let sumSq = 0;
        for (let i = 0; i < bins.length; i += 1) {
          const norm = (bins[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / bins.length);
        setLevel(Math.min(1, rms * 5.5));

        const now = Date.now();
        const busy = speakingRef.current || sendingRef.current || transcribingRef.current;

        if (!busy && !pausedRef.current && !mutedRef.current) {
          if (pushToTalkRef.current) {
            if (holdingRef.current && (!recorderRef.current || recorderRef.current.state === 'inactive')) {
              speechActiveRef.current = true;
              startSegmentRecorder(true);
            }
          } else {
            if (!recorderRef.current || recorderRef.current.state === 'inactive') {
              startSegmentRecorder();
            }
            if (rms > 0.032) {
              if (!speechActiveRef.current) {
                speechActiveRef.current = true;
                utteranceStartRef.current = now;
              }
              lastVoiceAtRef.current = now;
            } else if (
              speechActiveRef.current &&
              now - lastVoiceAtRef.current > 1300 &&
              now - utteranceStartRef.current > 600
            ) {
              stopRecorderOnly(false);
              startSegmentRecorder();
            } else if (!speechActiveRef.current && now - utteranceStartRef.current > 7500) {
              stopRecorderOnly(true);
              startSegmentRecorder();
            }
          }
        } else if (busy && recorderRef.current && recorderRef.current.state === 'recording') {
          // Discard echo while AI speaks without tearing down the mic stream
          stopRecorderOnly(true);
        }

        analyserRafRef.current = requestAnimationFrame(tick);
      };
      analyserRafRef.current = requestAnimationFrame(tick);
    } catch {
      setCallNotice('Microphone unavailable — allow mic access or type below.');
      setListening(false);
    } finally {
      startingRef.current = false;
    }
  }

  // Keep mic alive during the call; only close on hang-up, mute, or pause
  useEffect(() => {
    if (!open || callMuted || callPaused) {
      stopAllMic();
      return;
    }
    void ensureMicStream();
    return () => {
      stopAllMic();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, callMuted, callPaused]);

  function finishPushToTalk() {
    setHoldingTalk(false);
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      speechActiveRef.current = true;
      stopRecorderOnly(false);
    }
  }

  async function handleFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await resizeImageFileToDataUrl(file);
      await onSendMessage(
        isNe
          ? 'मैले पठाएको यो फोटो ध्यानपूर्वक हेरेर बुझाइदिनुहोस्।'
          : 'Please look carefully at this photo I just shared and explain it simply.',
        { explicitImageDataUrl: dataUrl },
      );
    } catch (err) {
      setCallNotice(err instanceof Error ? err.message : 'Could not read that image.');
    }
  }

  if (!open) return null;

  const voiceState: 'paused' | 'muted' | 'thinking' | 'speaking' | 'listening' | 'ptt' | 'ready' =
    callPaused
      ? 'paused'
      : callMuted
        ? 'muted'
        : sending || transcribing
          ? 'thinking'
          : speakingId
            ? 'speaking'
            : pushToTalk && !holdingTalk
              ? 'ptt'
              : listening
                ? 'listening'
                : 'ready';

  const statusLabel =
    voiceState === 'paused'
      ? isNe ? 'रोकिएको' : 'Paused'
      : voiceState === 'muted'
        ? isNe ? 'म्युट' : 'Muted'
        : voiceState === 'thinking'
          ? transcribing
            ? isNe ? 'शब्द बुझ्दैछु…' : 'Hearing you…'
            : isNe ? 'सोच्दैछु…' : 'Thinking…'
          : voiceState === 'speaking'
            ? isNe ? 'बोल्दैछु…' : 'Speaking…'
            : voiceState === 'ptt'
              ? isNe ? 'बोल्न थिचिरहनुस्' : 'Hold orb to speak'
              : voiceState === 'listening'
                ? isNe ? 'सुन्दैछु' : 'Listening'
                : isNe ? 'तयार' : 'Connected';

  const orbScale = voiceState === 'listening' ? 1 + level * 0.16 : 1;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Live AI voice and camera call"
      className="fixed inset-0 z-50 flex flex-col justify-between overflow-hidden bg-[#0c1b17] text-white"
    >
      {callCameraOn && (
        <video
          ref={callVideoRef}
          autoPlay
          playsInline
          muted
          className="absolute inset-0 h-full w-full object-cover opacity-85"
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#06110e]/80 via-[#06110e]/25 to-[#06110e]/92" />

      {/* Clean Header: Title/Status + Auto-listen / Push-to-talk + Camera Check */}
      <header className="relative z-10 flex flex-wrap items-center justify-between gap-3 px-5 pt-5 sm:px-7">
        <div>
          <p className="text-[18px] font-semibold tracking-[-0.015em]">
            {isNe ? 'स्वास्थ्यसाथी AI' : 'SwasthyaSathi Live'}
          </p>
          <p className="mt-0.5 text-[13px] text-white/75 tabular-nums">
            {statusLabel} · {formatTimer(callElapsed)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setHoldingTalk(false);
              setPushToTalk((v) => !v);
            }}
            className={`rounded-full px-3 py-1.5 text-[11px] font-semibold backdrop-blur-md transition-colors ${
              pushToTalk ? 'bg-[#34d399] text-[#062119]' : 'bg-white/12 text-white/85 hover:bg-white/20'
            }`}
          >
            {pushToTalk ? 'Push-to-talk' : 'Auto-listen'}
          </button>

          {callCameraOn && (
            <button
              type="button"
              onClick={() =>
                void onSendMessage(
                  isNe
                    ? 'क्यामेरामा देखिएको औषधि के हो र खाना अघि वा पछि कहिले खाने?'
                    : 'What medicine or item am I showing on the camera? Tell me clearly when to take it — before or after food.',
                  { captureCam: true },
                )
              }
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-accent)] px-3.5 py-1.5 text-[12px] font-semibold text-white shadow-lg hover:bg-[var(--color-accent-hover)]"
            >
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isNe ? 'फोटो जाँच' : 'Check item'}</span>
            </button>
          )}
        </div>
      </header>

      {/* Center Animated Voice Orb */}
      {!callCameraOn && (
        <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-6">
          <button
            type="button"
            onClick={() => {
              if (speakingId) {
                onInterruptSpeech();
              } else if (callPaused) {
                onTogglePause();
              } else if (callMuted) {
                onToggleMute();
              } else if (!pushToTalk) {
                void ensureMicStream();
              }
            }}
            onPointerDown={() => {
              if (pushToTalk && !callPaused && !callMuted) {
                if (speakingId) onInterruptSpeech();
                setHoldingTalk(true);
                speechActiveRef.current = true;
                startSegmentRecorder(true);
              }
            }}
            onPointerUp={() => {
              if (pushToTalk) finishPushToTalk();
            }}
            onPointerLeave={() => {
              if (pushToTalk && holdingTalk) finishPushToTalk();
            }}
            aria-label={
              speakingId
                ? 'Tap to interrupt AI and speak'
                : callPaused
                  ? 'Tap to resume live call'
                  : pushToTalk
                    ? 'Hold to speak'
                    : 'Tap to listen'
            }
            className="relative flex h-40 w-40 items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#6ee7b7]"
          >
            {(voiceState === 'listening' || voiceState === 'speaking') && (
              <span
                aria-hidden="true"
                className="voice-ring absolute inset-0 rounded-full bg-[#34d399]/25"
              />
            )}
            <div
              style={{ transform: `scale(${orbScale})` }}
              className={`relative flex h-28 w-28 items-center justify-center rounded-full transition-all duration-150 ${
                voiceState === 'paused'
                  ? 'bg-[#3b331c] ring-2 ring-amber-400/50'
                  : voiceState === 'speaking'
                    ? 'bg-[#0f6e56] shadow-[0_0_42px_rgba(52,211,153,0.45)]'
                    : voiceState === 'listening'
                      ? 'bg-[#14473a] shadow-[0_0_36px_rgba(52,211,153,0.35)]'
                      : 'bg-[#173028]'
              }`}
            >
              {voiceState === 'speaking' ? (
                <span className="flex items-center gap-1.5" aria-hidden="true">
                  <span className="voice-bar h-6 w-1.5 rounded-full bg-white" />
                  <span className="voice-bar h-11 w-1.5 rounded-full bg-white" style={{ animationDelay: '150ms' }} />
                  <span className="voice-bar h-6 w-1.5 rounded-full bg-white" style={{ animationDelay: '300ms' }} />
                </span>
              ) : voiceState === 'thinking' ? (
                <Sparkles className="h-10 w-10 animate-pulse text-[#6ee7b7]" aria-hidden="true" />
              ) : voiceState === 'paused' ? (
                <Pause className="h-9 w-9 text-amber-300" aria-hidden="true" />
              ) : (
                <Mic className="h-10 w-10 text-white" aria-hidden="true" />
              )}
            </div>
          </button>
          <p className="mt-4 text-[12px] text-white/65">
            {voiceState === 'speaking'
              ? isNe ? 'बोल्न बीचमै ट्याप गर्नुहोस्' : 'Tap orb to interrupt and speak'
              : voiceState === 'paused'
                ? isNe ? 'फेरि सुरु गर्न ट्याप गर्नुहोस्' : 'Tap to resume listening'
                : pushToTalk
                  ? isNe ? 'बोल्न थिचिरहनुहोस्' : 'Hold while speaking, release to send'
                  : isNe ? 'स्वाभाविक रूपमा बोल्नुहोस्…' : 'Speak naturally — I am listening'}
          </p>
        </div>
      )}

      {/* Captions + Quick Type + Controls */}
      <div className="relative z-10 space-y-4 px-5 pb-7 pt-3 sm:px-8">
        <div className="mx-auto max-w-xl space-y-2 text-center">
          {liveTranscript && (
            <p className="inline-block rounded-2xl bg-white/15 px-4 py-2 text-[14px] text-white backdrop-blur-md">
              “{liveTranscript}”
            </p>
          )}
          {latestAiTurn && (
            <p className="max-h-28 overflow-y-auto rounded-2xl bg-black/50 px-4 py-2.5 text-[14px] leading-relaxed text-white/95 backdrop-blur-md">
              {latestAiTurn.id === 'welcome-turn'
                ? isNe
                  ? 'सुन्दैछु — औषधि, रिपोर्ट वा बीमाबारे सोध्नुहोस्।'
                  : 'Listening — ask about your medicines, reports, or insurance.'
                : latestAiTurn.text}
            </p>
          )}
          {(callNotice || callCameraError) && (
            <p className="rounded-xl border border-white/15 bg-white/10 px-3.5 py-2 text-[12px] text-white/85 backdrop-blur-md">
              {callNotice || callCameraError}
            </p>
          )}
        </div>

        {/* Quick Type + Photo Share inside call */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!callDraft.trim()) return;
            const msg = callDraft.trim();
            setCallDraft('');
            void onSendMessage(msg, { captureCam: callCameraOn });
          }}
          className="mx-auto flex max-w-md items-center gap-2 rounded-full bg-white/12 p-1 pl-2 backdrop-blur-md"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => void handleFileSelected(e)}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Share photo in call"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          >
            <ImagePlus className="h-4 w-4" aria-hidden="true" />
          </button>
          <input
            aria-label="Speak or type during call"
            value={callDraft}
            onChange={(e) => setCallDraft(e.target.value)}
            placeholder={isNe ? 'लेखेर पनि पठाउन सक्नुहुन्छ…' : 'Type a question…'}
            className="h-9 flex-1 bg-transparent text-[13px] text-white placeholder:text-white/60 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!callDraft.trim() || sending}
            aria-label="Send in call"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0f6e56] text-white disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </form>

        {/* Bottom Dock: Camera · Pause/Resume · Mute · Speaker · End */}
        <div className="flex flex-wrap items-center justify-center gap-3.5 sm:gap-5">
          <button
            type="button"
            onClick={onToggleCamera}
            aria-label={callCameraOn ? 'Turn camera off' : 'Turn camera on'}
            aria-pressed={callCameraOn}
            className={`flex h-13 w-13 items-center justify-center rounded-full transition-colors sm:h-14 sm:w-14 ${
              callCameraOn ? 'bg-white text-[#0c1b17]' : 'bg-white/18 text-white hover:bg-white/28'
            }`}
          >
            {callCameraOn ? <Video className="h-5 w-5" aria-hidden="true" /> : <VideoOff className="h-5 w-5" aria-hidden="true" />}
          </button>

          <button
            type="button"
            onClick={onTogglePause}
            aria-label={callPaused ? 'Resume live call' : 'Pause live call'}
            aria-pressed={callPaused}
            className={`flex h-13 w-13 items-center justify-center rounded-full transition-colors sm:h-14 sm:w-14 ${
              callPaused ? 'bg-amber-400 text-[#0c1b17]' : 'bg-white/18 text-white hover:bg-white/28'
            }`}
          >
            {callPaused ? <Play className="h-5 w-5" aria-hidden="true" /> : <Pause className="h-5 w-5" aria-hidden="true" />}
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={callMuted ? 'Unmute microphone' : 'Mute microphone'}
            aria-pressed={callMuted}
            className={`flex h-13 w-13 items-center justify-center rounded-full transition-colors sm:h-14 sm:w-14 ${
              callMuted ? 'bg-white text-[#0c1b17]' : 'bg-white/18 text-white hover:bg-white/28'
            }`}
          >
            {callMuted ? <MicOff className="h-5 w-5" aria-hidden="true" /> : <Mic className="h-5 w-5" aria-hidden="true" />}
          </button>

          <button
            type="button"
            onClick={onToggleSpeaker}
            aria-label={autoSpeak ? 'Mute AI speaker' : 'Enable AI speaker'}
            aria-pressed={autoSpeak}
            className={`flex h-13 w-13 items-center justify-center rounded-full transition-colors sm:h-14 sm:w-14 ${
              !autoSpeak ? 'bg-white text-[#0c1b17]' : 'bg-white/18 text-white hover:bg-white/28'
            }`}
          >
            {autoSpeak ? <Volume2 className="h-5 w-5" aria-hidden="true" /> : <VolumeX className="h-5 w-5" aria-hidden="true" />}
          </button>

          <button
            type="button"
            onClick={() => {
              stopAllMic();
              onEndCall();
            }}
            aria-label="End live call"
            className="flex h-14 w-14 items-center justify-center rounded-full bg-[#e11d48] text-white shadow-lg transition-transform hover:bg-[#be123c] active:scale-95 sm:h-16 sm:w-16"
          >
            <PhoneOff className="h-6 w-6" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
