import { Calendar, FileText, Home, MessageCircle, Shield, User, Volume2, X } from 'lucide-react';
import { AppProvider, useApp } from './context/AppContext';
import { OverviewView } from './components/OverviewView';
import { HealthTalkView } from './components/HealthTalkView';
import { RecordsVaultView } from './components/RecordsVaultView';
import { InsuranceView } from './components/InsuranceView';
import { BookingView } from './components/BookingView';
import { VideoCallView } from './components/VideoCallView';
import { DoctorMessagesView } from './components/DoctorMessagesView';
import { DatasetView } from './components/DatasetView';
import { AdminConsoleView } from './components/AdminConsoleView';
import { ProfileView } from './components/ProfileView';
import { AuthModal } from './components/AuthModal';
import { countUnreadRepliesForPatient, countUnreadThreadsForDoctor } from './lib/clinicalEngine';
import type { NavView } from './lib/types';

function AppShell() {
  const {
    loading,
    error,
    data,
    activeUser,
    activeView,
    language,
    toast,
    doctorReplyBanner,
    dismissDoctorReplyBanner,
    setActiveView,
    setLanguage,
    openAuthModal,
  } = useApp();

  function speakBannerSummary() {
    if (!doctorReplyBanner || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(
      `${doctorReplyBanner.doctorName} replied. ${doctorReplyBanner.aiSummary}`,
    );
    utt.lang = doctorReplyBanner.language === 'ne' ? 'ne-NP' : 'en-US';
    window.speechSynthesis.speak(utt);
  }

  const isNe = language === 'ne';
  const role = activeUser?.role || 'patient';
  const unreadForDoctor = countUnreadThreadsForDoctor(data.threads || [], activeUser?.id);
  const unreadForPatient = countUnreadRepliesForPatient(data.threads || [], activeUser?.id);

  // Clean role-appropriate navigation — Admin / Dataset hidden from patients!
  const navItems: Array<{ id: NavView; label: string; badge?: number }> =
    role === 'admin'
      ? [
          { id: 'admin', label: 'Approvals' },
          { id: 'dataset', label: 'Dataset' },
          { id: 'booking', label: 'Doctors' },
          { id: 'overview', label: 'Home' },
        ]
      : role === 'doctor'
        ? [
            { id: 'booking', label: 'Visits' },
            { id: 'messages', label: 'Messages', badge: unreadForDoctor },
            { id: 'video', label: 'Call Room' },
            { id: 'dataset', label: 'Care Notes' },
            { id: 'overview', label: 'Home' },
          ]
        : [
            { id: 'overview', label: isNe ? 'होम' : 'Home' },
            { id: 'talk', label: isNe ? 'कुराकानी' : 'Talk' },
            { id: 'records', label: isNe ? 'रिपोर्ट' : 'Records' },
            { id: 'insurance', label: isNe ? 'बीमा' : 'Insurance' },
            { id: 'booking', label: isNe ? 'डाक्टर' : 'Doctors', badge: unreadForPatient },
          ];

  return (
    <div className="flex min-h-screen flex-col bg-[#fafbfb] text-[var(--color-ink)]">
      {/* Ultra-Simple Airy Single-Row Header */}
      <header className="sticky top-0 z-30 border-b border-[#ebefed] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-[980px] items-center justify-between gap-6 px-5 sm:px-6">
          <button
            type="button"
            onClick={() => setActiveView(role === 'admin' ? 'admin' : 'overview')}
            className="whitespace-nowrap shrink-0 font-display text-[16px] font-semibold tracking-[-0.02em] text-[var(--color-ink)]"
          >
            {isNe ? 'स्वास्थ्यसाथी' : 'SwasthyaSathi'}
          </button>

          <nav aria-label="Main navigation" className="hidden items-center gap-6 md:flex">
            {navItems.map(({ id, label, badge }) => {
              const active = activeView === id || (id === 'booking' && (activeView === 'video' || (activeView === 'messages' && role === 'patient')));
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveView(id)}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 text-[14px] transition-colors ${
                    active
                      ? 'font-semibold text-[var(--color-ink)]'
                      : 'font-normal text-[var(--color-ink-subtle)] hover:text-[var(--color-ink)]'
                  }`}
                >
                  <span>{label}</span>
                  {badge && badge > 0 ? (
                    <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--color-accent)] px-1 text-[10px] font-semibold text-white">
                      {badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setLanguage(isNe ? 'en' : 'ne')}
              className="whitespace-nowrap rounded-full border border-[var(--color-line)] bg-white px-3 py-1 text-[12px] font-medium text-[var(--color-ink)] transition-colors hover:border-[var(--color-ink)]"
            >
              {isNe ? 'EN' : 'नेपाली'}
            </button>

            <button
              type="button"
              onClick={openAuthModal}
              aria-label={`Account: ${activeUser?.fullName || 'Sign in'}`}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--color-line)] bg-white text-[var(--color-ink)] transition-colors hover:border-[var(--color-ink)]"
            >
              <User className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setActiveView('records')}
              className="whitespace-nowrap shrink-0 rounded-full bg-[var(--color-accent)] px-4 py-1.5 text-[13px] font-medium text-white transition-colors hover:bg-[var(--color-accent-hover)]"
            >
              {isNe ? 'अपलोड' : 'Upload'}
            </button>
          </div>
        </div>
      </header>

      <main className={`flex-1 ${activeView === 'talk' ? 'pb-0 md:pb-0' : 'pb-20 md:pb-12'}`}>
        {loading ? (
          <div className="mx-auto max-w-[700px] px-5 py-20 text-center text-[15px] text-[var(--color-ink-muted)]">
            Loading…
          </div>
        ) : error ? (
          <div className="mx-auto max-w-[700px] px-5 py-12">
            <div className="rounded-2xl border border-[#fecdd3] bg-[var(--color-danger-soft)] p-5 text-[14px] text-[var(--color-danger)]">
              {error}
            </div>
          </div>
        ) : (
          <div key={activeView} className="view-enter">
            {activeView === 'overview' && <OverviewView />}
            {activeView === 'talk' && <HealthTalkView />}
            {activeView === 'records' && <RecordsVaultView />}
            {activeView === 'insurance' && <InsuranceView />}
            {activeView === 'booking' && <BookingView />}
            {activeView === 'video' && <VideoCallView />}
            {activeView === 'messages' && <DoctorMessagesView />}
            {activeView === 'dataset' && <DatasetView />}
            {activeView === 'admin' && <AdminConsoleView />}
            {activeView === 'profile' && <ProfileView />}
          </div>
        )}
      </main>

      {/* Clean role-aware mobile nav */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#ebefed] bg-white/95 backdrop-blur-sm md:hidden"
      >
        <div className={`grid h-[58px] ${role === 'admin' ? 'grid-cols-4' : 'grid-cols-5'}`}>
          {(role === 'admin'
            ? [
                { id: 'admin' as NavView, label: 'Approvals', icon: Shield },
                { id: 'dataset' as NavView, label: 'Dataset', icon: FileText },
                { id: 'booking' as NavView, label: 'Doctors', icon: Calendar },
                { id: 'overview' as NavView, label: 'Home', icon: Home },
              ]
            : role === 'doctor'
              ? [
                  { id: 'booking' as NavView, label: 'Visits', icon: Calendar },
                  { id: 'messages' as NavView, label: 'Messages', icon: MessageCircle, badge: unreadForDoctor },
                  { id: 'video' as NavView, label: 'Call', icon: Shield },
                  { id: 'dataset' as NavView, label: 'Notes', icon: FileText },
                  { id: 'overview' as NavView, label: 'Home', icon: Home },
                ]
              : [
                  { id: 'overview' as NavView, label: isNe ? 'होम' : 'Home', icon: Home },
                  { id: 'talk' as NavView, label: isNe ? 'कुराकानी' : 'Talk', icon: MessageCircle },
                  { id: 'records' as NavView, label: isNe ? 'रिपोर्ट' : 'Records', icon: FileText },
                  { id: 'insurance' as NavView, label: isNe ? 'बीमा' : 'Insurance', icon: Shield },
                  { id: 'booking' as NavView, label: isNe ? 'डाक्टर' : 'Doctors', icon: Calendar, badge: unreadForPatient },
                ]
          ).map(({ id, label, icon: Icon, badge }) => {
            const active =
              activeView === id ||
              (id === 'booking' && (activeView === 'video' || activeView === 'messages') && role === 'patient');
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveView(id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                  active ? 'text-[var(--color-accent)]' : 'text-[var(--color-ink-subtle)]'
                }`}
              >
                <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                {badge && badge > 0 ? (
                  <span className="absolute right-3 top-1.5 h-2 w-2 rounded-full bg-[var(--color-accent)]" />
                ) : null}
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <AuthModal />

      {doctorReplyBanner && (
        <div
          role="alert"
          className="fixed left-1/2 top-16 z-50 w-[min(94vw,540px)] -translate-x-1/2 rounded-2xl border border-[#cce4da] bg-white p-4 shadow-[0_14px_38px_rgba(18,32,28,0.14)]"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[12px] font-semibold text-[var(--color-accent)]">
                {doctorReplyBanner.doctorName} replied
              </p>
              <p className="mt-1 text-[13px] leading-relaxed text-[var(--color-ink)]">
                {doctorReplyBanner.aiSummary}
              </p>
            </div>
            <button
              type="button"
              onClick={dismissDoctorReplyBanner}
              aria-label="Dismiss doctor reply notification"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--color-ink-subtle)] hover:bg-[#f2f5f3] hover:text-[var(--color-ink)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveView('messages');
                dismissDoctorReplyBanner();
              }}
              className="rounded-full bg-[var(--color-accent)] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--color-accent-hover)]"
            >
              Open reply
            </button>
            <button
              type="button"
              onClick={speakBannerSummary}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--color-line)] bg-white px-3 py-1.5 text-[12px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)]"
            >
              <Volume2 className="h-3.5 w-3.5 text-[var(--color-accent)]" aria-hidden="true" />
              Listen
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full bg-[var(--color-ink)] px-5 py-2 text-[13px] font-medium text-white shadow-md md:bottom-6"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}
