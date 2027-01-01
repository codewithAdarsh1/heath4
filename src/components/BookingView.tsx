import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Calendar, Lock, MessageCircle, Video, AlertCircle } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { countUnreadThreadsForDoctor } from '../lib/clinicalEngine';
import type { AccountUser } from '../lib/types';

export function BookingView() {
  const {
    data,
    activeUser,
    bookAppointment,
    createDoctorThread,
    openVideoRoom,
    openAuthModal,
    setActiveView,
    setDoctorChatPermission,
    setAppointmentChatPermission,
  } = useApp();

  const approvedDoctors = useMemo(
    () => data.users.filter((u) => u.role === 'doctor' && u.approvalStatus === 'approved'),
    [data.users],
  );
  const specialties = useMemo(
    () => ['All', ...Array.from(new Set(approvedDoctors.map((d) => d.specialty || 'General Medicine')))],
    [approvedDoctors],
  );

  const [selectedSpecialty, setSelectedSpecialty] = useState('All');
  const [bookingDoctor, setBookingDoctor] = useState<AccountUser | null>(null);
  const [chatDoctor, setChatDoctor] = useState<AccountUser | null>(null);
  const [chatTopic, setChatTopic] = useState('');
  const [chatMessage, setChatMessage] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [slotLabel, setSlotLabel] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [bookingError, setBookingError] = useState<string | null>(null);

  const visibleDoctors =
    selectedSpecialty === 'All'
      ? approvedDoctors
      : approvedDoctors.filter((d) => d.specialty === selectedSpecialty);

  const isDoctorRole = activeUser?.role === 'doctor';
  const isApprovedPatient = activeUser?.role === 'patient' && activeUser.approvalStatus === 'approved';
  const unreadForDoctor = countUnreadThreadsForDoctor(data.threads || [], activeUser?.id);

  function canChatWithDoctor(doc: AccountUser): boolean {
    if (isDoctorRole) return true;
    if (!activeUser) return false;
    const hasAllowedApt = data.appointments.some(
      (a) => a.patientId === activeUser.id && a.doctorId === doc.id && a.chatAllowed !== false && a.status !== 'cancelled',
    );
    return Boolean(doc.chatAllowed || hasAllowedApt);
  }

  async function handleSendFirstChat(e: FormEvent) {
    e.preventDefault();
    if (!chatDoctor || !chatMessage.trim()) return;
    setChatSending(true);
    setChatError(null);
    try {
      await createDoctorThread({
        doctorId: chatDoctor.id,
        topic: chatTopic.trim() || chatMessage.trim().slice(0, 52),
        message: chatMessage.trim(),
      });
      setChatDoctor(null);
      setChatTopic('');
      setChatMessage('');
      setActiveView('messages');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Could not open chat.');
    } finally {
      setChatSending(false);
    }
  }

  async function handleConfirmBooking(e: FormEvent) {
    e.preventDefault();
    if (!bookingDoctor) return;
    if (!slotLabel || !reason.trim()) {
      setBookingError('Choose a time slot and describe the health issue for your doctor.');
      return;
    }
    setSubmitting(true);
    setBookingError(null);
    try {
      await bookAppointment({
        doctorId: bookingDoctor.id,
        slotLabel,
        reason: reason.trim(),
      });
      setBookingDoctor(null);
      setReason('');
      setSlotLabel('');
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : 'Booking failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1160px] space-y-8 px-5 py-8 sm:px-8">
      <header className="flex flex-col gap-4 border-b border-[var(--color-line)] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[var(--color-ink)]">
            {isDoctorRole ? 'Visits & Patient Chat' : 'Doctors'}
          </h1>
          <p className="mt-1 max-w-2xl text-[14px] text-[var(--color-ink-muted)]">
            {isDoctorRole
              ? 'Manage video consultations and control whether patients can message you directly.'
              : 'Book a video visit or chat with a doctor once messaging is allowed.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveView('messages')}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--color-line-strong)] bg-white px-4 py-2 text-[13px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)]"
          >
            <MessageCircle className="h-3.5 w-3.5 text-[var(--color-accent)]" aria-hidden="true" />
            {isDoctorRole ? 'Patient Messages' : 'My Doctor Chats'}
            {unreadForDoctor > 0 && isDoctorRole && (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--color-accent)] px-1 text-[10px] font-semibold text-white">
                {unreadForDoctor}
              </span>
            )}
          </button>
          {isDoctorRole && activeUser && (
            <button
              type="button"
              onClick={() => void setDoctorChatPermission(activeUser.id, !activeUser.chatAllowed)}
              className={`whitespace-nowrap rounded-full px-4 py-2 text-[13px] font-medium ${
                activeUser.chatAllowed
                  ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                  : 'bg-[#f1f5f3] text-[var(--color-ink-muted)]'
              }`}
            >
              {activeUser.chatAllowed ? 'Direct chat: Allowed' : 'Direct chat: Locked'}
            </button>
          )}
        </div>
      </header>

      {!isApprovedPatient && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f5d08a] bg-[#fffbeb] px-5 py-3.5 text-[13px] text-[#78350f]">
          <span>
            {activeUser?.role === 'patient'
              ? 'Your patient account is pending Admin approval before booking slots.'
              : `Currently viewing as ${activeUser?.fullName || 'Guest'} (${activeUser?.role}). Switch to an approved patient account to book a visit.`}
          </span>
          <button
            type="button"
            onClick={openAuthModal}
            className="font-medium underline"
          >
            Switch Account
          </button>
        </div>
      )}

      {/* Specialty Filters */}
      <div className="flex flex-wrap gap-1 rounded-lg bg-[var(--color-surface-muted)] p-1 w-fit">
        {specialties.map((spec) => (
          <button
            key={spec}
            type="button"
            onClick={() => setSelectedSpecialty(spec)}
            className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
              selectedSpecialty === spec ? 'bg-white text-[var(--color-ink)] shadow-xs' : 'text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
            }`}
          >
            {spec}
          </button>
        ))}
      </div>

      {/* Approved Doctor Directory */}
      <section className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        {visibleDoctors.map((doc) => (
          <article key={doc.id} className="flex flex-col justify-between overflow-hidden rounded-xl border border-[var(--color-line)] bg-white">
            <div>
              <div className="aspect-[4/3] w-full overflow-hidden bg-[var(--color-surface-muted)]">
                {doc.avatarUrl ? (
                  <img
                    src={doc.avatarUrl}
                    alt={doc.fullName}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover object-top"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[32px] font-semibold text-[var(--color-accent)]">
                    {doc.fullName.replace(/^Dr\.\s*/i, '').slice(0, 2).toUpperCase()}
                  </div>
                )}
              </div>
              <div className="space-y-2 p-5">
                <p className="text-[12px] text-[var(--color-ink-subtle)]">
                  {doc.specialty} · {doc.licenseNumber}
                </p>
                <h2 className="text-[18px] font-semibold text-[var(--color-ink)]">{doc.fullName}</h2>
                <p className="text-[13px] text-[var(--color-ink-muted)]">
                  {doc.hospital} · {doc.yearsExperience} yrs experience
                </p>
                <p className="pt-1 text-[13px] leading-relaxed text-[var(--color-ink-muted)]">
                  {doc.bio}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-line)] px-5 py-4">
              <div>
                <p className="text-[11px] text-[var(--color-ink-subtle)]">Consultation</p>
                <p className="font-mono text-[14px] font-semibold text-[var(--color-ink)] tabular-nums">
                  NPR {(doc.consultationFee ?? 1000).toLocaleString()}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {canChatWithDoctor(doc) ? (
                  <button
                    type="button"
                    onClick={() => {
                      const existing = (data.threads || []).find(
                        (t) => t.doctorId === doc.id && (!activeUser || activeUser.role !== 'patient' || t.patientId === activeUser.id),
                      );
                      if (existing) {
                        setActiveView('messages');
                      } else {
                        setChatDoctor(doc);
                        setChatTopic('');
                        setChatMessage('');
                        setChatError(null);
                      }
                    }}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[var(--color-line-strong)] bg-white px-3.5 py-2 text-[13px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)]"
                  >
                    <MessageCircle className="h-3.5 w-3.5 text-[var(--color-accent)]" aria-hidden="true" />
                    Chat
                  </button>
                ) : (
                  <span
                    title="Doctor has not enabled direct chat yet. Book a visit first."
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[var(--color-line)] bg-[#f4f6f5] px-3 py-2 text-[12px] text-[var(--color-ink-subtle)]"
                  >
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    Chat locked
                  </span>
                )}
                <button
                  type="button"
                  disabled={!isApprovedPatient}
                  onClick={() => {
                    setBookingDoctor(doc);
                    setSlotLabel(doc.availableSlots?.[0] || 'Tomorrow, 10:00 AM');
                    setBookingError(null);
                  }}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--color-accent)] px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-[var(--color-accent-hover)] disabled:opacity-45"
                >
                  <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                  Book
                </button>
              </div>
            </div>
          </article>
        ))}
      </section>

      {/* Start Doctor Chat Modal (only reachable when chat is allowed) */}
      {chatDoctor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="chat-modal-title">
          <form onSubmit={handleSendFirstChat} className="w-full max-w-md space-y-4 rounded-3xl bg-white p-6 shadow-xl">
            <div>
              <p className="text-[12px] font-medium text-[var(--color-accent)]">Direct Doctor Chat</p>
              <h3 id="chat-modal-title" className="mt-0.5 text-[20px] font-semibold text-[var(--color-ink)]">
                Message {chatDoctor.fullName}
              </h3>
              <p className="text-[13px] text-[var(--color-ink-muted)]">
                Replies may take an hour or more — we’ll notify you right away.
              </p>
            </div>
            <div>
              <label htmlFor="chat-topic" className="block text-[13px] font-medium text-[var(--color-ink)]">
                Topic (optional)
              </label>
              <input
                id="chat-topic"
                value={chatTopic}
                onChange={(e) => setChatTopic(e.target.value)}
                placeholder="e.g. Medicine timing or cough follow-up"
                className="mt-1 w-full rounded-xl border border-[var(--color-line-strong)] px-3.5 py-2 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="chat-message" className="block text-[13px] font-medium text-[var(--color-ink)]">
                Your question
              </label>
              <textarea
                id="chat-message"
                required
                rows={3}
                value={chatMessage}
                onChange={(e) => setChatMessage(e.target.value)}
                placeholder="Describe your question clearly…"
                className="mt-1 w-full rounded-xl border border-[var(--color-line-strong)] px-3.5 py-2 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
              />
            </div>
            {chatError && <p className="text-[13px] text-[var(--color-danger)]">{chatError}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setChatDoctor(null)}
                className="rounded-full border border-[var(--color-line-strong)] px-4 py-2 text-[13px] font-medium text-[var(--color-ink)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={chatSending || !chatMessage.trim()}
                className="rounded-full bg-[var(--color-accent)] px-5 py-2 text-[13px] font-medium text-white hover:bg-[var(--color-accent-hover)] disabled:opacity-50"
              >
                {chatSending ? 'Sending…' : 'Send message'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Inline Booking Form Drawer */}
      {bookingDoctor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="booking-modal-title">
          <form
            onSubmit={handleConfirmBooking}
            className="w-full max-w-lg space-y-5 rounded-2xl border border-[var(--color-line)] bg-white p-6 shadow-xl"
          >
            <div className="border-b border-[var(--color-line)] pb-4">
              <p className="text-[12px] text-[var(--color-accent)]">Verified Doctor Booking</p>
              <h3 id="booking-modal-title" className="mt-0.5 text-[20px] font-semibold text-[var(--color-ink)]">
                {bookingDoctor.fullName}
              </h3>
              <p className="text-[13px] text-[var(--color-ink-muted)]">
                {bookingDoctor.specialty} · {bookingDoctor.hospital}
              </p>
            </div>

            <div>
              <p className="text-[13px] font-medium text-[var(--color-ink)]">Select an available time</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {(bookingDoctor.availableSlots || ['Tomorrow, 10:00 AM', 'Tomorrow, 3:00 PM']).map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => setSlotLabel(slot)}
                    className={`rounded-lg border px-3 py-2 text-[13px] font-medium transition-colors ${
                      slotLabel === slot
                        ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                        : 'border-[var(--color-line)] bg-white text-[var(--color-ink)] hover:border-[var(--color-ink)]'
                    }`}
                  >
                    {slot}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="visit-reason" className="block text-[13px] font-medium text-[var(--color-ink)]">
                What problem would you like to discuss?
              </label>
              <textarea
                id="visit-reason"
                required
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Evening dry cough for 5 days, chest X-ray review…"
                className="mt-1.5 w-full rounded-lg border border-[var(--color-line-strong)] px-3.5 py-2 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
              />
            </div>

            {bookingError && (
              <div className="flex items-center gap-2 rounded-lg bg-[var(--color-danger-soft)] px-3.5 py-2 text-[13px] text-[var(--color-danger)]">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{bookingError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 border-t border-[var(--color-line)] pt-4">
              <button
                type="button"
                onClick={() => setBookingDoctor(null)}
                className="rounded-lg border border-[var(--color-line-strong)] px-4 py-2 text-[13px] font-medium text-[var(--color-ink)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-[var(--color-accent)] px-5 py-2 text-[13px] font-medium text-white hover:bg-[var(--color-accent-hover)] disabled:opacity-60"
              >
                {submitting ? 'Booking…' : 'Confirm Video Visit'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Scheduled Appointments Table */}
      <section className="rounded-xl border border-[var(--color-line)] bg-white p-6">
        <div className="flex items-center justify-between gap-4 border-b border-[var(--color-line)] pb-4">
          <h2 className="text-[18px] font-semibold text-[var(--color-ink)]">
            {activeUser?.role === 'patient' ? 'Your video visits' : 'Appointments & Video Rooms'}
          </h2>
          {activeUser?.role !== 'patient' && (
            <button
              type="button"
              onClick={() => setActiveView('dataset')}
              className="text-[13px] font-medium text-[var(--color-accent)] hover:underline"
            >
              View refined summaries →
            </button>
          )}
        </div>

        <div className="divide-y divide-[var(--color-line)]">
          {data.appointments.map((apt) => (
            <div key={apt.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-[12px] text-[var(--color-ink-subtle)] tabular-nums">
                  {apt.slotLabel} · {apt.status === 'completed' ? 'Completed' : 'Scheduled'} · Room {apt.roomCode}
                </p>
                <p className="mt-0.5 text-[15px] font-semibold text-[var(--color-ink)]">
                  {apt.doctorName} with {apt.patientName}
                </p>
                <p className="text-[13px] text-[var(--color-ink-muted)]">{apt.reason}</p>
              </div>
              <div className="flex flex-wrap shrink-0 items-center gap-2">
                {isDoctorRole && (
                  <button
                    type="button"
                    onClick={() => void setAppointmentChatPermission(apt.id, apt.chatAllowed === false)}
                    className={`whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-medium ${
                      apt.chatAllowed === false
                        ? 'bg-[#f1f5f3] text-[var(--color-ink-muted)]'
                        : 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                    }`}
                  >
                    {apt.chatAllowed === false ? 'Allow chat' : 'Chat on'}
                  </button>
                )}
                {apt.chatAllowed !== false && (
                  <button
                    type="button"
                    onClick={() => setActiveView('messages')}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[var(--color-line-strong)] bg-white px-3.5 py-2 text-[13px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)]"
                  >
                    <MessageCircle className="h-3.5 w-3.5 text-[var(--color-accent)]" aria-hidden="true" />
                    Chat
                  </button>
                )}
                {apt.status === 'completed' ? (
                  activeUser?.role !== 'patient' && apt.datasetEntryId ? (
                    <button
                      type="button"
                      onClick={() => setActiveView('dataset')}
                      className="whitespace-nowrap rounded-full border border-[var(--color-line-strong)] px-3.5 py-2 text-[13px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)]"
                    >
                      Open Case
                    </button>
                  ) : (
                    <span className="text-[12px] text-[var(--color-ink-subtle)]">Completed</span>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => openVideoRoom(apt.id)}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--color-ink)] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#1f352f]"
                  >
                    <Video className="h-3.5 w-3.5" aria-hidden="true" />
                    Join Video Call
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
