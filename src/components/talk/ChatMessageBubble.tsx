import { AlertTriangle, BookOpen, Check, Loader2, Send, Volume2, VolumeX } from 'lucide-react';
import type { ChatTurn } from '../../lib/types';

interface ChatMessageBubbleProps {
  turn: ChatTurn;
  isNe: boolean;
  speakingId: string | null;
  sendingDoctorTurnId: string | null;
  dismissedEscalation: boolean;
  canChatWithDoctor: (doctorId: string) => boolean;
  onSpeak: (turn: ChatTurn) => void;
  onFollowUp: (question: string) => void;
  onConfirmDoctorSend: (turn: ChatTurn) => void;
  onDismissDoctorSend: (turnId: string) => void;
  onOpenDoctorMessages: () => void;
}

const SOURCE_CATEGORY_LABEL: Record<string, string> = {
  medicine: 'Medicine',
  disease: 'Clinical Ref',
  guide: 'Guide',
  record: 'Your Record',
  schedule: 'Schedule',
  insurance: 'Insurance',
  doctor_reply: 'Doctor Note',
  care_plan: 'Care Plan',
};

export function ChatMessageBubble({
  turn,
  isNe,
  speakingId,
  sendingDoctorTurnId,
  dismissedEscalation,
  canChatWithDoctor,
  onSpeak,
  onFollowUp,
  onConfirmDoctorSend,
  onDismissDoctorSend,
  onOpenDoctorMessages,
}: ChatMessageBubbleProps) {
  const isUser = turn.role === 'user';
  const isDoctor = turn.role === 'doctor';
  const isSpeaking = speakingId === turn.id;
  const isWelcome = turn.id === 'welcome-turn';

  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[88%] space-y-2 sm:max-w-[78%] ${isUser ? 'items-end' : 'items-start'}`}>
        {turn.imagePreviewUrl && (
          <div className={`overflow-hidden rounded-2xl border border-[#e3eae6] bg-white ${isUser ? 'ml-auto max-w-[240px]' : 'max-w-[240px]'}`}>
            <img
              src={turn.imagePreviewUrl}
              alt={isUser ? 'Photo sent to SwasthyaSathi' : 'Attached medical image'}
              className="max-h-48 w-full object-cover"
            />
          </div>
        )}

        <div
          className={`rounded-2xl px-4 py-3 text-[14.5px] leading-[1.6] ${
            isUser
              ? 'rounded-br-md bg-[var(--color-accent)] text-white'
              : isDoctor
                ? 'rounded-bl-md border border-[#cfe5db] bg-[#eef7f3] text-[var(--color-ink)]'
                : 'rounded-bl-md border border-[#e6ece9] bg-white text-[var(--color-ink)] shadow-[0_1px_2px_rgba(18,32,28,0.03)]'
          }`}
        >
          {isDoctor && turn.senderName && (
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--color-accent)]">
              {turn.senderName}
            </p>
          )}
          <p className="whitespace-pre-wrap">{turn.text}</p>

          {!isUser && !isWelcome && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#f0f4f2] pt-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {turn.sources && turn.sources.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-[10.5px] text-[var(--color-ink-subtle)]">
                    <BookOpen className="h-3 w-3 text-[var(--color-accent)]" aria-hidden="true" />
                    {turn.sources.slice(0, 3).map((s) => `${SOURCE_CATEGORY_LABEL[s.category] || s.category}: ${s.title.split('(')[0].trim()}`).join(' · ')}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => onSpeak(turn)}
                aria-label={isSpeaking ? 'Stop reading message aloud' : 'Read message aloud'}
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-[var(--color-ink-subtle)] transition-colors hover:bg-[#f1f5f3] hover:text-[var(--color-ink)]"
              >
                {isSpeaking ? (
                  <>
                    <VolumeX className="h-3.5 w-3.5 text-[var(--color-accent)]" aria-hidden="true" />
                    <span>{isNe ? 'रोक्नुहोस्' : 'Stop'}</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isNe ? 'सुन्नुहोस्' : 'Listen'}</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Emergency Red-Flag Alert */}
        {turn.emergency?.isEmergency && (
          <div
            role="alert"
            className="rounded-2xl border border-[#fecdd3] bg-[var(--color-danger-soft)] p-3.5 text-[13px] text-[var(--color-danger)]"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">
                  {isNe ? turn.emergency.titleNe : turn.emergency.titleEn}
                </p>
                <p className="mt-0.5 leading-relaxed opacity-90">
                  {isNe ? turn.emergency.guidanceNe : turn.emergency.guidanceEn}
                </p>
                {turn.emergency.hotlines.length > 0 && (
                  <p className="mt-1.5 font-semibold">{turn.emergency.hotlines.join(' · ')}</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Permission-Gated Doctor Escalation Card */}
        {turn.doctorEscalation?.needed && !dismissedEscalation && (
          <div className="rounded-2xl border border-[#d6e7df] bg-[#f4faf7] p-3.5 text-[13px]">
            {turn.escalationSentThreadId ? (
              <div className="flex items-center justify-between gap-2">
                <p className="inline-flex items-center gap-1.5 font-medium text-[var(--color-accent)]">
                  <Check className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {isNe
                      ? `${turn.doctorEscalation.doctorName} लाई पठाइयो`
                      : `Sent to ${turn.doctorEscalation.doctorName}`}
                  </span>
                </p>
                <button
                  type="button"
                  onClick={onOpenDoctorMessages}
                  className="text-[12px] font-semibold text-[var(--color-accent)] underline-offset-2 hover:underline"
                >
                  {isNe ? 'हेर्नुहोस्' : 'View thread'}
                </button>
              </div>
            ) : (
              <>
                <p className="font-semibold text-[var(--color-ink)]">
                  {isNe
                    ? `${turn.doctorEscalation.doctorName} लाई सन्देश पठाउने?`
                    : `Share with ${turn.doctorEscalation.doctorName}?`}
                </p>
                <p className="mt-0.5 text-[var(--color-ink-muted)]">{turn.doctorEscalation.reason}</p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={sendingDoctorTurnId === turn.id || !canChatWithDoctor(turn.doctorEscalation.doctorId)}
                    onClick={() => onConfirmDoctorSend(turn)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-accent)] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--color-accent-hover)] disabled:opacity-50"
                  >
                    {sendingDoctorTurnId === turn.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{isNe ? 'पठाउनुहोस्' : 'Send to doctor'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDismissDoctorSend(turn.id)}
                    className="rounded-full border border-[var(--color-line)] bg-white px-3 py-1.5 text-[12px] font-medium text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]"
                  >
                    {isNe ? 'अहिले होइन' : 'Not now'}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* Follow-Up Question Chips */}
        {!isUser && !isWelcome && turn.followUpQuestions && turn.followUpQuestions.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {turn.followUpQuestions.slice(0, 3).map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => onFollowUp(q)}
                className="rounded-full border border-[#e0e8e4] bg-white px-3 py-1 text-left text-[12px] font-medium text-[var(--color-ink-muted)] transition-colors hover:border-[var(--color-accent)] hover:text-[var(--color-ink)]"
              >
                {q}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
