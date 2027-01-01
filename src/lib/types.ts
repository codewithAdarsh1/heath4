export type Language = 'en' | 'ne';

export type TalkLanguageMode = 'auto' | 'en' | 'ne' | 'hi';

export type DetectedLanguage = 'en' | 'ne' | 'hi' | 'mixed';

export interface RagSource {
  id: string;
  title: string;
  category: 'medicine' | 'disease' | 'guide' | 'record' | 'schedule' | 'insurance' | 'doctor_reply' | 'care_plan';
  score: number;
  snippet?: string;
}

export type UserRole = 'patient' | 'doctor' | 'admin';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export type NavView =
  | 'overview'
  | 'talk'
  | 'records'
  | 'insurance'
  | 'booking'
  | 'video'
  | 'messages'
  | 'dataset'
  | 'admin'
  | 'profile';

export type DocumentKind =
  | 'xray'
  | 'medical_report'
  | 'prescription'
  | 'user_profile'
  | 'insurance_policy'
  | 'hospital_bill'
  | 'other';

export interface AccountUser {
  id: string;
  role: UserRole;
  fullName: string;
  email: string;
  phone: string;
  approvalStatus: ApprovalStatus;
  createdAt: string;
  reviewNote?: string;
  // Doctor-specific
  specialty?: string;
  licenseNumber?: string;
  hospital?: string;
  yearsExperience?: number;
  consultationFee?: number;
  languages?: string[];
  availableSlots?: string[];
  avatarUrl?: string;
  bio?: string;
  chatAllowed?: boolean;
  // Patient-specific
  age?: number | null;
  sex?: string;
  bloodGroup?: string;
  patientId?: string;
  allergies?: string[];
  emergencyContact?: string;
}

export interface InterpretedDocument {
  id: string;
  patientId: string;
  kind: DocumentKind;
  problemTitle: string; // Action/problem-based name, never generic "Record visit"
  originalFileName: string;
  uploadedAt: string;
  summary: string;
  plainLanguageExplanation: string;
  keyFindings: Array<{
    label: string;
    value: string;
    status: 'normal' | 'attention' | 'critical' | 'info';
    note: string;
  }>;
  questionsForDoctor: string[];
  extractedProfile?: {
    fullName?: string;
    age?: number;
    sex?: string;
    bloodGroup?: string;
    phone?: string;
    allergies?: string[];
  };
  extractedInsurance?: {
    provider: string;
    policyNumber: string;
    annualLimit: number;
    usedAmount: number;
    copayPercent: number;
    deductible: number;
    coveredServices: string[];
    exclusions: string[];
  };
  previewUrl?: string;
  mimeType?: string;
}

export interface InsurancePolicy {
  provider: string;
  policyNumber: string;
  planName: string;
  annualLimit: number;
  usedAmount: number;
  copayPercent: number;
  deductible: number;
  validUntil: string;
  coveredServices: string[];
  exclusions: string[];
  plainSummary: string;
}

export interface Appointment {
  id: string;
  roomCode: string;
  patientId: string;
  patientName: string;
  doctorId: string;
  doctorName: string;
  doctorSpecialty: string;
  doctorAvatarUrl?: string;
  dateTime: string;
  slotLabel: string;
  reason: string;
  status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
  datasetEntryId?: string;
  chatAllowed?: boolean;
  createdAt: string;
}

export interface InsuranceAlert {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  detail: string;
}

export interface ClinicalDatasetEntry {
  id: string;
  appointmentId?: string;
  patientId: string;
  patientName: string;
  doctorId?: string;
  doctorName?: string;
  createdAt: string;
  // Problem-based clinical title (e.g. "Persistent Dry Cough & Mild Wheeze — Care Plan")
  caseTitle: string;
  category: string;
  chiefComplaint: string;
  symptoms: string[];
  duration: string;
  clinicalAssessment: string;
  carePlan: string[];
  medications: Array<{
    name: string;
    dose: string;
    timing: string;
    purpose: string;
  }>;
  followUp: string;
  redFlags: string[];
  insuranceNote: string;
  // Transparency showing how raw noise was distilled (no verbatim transcript dump stored as primary)
  rawWordCount: number;
  refinedWordCount: number;
  compressionPercent: number;
  removedNoiseSummary: string;
}

export interface DoctorEscalationSuggestion {
  needed: boolean;
  reason: string;
  doctorId: string;
  doctorName: string;
  doctorSpecialty: string;
  draftMessage: string;
  topic: string;
  urgency: 'routine' | 'soon' | 'urgent';
}

export interface DoctorThreadMessage {
  id: string;
  senderRole: 'patient' | 'doctor' | 'ai_bridge';
  senderName: string;
  text: string;
  aiSummary?: string;
  createdAt: string;
  language?: Language;
}

export interface DoctorReplyBanner {
  threadId: string;
  doctorName: string;
  rawText: string;
  aiSummary: string;
  language: Language;
}

export interface DoctorThread {
  id: string;
  patientId: string;
  patientName: string;
  doctorId: string;
  doctorName: string;
  doctorSpecialty: string;
  doctorAvatarUrl?: string;
  topic: string;
  aiContextBrief: string;
  status: 'waiting_doctor' | 'doctor_replied';
  unreadForPatient: number;
  unreadForDoctor: number;
  updatedAt: string;
  messages: DoctorThreadMessage[];
}

export interface ConsultAssistResult {
  summary: string;
  suggestedQuestions: string[];
  answeredQuestions?: string[];
  keyConcerns: string[];
  recommendedDoctorId?: string;
  recommendedDoctorName?: string;
  recommendedDoctorSpecialty?: string;
  recommendedAction?: string;
  detectedLanguage?: Language;
  detectedMixLanguage?: DetectedLanguage;
}

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant' | 'doctor';
  text: string;
  timestamp: string;
  mode: 'new_patient' | 'with_records' | 'camera' | 'doctor_reply';
  senderName?: string;
  language?: Language;
  detectedLanguage?: DetectedLanguage;
  imagePreviewUrl?: string;
  sources?: RagSource[];
  suggestedActions?: string[];
  followUpQuestions?: string[];
  emergency?: EmergencyAlert | null;
  doctorEscalation?: DoctorEscalationSuggestion | null;
  escalationSentThreadId?: string;
}

export interface EmergencyAlert {
  isEmergency: boolean;
  category: string | null;
  titleEn: string;
  titleNe: string;
  guidanceEn: string;
  guidanceNe: string;
  hotlines: string[];
}

export interface MedicineDose {
  id: string;
  patientId: string;
  name: string;
  strength: string;
  time: string; // e.g. "7:00 AM"
  hour24: number;
  minute: number;
  instruction: string; // e.g. "1 tablet empty stomach"
  takenToday: boolean;
  takenAt?: string;
  reminderEnabled: boolean;
}

export interface PlatformSnapshot {
  users: AccountUser[];
  documents: InterpretedDocument[];
  insurance: InsurancePolicy;
  appointments: Appointment[];
  dataset: ClinicalDatasetEntry[];
  medicines: MedicineDose[];
  threads: DoctorThread[];
}
