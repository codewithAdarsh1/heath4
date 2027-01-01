import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Send, Volume2, VolumeX } from 'lucide-react';
import { useApp } from '../context/AppContext';

export function DoctorMessagesView() {
  const { activeUser, data, language, sendThreadMessage, markThreadRead, setActiveView } = useApp();
  const isDoctor = activeUser?.role === 'doctor';
  const isNe = language === 'ne';

  const visibleThreads = useMemo(() => {
    const all = data.threads || [];
    if (isDoctor) return all.filter((t) => t.doctorId === activeUser?.id || all.length > 0);
    if (activeUser?.role === 'patient') return all.filter((t) => t.patientId === activeUser.id);
    return all;
  }, [data.threads, activeUser, isDoctor]);

  const [selectedId, setSelectedId] = useState<string>(visibleThreads[0]?.id || '');
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedId && visibleThreads[0]) {
      setSelectedId(visibleThreads[0].id);
    }
  }, [visibleThreads, selectedId]);

  const activeThread = visibleThreads.find((t) => t.id === selectedId) || visibleThreads[0];

  useEffect(() => {
    if (!activeThread) return;
    const needsClear = isDoctor ? activeThread.unreadForDoctor > 0 : activeThread.unreadForPatient > 0;
    if (needsClear) {
      void markThreadRead(activeThread.id);
    }
  }, [activeThread, isDoctor, markThreadRead]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!activeThread || !replyText.trim()) return;
    setSending(true);
    setError(null);
    try {
      await sendThreadMessage(activeThread.id, replyText.trim());
      setReplyText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setSending(false);
    }
  }

  function speakMsg(id: string, text: string) {
    if (speakingId === id) {
      window.speechSynthesis?.cancel();
      setSpeakingId(null);
      return;
    }
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(text);
    utt.lang = /[\u0900-\u097F]/.test(text) || isNe ? 'ne-NP' : 'en-US';
    utt.onend = () => setSpeakingId(null);
    utt.onerror = () => setSpeakingId(null);
    setSpeakingId(id);
    window.speechSynthesis.speak(utt);
  }

  return (
    <div className="mx-auto max-w-[920px] space-y-6 px-5 py-8 sm:px-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[var(--color-ink)]">
            {isDoctor ? 'Patient Messages' : isNe ? 'डाक्टर सन्देशहरू' : 'Doctor Messages'}
          </h1>
          <p className="mt-1 text-[14px] text-[var(--color-ink-muted)]">
            {isDoctor
              ? 'Questions forwarded by SwasthyaSathi AI with concise patient context. Replies notify the patient automatically.'
              : 'Track replies from your doctor. Whenever a doctor responds later, you get notified here.'}
          </p>
        </div>
        {!isDoctor && (
          <button
            type="button"
            onClick={() => setActiveView('talk')}
            className="whitespace-nowrap self-start rounded-full border border-[var(--color-line-strong)] bg-white px-4 py-2 text-[13px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)]"
          >
            Back to Talk
          </button>
        )}
      </header>

      {visibleThreads.length === 0 ? (
        <div className="rounded-3xl bg-white p-10 text-center text-[14px] text-[var(--color-ink-muted)] shadow-[0_0_0_1px_#e9eeec]">
          {isDoctor ? 'No patient questions waiting yet.' : 'No doctor messages yet. Ask SwasthyaSathi in Talk to forward a question.'}
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-12">
          {/* Clean Thread List */}
          <aside className="space-y-2 md:col-span-4">
            {visibleThreads.map((t) => {
              const unread = isDoctor ? t.unreadForDoctor : t.unreadForPatient;
              const selected = activeThread?.id === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedId(t.id)}
                  className={`w-full rounded-2xl p-4 text-left transition-colors ${
                    selected
                      ? 'bg-white shadow-[0_0_0_1.5px_#0f6e56]'
                      : 'bg-white shadow-[0_0_0_1px_#e9eeec] hover:shadow-[0_0_0_1px_#cfd8d4]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[12px] font-medium text-[var(--color-accent)]">
                      {isDoctor ? t.patientName : t.doctorName}
                    </p>
                    {unread > 0 && (
                      <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--color-accent)] px-1.5 text-[11px] font-semibold text-white">
                        {unread}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[14px] font-semibold text-[var(--color-ink)] line-clamp-2">{t.topic}</p>
                  <p className="mt-1 text-[12px] text-[var(--color-ink-subtle)]">
                    {t.status === 'doctor_replied' ? 'Doctor replied' : 'Waiting for doctor'}
                  </p>
                </button>
              );
            })}
          </aside>

          {/* Calm Thread Conversation */}
          {activeThread && (
            <section className="flex flex-col justify-between rounded-3xl bg-white p-5 shadow-[0_0_0_1px_#e9eeec] sm:p-6 md:col-span-8">
              <div className="space-y-4">
                <div className="border-b border-[#edf1ef] pb-4">
                  <h2 className="text-[18px] font-semibold text-[var(--color-ink)]">{activeThread.topic}</h2>
                  <p className="mt-0.5 text-[13px] text-[var(--color-ink-muted)]">
                    {activeThread.patientName} · {activeThread.doctorName} ({activeThread.doctorSpecialty})
                  </p>
                  <p className="mt-2.5 rounded-2xl bg-[#f4f7f6] px-4 py-2.5 text-[13px] text-[var(--color-ink-muted)]">
                    <span className="font-medium text-[var(--color-ink)]">AI health summary: </span>
                    {activeThread.aiContextBrief}
                  </p>
                </div>

                <div className="space-y-3 py-1">
                  {activeThread.messages.map((msg) => {
                    const isMine = (isDoctor && msg.senderRole === 'doctor') || (!isDoctor && msg.senderRole === 'patient');
                    return (
                      <div key={msg.id} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                        <p className="mb-1 px-1 text-[11px] font-medium text-[var(--color-ink-subtle)]">
                          {msg.senderName}
                        </p>
                        <div
                          className={`max-w-[90%] rounded-3xl px-4 py-3 text-[14px] leading-relaxed ${
                            isMine
                              ? 'bg-[var(--color-ink)] text-white'
                              : msg.senderRole === 'doctor'
                                ? 'bg-[#eef6f3] text-[var(--color-ink)]'
                                : 'bg-[#f4f6f5] text-[var(--color-ink)]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <p>{msg.text}</p>
                            {!isMine && (
                              <button
                                type="button"
                                onClick={() => speakMsg(msg.id, msg.aiSummary || msg.text)}
                                aria-label="Listen to message"
                                className="shrink-0 rounded-full p-1 text-[var(--color-ink-subtle)] hover:text-[var(--color-ink)]"
                              >
                                {speakingId === msg.id ? <VolumeX className="h-3.5 w-3.5" aria-hidden="true" /> : <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />}
                              </button>
                            )}
                          </div>
                          {msg.senderRole === 'doctor' && msg.aiSummary && (
                            <p className="mt-2 rounded-2xl bg-white/85 px-3 py-2 text-[12px] text-[var(--color-ink-muted)]">
                              <span className="font-semibold text-[var(--color-accent)]">In plain words: </span>
                              {msg.aiSummary}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="mt-5 space-y-2 border-t border-[#edf1ef] pt-4">
                {error && <p className="text-[13px] text-[var(--color-danger)]">{error}</p>}
                <form onSubmit={handleSend} className="flex items-center gap-2 rounded-full bg-[#f6f8f7] p-1.5 pl-4">
                  <input
                    aria-label={isDoctor ? 'Write your reply to the patient' : 'Write a follow-up message'}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={isDoctor ? 'Write your advice for the patient…' : 'Send a follow-up to the doctor…'}
                    className="h-9 flex-1 bg-transparent text-[14px] text-[var(--color-ink)] placeholder:text-[var(--color-ink-subtle)] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={sending || !replyText.trim()}
                    aria-label="Send reply"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent)] text-white hover:bg-[var(--color-accent-hover)] disabled:opacity-45"
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                  </button>
                </form>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
