import { useState } from 'react';
import { Bell, BellOff, Calendar, Check, FileUp, MessageCircle, Shield, Video, Volume2, VolumeX } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { calculateInsuranceBalance, detectInsuranceProblems } from '../lib/clinicalEngine';
import { requestBrowserNotificationPermission, showBrowserReminder } from '../lib/notifications';
import type { MedicineDose } from '../lib/types';

export function OverviewView() {
  const { data, activeUser, language, setActiveView, openVideoRoom, toggleMedicineTaken, toggleMedicineReminder, showToast } = useApp();
  const isNe = language === 'ne';
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  const nameParts = (activeUser?.fullName || '').trim().split(/\s+/).filter(Boolean);
  const firstName =
    nameParts[0]?.toLowerCase() === 'dr.' && nameParts[1]
      ? `${nameParts[0]} ${nameParts[1]}`
      : nameParts[0] || 'there';
  const upcomingVisit = data.appointments.find((a) => a.status === 'scheduled');
  const medicines = data.medicines || [];
  const { remaining } = calculateInsuranceBalance(data.insurance);
  const insuranceAlerts = detectInsuranceProblems(data.insurance);
  const unreadThread = (data.threads || []).find(
    (t) => activeUser?.role === 'patient' && t.patientId === activeUser.id && t.unreadForPatient > 0,
  );

  function speakMedicine(med: MedicineDose) {
    if (speakingId === med.id) {
      window.speechSynthesis?.cancel();
      setSpeakingId(null);
      return;
    }
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const sentence = isNe
      ? `${med.name} ${med.strength}। समय: ${med.time}। ${med.instruction}`
      : `${med.name} ${med.strength}. Take at ${med.time}. ${med.instruction}.`;
    const utt = new SpeechSynthesisUtterance(sentence);
    utt.lang = isNe ? 'ne-NP' : 'en-US';
    utt.onend = () => setSpeakingId(null);
    utt.onerror = () => setSpeakingId(null);
    setSpeakingId(med.id);
    window.speechSynthesis.speak(utt);
  }

  async function handleEnableReminders() {
    const perm = await requestBrowserNotificationPermission();
    if (perm === 'granted') {
      const next = medicines.find((m) => m.reminderEnabled && !m.takenToday);
      if (next) {
        showBrowserReminder(`Reminder active: ${next.name} ${next.strength}`, `${next.time} · ${next.instruction}`);
      }
      showToast('Daily medicine reminders turned on.');
    } else if (perm === 'denied') {
      showToast('Allow notifications in your browser settings to get dose alerts.');
    } else {
      showToast('Browser notifications are not supported on this device.');
    }
  }

  return (
    <div className="mx-auto max-w-[740px] space-y-8 px-5 pt-10 pb-10 sm:px-6 sm:pt-14">
      {/* Ultra-Simple Calm Centerpiece */}
      <section className="text-center">
        <p className="text-[14px] text-[var(--color-ink-subtle)]">
          {isNe ? `नमस्ते ${firstName}` : `Hi ${firstName}`}
        </p>

        <h1 className="mx-auto mt-1.5 text-[clamp(1.9rem,4.5vw,2.6rem)] font-semibold leading-[1.14] tracking-[-0.03em] text-[var(--color-ink)]">
          {isNe ? 'आज म कसरी सहयोग गरूँ?' : 'How can I help today?'}
        </h1>

        <p className="mx-auto mt-2.5 max-w-md text-[15px] leading-relaxed text-[var(--color-ink-muted)]">
          {isNe
            ? 'रिपोर्ट नभए पनि कुरा गर्नुहोस्, वा कुनै पनि फाइल अपलोड गर्नुहोस्।'
            : 'Talk freely with voice or camera, or upload any report.'}
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => setActiveView('talk')}
            className="inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-full bg-[var(--color-accent)] px-6 text-[14px] font-medium text-white transition-colors hover:bg-[var(--color-accent-hover)]"
          >
            <MessageCircle className="h-4 w-4" aria-hidden="true" />
            {isNe ? 'कुरा गर्नुहोस्' : 'Talk to AI'}
          </button>

          <button
            type="button"
            onClick={() => setActiveView('records')}
            className="inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-full border border-[var(--color-line-strong)] bg-white px-5 text-[14px] font-medium text-[var(--color-ink)] transition-colors hover:border-[var(--color-ink)]"
          >
            <FileUp className="h-4 w-4" aria-hidden="true" />
            {isNe ? 'फाइल अपलोड' : 'Upload File'}
          </button>

          <button
            type="button"
            onClick={() => setActiveView('booking')}
            className="inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-full border border-[var(--color-line-strong)] bg-white px-5 text-[14px] font-medium text-[var(--color-ink)] transition-colors hover:border-[var(--color-ink)]"
          >
            <Calendar className="h-4 w-4" aria-hidden="true" />
            {isNe ? 'डाक्टर भेट्नुहोस्' : 'See a Doctor'}
          </button>
        </div>
      </section>

      {/* Today's Medicines — Serene, Clear Timing with Listen, Reminder & Mark Taken */}
      <section className="rounded-3xl bg-white p-6 shadow-[0_0_0_1px_#e9eeec] sm:p-7">
        <div className="flex items-center justify-between gap-3 pb-3">
          <h2 className="text-[19px] font-semibold tracking-[-0.015em] text-[var(--color-ink)]">
            {isNe ? 'आजको औषधि' : "Today's medicines"}
          </h2>

          <button
            type="button"
            onClick={() => void handleEnableReminders()}
            className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] font-medium text-[var(--color-accent)] hover:underline"
          >
            <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            {isNe ? 'रिमाइन्डर अन' : 'Enable alerts'}
          </button>
        </div>

        <ul className="divide-y divide-[#edf1ef]">
          {medicines.map((med) => (
            <li key={med.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className={`text-[15px] font-semibold ${med.takenToday ? 'text-[var(--color-ink-subtle)] line-through' : 'text-[var(--color-ink)]'}`}>
                  {med.name} {med.strength}
                </p>
                <p className="mt-0.5 text-[13px] text-[var(--color-ink-muted)] tabular-nums">
                  {med.time} · {med.instruction}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => void toggleMedicineReminder(med.id)}
                  aria-label={med.reminderEnabled ? `Mute alert for ${med.name}` : `Turn on alert for ${med.name}`}
                  className={`inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${
                    med.reminderEnabled
                      ? 'border-[var(--color-line)] bg-white text-[var(--color-accent)] hover:border-[var(--color-accent)]'
                      : 'border-[var(--color-line)] bg-white text-[var(--color-ink-subtle)] hover:text-[var(--color-ink)]'
                  }`}
                >
                  {med.reminderEnabled ? <Bell className="h-3.5 w-3.5" aria-hidden="true" /> : <BellOff className="h-3.5 w-3.5" aria-hidden="true" />}
                </button>

                <button
                  type="button"
                  onClick={() => speakMedicine(med)}
                  aria-label={`Listen to ${med.name}`}
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--color-line)] bg-white px-3.5 text-[13px] font-medium text-[var(--color-ink)] transition-colors hover:border-[var(--color-ink)]"
                >
                  {speakingId === med.id ? (
                    <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {speakingId === med.id ? (isNe ? 'रोक्नुस्' : 'Stop') : (isNe ? 'सुन्नुस्' : 'Listen')}
                </button>

                <button
                  type="button"
                  onClick={() => void toggleMedicineTaken(med.id)}
                  className={`inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-[13px] font-medium transition-colors ${
                    med.takenToday
                      ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)] hover:bg-[#d8ece3]'
                      : 'bg-[var(--color-accent)] text-white hover:bg-[var(--color-accent-hover)]'
                  }`}
                >
                  {med.takenToday && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                  {med.takenToday ? (isNe ? 'खाइयो' : 'Taken') : (isNe ? 'खाइयो भन्नुस्' : 'Mark taken')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* Quiet Next Video Visit Row */}
      {upcomingVisit && (
        <section className="flex flex-col gap-4 rounded-3xl bg-white px-6 py-5 shadow-[0_0_0_1px_#e9eeec] sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3.5">
            {upcomingVisit.doctorAvatarUrl && (
              <img
                src={upcomingVisit.doctorAvatarUrl}
                alt={upcomingVisit.doctorName}
                referrerPolicy="no-referrer"
                className="h-11 w-11 shrink-0 rounded-full object-cover object-top"
              />
            )}
            <div className="min-w-0">
              <p className="text-[12px] font-medium text-[var(--color-accent)]">
                {upcomingVisit.slotLabel}
              </p>
              <p className="truncate text-[15px] font-semibold text-[var(--color-ink)]">
                {upcomingVisit.doctorName}
              </p>
              <p className="truncate text-[13px] text-[var(--color-ink-muted)]">
                {upcomingVisit.reason}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => openVideoRoom(upcomingVisit.id)}
            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--color-ink)] px-4 text-[13px] font-medium text-white hover:bg-[#1f352f]"
          >
            <Video className="h-3.5 w-3.5" aria-hidden="true" />
            {isNe ? 'कल सुरु' : 'Join call'}
          </button>
        </section>
      )}

      {/* Quiet Doctor Reply & Insurance Summary Rows */}
      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => setActiveView('insurance')}
          className="flex items-center justify-between gap-3 rounded-3xl bg-white px-5 py-4 text-left shadow-[0_0_0_1px_#e9eeec] transition-colors hover:shadow-[0_0_0_1px_#cbd5d0]"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${insuranceAlerts.length > 0 ? 'bg-[var(--color-warning-soft)] text-[var(--color-warning)]' : 'bg-[#eef4f1] text-[var(--color-accent)]'}`}>
              <Shield className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-[12px] text-[var(--color-ink-subtle)]">
                {insuranceAlerts.length > 0
                  ? `${insuranceAlerts.length} policy alert${insuranceAlerts.length > 1 ? 's' : ''}`
                  : isNe ? 'स्वास्थ्य बीमा' : 'Insurance'}
              </p>
              <p className="truncate font-mono text-[14px] font-semibold text-[var(--color-ink)] tabular-nums">
                NPR {remaining.toLocaleString()} {isNe ? 'बाँकी' : 'left'}
              </p>
            </div>
          </div>
          <span className={`shrink-0 text-[13px] font-medium ${insuranceAlerts.length > 0 ? 'text-[var(--color-warning)]' : 'text-[var(--color-accent)]'}`}>
            {insuranceAlerts.length > 0 ? 'Check' : isNe ? 'हेर्नुस्' : 'View'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveView('messages')}
          className="flex items-center justify-between gap-3 rounded-3xl bg-white px-5 py-4 text-left shadow-[0_0_0_1px_#e9eeec] transition-colors hover:shadow-[0_0_0_1px_#cbd5d0]"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${unreadThread ? 'bg-[var(--color-accent)] text-white' : 'bg-[#eef4f1] text-[var(--color-accent)]'}`}>
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-[12px] text-[var(--color-ink-subtle)]">{isNe ? 'डाक्टर सन्देश' : 'Doctor replies'}</p>
              <p className="truncate text-[14px] font-semibold text-[var(--color-ink)]">
                {unreadThread ? `${unreadThread.doctorName} replied` : isNe ? 'कुनै नयाँ सन्देश छैन' : 'View conversations'}
              </p>
            </div>
          </div>
          <span className="shrink-0 text-[13px] font-medium text-[var(--color-accent)]">
            {unreadThread ? (isNe ? 'पढ्नुस्' : 'Read') : (isNe ? 'खोल्नुस्' : 'Open')}
          </span>
        </button>
      </div>
    </div>
  );
}
