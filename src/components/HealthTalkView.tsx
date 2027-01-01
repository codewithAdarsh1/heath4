import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import {
  Camera,
  ChevronDown,
  ImagePlus,
  Loader2,
  Mic,
  Phone,
  RotateCcw,
  Send,
  Video,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { detectEmergencyRedFlags, detectInputLanguage, detectMixedLanguage } from '../lib/clinicalEngine';
import { buildLocalHybridReply, buildRagSources, retrieveMedicalKnowledge, retrievePatientContextChunks } from '../lib/ragEngine';
import type { ChatTurn } from '../lib/types';
import { ChatMessageBubble } from './talk/ChatMessageBubble';
import { LiveAiCallModal } from './talk/LiveAiCallModal';
import { VisitListenModal } from './talk/VisitListenModal';
import {
  captureVideoFrameSafe,
  pickSweetFemaleVoice,
  resizeImageFileToDataUrl,
} from './talk/talkUtils';

const QUICK_PROMPTS_EN = [
  'When do I take Thyronorm?',
  'malai fever cha, paracetamol kab lena chahiye?',
  'How much insurance is left?',
  'What foods should I avoid?',
];

const QUICK_PROMPTS_NE = [
  'Thyronorm कहिले खाने?',
  'कुन-कुन खाना बार्नुपर्छ?',
  'बीमामा कति पैसा बाँकी छ?',
  'ज्वरो आउँदा के गर्ने?',
];

export function HealthTalkView() {
  const {
    data,
    activeUser,
    language,
    createDoctorThread,
    refineConsultation,
    setActiveView,
  } = useApp();

  const isNe = language === 'ne';
  const patientId = activeUser?.id || data.users.find((u) => u.role === 'patient')?.id;
  const patientMeds = useMemo(
    () => (data.medicines || []).filter((m) => m.patientId === patientId),
    [data.medicines, patientId],
  );
  const patientDocs = useMemo(
    () => data.documents.filter((d) => d.patientId === patientId),
    [data.documents, patientId],
  );
  const patientDataset = useMemo(
    () => data.dataset.filter((d) => d.patientId === patientId),
    [data.dataset, patientId],
  );
  const patientThreads = useMemo(
    () => (data.threads || []).filter((t) => t.patientId === patientId),
    [data.threads, patientId],
  );
  const remainingInsurance = Math.max(0, data.insurance.annualLimit - data.insurance.usedAmount);
  const hasRecords = patientDocs.length > 0 || patientMeds.length > 0;
  const effectiveMode: 'new_patient' | 'with_records' = hasRecords ? 'with_records' : 'new_patient';

  const storageKey = `swasthya_talk_${patientId || 'guest'}`;
  const cacheKey = `swasthya_rag_cache_${patientId || 'guest'}`;

  // Cache lightweight patient context for instant offline fallback
  useEffect(() => {
    try {
      localStorage.setItem(
        cacheKey,
        JSON.stringify({
          meds: patientMeds,
          docs: patientDocs,
          dataset: patientDataset.slice(0, 12),
          threads: patientThreads.slice(0, 8),
          remainingInsurance,
        }),
      );
    } catch {
      // ignore storage quota
    }
  }, [cacheKey, patientDataset, patientDocs, patientMeds, patientThreads, remainingInsurance]);

  const welcomeTurn = useMemo<ChatTurn>(
    () => ({
      id: 'welcome-turn',
      role: 'assistant',
      timestamp: new Date().toISOString(),
      mode: effectiveMode,
      language,
      text: hasRecords
        ? isNe
          ? `नमस्ते ${activeUser?.fullName?.split(' ')[0] || ''} — मलाई तपाईंको ${patientMeds.length} वटा दैनिक औषधि, ${patientDocs.length} वटा रिपोर्ट र बीमा (NPR ${remainingInsurance.toLocaleString()} बाँकी) याद छ। बोल्नुहोस्, लेख्नुहोस्, वा फोटो पठाउनुहोस्।`
          : `Hi ${activeUser?.fullName?.split(' ')[0] || 'there'} — I remember your ${patientMeds.length} daily medicines, ${patientDocs.length} records, and insurance (NPR ${remainingInsurance.toLocaleString()} left). Talk, type, or share a photo anytime.`
        : isNe
          ? 'स्वागत छ! रिपोर्ट कार्ड बिना नै सोध्नुहोस् वा फोटो पठाउनुहोस्।'
          : 'Welcome! No report card needed. Talk, type, or share a photo anytime.',
    }),
    [activeUser?.fullName, effectiveMode, hasRecords, isNe, language, patientDocs.length, patientMeds.length, remainingInsurance],
  );

  const [messages, setMessages] = useState<ChatTurn[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as ChatTurn[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return [welcomeTurn];
  });

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as ChatTurn[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setMessages(parsed);
          return;
        }
      }
    } catch {
      // ignore
    }
    setMessages([welcomeTurn]);
  }, [storageKey, welcomeTurn]);

  useEffect(() => {
    try {
      // Strip large base64 previews from localStorage persistence to stay well under quota
      const compact = messages.slice(-40).map((m) => ({
        ...m,
        imagePreviewUrl: m.imagePreviewUrl && m.imagePreviewUrl.length > 180_000 ? undefined : m.imagePreviewUrl,
      }));
      localStorage.setItem(storageKey, JSON.stringify(compact));
    } catch {
      // ignore
    }
  }, [messages, storageKey]);

  const [input, setInput] = useState('');
  const [attachedImage, setAttachedImage] = useState<string>('');
  const [sending, setSending] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [showJumpDown, setShowJumpDown] = useState(false);
  const [sendingDoctorTurnId, setSendingDoctorTurnId] = useState<string | null>(null);
  const [dismissedEscalationIds, setDismissedEscalationIds] = useState<Record<string, boolean>>({});

  // Full-screen live AI call & camera states
  const [aiCallOpen, setAiCallOpen] = useState(false);
  const [callElapsed, setCallElapsed] = useState(0);
  const [callMuted, setCallMuted] = useState(false);
  const [callPaused, setCallPaused] = useState(false);
  const [callCameraOn, setCallCameraOn] = useState(false);
  const [callCameraError, setCallCameraError] = useState<string | null>(null);
  const [chatCameraOn, setChatCameraOn] = useState(false);
  const [visitOpen, setVisitOpen] = useState(false);

  const callVideoRef = useRef<HTMLVideoElement | null>(null);
  const chatVideoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const unlockedAudioRef = useRef<HTMLAudioElement | null>(null);
  const speakWatchdogRef = useRef<number | null>(null);
  const threadScrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const aiCallOpenRef = useRef(false);
  const autoSpeakRef = useRef(true);
  const callPausedRef = useRef(false);
  const messagesRef = useRef(messages);

  useEffect(() => { aiCallOpenRef.current = aiCallOpen; }, [aiCallOpen]);
  useEffect(() => { autoSpeakRef.current = autoSpeak; }, [autoSpeak]);
  useEffect(() => { callPausedRef.current = callPaused; }, [callPaused]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);

  const anyCameraWanted = (aiCallOpen && callCameraOn) || (!aiCallOpen && chatCameraOn);

  useEffect(() => {
    if (!aiCallOpen || callPaused) return;
    const id = window.setInterval(() => setCallElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [aiCallOpen, callPaused]);

  // Manage shared webcam stream cleanly across inline preview & full-screen call
  useEffect(() => {
    let active = true;
    if (!anyCameraWanted) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      if (callVideoRef.current) callVideoRef.current.srcObject = null;
      if (chatVideoRef.current) chatVideoRef.current.srcObject = null;
      return;
    }

    setCallCameraError(null);
    const attach = (stream: MediaStream) => {
      if (callVideoRef.current) {
        callVideoRef.current.srcObject = stream;
        void callVideoRef.current.play().catch(() => { /* ignore */ });
      }
      if (chatVideoRef.current) {
        chatVideoRef.current.srcObject = stream;
        void chatVideoRef.current.play().catch(() => { /* ignore */ });
      }
    };

    if (streamRef.current) {
      attach(streamRef.current);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setCallCameraError('Camera is unavailable in this browser. Use the photo upload icon instead.');
      return;
    }

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((stream) => {
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        attach(stream);
      })
      .catch(() => {
        if (active) {
          setCallCameraError('Camera permission denied — tap the photo icon to upload an image instead.');
          setCallCameraOn(false);
          setChatCameraOn(false);
        }
      });

    return () => {
      active = false;
    };
  }, [anyCameraWanted, aiCallOpen]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      stopAudio();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function scrollToBottom(behavior: ScrollBehavior = 'smooth') {
    const el = threadScrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }

  useEffect(() => {
    scrollToBottom(messages.length <= 2 ? 'auto' : 'smooth');
  }, [messages.length, sending]);

  function clearSpeakWatchdog() {
    if (speakWatchdogRef.current) {
      window.clearTimeout(speakWatchdogRef.current);
      speakWatchdogRef.current = null;
    }
  }

  function stopAudio() {
    clearSpeakWatchdog();
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingId(null);
  }

  function armSpeakWatchdog(textLength: number) {
    clearSpeakWatchdog();
    // Safety release ensures live mic can NEVER stay permanently paused even if a browser drops onend
    const maxMs = Math.min(28000, Math.max(9000, textLength * 110));
    speakWatchdogRef.current = window.setTimeout(() => {
      stopAudio();
    }, maxMs);
  }

  function playBrowserSweetVoice(text: string, langHint: 'en' | 'ne' | 'hi' | 'mixed') {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      stopAudio();
      return;
    }
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(text);
    const targetLang = langHint === 'ne' ? 'ne-NP' : langHint === 'hi' ? 'hi-IN' : 'en-US';
    utt.lang = targetLang;
    const voice = pickSweetFemaleVoice(targetLang);
    if (voice) utt.voice = voice;
    utt.pitch = 1.06;
    utt.rate = 0.98;
    armSpeakWatchdog(text.length);
    utt.onend = () => {
      clearSpeakWatchdog();
      setSpeakingId(null);
    };
    utt.onerror = () => {
      clearSpeakWatchdog();
      setSpeakingId(null);
    };
    window.speechSynthesis.speak(utt);
  }

  async function speakText(turn: ChatTurn) {
    if (speakingId === turn.id && !aiCallOpenRef.current) {
      stopAudio();
      return;
    }
    stopAudio();
    const detected = turn.detectedLanguage || detectMixedLanguage(turn.text, 'auto');
    setSpeakingId(turn.id);
    armSpeakWatchdog(turn.text.length + 30);

    try {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 7500);
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: turn.text,
          language: detected,
          voice: 'Aoede',
        }),
        signal: controller.signal,
      });
      window.clearTimeout(timeoutId);
      if (res.status === 200) {
        const json = await res.json();
        const audio = unlockedAudioRef.current || new Audio();
        audio.src = `data:${json.mimeType};base64,${json.data}`;
        audio.currentTime = 0;
        audioRef.current = audio;
        audio.onended = () => {
          clearSpeakWatchdog();
          audioRef.current = null;
          setSpeakingId(null);
        };
        audio.onerror = () => {
          audioRef.current = null;
          playBrowserSweetVoice(turn.text, detected);
        };
        await audio.play();
        return;
      }
    } catch {
      // smooth fallback to browser multilingual voice
    }
    playBrowserSweetVoice(turn.text, detected);
  }

  function answerSilentlyFromLocalRag(query: string): ChatTurn {
    const kbMatches = retrieveMedicalKnowledge(query, 3);
    const recordChunks = retrievePatientContextChunks({
      query,
      patientMeds,
      patientDocs,
      patientDataset,
      patientThreads,
      insurance: data.insurance,
      topK: 3,
    });
    const effectiveLang = detectInputLanguage(query, language);
    const local = buildLocalHybridReply({
      query,
      language: effectiveLang,
      patientMeds,
      patientDocs,
      remainingInsurance,
      matches: kbMatches,
      recordChunks,
    });
    return {
      id: `local-${Date.now()}`,
      role: 'assistant',
      text: local.reply,
      timestamp: new Date().toISOString(),
      mode: effectiveMode,
      language: effectiveLang,
      detectedLanguage: detectMixedLanguage(query, 'auto'),
      sources: buildRagSources(kbMatches, recordChunks),
      followUpQuestions: local.followUpQuestions,
      suggestedActions: local.suggestedActions,
      emergency: detectEmergencyRedFlags(query).isEmergency ? detectEmergencyRedFlags(query) : null,
    };
  }

  async function sendMessage(
    rawText: string,
    options: { explicitImageDataUrl?: string; captureCam?: boolean } = {},
  ) {
    const query = rawText.trim();
    const shouldCaptureCam = options.captureCam ?? (!options.explicitImageDataUrl && anyCameraWanted);
    let frame = options.explicitImageDataUrl || attachedImage || '';

    if (!frame && shouldCaptureCam) {
      const videoEl = aiCallOpenRef.current ? callVideoRef.current : chatVideoRef.current;
      frame = await captureVideoFrameSafe(videoEl, 950);
    }

    if (!query && !frame) return;

    stopAudio();
    setApiError(null);
    setInput('');
    if (!options.explicitImageDataUrl) setAttachedImage('');

    const userTurn: ChatTurn = {
      id: `u-${Date.now()}`,
      role: 'user',
      text:
        query ||
        (isNe
          ? 'यो फोटो वा क्यामेरामा देखिएको औषधि/रिपोर्ट बारे बताउनुहोस्।'
          : 'What medicine or report am I showing? Explain simply when to take it and what to watch for.'),
      timestamp: new Date().toISOString(),
      mode: frame ? 'camera' : effectiveMode,
      imagePreviewUrl: frame || undefined,
    };

    const nextHistory = [...messagesRef.current, userTurn];
    setMessages(nextHistory);
    setSending(true);

    if (typeof navigator !== 'undefined' && navigator.onLine === false && !frame) {
      const localTurn = answerSilentlyFromLocalRag(query);
      setMessages((prev) => [...prev, localTurn]);
      setSending(false);
      if (autoSpeakRef.current && aiCallOpenRef.current && !callPausedRef.current) void speakText(localTurn);
      return;
    }

    try {
      const res = await fetch('/api/ai/talk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: query,
          patientId,
          mode: effectiveMode,
          language,
          languageMode: 'auto',
          cameraFrameDataUrl: frame,
          history: nextHistory.slice(-14).map((m) => ({
            role: m.role,
            text: m.text,
            senderName: m.senderName,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not reach Health Talk.');

      const replyTurn: ChatTurn = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: json.reply,
        timestamp: new Date().toISOString(),
        mode: json.mode || effectiveMode,
        language: json.detectedLanguage || language,
        detectedLanguage: json.detectedMixLanguage || detectMixedLanguage(query, 'auto'),
        sources: Array.isArray(json.sources) ? json.sources : [],
        followUpQuestions: Array.isArray(json.followUpQuestions) ? json.followUpQuestions : [],
        suggestedActions: Array.isArray(json.suggestedActions) ? json.suggestedActions : [],
        emergency: json.emergency?.isEmergency ? json.emergency : null,
        doctorEscalation: json.doctorEscalation?.needed ? json.doctorEscalation : null,
      };
      setMessages((prev) => [...prev, replyTurn]);
      if (autoSpeakRef.current && aiCallOpenRef.current && !callPausedRef.current) {
        void speakText(replyTurn);
      }
    } catch (err) {
      if (!frame) {
        const localTurn = answerSilentlyFromLocalRag(query);
        setMessages((prev) => [...prev, localTurn]);
        if (autoSpeakRef.current && aiCallOpenRef.current && !callPausedRef.current) {
          void speakText(localTurn);
        }
      } else {
        setApiError(
          err instanceof Error
            ? err.message
            : 'Unable to analyze the image right now. Please try again.',
        );
      }
    } finally {
      setSending(false);
    }
  }

  async function handleChatImageSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await resizeImageFileToDataUrl(file);
      setAttachedImage(dataUrl);
      setApiError(null);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Could not load that image.');
    }
  }

  function startAiCall(withCamera: boolean) {
    stopAudio();
    // Unlock audio inside user gesture so browsers allow ElevenLabs / Gemini audio autoplay
    try {
      if (!unlockedAudioRef.current) unlockedAudioRef.current = new Audio();
      unlockedAudioRef.current.src =
        'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
      void unlockedAudioRef.current.play().catch(() => { /* ignore */ });
      if ('speechSynthesis' in window) window.speechSynthesis.getVoices();
    } catch {
      // ignore
    }
    setCallElapsed(0);
    setCallMuted(false);
    setCallPaused(false);
    setCallCameraOn(withCamera);
    setCallCameraError(null);
    setAiCallOpen(true);
  }

  function canChatWithDoctorId(doctorId: string): boolean {
    const doc = data.users.find((u) => u.id === doctorId);
    if (!doc) return false;
    if (doc.chatAllowed) return true;
    return data.appointments.some(
      (a) => a.patientId === patientId && a.doctorId === doctorId && a.chatAllowed !== false && a.status !== 'cancelled',
    );
  }

  async function handleConfirmSendToDoctor(turn: ChatTurn) {
    if (!turn.doctorEscalation) return;
    const esc = turn.doctorEscalation;
    setSendingDoctorTurnId(turn.id);
    try {
      const brief = `Patient: ${activeUser?.fullName || 'Patient'}. Daily medicines: ${patientMeds.map((m) => `${m.name} ${m.strength} (${m.time})`).join(', ') || 'None'}. Reports: ${patientDocs.map((d) => d.problemTitle).join(', ') || 'None'}. Allergies: ${(activeUser?.allergies || []).join(', ') || 'None'}.`;
      const thread = await createDoctorThread({
        doctorId: esc.doctorId,
        topic: esc.topic,
        message: esc.draftMessage,
        aiContextBrief: brief,
      });
      setMessages((prev) => [
        ...prev.map((m) => (m.id === turn.id ? { ...m, escalationSentThreadId: thread.id } : m)),
        {
          id: `esc-ack-${Date.now()}`,
          role: 'assistant',
          mode: effectiveMode,
          timestamp: new Date().toISOString(),
          language,
          text: isNe
            ? `मैले तपाईंको अनुमतिमा ${esc.doctorName} लाई सन्देश पठाइसकें। डाक्टरले जवाफ दिनुभएपछि म यहीँ सूचना दिनेछु।`
            : `Sent to ${esc.doctorName} with your summary. As soon as they reply, I will pop up a notification with a plain-language summary.`,
        },
      ]);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Could not send message to doctor.');
    } finally {
      setSendingDoctorTurnId(null);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if ((!input.trim() && !attachedImage) || sending) return;
    void sendMessage(input);
  }

  function handleResetChat() {
    stopAudio();
    setMessages([welcomeTurn]);
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
  }

  const latestAiTurn = [...messages].reverse().find((m) => m.role === 'assistant') || null;
  const quickPrompts = isNe ? QUICK_PROMPTS_NE : QUICK_PROMPTS_EN;

  return (
    <div className="mx-auto flex h-[calc(100dvh-56px)] max-w-[820px] flex-col bg-[#fafbfb] md:h-[calc(100dvh-56px)]">
      {/* Clean Single-Row Talk Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#e8eeeb] bg-white px-4 py-2.5 sm:px-6">
        <h1 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[var(--color-ink)]">
          {isNe ? 'स्वास्थ्यसाथी कुराकानी' : 'Health Talk'}
        </h1>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setVisitOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#dfe7e3] bg-white px-3 py-1.5 text-[12px] font-medium text-[var(--color-ink)] hover:border-[var(--color-accent)]"
          >
            <Mic className="h-3.5 w-3.5 text-[var(--color-accent)]" aria-hidden="true" />
            <span className="hidden sm:inline">{isNe ? 'भेट रेकर्ड' : 'Visit Listen'}</span>
          </button>

          <button
            type="button"
            onClick={() => startAiCall(true)}
            aria-label="Start live video call with AI"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#dfe7e3] bg-white text-[var(--color-ink)] hover:border-[var(--color-accent)]"
          >
            <Video className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => startAiCall(false)}
            aria-label="Start live voice call with AI"
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-accent)] px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-[var(--color-accent-hover)]"
          >
            <Phone className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isNe ? 'कल' : 'Live Call'}</span>
          </button>

          <button
            type="button"
            onClick={handleResetChat}
            aria-label="Start fresh conversation"
            title="New chat"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--color-ink-subtle)] hover:bg-[#f1f5f3] hover:text-[var(--color-ink)]"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Scrollable Chat Messages */}
      <div className="relative flex-1 overflow-hidden">
        <div
          ref={threadScrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            setShowJumpDown(el.scrollHeight - el.scrollTop - el.clientHeight > 140);
          }}
          className="h-full space-y-4 overflow-y-auto px-4 py-5 sm:px-6"
        >
          {messages.map((turn) => (
            <ChatMessageBubble
              key={turn.id}
              turn={turn}
              isNe={isNe}
              speakingId={speakingId}
              sendingDoctorTurnId={sendingDoctorTurnId}
              dismissedEscalation={Boolean(dismissedEscalationIds[turn.id])}
              canChatWithDoctor={canChatWithDoctorId}
              onSpeak={(t) => void speakText(t)}
              onFollowUp={(q) => void sendMessage(q)}
              onConfirmDoctorSend={(t) => void handleConfirmSendToDoctor(t)}
              onDismissDoctorSend={(id) =>
                setDismissedEscalationIds((prev) => ({ ...prev, [id]: true }))
              }
              onOpenDoctorMessages={() => setActiveView('messages')}
            />
          ))}

          {sending && (
            <div className="flex justify-start">
              <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-md border border-[#e6ece9] bg-white px-4 py-2.5 text-[13px] text-[var(--color-ink-muted)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--color-accent)]" aria-hidden="true" />
                <span>{isNe ? 'सोच्दैछु…' : 'Thinking…'}</span>
              </div>
            </div>
          )}

          {apiError && (
            <div className="rounded-2xl border border-[#fecdd3] bg-[var(--color-danger-soft)] px-4 py-2.5 text-[13px] text-[var(--color-danger)]">
              {apiError}
            </div>
          )}

          {messages.length === 1 && !sending && (
            <div className="flex flex-wrap gap-2 pt-2">
              {quickPrompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => void sendMessage(p)}
                  className="rounded-full border border-[#e0e8e4] bg-white px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--color-ink-muted)] transition-colors hover:border-[var(--color-accent)] hover:text-[var(--color-ink)]"
                >
                  {p}
                </button>
              ))}
            </div>
          )}
        </div>

        {showJumpDown && (
          <button
            type="button"
            onClick={() => scrollToBottom('smooth')}
            aria-label="Jump to latest message"
            className="absolute bottom-3 right-5 flex h-8 w-8 items-center justify-center rounded-full border border-[#dfe7e3] bg-white text-[var(--color-ink)] shadow-sm"
          >
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Inline Camera Preview when toggled inside chat */}
      {!aiCallOpen && chatCameraOn && (
        <div className="relative mx-4 mb-2 overflow-hidden rounded-2xl border border-[#dce6e1] bg-[#0c1b17] sm:mx-6">
          <video
            ref={chatVideoRef}
            autoPlay
            playsInline
            muted
            className="max-h-[180px] w-full object-cover"
          />
          <button
            type="button"
            onClick={() => setChatCameraOn(false)}
            aria-label="Close inline camera"
            className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Selected Photo Preview Strip */}
      {attachedImage && (
        <div className="mx-4 mb-2 flex items-center gap-3 rounded-2xl border border-[#dce6e1] bg-white p-2 sm:mx-6">
          <img
            src={attachedImage}
            alt="Image ready to send"
            className="h-12 w-12 rounded-xl object-cover"
          />
          <p className="flex-1 text-[12.5px] text-[var(--color-ink-muted)]">
            {isNe ? 'फोटो तयार छ — प्रश्न लेखेर वा सीधै पठाउनुहोस्।' : 'Image attached — add a question or tap Send.'}
          </p>
          <button
            type="button"
            onClick={() => setAttachedImage('')}
            aria-label="Remove attached photo"
            className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-[#f2f5f3]"
          >
            <X className="h-4 w-4 text-[var(--color-ink-subtle)]" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Clean Sticky Composer Bar (Upload + Camera + Mixed Input + Send) */}
      <form
        onSubmit={handleSubmit}
        className="shrink-0 border-t border-[#e8eeeb] bg-white px-4 pb-20 pt-2.5 md:pb-3.5 sm:px-6"
      >
        <div className="flex items-center gap-2 rounded-full border border-[#dce5e0] bg-[#fafbfb] p-1 pl-2 focus-within:border-[var(--color-accent)]">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void handleChatImageSelect(e)}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Upload photo of medicine, X-ray, or report"
            title="Upload photo"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--color-ink-muted)] hover:bg-[#eef3f0] hover:text-[var(--color-ink)]"
          >
            <ImagePlus className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setChatCameraOn((v) => !v)}
            aria-label={chatCameraOn ? 'Close camera preview' : 'Open camera to scan medicine'}
            aria-pressed={chatCameraOn}
            title="Camera scan"
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
              chatCameraOn
                ? 'bg-[var(--color-accent)] text-white'
                : 'text-[var(--color-ink-muted)] hover:bg-[#eef3f0] hover:text-[var(--color-ink)]'
            }`}
          >
            <Camera className="h-4 w-4" aria-hidden="true" />
          </button>

          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={isNe ? 'औषधि, रिपोर्ट वा लक्षण सोध्नुहोस्…' : 'Ask anything, or attach a photo…'}
            className="h-9 flex-1 bg-transparent text-[14px] text-[var(--color-ink)] placeholder:text-[var(--color-ink-subtle)] focus:outline-none"
          />

          <button
            type="submit"
            disabled={(!input.trim() && !attachedImage && !chatCameraOn) || sending}
            aria-label="Send message"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent)] text-white transition-colors hover:bg-[var(--color-accent-hover)] disabled:opacity-40"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </form>

      {/* Full-Screen Live AI Voice & Camera Call */}
      <LiveAiCallModal
        open={aiCallOpen}
        isNe={isNe}
        callElapsed={callElapsed}
        callMuted={callMuted}
        callPaused={callPaused}
        callCameraOn={callCameraOn}
        callCameraError={callCameraError}
        autoSpeak={autoSpeak}
        sending={sending}
        speakingId={speakingId}
        latestAiTurn={latestAiTurn}
        callVideoRef={callVideoRef}
        onToggleCamera={() => setCallCameraOn((v) => !v)}
        onToggleMute={() => setCallMuted((v) => !v)}
        onTogglePause={() => {
          setCallPaused((prev) => {
            const next = !prev;
            if (next) stopAudio();
            return next;
          });
        }}
        onToggleSpeaker={() => {
          if (autoSpeak) stopAudio();
          setAutoSpeak((v) => !v);
        }}
        onInterruptSpeech={stopAudio}
        onSendMessage={sendMessage}
        onEndCall={() => {
          stopAudio();
          setCallCameraOn(false);
          setCallMuted(false);
          setCallPaused(false);
          setAiCallOpen(false);
        }}
      />

      {/* Full-Screen Duplicate-Free Live Visit Listen */}
      <VisitListenModal
        open={visitOpen}
        isNe={isNe}
        language={language}
        patientId={patientId}
        onClose={() => setVisitOpen(false)}
        onRefineAndSave={async (rawTranscript) => {
          const entry = await refineConsultation({
            transcript: rawTranscript,
            patientId: patientId || 'usr-pat-sita',
            patientName: activeUser?.fullName || 'Patient',
          });
          return entry.caseTitle;
        }}
      />
    </div>
  );
}
