import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  AccountUser,
  Appointment,
  ClinicalDatasetEntry,
  DoctorReplyBanner,
  DoctorThread,
  DocumentKind,
  InsurancePolicy,
  InterpretedDocument,
  Language,
  MedicineDose,
  NavView,
  PlatformSnapshot,
} from '../lib/types';
import { buildDailyReminderPayloads, msUntilNextDose, showBrowserReminder } from '../lib/notifications';
import { countUnreadRepliesForPatient, detectInsuranceProblems } from '../lib/clinicalEngine';
import { interpretDoctorReplyLocal } from '../lib/ragEngine';

interface RegisterPayload {
  role: 'patient' | 'doctor';
  fullName: string;
  email: string;
  phone: string;
  specialty?: string;
  licenseNumber?: string;
  hospital?: string;
  yearsExperience?: number;
  consultationFee?: number;
  bio?: string;
  age?: number | null;
  sex?: string;
  bloodGroup?: string;
  allergies?: string[];
}

interface AppContextValue {
  loading: boolean;
  error: string | null;
  data: PlatformSnapshot;
  activeUser: AccountUser | null;
  activeView: NavView;
  language: Language;
  activeAppointmentId: string | null;
  toast: string | null;
  doctorReplyBanner: DoctorReplyBanner | null;
  dismissDoctorReplyBanner: () => void;
  authModalOpen: boolean;
  uiMode: 'simple' | 'full';
  setActiveView: (view: NavView) => void;
  setLanguage: (lang: Language) => void;
  setUiMode: (mode: 'simple' | 'full') => void;
  switchUser: (userId: string) => void;
  openAuthModal: () => void;
  closeAuthModal: () => void;
  openVideoRoom: (appointmentId: string) => void;
  showToast: (msg: string) => void;
  refreshState: () => Promise<void>;
  registerAccount: (payload: RegisterPayload) => Promise<AccountUser>;
  reviewUser: (userId: string, decision: 'approved' | 'rejected', note?: string) => Promise<void>;
  updateProfile: (userId: string, patch: Partial<AccountUser>) => Promise<void>;
  bookAppointment: (payload: { doctorId: string; slotLabel: string; reason: string }) => Promise<Appointment>;
  interpretDocument: (payload: {
    kind?: DocumentKind | 'auto';
    fileName: string;
    mimeType: string;
    base64Data: string;
    textNote: string;
  }) => Promise<InterpretedDocument>;
  toggleMedicineTaken: (id: string) => Promise<void>;
  toggleMedicineReminder: (id: string) => Promise<void>;
  refineConsultation: (payload: {
    appointmentId?: string;
    patientId: string;
    patientName: string;
    doctorId?: string;
    doctorName?: string;
    transcript: string;
  }) => Promise<ClinicalDatasetEntry>;
  deleteDatasetEntry: (id: string) => Promise<void>;
  createDoctorThread: (payload: {
    doctorId: string;
    topic: string;
    message: string;
    aiContextBrief?: string;
  }) => Promise<DoctorThread>;
  sendThreadMessage: (threadId: string, text: string) => Promise<DoctorThread>;
  markThreadRead: (threadId: string) => Promise<void>;
  setDoctorChatPermission: (doctorId: string, chatAllowed: boolean) => Promise<void>;
  setAppointmentChatPermission: (appointmentId: string, chatAllowed: boolean) => Promise<void>;
}

const EMPTY_INSURANCE: InsurancePolicy = {
  provider: 'Loading…',
  policyNumber: '',
  planName: '',
  annualLimit: 0,
  usedAmount: 0,
  copayPercent: 0,
  deductible: 0,
  validUntil: '',
  coveredServices: [],
  exclusions: [],
  plainSummary: '',
};

