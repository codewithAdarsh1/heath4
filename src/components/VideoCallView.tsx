import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FormEvent } from 'react';
import {
  AlertCircle,
  MessageSquareText,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Sparkles,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';

interface TranscriptLine {
  id: string;
  speaker: 'Doctor' | 'Patient';
  speakerName: string;
  text: string;
  at: string;
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function VideoCallView() {
  const { data, activeUser, activeAppointmentId, refineConsultation, setActiveView } = useApp();
  const appointment =
    data.appointments.find((a) => a.id === activeAppointmentId) ||
    data.appointments.find((a) => a.status === 'scheduled') ||
    data.appointments[0];

  const [camEnabled, setCamEnabled] = useState(false);
  const [micEnabled, setMicEnabled] = useState(false);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [remoteConnected, setRemoteConnected] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [speakerRole, setSpeakerRole] = useState<'Doctor' | 'Patient'>(
    activeUser?.role === 'doctor' ? 'Doctor' : 'Patient',
  );
  const [draftLine, setDraftLine] = useState('');
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [dictating, setDictating] = useState(false);
  const [refining, setRefining] = useState(false);
  const [refineError, setRefineError] = useState<string | null>(null);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const recognitionRef = useRef<any>(null);
  const dictatingRef = useRef(false);

  const roomCode = appointment?.roomCode || 'ss-open-room';

  useEffect(() => {
    dictatingRef.current = dictating;
  }, [dictating]);

  useEffect(() => {
    const id = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${protocol}://${window.location.host}/ws/video`);
    wsRef.current = ws;

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
    pcRef.current = pc;

    pc.ontrack = (event) => {
      if (remoteVideoRef.current && event.streams[0]) {
        remoteVideoRef.current.srcObject = event.streams[0];
        setRemoteConnected(true);
      }
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'signal', roomCode, payload: { candidate: event.candidate } }));
      }
    };

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'join',
          roomCode,
          userId: activeUser?.id || `guest-${Date.now()}`,
          userName: activeUser?.fullName || 'Guest',
          role: activeUser?.role || 'patient',
        }),
      );
    };

    ws.onmessage = async (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.type === 'peer:joined' && localStreamRef.current) {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          ws.send(JSON.stringify({ type: 'signal', roomCode, payload: { sdp: offer } }));
        } else if (msg.type === 'peer:left') {
          setRemoteConnected(false);
        } else if (msg.type === 'signal' && msg.payload) {
          if (msg.payload.sdp) {
            await pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp));
            if (msg.payload.sdp.type === 'offer') {
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              ws.send(JSON.stringify({ type: 'signal', roomCode, payload: { sdp: answer } }));
            }
          } else if (msg.payload.candidate) {
            await pc.addIceCandidate(new RTCIceCandidate(msg.payload.candidate));
          }
        } else if (msg.type === 'caption' && msg.payload?.text) {
          const line = msg.payload as TranscriptLine;
          setTranscript((prev) => (prev.some((p) => p.id === line.id) ? prev : [...prev, line]));
        }
      } catch {
        // ignore bad signaling messages
      }
    };

    return () => {
      try { recognitionRef.current?.stop?.(); } catch { /* ignore */ }
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      pc.close();
      ws.close();
    };
  }, [roomCode, activeUser?.id, activeUser?.fullName, activeUser?.role]);

  async function toggleMedia(kind: 'video' | 'audio') {
    setMediaNotice(null);
    const enabling = kind === 'video' ? !camEnabled : !micEnabled;

    if (!enabling) {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => {
          if (t.kind === kind) {
            t.stop();
            localStreamRef.current?.removeTrack(t);
          }
        });
        if (localStreamRef.current.getTracks().length === 0) {
          localStreamRef.current = null;
        }
      }
      if (kind === 'video') {
        setCamEnabled(false);
      } else {
        setMicEnabled(false);
      }
      return;
    }

    try {
      const constraints = kind === 'video' ? { video: true } : { audio: true };
      const freshStream = await navigator.mediaDevices.getUserMedia(constraints);
      const newTrack = freshStream.getTracks()[0];
      if (!localStreamRef.current) {
        localStreamRef.current = freshStream;
      } else {
        localStreamRef.current.getTracks().forEach((t) => {
          if (t.kind === kind) {
            t.stop();
            localStreamRef.current?.removeTrack(t);
          }
        });
        if (newTrack) localStreamRef.current.addTrack(newTrack);
      }
      if (localVideoRef.current) localVideoRef.current.srcObject = localStreamRef.current;
      if (newTrack) {
        const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === newTrack.kind);
        if (sender) void sender.replaceTrack(newTrack);
        else pcRef.current?.addTrack(newTrack, localStreamRef.current);
      }
      if (kind === 'video') setCamEnabled(true);
      else setMicEnabled(true);
    } catch {
      setMediaNotice('Camera or mic blocked here — you can still use live captions in Notes.');
    }
  }

  function pushCaption(text: string, roleOverride?: 'Doctor' | 'Patient') {
    const clean = text.trim();
    if (!clean) return;
    const r = roleOverride || speakerRole;
    const line: TranscriptLine = {
      id: `ln-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      speaker: r,
      speakerName: r === 'Doctor' ? appointment?.doctorName || 'Doctor' : appointment?.patientName || 'Patient',
      text: clean,
      at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    setTranscript((prev) => [...prev, line]);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'caption', roomCode, payload: line }));
    }
  }

  function handleAddLine(e: FormEvent) {
    e.preventDefault();
    if (!draftLine.trim()) return;
    pushCaption(draftLine);
    setDraftLine('');
  }

  function startFreshScribe() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setMediaNotice('Live dictation is unavailable in this browser. Type lines inside Notes.');
      setDictating(false);
      dictatingRef.current = false;
      return;
    }
    if (recognitionRef.current) {
      const old = recognitionRef.current;
      recognitionRef.current = null;
      try { old.onend = null; old.onerror = null; old.onresult = null; old.stop(); } catch { /* ignore */ }
    }
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = false;
    rec.lang = navigator.language || 'en-US';
    rec.onresult = (event: any) => {
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        if (event.results[i].isFinal) {
          pushCaption(event.results[i][0].transcript);
        }
      }
    };
    rec.onend = () => {
      if (dictatingRef.current) {
        window.setTimeout(() => {
          if (dictatingRef.current) startFreshScribe();
        }, 280);
      }
    };
    rec.onerror = (ev: any) => {
      if (ev?.error === 'no-speech' || ev?.error === 'aborted') return;
      if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
        setMediaNotice('Microphone permission blocked for live captions.');
        dictatingRef.current = false;
        setDictating(false);
        return;
      }
      // Recover automatically from transient network/audio blips
      if (dictatingRef.current) {
        window.setTimeout(() => {
          if (dictatingRef.current) startFreshScribe();
        }, 650);
      }
    };
    recognitionRef.current = rec;
    try { rec.start(); } catch {
      dictatingRef.current = false;
      setDictating(false);
    }
  }

  function toggleSpeechScribe() {
    if (dictating) {
      dictatingRef.current = false;
      setDictating(false);
      if (recognitionRef.current) {
        const old = recognitionRef.current;
        recognitionRef.current = null;
        try { old.onend = null; old.onerror = null; old.onresult = null; old.stop(); } catch { /* ignore */ }
      }
      return;
    }
    dictatingRef.current = true;
    setDictating(true);
    startFreshScribe();
  }

  async function handleEndAndRefine() {
    setRefineError(null);
    const fullText = transcript.map((l) => `${l.speaker}: ${l.text}`).join('\n');
    if (!fullText.trim()) {
      setActiveView('booking');
      return;
    }
    setRefining(true);
    try {
      await refineConsultation({
        appointmentId: appointment?.id,
        patientId: appointment?.patientId || activeUser?.id || 'usr-pat-sita',
        patientName: appointment?.patientName || activeUser?.fullName || 'Patient',
        doctorId: appointment?.doctorId,
        doctorName: appointment?.doctorName,
        transcript: fullText,
      });
      setActiveView('dataset');
    } catch (err) {
      setRefineError(err instanceof Error ? err.message : 'Could not save refined notes.');
    } finally {
      setRefining(false);
    }
  }

  const latestCaption = transcript[transcript.length - 1];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Doctor video call"
      className="fixed inset-0 z-50 flex bg-[#0d1c18] text-white"
    >
      {/* Main Full-Bleed Video Stage */}
      <div className="relative flex flex-1 flex-col justify-between overflow-hidden">
        <video ref={remoteVideoRef} autoPlay playsInline className="absolute inset-0 h-full w-full object-cover" />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#07120f]/75 via-transparent to-[#07120f]/85" />

        {/* Waiting avatar backdrop */}
        {!remoteConnected && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
            {appointment?.doctorAvatarUrl && (
              <img
                src={appointment.doctorAvatarUrl}
                alt={appointment.doctorName}
                referrerPolicy="no-referrer"
                className="mb-4 h-28 w-28 rounded-full object-cover object-top ring-4 ring-white/15"
              />
            )}
            <p className="text-[22px] font-semibold">{appointment?.doctorName || 'Doctor'}</p>
            <p className="mt-1 text-[13px] text-white/70">
              {appointment?.reason || 'Waiting for video stream…'}
            </p>
          </div>
        )}

        {/* Top Bar + Self PiP */}
        <header className="relative z-10 flex items-start justify-between p-5 sm:p-6">
          <div>
            <p className="text-[16px] font-semibold">{appointment?.doctorName || 'Video Visit'}</p>
            <p className="text-[12px] text-white/70 tabular-nums">
              {formatTimer(elapsed)} · {remoteConnected ? 'Connected' : 'Ringing'}
            </p>
          </div>

          <div className="relative h-28 w-20 overflow-hidden rounded-2xl border border-white/20 bg-[#1a2e28] shadow-xl sm:h-36 sm:w-28">
            <video ref={localVideoRef} autoPlay playsInline muted className="h-full w-full object-cover" />
            {!camEnabled && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-white/70">
                <VideoOff className="h-5 w-5" aria-hidden="true" />
              </div>
            )}
          </div>
        </header>

        {/* Bottom Live Caption + WhatsApp Circular Dock */}
        <div className="relative z-10 space-y-4 px-5 pb-8 pt-4">
          {latestCaption && !drawerOpen && (
            <div className="mx-auto max-w-md rounded-2xl bg-black/55 px-4 py-2 text-center text-[13px] text-white/95 backdrop-blur-md">
              <span className="font-semibold text-[#6ee7b7]">{latestCaption.speaker}: </span>
              {latestCaption.text}
            </div>
          )}

          {mediaNotice && (
            <p className="mx-auto max-w-md rounded-xl bg-black/65 px-3.5 py-2 text-center text-[12px] text-[#fde68a]">
              {mediaNotice}
            </p>
          )}
          {refineError && (
            <p className="mx-auto flex max-w-md items-center justify-center gap-1.5 rounded-xl bg-[#7f1d1d]/85 px-3.5 py-2 text-[12px] text-white">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              {refineError}
            </p>
          )}

          <div className="flex items-center justify-center gap-4 sm:gap-5">
            <button
              type="button"
              onClick={() => void toggleMedia('audio')}
              aria-label={micEnabled ? 'Mute mic' : 'Enable mic'}
              className={`flex h-14 w-14 items-center justify-center rounded-full transition-colors ${
                micEnabled ? 'bg-white text-[#0d1c18]' : 'bg-white/18 text-white hover:bg-white/25'
              }`}
            >
              {micEnabled ? <Mic className="h-6 w-6" aria-hidden="true" /> : <MicOff className="h-6 w-6" aria-hidden="true" />}
            </button>

            <button
              type="button"
              onClick={() => void toggleMedia('video')}
              aria-label={camEnabled ? 'Turn camera off' : 'Turn camera on'}
              className={`flex h-14 w-14 items-center justify-center rounded-full transition-colors ${
                camEnabled ? 'bg-white text-[#0d1c18]' : 'bg-white/18 text-white hover:bg-white/25'
              }`}
            >
              {camEnabled ? <Video className="h-6 w-6" aria-hidden="true" /> : <VideoOff className="h-6 w-6" aria-hidden="true" />}
            </button>

            <button
              type="button"
              onClick={() => setDrawerOpen((v) => !v)}
              aria-label="Toggle visit notes"
              className={`flex h-14 w-14 items-center justify-center rounded-full transition-colors ${
                drawerOpen ? 'bg-[#0f6e56] text-white' : 'bg-white/18 text-white hover:bg-white/25'
              }`}
            >
              <MessageSquareText className="h-6 w-6" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => void handleEndAndRefine()}
              disabled={refining}
              aria-label="End or decline video call"
              className="flex h-16 w-16 items-center justify-center rounded-full bg-[#e11d48] text-white shadow-lg transition-transform hover:bg-[#be123c] active:scale-95 disabled:opacity-60"
            >
              <PhoneOff className="h-7 w-7" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Collapsible Side Notes & Live Scribe Drawer */}
      {drawerOpen && (
        <aside className="flex w-full max-w-[360px] flex-col border-l border-white/10 bg-white text-[var(--color-ink)]">
          <div className="flex items-center justify-between border-b border-[#e8eeeb] px-4 py-3.5">
            <div>
              <h2 className="text-[15px] font-semibold">Visit Notes</h2>
              <p className="text-[11px] text-[var(--color-ink-subtle)]">
                Refines key medical points when you end the call
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close notes drawer"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--color-ink-subtle)] hover:bg-[#f2f5f3]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 border-b border-[#eef2f0] px-4 py-2.5">
            <button
              type="button"
              onClick={toggleSpeechScribe}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium ${
                dictating
                  ? 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
                  : 'bg-[#eaf4f0] text-[var(--color-accent)]'
              }`}
            >
              <Mic className="h-3.5 w-3.5" aria-hidden="true" />
              {dictating ? 'Stop scribe' : 'Start live scribe'}
            </button>

            <button
              type="button"
              onClick={() => void handleEndAndRefine()}
              disabled={refining || transcript.length === 0}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--color-accent)] px-3 py-1 text-[12px] font-medium text-white disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {refining ? 'Saving…' : 'Save notes'}
            </button>
          </div>

          <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
            {transcript.length === 0 ? (
              <p className="py-10 text-center text-[13px] text-[var(--color-ink-subtle)]">
                No lines captured yet. Tap Start live scribe or type below.
              </p>
            ) : (
              transcript.map((line) => (
                <div key={line.id} className="rounded-2xl bg-[#f4f7f5] px-3.5 py-2.5 text-[13px]">
                  <p className="text-[10px] font-medium text-[var(--color-ink-subtle)] tabular-nums">
                    {line.speaker} · {line.at}
                  </p>
                  <p className="mt-0.5">{line.text}</p>
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleAddLine} className="space-y-2 border-t border-[#e8eeeb] p-3.5">
            <div className="inline-flex rounded-full bg-[#eef2f0] p-0.5 text-[11px]">
              {(['Patient', 'Doctor'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setSpeakerRole(r)}
                  className={`rounded-full px-3 py-0.5 font-medium ${
                    speakerRole === r ? 'bg-white text-[var(--color-ink)] shadow-xs' : 'text-[var(--color-ink-muted)]'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <input
                aria-label="Add consultation dialogue"
                value={draftLine}
                onChange={(e) => setDraftLine(e.target.value)}
                placeholder={`Record what ${speakerRole} said…`}
                className="h-9 flex-1 rounded-full bg-[#f4f7f5] px-3.5 text-[13px] focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
              />
              <button
                type="submit"
                aria-label="Add line to visit capture"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent)] text-white"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </form>
        </aside>
      )}
    </div>,
    document.body,
  );
}