const EMPTY_DATA: PlatformSnapshot = {
  users: [],
  documents: [],
  insurance: EMPTY_INSURANCE,
  appointments: [],
  dataset: [],
  medicines: [],
  threads: [],
};

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<PlatformSnapshot>(EMPTY_DATA);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeUserId, setActiveUserId] = useState<string>(() => {
    try {
      return localStorage.getItem('ss_active_user_id') || 'usr-pat-sita';
    } catch {
      return 'usr-pat-sita';
    }
  });
  const [activeView, setActiveView] = useState<NavView>('overview');
  const [language, setLanguage] = useState<Language>('en');
  const [activeAppointmentId, setActiveAppointmentId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [doctorReplyBanner, setDoctorReplyBanner] = useState<DoctorReplyBanner | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [uiMode, setUiModeState] = useState<'simple' | 'full'>(() => {
    try {
      const saved = localStorage.getItem('ss_ui_mode');
      return saved === 'full' ? 'full' : 'simple';
    } catch {
      return 'simple';
    }
  });

  const setUiMode = useCallback((mode: 'simple' | 'full') => {
    setUiModeState(mode);
    try {
      localStorage.setItem('ss_ui_mode', mode);
    } catch {
      // ignore storage errors
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3400);
  }, []);

  const refreshState = useCallback(async () => {
    try {
      setError(null);
      const res = await fetch('/api/state');
      if (!res.ok) throw new Error('Could not load clinic data from server.');
      const json = (await res.json()) as PlatformSnapshot;
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshState();
  }, [refreshState]);

  const activeUser = useMemo(() => {
    if (!data.users.length) return null;
    return data.users.find((u) => u.id === activeUserId) || data.users.find((u) => u.role === 'patient') || data.users[0];
  }, [data.users, activeUserId]);

  const switchUser = useCallback((userId: string) => {
    setActiveUserId(userId);
    try {
      localStorage.setItem('ss_active_user_id', userId);
    } catch {
      // ignore storage errors
    }
    const found = data.users.find((u) => u.id === userId);
    if (found) {
      showToast(`Signed in as ${found.fullName} (${found.role})`);
      if (found.role === 'admin') {
        setActiveView('admin');
      } else {
        setActiveView('overview');
      }
    }
  }, [data.users, showToast]);

  const openVideoRoom = useCallback((appointmentId: string) => {
    setActiveAppointmentId(appointmentId);
    setActiveView('video');
  }, []);

  const registerAccount = useCallback(async (payload: RegisterPayload): Promise<AccountUser> => {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Registration failed.');
    setData((prev) => ({ ...prev, users: [json.user, ...prev.users] }));
    showToast(`${json.user.role === 'doctor' ? 'Doctor' : 'Patient'} registration submitted for Admin review.`);
    return json.user as AccountUser;
  }, [showToast]);

  const reviewUser = useCallback(async (userId: string, decision: 'approved' | 'rejected', note?: string) => {
    const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, note }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not update approval status.');
    setData((prev) => ({
      ...prev,
      users: prev.users.map((u) => (u.id === userId ? json.user : u)),
    }));
    showToast(`Account ${decision === 'approved' ? 'approved' : 'rejected'}.`);
  }, [showToast]);

  const updateProfile = useCallback(async (userId: string, patch: Partial<AccountUser>) => {
    const res = await fetch(`/api/users/${encodeURIComponent(userId)}/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not update profile.');
    setData((prev) => ({
      ...prev,
      users: prev.users.map((u) => (u.id === userId ? json.user : u)),
    }));
    showToast('Profile saved.');
  }, [showToast]);

  const bookAppointment = useCallback(async (payload: { doctorId: string; slotLabel: string; reason: string }): Promise<Appointment> => {
    if (!activeUser) throw new Error('Sign in as an approved patient to book.');
    const res = await fetch('/api/appointments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, patientId: activeUser.id }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not book appointment.');
    setData((prev) => ({ ...prev, appointments: [json.appointment, ...prev.appointments] }));
    showToast(`Video visit booked with ${json.appointment.doctorName}.`);
    return json.appointment as Appointment;
  }, [activeUser, showToast]);

  const interpretDocument = useCallback(async (payload: {
    kind?: DocumentKind | 'auto';
    fileName: string;
    mimeType: string;
    base64Data: string;
    textNote: string;
  }): Promise<InterpretedDocument> => {
    const res = await fetch('/api/documents/interpret', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        kind: payload.kind || 'auto',
        patientId: activeUser?.role === 'patient' ? activeUser.id : 'usr-pat-sita',
        language,
      }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not interpret document.');
    setData((prev) => ({
      ...prev,
      documents: [json.document, ...prev.documents],
      insurance: json.insurance || prev.insurance,
      users: Array.isArray(json.users) ? json.users : prev.users,
    }));
    showToast(`Detected & saved: ${json.document.problemTitle}`);
    return json.document as InterpretedDocument;
  }, [activeUser, language, showToast]);

  const toggleMedicineTaken = useCallback(async (id: string) => {
    const res = await fetch(`/api/medicines/${encodeURIComponent(id)}/toggle`, { method: 'PATCH' });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not update medicine.');
    const updated = json.medicine as MedicineDose;
    setData((prev) => ({
      ...prev,
      medicines: (prev.medicines || []).map((m) => (m.id === id ? updated : m)),
    }));
    showToast(updated.takenToday ? `Marked ${updated.name} as taken.` : `Unmarked ${updated.name}.`);
  }, [showToast]);

  const toggleMedicineReminder = useCallback(async (id: string) => {
    const res = await fetch(`/api/medicines/${encodeURIComponent(id)}/reminder`, { method: 'PATCH' });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not update reminder.');
    const updated = json.medicine as MedicineDose;
    setData((prev) => ({
      ...prev,
      medicines: (prev.medicines || []).map((m) => (m.id === id ? updated : m)),
    }));
    showToast(updated.reminderEnabled ? `Reminder on for ${updated.name} (${updated.time}).` : `Reminder muted for ${updated.name}.`);
  }, [showToast]);

  // Schedule lightweight browser notifications for upcoming daily medicine doses
  useEffect(() => {
    if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') return;
    const payloads = buildDailyReminderPayloads(data.medicines || []);
    const timers = payloads.map((p) => {
      const delay = msUntilNextDose(p.hour, p.minute);
      // Cap timer safely at 24h
      if (delay > 86_400_000) return null;
      return window.setTimeout(() => {
        showBrowserReminder(p.title, p.body);
      }, delay);
    });
    return () => {
      timers.forEach((t) => {
        if (t !== null) window.clearTimeout(t);
      });
    };
  }, [data.medicines]);

  // Notify patient if any Nepal insurance policy problem is detected
  useEffect(() => {
    if (!activeUser || activeUser.role !== 'patient' || !data.insurance?.annualLimit) return;
    const issues = detectInsuranceProblems(data.insurance);
    if (issues.length === 0) return;
    const key = `ss_ins_alert_${issues.map((i) => i.id).join(',')}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch {
      // ignore
    }
    const top = issues[0];
    showBrowserReminder(`Insurance alert: ${top.title}`, top.detail);
    showToast(`Insurance alert: ${top.title}`);
  }, [activeUser, data.insurance, showToast]);

  // Periodically check for new doctor replies so patients receive timely banner notifications + plain-language summaries
  useEffect(() => {
    if (!activeUser) return;
    let active = true;
    const poll = window.setInterval(async () => {
      try {
        const res = await fetch('/api/state');
        if (!res.ok || !active) return;
        const fresh = (await res.json()) as PlatformSnapshot;
        if (!active) return;
        setData((prev) => {
          if (activeUser.role === 'patient') {
            const prevUnread = countUnreadRepliesForPatient(prev.threads || [], activeUser.id);
            const nextUnread = countUnreadRepliesForPatient(fresh.threads || [], activeUser.id);
            if (nextUnread > prevUnread) {
              const latest = (fresh.threads || []).find((t) => t.patientId === activeUser.id && t.unreadForPatient > 0);
              const lastDocMsg = [...(latest?.messages || [])].reverse().find((m) => m.senderRole === 'doctor');
              const rawText = lastDocMsg?.text || '';
              const aiSummary =
                lastDocMsg?.aiSummary ||
                interpretDoctorReplyLocal(rawText, lastDocMsg?.language || language);
              const title = latest ? `${latest.doctorName} replied` : 'New reply from your doctor';
              showBrowserReminder(title, aiSummary || rawText || 'Open Doctor Messages to read the advice.');
              if (latest) {
                setDoctorReplyBanner({
                  threadId: latest.id,
                  doctorName: latest.doctorName,
                  rawText,
                  aiSummary: aiSummary || rawText,
                  language: lastDocMsg?.language || language,
                });
              }
            }
          }
          return fresh;
        });
      } catch {
        // silent background check
      }
    }, 6000);
    return () => {
      active = false;
      window.clearInterval(poll);
    };
  }, [activeUser, language]);

  const refineConsultation = useCallback(async (payload: {
    appointmentId?: string;
    patientId: string;
    patientName: string;
    doctorId?: string;
    doctorName?: string;
    transcript: string;
  }): Promise<ClinicalDatasetEntry> => {
    const res = await fetch('/api/dataset/refine', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, language }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not refine consultation.');
    setData((prev) => ({
      ...prev,
      dataset: [json.entry, ...prev.dataset],
      appointments: payload.appointmentId
        ? prev.appointments.map((a) =>
            a.id === payload.appointmentId ? { ...a, status: 'completed', datasetEntryId: json.entry.id } : a,
          )
        : prev.appointments,
    }));
    showToast('Refined clinical record saved to Dataset.');
    return json.entry as ClinicalDatasetEntry;
  }, [language, showToast]);

  const deleteDatasetEntry = useCallback(async (id: string) => {
    const res = await fetch(`/api/dataset/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok) throw new Error('Could not remove dataset entry.');
    setData((prev) => ({
      ...prev,
      dataset: prev.dataset.filter((d) => d.id !== id),
    }));
    showToast('Dataset entry removed.');
  }, [showToast]);

  const createDoctorThread = useCallback(async (payload: {
    doctorId: string;
    topic: string;
    message: string;
    aiContextBrief?: string;
  }): Promise<DoctorThread> => {
    const patientId = activeUser?.role === 'patient' ? activeUser.id : 'usr-pat-sita';
    const res = await fetch('/api/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, patientId, language }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not send question to doctor.');
    const thread = json.thread as DoctorThread;
    setData((prev) => ({
      ...prev,
      threads: [thread, ...(prev.threads || [])],
    }));
    showToast(`Sent to ${thread.doctorName}. We'll notify you when they reply.`);
    return thread;
  }, [activeUser, language, showToast]);

  const sendThreadMessage = useCallback(async (threadId: string, text: string): Promise<DoctorThread> => {
    const senderRole = activeUser?.role === 'doctor' ? 'doctor' : 'patient';
    const res = await fetch(`/api/threads/${encodeURIComponent(threadId)}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        senderRole,
        senderName: activeUser?.fullName,
        text,
        language,
      }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not send message.');
    const updated = json.thread as DoctorThread;
    setData((prev) => ({
      ...prev,
      threads: (prev.threads || []).map((t) => (t.id === threadId ? updated : t)),
    }));
    showToast(senderRole === 'doctor' ? 'Reply sent — patient will be notified.' : 'Message sent to doctor.');
    return updated;
  }, [activeUser, language, showToast]);

  const markThreadRead = useCallback(async (threadId: string) => {
    const role = activeUser?.role === 'doctor' ? 'doctor' : 'patient';
    const res = await fetch(`/api/threads/${encodeURIComponent(threadId)}/read`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    });
    if (!res.ok) return;
    const json = await res.json();
    const updated = json.thread as DoctorThread;
    setData((prev) => ({
      ...prev,
      threads: (prev.threads || []).map((t) => (t.id === threadId ? updated : t)),
    }));
  }, [activeUser]);

  const setDoctorChatPermission = useCallback(async (doctorId: string, chatAllowed: boolean) => {
    const res = await fetch(`/api/doctors/${encodeURIComponent(doctorId)}/chat-permission`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatAllowed }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not update chat setting.');
    setData((prev) => ({
      ...prev,
      users: prev.users.map((u) => (u.id === doctorId ? json.doctor : u)),
    }));
    showToast(chatAllowed ? 'Direct patient chat enabled.' : 'Direct patient chat paused.');
  }, [showToast]);

  const setAppointmentChatPermission = useCallback(async (appointmentId: string, chatAllowed: boolean) => {
    const res = await fetch(`/api/appointments/${encodeURIComponent(appointmentId)}/chat-permission`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatAllowed }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Could not update chat access.');
    setData((prev) => ({
      ...prev,
      appointments: prev.appointments.map((a) => (a.id === appointmentId ? json.appointment : a)),
    }));
    showToast(chatAllowed ? 'Chat allowed for this patient.' : 'Chat locked for this visit.');
  }, [showToast]);

  const value = useMemo<AppContextValue>(
    () => ({
      loading,
      error,
      data,
      activeUser,
      activeView,
      language,
      activeAppointmentId,
      toast,
      doctorReplyBanner,
      dismissDoctorReplyBanner: () => setDoctorReplyBanner(null),
      authModalOpen,
      uiMode,
      setActiveView,
      setLanguage,
      setUiMode,
      switchUser,
      openAuthModal: () => setAuthModalOpen(true),
      closeAuthModal: () => setAuthModalOpen(false),
      openVideoRoom,
      showToast,
      refreshState,
      registerAccount,
      reviewUser,
      updateProfile,
      bookAppointment,
      interpretDocument,
      toggleMedicineTaken,
      toggleMedicineReminder,
      refineConsultation,
      deleteDatasetEntry,
      createDoctorThread,
      sendThreadMessage,
      markThreadRead,
      setDoctorChatPermission,
      setAppointmentChatPermission,
    }),
    [
      loading,
      error,
      data,
      activeUser,
      activeView,
      language,
      activeAppointmentId,
      toast,
      doctorReplyBanner,
      authModalOpen,
      uiMode,
      setUiMode,
      switchUser,
      openVideoRoom,
      showToast,
      refreshState,
      registerAccount,
      reviewUser,
      updateProfile,
      bookAppointment,
      interpretDocument,
      toggleMedicineTaken,
      toggleMedicineReminder,
      refineConsultation,
      deleteDatasetEntry,
      createDoctorThread,
      sendThreadMessage,
      markThreadRead,
      setDoctorChatPermission,
      setAppointmentChatPermission,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
