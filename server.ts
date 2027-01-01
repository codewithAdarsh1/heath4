import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { z } from 'zod';
import { loadStore, makeId, saveStore } from './src/server/store.ts';
import {
  assessTranscriptQuality,
  buildLanguagePromptInstruction,
  computeCompressionPercent,
  countWords,
  detectEmergencyRedFlags,
  detectInputLanguage,
  detectMixedLanguage,
  normalizeClinicalTitle,
  stripConversationalNoise,
} from './src/lib/clinicalEngine.ts';
import {
  buildLocalHybridReply,
  buildRagSources,
  findCoveredQuestionsLocal,
  formatKnowledgeForPrompt,
  interpretDoctorReplyLocal,
  matchCasualConversation,
  questionAlreadyCoveredInTranscript,
  retrieveMedicalKnowledge,
  retrievePatientContextChunks,
  suggestAdaptiveVisitQuestions,
} from './src/lib/ragEngine.ts';
import {
  geminiAi,
  generatePlainTextWithFallback,
  generateStructuredJsonWithFallback,
  getProviderStatus,
  isProviderCoolingDown,
  noteProviderError,
  synthesizeSpeechWithFallback,
  transcribeAudioWithFallback,
  withTimeout,
} from './src/server/aiRouter.ts';
import type {
  AccountUser,
  Appointment,
  ClinicalDatasetEntry,
  DoctorThread,
  DocumentKind,
  InterpretedDocument,
  TalkLanguageMode,
} from './src/lib/types.ts';

const ttsMemoryCache = new Map<string, { mimeType: string; data: string; voice: string; provider: string }>();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Keep reference alias for legacy PDF Gemini calls
const ai = geminiAi;

const app = express();
app.use(express.json({ limit: '25mb' }));

function requireApiKey(res: express.Response): boolean {
  const status = getProviderStatus();
  if (!status.geminiConfigured && !status.groqConfigured) {
    res.status(503).json({
      error: 'No AI provider is configured on the server. Add GEMINI_API_KEY or GROQ_API_KEY in Settings > Secrets.',
    });
    return false;
  }
  return true;
}

function handleApiError(res: express.Response, err: unknown, fallbackMessage: string) {
  const raw = err instanceof Error ? err.message : String(err);
  console.error('[API Error]', fallbackMessage, raw);
  if (/API_KEY_INVALID|PERMISSION_DENIED/i.test(raw)) {
    res.status(401).json({ error: 'API key was rejected. Check GEMINI_API_KEY or GROQ_API_KEY in Settings > Secrets.' });
    return;
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(raw)) {
    res.status(429).json({ error: 'AI quota reached. Please wait a moment or check your key quota.' });
    return;
  }
  res.status(502).json({ error: fallbackMessage });
}

// ---------------------------------------------------------------------------
// Health & Snapshot API
// ---------------------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, ...getProviderStatus() });
});

app.get('/api/state', (_req, res) => {
  const store = loadStore();
  res.json(store);
});

// ---------------------------------------------------------------------------
// Registration & Admin Approval Workflow (Doctors + Patients)
// ---------------------------------------------------------------------------
const RegisterSchema = z.object({
  role: z.enum(['patient', 'doctor']),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160),
  phone: z.string().trim().min(6).max(30),
  // Doctor fields
  specialty: z.string().trim().max(120).optional(),
  licenseNumber: z.string().trim().max(60).optional(),
  hospital: z.string().trim().max(120).optional(),
  yearsExperience: z.coerce.number().int().min(0).max(65).optional(),
  consultationFee: z.coerce.number().int().min(0).max(50000).optional(),
  bio: z.string().trim().max(400).optional(),
  // Patient fields
  age: z.coerce.number().int().min(0).max(120).nullable().optional(),
  sex: z.string().trim().max(30).optional(),
  bloodGroup: z.string().trim().max(12).optional(),
  allergies: z.array(z.string().trim().min(1).max(80)).optional(),
});

app.post('/api/auth/register', (req, res) => {
  const parsed = RegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please complete all required registration fields accurately.' });
    return;
  }
  const store = loadStore();
  const data = parsed.data;
  const emailTaken = store.users.some((u) => u.email.toLowerCase() === data.email.toLowerCase());
  if (emailTaken) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const newUser: AccountUser = {
    id: makeId(data.role === 'doctor' ? 'usr-doc' : 'usr-pat'),
    role: data.role,
    fullName: data.fullName,
    email: data.email,
    phone: data.phone,
    approvalStatus: 'pending', // Must be approved by Admin before full access / booking
    createdAt: new Date().toISOString(),
    ...(data.role === 'doctor'
      ? {
          specialty: data.specialty || 'General Medicine',
          licenseNumber: data.licenseNumber || 'PENDING-VERIFY',
          hospital: data.hospital || 'Independent Clinic',
          yearsExperience: data.yearsExperience ?? 1,
          consultationFee: data.consultationFee ?? 1000,
          languages: ['English', 'Nepali'],
          availableSlots: ['Tomorrow, 10:00 AM', 'Tomorrow, 3:00 PM', 'Fri, 11:00 AM'],
          bio: data.bio || 'Registered doctor awaiting administrator verification.',
        }
      : {
          age: data.age ?? null,
          sex: data.sex || 'Not specified',
          bloodGroup: data.bloodGroup || 'Unknown',
          patientId: `SS-2027-${Math.floor(1100 + Math.random() * 8800)}`,
          allergies: data.allergies || [],
          emergencyContact: 'Not added yet',
        }),
  };

  store.users.unshift(newUser);
  saveStore(store);
  res.status(201).json({ user: newUser });
});

app.patch('/api/admin/users/:id/review', (req, res) => {
  const { decision, note } = req.body as { decision?: 'approved' | 'rejected'; note?: string };
  if (decision !== 'approved' && decision !== 'rejected') {
    res.status(400).json({ error: 'Decision must be approved or rejected.' });
    return;
  }
  const store = loadStore();
  const user = store.users.find((u) => u.id === req.params.id);
  if (!user) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  if (user.role === 'admin') {
    res.status(400).json({ error: 'Admin accounts cannot be modified here.' });
    return;
  }
  user.approvalStatus = decision;
  user.reviewNote = String(note || '').trim().slice(0, 240);
  saveStore(store);
  res.json({ user });
});

app.patch('/api/users/:id/profile', (req, res) => {
  const store = loadStore();
  const user = store.users.find((u) => u.id === req.params.id);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const patch = req.body as Partial<AccountUser>;
  if (typeof patch.fullName === 'string' && patch.fullName.trim()) user.fullName = patch.fullName.trim().slice(0, 120);
  if (typeof patch.phone === 'string') user.phone = patch.phone.trim().slice(0, 30);
  if (typeof patch.age === 'number' || patch.age === null) user.age = patch.age;
  if (typeof patch.sex === 'string') user.sex = patch.sex.trim().slice(0, 30);
  if (typeof patch.bloodGroup === 'string') user.bloodGroup = patch.bloodGroup.trim().slice(0, 16);
  if (typeof patch.emergencyContact === 'string') user.emergencyContact = patch.emergencyContact.trim().slice(0, 120);
  if (Array.isArray(patch.allergies)) user.allergies = patch.allergies.map((a) => String(a).trim()).filter(Boolean).slice(0, 20);
  saveStore(store);
  res.json({ user });
});

// ---------------------------------------------------------------------------
// Today's Medicines (Mark taken & reminder preferences)
// ---------------------------------------------------------------------------
app.patch('/api/medicines/:id/toggle', (req, res) => {
  const store = loadStore();
  const med = store.medicines.find((m) => m.id === req.params.id);
  if (!med) {
    res.status(404).json({ error: 'Medicine schedule not found.' });
    return;
  }
  med.takenToday = !med.takenToday;
  med.takenAt = med.takenToday ? new Date().toISOString() : undefined;
  saveStore(store);
  res.json({ medicine: med });
});

app.patch('/api/medicines/:id/reminder', (req, res) => {
  const store = loadStore();
  const med = store.medicines.find((m) => m.id === req.params.id);
  if (!med) {
    res.status(404).json({ error: 'Medicine schedule not found.' });
    return;
  }
  med.reminderEnabled = !med.reminderEnabled;
  saveStore(store);
  res.json({ medicine: med });
});

// ---------------------------------------------------------------------------
// Doctor Booking & Appointments
// ---------------------------------------------------------------------------
const BookSchema = z.object({
  patientId: z.string().min(1),
  doctorId: z.string().min(1),
  slotLabel: z.string().trim().min(2).max(80),
  reason: z.string().trim().min(4).max(240),
});

app.post('/api/appointments', (req, res) => {
  const parsed = BookSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please select a slot and briefly describe your reason for the visit.' });
    return;
  }
  const store = loadStore();
  const patient = store.users.find((u) => u.id === parsed.data.patientId && u.role === 'patient');
  const doctor = store.users.find((u) => u.id === parsed.data.doctorId && u.role === 'doctor');

  if (!patient || patient.approvalStatus !== 'approved') {
    res.status(403).json({ error: 'Your patient account must be approved by Admin before booking a doctor.' });
    return;
  }
  if (!doctor || doctor.approvalStatus !== 'approved') {
    res.status(400).json({ error: 'Only Admin-approved doctors can receive bookings.' });
    return;
  }

  const appointment: Appointment = {
    id: makeId('apt'),
    roomCode: `ss-${Math.random().toString(36).slice(2, 8)}`,
    patientId: patient.id,
    patientName: patient.fullName,
    doctorId: doctor.id,
    doctorName: doctor.fullName,
    doctorSpecialty: doctor.specialty || 'General Medicine',
    doctorAvatarUrl: doctor.avatarUrl,
    dateTime: new Date(Date.now() + 3600_000).toISOString(),
    slotLabel: parsed.data.slotLabel,
    reason: parsed.data.reason,
    status: 'scheduled',
    createdAt: new Date().toISOString(),
  };

  store.appointments.unshift(appointment);
  saveStore(store);
  res.status(201).json({ appointment });
});

app.patch('/api/appointments/:id/status', (req, res) => {
  const { status } = req.body as { status?: Appointment['status'] };
  if (!status || !['scheduled', 'in_progress', 'completed', 'cancelled'].includes(status)) {
    res.status(400).json({ error: 'Invalid appointment status.' });
    return;
  }
  const store = loadStore();
  const apt = store.appointments.find((a) => a.id === req.params.id);
  if (!apt) {
    res.status(404).json({ error: 'Appointment not found.' });
    return;
  }
  apt.status = status;
  saveStore(store);
  res.json({ appointment: apt });
});

app.patch('/api/doctors/:id/chat-permission', (req, res) => {
  const { chatAllowed } = req.body as { chatAllowed?: boolean };
  const store = loadStore();
  const doc = store.users.find((u) => u.id === req.params.id && u.role === 'doctor');
  if (!doc) {
    res.status(404).json({ error: 'Doctor not found.' });
    return;
  }
  doc.chatAllowed = Boolean(chatAllowed);
  saveStore(store);
  res.json({ doctor: doc });
});

app.patch('/api/appointments/:id/chat-permission', (req, res) => {
  const { chatAllowed } = req.body as { chatAllowed?: boolean };
  const store = loadStore();
  const apt = store.appointments.find((a) => a.id === req.params.id);
  if (!apt) {
    res.status(404).json({ error: 'Appointment not found.' });
    return;
  }
  apt.chatAllowed = Boolean(chatAllowed);
  saveStore(store);
  res.json({ appointment: apt });
});

// ---------------------------------------------------------------------------
// Universal Document / X-Ray / Profile / Insurance Interpreter (Gemini Helium)
// ---------------------------------------------------------------------------
const DOCUMENT_INTERPRET_SCHEMA = {
  type: 'object',
  properties: {
    detectedKind: {
      type: 'string',
      enum: ['xray', 'medical_report', 'prescription', 'user_profile', 'insurance_policy', 'hospital_bill', 'other'],
    },
    problemTitle: {
      type: 'string',
      description: 'Short clear title describing the actual medical finding, condition, or policy topic (never generic words like Record visit or Document).',
    },
    summary: { type: 'string', description: 'Crisp 1-2 sentence factual clinical or policy summary.' },
    plainLanguageExplanation: {
      type: 'string',
      description: 'Warm, crystal-clear explanation written so any ordinary person with zero medical background understands what this means.',
    },
    keyFindings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          value: { type: 'string' },
          status: { type: 'string', enum: ['normal', 'attention', 'critical', 'info'] },
          note: { type: 'string' },
        },
        required: ['label', 'value', 'status', 'note'],
      },
    },
    questionsForDoctor: {
      type: 'array',
      items: { type: 'string' },
    },
    extractedProfile: {
      type: 'object',
      properties: {
        fullName: { type: 'string' },
        age: { type: 'number' },
        sex: { type: 'string' },
        bloodGroup: { type: 'string' },
        phone: { type: 'string' },
        allergies: { type: 'array', items: { type: 'string' } },
      },
    },
    extractedInsurance: {
      type: 'object',
      properties: {
        provider: { type: 'string' },
        policyNumber: { type: 'string' },
        annualLimit: { type: 'number' },
        usedAmount: { type: 'number' },
        copayPercent: { type: 'number' },
        deductible: { type: 'number' },
        coveredServices: { type: 'array', items: { type: 'string' } },
        exclusions: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  required: ['detectedKind', 'problemTitle', 'summary', 'plainLanguageExplanation', 'keyFindings', 'questionsForDoctor'],
} as const;

app.post('/api/documents/interpret', async (req, res) => {
  if (!requireApiKey(res)) return;
  try {
    const {
      patientId,
      kind = 'auto',
      fileName = 'uploaded-file',
      mimeType = '',
      base64Data = '',
      textNote = '',
      language = 'en',
    } = req.body as {
      patientId?: string;
      kind?: DocumentKind | 'auto';
      fileName?: string;
      mimeType?: string;
      base64Data?: string;
      textNote?: string;
      language?: 'en' | 'ne';
    };

    if (!base64Data && !textNote.trim()) {
      res.status(400).json({ error: 'Attach an image/PDF or paste text notes from the report or policy.' });
      return;
    }

    const langLabel = language === 'ne' ? 'simple Nepali (Devanagari)' : 'clear everyday English';
    const contentBlocks: Array<Record<string, unknown>> = [];

    if (base64Data && mimeType) {
      const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
      if (mimeType.startsWith('image/')) {
        contentBlocks.push({ type: 'image', mime_type: mimeType, data: cleanBase64 });
      } else if (mimeType === 'application/pdf') {
        contentBlocks.push({ type: 'document', mime_type: 'application/pdf', data: cleanBase64 });
      }
    }

    const docPrompt = [
      `Automatically classify this uploaded health file into EXACTLY one detectedKind: "xray" (X-ray/CT/MRI/ultrasound/scan), "medical_report" (lab/blood/pathology/ECG report), "prescription" (handwritten or printed doctor Rx), "user_profile" (patient ID, hospital card, allergy sheet), "insurance_policy" (coverage sheet/card/benefits), "hospital_bill" (invoice/receipt), or "other".`,
      kind && kind !== 'auto' ? `Optional hint: ${kind}.` : '',
      `Original filename: ${fileName}.`,
      textNote.trim() ? `Additional notes / pasted text from user:\n${textNote.trim().slice(0, 8000)}` : '',
      `Respond in ${langLabel}.`,
      'Interpret thoroughly according to the document type:',
      '- If X-ray / medical scan: describe visible structures, symmetry, lucency/opacity, heart/bone alignment cautiously (never make a definitive diagnosis; always state radiologist confirmation is needed).',
      '- If medical report / lab: flag normal vs attention vs critical values against standard adult ranges and explain what each test measures simply.',
      '- If insurance policy / bill: extract provider, limits, copay, deductible, covered services, and exclusions accurately in extractedInsurance.',
      '- If user profile / ID / allergy sheet: extract name, age, sex, blood group, phone, and allergies into extractedProfile.',
      '- Give problemTitle a specific human-friendly medical/topic name (for example "Right Knee X-Ray — Mild Joint Narrowing" or "HbA1c & Thyroid Lab Review"), never "Document" or "Record visit".',
    ]
      .filter(Boolean)
      .join('\n\n');

    const docSystemInstruction =
      'You are SwasthyaSathi, a warm, careful clinical document interpreter. You explain X-rays, lab reports, prescriptions, patient profiles, and insurance policies in plain language anyone can understand. Never invent values that are not visible, and always advise licensed physician confirmation for imaging/diagnoses.';

    let parsed: any = null;
    if (mimeType === 'application/pdf' && getProviderStatus().geminiConfigured && !isProviderCoolingDown('gemini')) {
      const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
      const interaction = await withTimeout(
        ai.interactions.create({
          model: 'gemini-helium',
          input: [
            { type: 'document', mime_type: 'application/pdf', data: cleanBase64 },
            { type: 'text', text: docPrompt },
          ] as any,
          system_instruction: docSystemInstruction,
          generation_config: { thinking_level: 'low' },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: DOCUMENT_INTERPRET_SCHEMA as any,
          },
          store: false,
        }),
        18000,
        'pdf-interpret',
      );
      parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    } else {
      const imageDataUrl =
        base64Data && mimeType.startsWith('image/')
          ? base64Data.startsWith('data:')
            ? base64Data
            : `data:${mimeType};base64,${base64Data}`
          : undefined;
      const result = await generateStructuredJsonWithFallback({
        systemInstruction: docSystemInstruction,
        userText: docPrompt,
        imageDataUrl,
        schema: DOCUMENT_INTERPRET_SCHEMA as unknown as Record<string, unknown>,
        thinkingLevel: 'low',
        timeoutMs: 26000,
        label: 'document-interpret',
      });
      parsed = result.data;
    }

    if (!parsed || typeof parsed !== 'object') {
      res.status(502).json({ error: 'The interpreter returned an empty response.' });
      return;
    }
    const store = loadStore();
    const resolvedPatientId = patientId || store.users.find((u) => u.role === 'patient')?.id || 'usr-pat-sita';

    const docRecord: InterpretedDocument = {
      id: makeId('doc'),
      patientId: resolvedPatientId,
      kind: parsed.detectedKind || (kind === 'auto' ? 'other' : kind),
      problemTitle: normalizeClinicalTitle(parsed.problemTitle, fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')),
      originalFileName: fileName,
      uploadedAt: new Date().toISOString(),
      summary: String(parsed.summary || '').trim(),
      plainLanguageExplanation: String(parsed.plainLanguageExplanation || '').trim(),
      keyFindings: Array.isArray(parsed.keyFindings) ? parsed.keyFindings.slice(0, 12) : [],
      questionsForDoctor: Array.isArray(parsed.questionsForDoctor) ? parsed.questionsForDoctor.slice(0, 5) : [],
      extractedProfile: parsed.extractedProfile,
      extractedInsurance: parsed.extractedInsurance,
      mimeType: mimeType || undefined,
      previewUrl: mimeType.startsWith('image/') && base64Data.length < 4_000_000 ? base64Data : undefined,
    };

    store.documents.unshift(docRecord);

    // Automatically enrich insurance snapshot if policy was extracted
    if (parsed.extractedInsurance && parsed.extractedInsurance.provider) {
      const ei = parsed.extractedInsurance;
      store.insurance = {
        ...store.insurance,
        provider: ei.provider || store.insurance.provider,
        policyNumber: ei.policyNumber || store.insurance.policyNumber,
        annualLimit: Number(ei.annualLimit) > 0 ? Number(ei.annualLimit) : store.insurance.annualLimit,
        usedAmount: Number(ei.usedAmount) >= 0 ? Number(ei.usedAmount) : store.insurance.usedAmount,
        copayPercent: Number(ei.copayPercent) >= 0 ? Number(ei.copayPercent) : store.insurance.copayPercent,
        deductible: Number(ei.deductible) >= 0 ? Number(ei.deductible) : store.insurance.deductible,
        coveredServices: Array.isArray(ei.coveredServices) && ei.coveredServices.length > 0 ? ei.coveredServices : store.insurance.coveredServices,
        exclusions: Array.isArray(ei.exclusions) && ei.exclusions.length > 0 ? ei.exclusions : store.insurance.exclusions,
        plainSummary: docRecord.plainLanguageExplanation || store.insurance.plainSummary,
      };
    }

    // Automatically update patient profile fields if a profile/ID doc was extracted
    if (parsed.extractedProfile && docRecord.kind === 'user_profile') {
      const patient = store.users.find((u) => u.id === resolvedPatientId);
      if (patient) {
        if (parsed.extractedProfile.fullName) patient.fullName = parsed.extractedProfile.fullName;
        if (typeof parsed.extractedProfile.age === 'number') patient.age = parsed.extractedProfile.age;
        if (parsed.extractedProfile.sex) patient.sex = parsed.extractedProfile.sex;
        if (parsed.extractedProfile.bloodGroup) patient.bloodGroup = parsed.extractedProfile.bloodGroup;
        if (Array.isArray(parsed.extractedProfile.allergies) && parsed.extractedProfile.allergies.length > 0) {
          patient.allergies = Array.from(new Set([...(patient.allergies || []), ...parsed.extractedProfile.allergies]));
        }
      }
    }

    saveStore(store);
    res.json({ document: docRecord, insurance: store.insurance, users: store.users });
  } catch (err) {
    handleApiError(res, err, 'Could not interpret that document right now.');
  }
});

// ---------------------------------------------------------------------------
// Conversational Health Talk AI (Full Patient Memory + Bilingual EN/NE + Camera + Doctor Escalation)
// ---------------------------------------------------------------------------
const TALK_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    reply: {
      type: 'string',
      description: 'Warm, empathetic, crystal-clear answer in plain everyday words (2-5 short sentences, easy to read aloud). Mention specific saved medicines, lab numbers, insurance balance, or doctor replies when relevant.',
    },
    followUpQuestions: {
      type: 'array',
      items: { type: 'string' },
      description: '1-3 gentle clarifying questions to understand the person better.',
    },
    suggestedActions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Up to 3 practical next steps.',
    },
    doctorEscalation: {
      type: 'object',
      properties: {
        needed: { type: 'boolean' },
        reason: { type: 'string' },
        doctorId: { type: 'string' },
        topic: { type: 'string' },
        draftMessage: { type: 'string' },
        urgency: { type: 'string', enum: ['routine', 'soon', 'urgent'] },
      },
      required: ['needed', 'reason', 'doctorId', 'topic', 'draftMessage', 'urgency'],
    },
  },
  required: ['reply', 'followUpQuestions', 'suggestedActions', 'doctorEscalation'],
} as const;

app.post('/api/ai/talk', async (req, res) => {
  try {
    const {
      message = '',
      patientId,
      mode = 'auto',
      language = 'en',
      languageMode = 'auto',
      cameraFrameDataUrl = '',
      history = [],
    } = req.body as {
      message?: string;
      patientId?: string;
      mode?: 'auto' | 'new_patient' | 'with_records';
      language?: 'en' | 'ne';
      languageMode?: TalkLanguageMode;
      cameraFrameDataUrl?: string;
      history?: Array<{ role: 'user' | 'assistant' | 'doctor'; text: string; senderName?: string }>;
    };

    const userText = String(message || '').trim();
    if (!userText && !cameraFrameDataUrl) {
      res.status(400).json({ error: 'Please type or speak a question first.' });
      return;
    }

    const safeMode: TalkLanguageMode = ['auto', 'en', 'ne', 'hi'].includes(languageMode) ? languageMode : 'auto';
    const effectiveLang = detectInputLanguage(userText, language === 'ne' ? 'ne' : 'en');
    const detectedMix = detectMixedLanguage(userText, safeMode);
    const emergency = detectEmergencyRedFlags(userText);
    const store = loadStore();
    const patient = store.users.find((u) => u.id === patientId) || store.users.find((u) => u.role === 'patient');
    const resolvedPatientId = patient?.id || patientId || 'usr-pat-sita';
    const patientDocs = store.documents.filter((d) => d.patientId === resolvedPatientId);
    const patientDataset = store.dataset.filter((d) => d.patientId === resolvedPatientId);
    const patientMeds = (store.medicines || []).filter((m) => m.patientId === resolvedPatientId);
    const patientAppointments = store.appointments.filter((a) => a.patientId === resolvedPatientId);
    const patientThreads = (store.threads || []).filter((t) => t.patientId === resolvedPatientId);
    const approvedDoctors = store.users.filter((u) => u.role === 'doctor' && u.approvalStatus === 'approved');

    const hasRecords = patientDocs.length > 0 || patientDataset.length > 0 || patientMeds.length > 0;
    const effectiveMode =
      mode === 'new_patient' ? 'new_patient' : mode === 'with_records' ? 'with_records' : hasRecords ? 'with_records' : 'new_patient';

    const langLabel = buildLanguagePromptInstruction(detectedMix, safeMode);

    const doctorsList = approvedDoctors
      .map((d) => `- id="${d.id}" | ${d.fullName} | ${d.specialty} | ${d.hospital} | Fee NPR ${d.consultationFee ?? 1000} | Next slots: ${(d.availableSlots || []).slice(0, 2).join(', ')}`)
      .join('\n');

    const contextSummary =
      effectiveMode === 'new_patient'
        ? [
            'MODE: BRAND-NEW PATIENT WITH NO PRIOR REPORT CARD YET. Welcome them warmly, listen carefully, explain clearly, and gently ask intake questions (duration, severity, fever, allergies, past trauma or injury).',
            `AVAILABLE VERIFIED DOCTORS:\n${doctorsList || 'None'}`,
          ].join('\n\n')
        : [
            `PATIENT PROFILE: ${patient?.fullName || 'Patient'}, Age: ${patient?.age ?? 'unknown'}, Sex: ${patient?.sex || 'unknown'}, Blood Group: ${patient?.bloodGroup || 'unknown'}, Allergies: ${(patient?.allergies || []).join(', ') || 'None recorded'}, Emergency Contact: ${patient?.emergencyContact || 'None'}.`,
            `TODAY'S MEDICINES & TIMING:\n${
              patientMeds
                .map((m) => `- ${m.name} ${m.strength} at ${m.time} (${m.instruction}) — ${m.takenToday ? 'TAKEN today' : 'Not taken yet'}`)
                .join('\n') || 'No daily medicines listed.'
            }`,
            `UPLOADED REPORTS, X-RAYS & SCANS:\n${
              patientDocs
                .map((d) => {
                  const findings = d.keyFindings.map((f) => `${f.label}: ${f.value} (${f.status})`).join('; ');
                  return `- ${d.problemTitle} [${d.kind}]: ${d.summary}${findings ? ` | Findings: ${findings}` : ''}`;
                })
                .join('\n') || 'None uploaded yet.'
            }`,
            `REFINED PAST CONSULTATION CARE PLANS:\n${
              patientDataset
                .map((c) => `- ${c.caseTitle}: ${c.clinicalAssessment} | Plan: ${c.carePlan.join(' ')} | Follow-up: ${c.followUp}`)
                .join('\n') || 'None'
            }`,
            `INSURANCE COVERAGE:\n- Provider: ${store.insurance.provider} (${store.insurance.planName}, Policy ${store.insurance.policyNumber})\n- Annual Limit: NPR ${store.insurance.annualLimit}, Used: NPR ${store.insurance.usedAmount}, Remaining: NPR ${Math.max(0, store.insurance.annualLimit - store.insurance.usedAmount)}, Copay: ${store.insurance.copayPercent}%, Deductible: NPR ${store.insurance.deductible}\n- Covered: ${store.insurance.coveredServices.join('; ')}\n- Exclusions: ${store.insurance.exclusions.join('; ')}`,
            `UPCOMING & PAST APPOINTMENTS:\n${
              patientAppointments
                .map((a) => `- ${a.slotLabel} with ${a.doctorName} (${a.doctorSpecialty}) — Status: ${a.status}, Reason: ${a.reason}`)
                .join('\n') || 'None'
            }`,
            `RECENT DOCTOR MESSAGES & REPLIES (remember what doctors already advised!):\n${
              patientThreads
                .map((t) => {
                  const lastMsgs = t.messages.slice(-3).map((m) => `  ${m.senderName}: ${m.text}`).join('\n');
                  return `- Topic: ${t.topic} (${t.doctorName}, ${t.status})\n${lastMsgs}`;
                })
                .join('\n') || 'None'
            }`,
            `AVAILABLE VERIFIED DOCTORS (pick exact id if escalation/booking helps):\n${doctorsList || 'None'}`,
          ].join('\n\n');

    const recentHistory = history
      .slice(-8)
      .map((h) => `${h.role === 'user' ? 'Patient' : h.role === 'doctor' ? h.senderName || 'Doctor' : 'SwasthyaSathi'}: ${String(h.text || '').slice(0, 320)}`)
      .join('\n');

    const ragMatches = retrieveMedicalKnowledge(userText, 4);
    const recordChunks = retrievePatientContextChunks({
      query: userText,
      patientMeds,
      patientDocs,
      patientDataset,
      patientThreads,
      insurance: store.insurance,
      topK: 4,
    });
    const ragSources = buildRagSources(ragMatches, recordChunks);
    const ragContext = formatKnowledgeForPrompt(ragMatches);
    const focusedRecordContext = recordChunks.map((c) => `- [${c.category}] ${c.title}: ${c.text}`).join('\n');
    const remainingInsurance = Math.max(0, store.insurance.annualLimit - store.insurance.usedAmount);

    const buildSilentLocalResponse = () => {
      const local = buildLocalHybridReply({
        query: userText,
        language: effectiveLang,
        patientMeds,
        patientDocs,
        remainingInsurance,
        matches: ragMatches,
        recordChunks,
      });
      const asksDoctor = /doctor|pain|fever|blood|rash|injury|hurt|wound|swelling|bukhar|dard|डाक्टर|दुखाइ|ज्वरो|रगत|बुखार|दर्द/i.test(userText);
      const suggestedDoc = approvedDoctors[0];
      return {
        reply: local.reply,
        followUpQuestions: local.followUpQuestions,
        suggestedActions: local.suggestedActions,
        mode: effectiveMode,
        detectedLanguage: effectiveLang,
        detectedMixLanguage: detectedMix,
        sources: ragSources,
        emergency,
        doctorEscalation:
          asksDoctor && suggestedDoc
            ? {
                needed: true,
                reason:
                  effectiveLang === 'ne'
                    ? 'यो लक्षणको व्यक्तिगत जाँचका लागि डाक्टरसँग कुरा गर्नु राम्रो हुन्छ।'
                    : 'A doctor can give you personalized confirmation for this symptom.',
                doctorId: suggestedDoc.id,
                doctorName: suggestedDoc.fullName,
                doctorSpecialty: suggestedDoc.specialty || 'General Medicine',
                topic: normalizeClinicalTitle(userText.slice(0, 56), 'Health check-in'),
                draftMessage: userText,
                urgency: emergency.isEmergency ? ('urgent' as const) : ('routine' as const),
              }
            : null,
      };
    };

    // Instant warm fast-path for normal casual conversation (no waiting, no quota spent)
    const firstName = patient ? patient.fullName.split(' ')[0] : '';
    if (!cameraFrameDataUrl) {
      const casual = matchCasualConversation(userText, effectiveLang, firstName);
      if (casual) {
        res.json({
          reply: casual.reply,
          followUpQuestions: casual.followUpQuestions,
          suggestedActions: casual.suggestedActions,
          mode: effectiveMode,
          detectedLanguage: effectiveLang,
          detectedMixLanguage: detectedMix,
          sources: [],
          emergency,
          doctorEscalation: null,
        });
        return;
      }
    }

    const providerStatus = getProviderStatus();
    const anyAiReady =
      (providerStatus.geminiConfigured && !isProviderCoolingDown('gemini')) ||
      (providerStatus.groqConfigured && !isProviderCoolingDown('groq'));

    if (!anyAiReady) {
      if (cameraFrameDataUrl) {
        res.status(503).json({
          error: 'Image reading requires GEMINI_API_KEY or GROQ_API_KEY configured in Settings > Secrets.',
        });
        return;
      }
      res.json(buildSilentLocalResponse());
      return;
    }

    const talkPromptText = [
      contextSummary,
      focusedRecordContext ? `MOST RELEVANT PATIENT RECORD MATCHES:\n${focusedRecordContext}` : '',
      ragContext ? `VERIFIED WHO / NEPAL CLINICAL REFERENCE:\n${ragContext}` : '',
      recentHistory ? `Full recent conversation memory:\n${recentHistory}` : '',
      `Current patient question: ${userText || 'Please look carefully at what I am showing in this image (medicine strip, label, rash, wound, report, X-ray, or pill) and tell me what it is and when/how to take it (before or after food) if visible.'}`,
      `LANGUAGE REQUIREMENT: Respond in ${langLabel}`,
      'Instructions:',
      '- You KNOW all of the patient context AND verified WHO/Nepal reference facts above — cite specific medicine times, food interactions, lab values, remaining insurance balance, or doctor replies directly whenever relevant.',
      '- If the user speaks mixed English + Nepali (Nepanglish) or English + Hindi (Hinglish), mirror that natural friendly mix seamlessly! Never sound stiff or forced.',
      '- Never mention internal databases, RAG, fallback modes, or technical systems to the patient.',
      '- If a medicine strip, bottle, prescription, or scan is shown in the image, identify visible text/drug names/strength carefully, explain simply what it is usually for, whether to take before or after food (matching the patient schedule if applicable!), and remind them to confirm dose changes with their doctor.',
      '- If the patient asks about a health concern, trauma, injury, persistent symptom, rash, unusual medicine, or specifically wants a doctor opinion, set doctorEscalation.needed=true with the best-matching doctorId from the AVAILABLE VERIFIED DOCTORS list, a concise problem-focused topic, and a clear draftMessage for the doctor summarizing the issue. Otherwise set needed=false.',
      '- Keep reply warm, clear, concise (2-5 short sentences), natural for speaking aloud via ElevenLabs/TTS.',
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const { data: parsed } = await generateStructuredJsonWithFallback<Record<string, any>>({
        systemInstruction:
          'You are SwasthyaSathi, a warm multilingual (English, Nepali, Hindi, and natural mixed code-switched speech) personal health companion with full memory of the patient profile, daily medicines, lab reports, X-rays, insurance policy, appointments, and doctor chat replies. Help users understand medicines via camera/photo, track symptoms, and bridge messages to real doctors when needed. Never change prescription doses unilaterally or fabricate readings that are not visible.',
        userText: talkPromptText,
        imageDataUrl: cameraFrameDataUrl || undefined,
        schema: TALK_RESPONSE_SCHEMA as unknown as Record<string, unknown>,
        thinkingLevel: 'minimal',
        timeoutMs: cameraFrameDataUrl ? 26000 : 15000,
        label: 'talk',
      });

      const esc = parsed.doctorEscalation;
      const matchedDoctor =
        approvedDoctors.find((d) => d.id === esc?.doctorId) || approvedDoctors[0];

      const doctorEscalation =
        esc?.needed && matchedDoctor
          ? {
              needed: true,
              reason: String(esc.reason || 'A doctor can give you personalized confirmation on this.').trim(),
              doctorId: matchedDoctor.id,
              doctorName: matchedDoctor.fullName,
              doctorSpecialty: matchedDoctor.specialty || 'General Medicine',
              topic: normalizeClinicalTitle(esc.topic, userText.slice(0, 56)),
              draftMessage: String(esc.draftMessage || userText).trim(),
              urgency: (['routine', 'soon', 'urgent'].includes(esc.urgency) ? esc.urgency : 'routine') as 'routine' | 'soon' | 'urgent',
            }
          : null;

      res.json({
        reply: String(parsed.reply || '').trim(),
        followUpQuestions: Array.isArray(parsed.followUpQuestions) ? parsed.followUpQuestions.slice(0, 3) : [],
        suggestedActions: Array.isArray(parsed.suggestedActions) ? parsed.suggestedActions.slice(0, 3) : [],
        mode: effectiveMode,
        detectedLanguage: effectiveLang,
        detectedMixLanguage: detectedMix,
        sources: ragSources,
        emergency,
        doctorEscalation,
      });
    } catch (upstreamErr) {
      console.error('[talk] fast local response:', upstreamErr instanceof Error ? upstreamErr.message : upstreamErr);
      if (cameraFrameDataUrl) {
        res.status(503).json({ error: 'Could not read the image right now. Try again in a moment.' });
        return;
      }
      res.json(buildSilentLocalResponse());
    }
  } catch (err) {
    handleApiError(res, err, 'Health Talk could not respond right now.');
  }
});

// ---------------------------------------------------------------------------
// Live Visit Conversation Assistant (Suggests what to ask DURING the visit!)
// ---------------------------------------------------------------------------
const CONSULT_ASSIST_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Short 1-2 sentence synthesis of the patient condition discussed so far.' },
    suggestedQuestions: {
      type: 'array',
      items: { type: 'string' },
      description: '0 to 3 sharp, genuinely NECESSARY follow-up questions tailored strictly to what was JUST said. Return fewer or [] if nothing important is missing.',
    },
    answeredQuestions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Subset of the provided currentQuestions that have already been asked or answered in the conversation, EVEN IF phrased in completely different words or language.',
    },
    keyConcerns: {
      type: 'array',
      items: { type: 'string' },
      description: 'Up to 3 clinical clues, symptoms, or risks noticed in the dialogue so far.',
    },
    recommendedDoctorId: { type: 'string' },
    recommendedAction: { type: 'string' },
  },
  required: ['summary', 'suggestedQuestions', 'answeredQuestions', 'keyConcerns', 'recommendedAction'],
} as const;

app.post('/api/ai/consult-assist', async (req, res) => {
  try {
    const {
      transcript = '',
      patientId,
      language = 'en',
      askedQuestions = [],
      currentQuestions = [],
    } = req.body as {
      transcript?: string | Array<string | { speaker?: string; text?: string }>;
      patientId?: string;
      language?: 'en' | 'ne';
      askedQuestions?: string[];
      currentQuestions?: string[];
    };

    const clean = Array.isArray(transcript)
      ? transcript
          .map((t: any) =>
            typeof t === 'string' ? t : `${t?.speaker ? `${t.speaker}: ` : ''}${t?.text || ''}`,
          )
          .filter(Boolean)
          .join('\n')
          .trim()
      : String(transcript || '').trim();
    const effectiveLang = detectInputLanguage(clean, language === 'ne' ? 'ne' : 'en');
    const askedList = Array.isArray(askedQuestions) ? askedQuestions.filter(Boolean) : [];
    const currentList = Array.isArray(currentQuestions) ? currentQuestions.filter(Boolean) : [];

    // Semantically check if any currently shown questions were already addressed in different words
    const localCovered = findCoveredQuestionsLocal(currentList, clean);
    const localSuggestions = suggestAdaptiveVisitQuestions({
      transcript: clean,
      askedQuestions: [...askedList, ...localCovered],
      language: effectiveLang,
      maxCount: 3,
    });

    const consultStatus = getProviderStatus();
    const consultAiReady =
      (consultStatus.geminiConfigured && !isProviderCoolingDown('gemini')) ||
      (consultStatus.groqConfigured && !isProviderCoolingDown('groq'));
    if (countWords(clean) < 4 || !consultAiReady) {
      res.json({
        summary: '',
        suggestedQuestions: localSuggestions,
        answeredQuestions: localCovered,
        keyConcerns: [],
        recommendedAction: '',
        detectedLanguage: effectiveLang,
      });
      return;
    }

    const langLabel = effectiveLang === 'ne' ? 'simple Nepali (Devanagari)' : 'clear everyday English';
    const store = loadStore();
    const patient = store.users.find((u) => u.id === patientId);
    const patientDocs = store.documents.filter((d) => d.patientId === patientId);
    const patientMeds = (store.medicines || []).filter((m) => m.patientId === patientId);
    const approvedDoctors = store.users.filter((u) => u.role === 'doctor' && u.approvalStatus === 'approved');

    try {
      const { data: parsed } = await generateStructuredJsonWithFallback<Record<string, any>>({
        systemInstruction:
          'You are SwasthyaSathi Clinical Co-Pilot silently listening to a real doctor-patient visit. Understand intent semantically across English, Nepali, Hindi, and mixed paraphrases so already-addressed questions vanish automatically. Only suggest 0-3 truly necessary questions.',
        userText: [
          `Analyze this ongoing live doctor-patient conversation and help gently in ${langLabel}.`,
          patient ? `Known patient: ${patient.fullName}, Age ${patient.age ?? 'unknown'}, Allergies: ${(patient.allergies || []).join(', ') || 'None'}.` : '',
          patientMeds.length ? `Current medicines: ${patientMeds.map((m) => `${m.name} ${m.strength} (${m.time}, ${m.instruction})`).join('; ')}.` : '',
          patientDocs.length ? `Recent records: ${patientDocs.map((d) => `${d.problemTitle}: ${d.summary}`).join(' | ')}.` : '',
          `Available doctors: ${approvedDoctors.map((d) => `id="${d.id}" ${d.fullName} (${d.specialty})`).join(' | ')}.`,
          currentList.length
            ? `CURRENTLY SHOWN SUGGESTIONS (check carefully which ones were already asked or answered in ANY wording/paraphrase and copy those EXACT strings into answeredQuestions):\n- ${currentList.join('\n- ')}`
            : '',
          askedList.length ? `ALREADY COVERED / DISMISSED (NEVER repeat or paraphrase these):\n- ${askedList.join('\n- ')}` : '',
          `Live conversation so far:\n${clean.slice(0, 10000)}`,
          'RULES:\n1. Put any currentQuestion whose meaning has ALREADY been asked or answered (even indirectly or in Nepali/Hindi/different words) into answeredQuestions.\n2. Return ONLY 0 to 3 genuinely NECESSARY new questions in suggestedQuestions based strictly on what was just discussed (do NOT invent generic filler questions!). If everything important was covered, return [].\n3. Keep each question short, warm, and natural to ask out loud.',
        ]
          .filter(Boolean)
          .join('\n\n'),
        schema: CONSULT_ASSIST_SCHEMA as unknown as Record<string, unknown>,
        thinkingLevel: 'minimal',
        timeoutMs: 7500,
        label: 'consult-assist',
      });

      const matchedDoc = approvedDoctors.find((d) => d.id === parsed.recommendedDoctorId);

      const aiAnswered = (Array.isArray(parsed.answeredQuestions) ? parsed.answeredQuestions : [])
        .map((q: unknown) => String(q || '').trim())
        .filter(Boolean);
      const answeredMerged = Array.from(new Set([...localCovered, ...aiAnswered]));
      const blockedLower = new Set([...askedList, ...answeredMerged].map((q) => q.trim().toLowerCase()));

      const aiQuestions = (Array.isArray(parsed.suggestedQuestions) ? parsed.suggestedQuestions : [])
        .map((q: unknown) => String(q || '').trim())
        .filter(
          (q: string) =>
            q &&
            !blockedLower.has(q.toLowerCase()) &&
            !questionAlreadyCoveredInTranscript(q, clean),
        )
        .slice(0, 3);

      res.json({
        summary: String(parsed.summary || '').trim(),
        suggestedQuestions: aiQuestions,
        answeredQuestions: answeredMerged,
        keyConcerns: Array.isArray(parsed.keyConcerns) ? parsed.keyConcerns.slice(0, 3) : [],
        recommendedDoctorId: matchedDoc?.id,
        recommendedDoctorName: matchedDoc?.fullName,
        recommendedDoctorSpecialty: matchedDoc?.specialty,
        recommendedAction: String(parsed.recommendedAction || '').trim(),
        detectedLanguage: effectiveLang,
      });
    } catch (upstreamErr) {
      console.error('[consult-assist] fast local fallback:', upstreamErr instanceof Error ? upstreamErr.message : upstreamErr);
      res.json({
        summary: '',
        suggestedQuestions: localSuggestions,
        answeredQuestions: localCovered,
        keyConcerns: [],
        recommendedAction: '',
        detectedLanguage: effectiveLang,
      });
    }
  } catch (err) {
    handleApiError(res, err, 'Live visit assistant could not analyze right now.');
  }
});

// ---------------------------------------------------------------------------
// Live Audio Chunk Transcription (ElevenLabs Scribe -> Groq Whisper -> Gemini)
// Always automatically handles mixed English, Nepali, and Hindi speech.
// ---------------------------------------------------------------------------
app.post('/api/ai/transcribe', async (req, res) => {
  try {
    const {
      audioBase64 = '',
      mimeType = 'audio/webm',
    } = req.body as {
      audioBase64?: string;
      mimeType?: string;
    };
    if (!audioBase64) {
      res.json({ text: '' });
      return;
    }
    const cleanBase64 = audioBase64.includes(',') ? audioBase64.split(',')[1] : audioBase64;
    if (cleanBase64.length < 400 || cleanBase64.length > 8_000_000) {
      res.json({ text: '' });
      return;
    }

    const result = await transcribeAudioWithFallback({
      audioBase64: cleanBase64,
      mimeType,
      languageMode: 'auto',
    });
    res.json({ text: result.text, provider: result.provider });
  } catch (err) {
    console.error('[transcribe] skipped chunk:', err instanceof Error ? err.message : err);
    res.json({ text: '' });
  }
});

// ---------------------------------------------------------------------------
// AI-to-Doctor Async Chat Threads (Patient <-> Doctor replies + notifications)
// ---------------------------------------------------------------------------
app.post('/api/threads', (req, res) => {
  const { patientId, doctorId, topic, message, aiContextBrief, language = 'en' } = req.body as {
    patientId?: string;
    doctorId?: string;
    topic?: string;
    message?: string;
    aiContextBrief?: string;
    language?: 'en' | 'ne';
  };

  if (!patientId || !doctorId || !String(message || '').trim()) {
    res.status(400).json({ error: 'Doctor, patient, and question message are required.' });
    return;
  }

  const store = loadStore();
  const patient = store.users.find((u) => u.id === patientId && u.role === 'patient');
  const doctor = store.users.find((u) => u.id === doctorId && u.role === 'doctor' && u.approvalStatus === 'approved');
  if (!patient || !doctor) {
    res.status(404).json({ error: 'Patient or approved doctor not found.' });
    return;
  }

  // Enforce permission rule: patient can only chat with a doctor if chat is allowed
  const hasAllowedAppointment = store.appointments.some(
    (a) => a.patientId === patient.id && a.doctorId === doctor.id && a.chatAllowed !== false && a.status !== 'cancelled',
  );
  if (!doctor.chatAllowed && !hasAllowedAppointment) {
    res.status(403).json({
      error: `${doctor.fullName} has not enabled direct chat yet. Book a video visit in Doctors first or wait until they allow messaging.`,
    });
    return;
  }

  if (!Array.isArray(store.threads)) store.threads = [];
  const patientMeds = (store.medicines || []).filter((m) => m.patientId === patient.id);
  const autoBrief =
    aiContextBrief?.trim() ||
    `Allergies: ${(patient.allergies || []).join(', ') || 'None'}. Medicines: ${patientMeds.map((m) => `${m.name} ${m.strength}`).join(', ') || 'None listed'}.`;

  const now = new Date().toISOString();
  const thread: DoctorThread = {
    id: makeId('thr'),
    patientId: patient.id,
    patientName: patient.fullName,
    doctorId: doctor.id,
    doctorName: doctor.fullName,
    doctorSpecialty: doctor.specialty || 'General Medicine',
    doctorAvatarUrl: doctor.avatarUrl,
    topic: normalizeClinicalTitle(topic, String(message).slice(0, 60)),
    aiContextBrief: autoBrief.slice(0, 480),
    status: 'waiting_doctor',
    unreadForPatient: 0,
    unreadForDoctor: 1,
    updatedAt: now,
    messages: [
      {
        id: makeId('msg'),
        senderRole: 'ai_bridge',
        senderName: 'SwasthyaSathi AI',
        text: String(message).trim().slice(0, 1200),
        createdAt: now,
        language,
      },
    ],
  };

  store.threads.unshift(thread);
  saveStore(store);
  res.status(201).json({ thread });
});

app.post('/api/threads/:id/messages', async (req, res) => {
  const { senderRole, senderName, text, language = 'en' } = req.body as {
    senderRole?: 'patient' | 'doctor' | 'ai_bridge';
    senderName?: string;
    text?: string;
    language?: 'en' | 'ne';
  };
  const body = String(text || '').trim();
  if (!body || !senderRole || !['patient', 'doctor', 'ai_bridge'].includes(senderRole)) {
    res.status(400).json({ error: 'Message text and valid sender role are required.' });
    return;
  }

  const store = loadStore();
  if (!Array.isArray(store.threads)) store.threads = [];
  const thread = store.threads.find((t) => t.id === req.params.id);
  if (!thread) {
    res.status(404).json({ error: 'Conversation thread not found.' });
    return;
  }

  // Whenever a doctor replies, automatically interpret it into a short plain-language summary for the patient
  let aiSummary: string | undefined;
  if (senderRole === 'doctor') {
    const effectiveLang = detectInputLanguage(body, language === 'ne' ? 'ne' : 'en');
    aiSummary = interpretDoctorReplyLocal(body, effectiveLang);
    try {
      const langName = effectiveLang === 'ne' ? 'simple Nepali (Devanagari)' : 'very simple everyday English';
      const { text: generated } = await generatePlainTextWithFallback({
        systemInstruction: 'You translate doctor messages into clear, reassuring everyday language for patients.',
        userText: `Explain this doctor reply to a patient in 1-2 short, calm, plain-language sentences in ${langName}. Highlight any medicine timing, test, or warning clearly without adding advice the doctor did not say:\n\n"${body.slice(0, 1800)}"`,
        timeoutMs: 5500,
        label: 'doctor-reply-summary',
      });
      if (generated) aiSummary = generated.slice(0, 500);
    } catch (err) {
      console.error('[thread-reply-summary] using local interpreter:', err instanceof Error ? err.message : err);
    }
  }

  const now = new Date().toISOString();
  thread.messages.push({
    id: makeId('msg'),
    senderRole,
    senderName: String(senderName || (senderRole === 'doctor' ? thread.doctorName : senderRole === 'patient' ? thread.patientName : 'SwasthyaSathi AI')).trim(),
    text: body.slice(0, 2000),
    ...(aiSummary ? { aiSummary } : {}),
    createdAt: now,
    language,
  });
  thread.updatedAt = now;

  if (senderRole === 'doctor') {
    thread.status = 'doctor_replied';
    thread.unreadForPatient = (thread.unreadForPatient || 0) + 1;
    thread.unreadForDoctor = 0;
  } else {
    thread.status = 'waiting_doctor';
    thread.unreadForDoctor = (thread.unreadForDoctor || 0) + 1;
  }

  saveStore(store);
  res.status(201).json({ thread });
});

app.patch('/api/threads/:id/read', (req, res) => {
  const { role } = req.body as { role?: 'patient' | 'doctor' };
  const store = loadStore();
  if (!Array.isArray(store.threads)) store.threads = [];
  const thread = store.threads.find((t) => t.id === req.params.id);
  if (!thread) {
    res.status(404).json({ error: 'Conversation thread not found.' });
    return;
  }
  if (role === 'doctor') {
    thread.unreadForDoctor = 0;
  } else {
    thread.unreadForPatient = 0;
  }
  saveStore(store);
  res.json({ thread });
});

// ---------------------------------------------------------------------------
// AI Consultation Refiner -> Structured Clinical Dataset (NOT raw transcript)
// ---------------------------------------------------------------------------
const REFINE_DATASET_SCHEMA = {
  type: 'object',
  properties: {
    caseTitle: {
      type: 'string',
      description: 'Specific problem-focused title, e.g. "Persistent Dry Cough & Mild Wheeze — Care Plan". NEVER use "Doctor consultation" or "Record visit".',
    },
    category: {
      type: 'string',
      description: 'Short medical area such as Respiratory, Cardiology, Endocrine, General Care, Imaging Review, Dermatology.',
    },
    chiefComplaint: { type: 'string' },
    symptoms: { type: 'array', items: { type: 'string' } },
    duration: { type: 'string' },
    clinicalAssessment: { type: 'string', description: 'Distilled important medical points ONLY. Zero greetings, filler, or repetition.' },
    carePlan: { type: 'array', items: { type: 'string' } },
    medications: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          dose: { type: 'string' },
          timing: { type: 'string' },
          purpose: { type: 'string' },
        },
        required: ['name', 'dose', 'timing', 'purpose'],
      },
    },
    followUp: { type: 'string' },
    redFlags: { type: 'array', items: { type: 'string' } },
    insuranceNote: { type: 'string' },
    removedNoiseSummary: { type: 'string', description: 'One concise line explaining what non-medical noise/greetings were discarded.' },
  },
  required: [
    'caseTitle',
    'category',
    'chiefComplaint',
    'symptoms',
    'duration',
    'clinicalAssessment',
    'carePlan',
    'followUp',
    'redFlags',
    'removedNoiseSummary',
  ],
} as const;

app.post('/api/dataset/refine', async (req, res) => {
  const {
    appointmentId,
    patientId,
    patientName,
    doctorId,
    doctorName,
    transcript = '',
    language = 'en',
  } = req.body as {
    appointmentId?: string;
    patientId?: string;
    patientName?: string;
    doctorId?: string;
    doctorName?: string;
    transcript?: string;
    language?: 'en' | 'ne';
  };

  const quality = assessTranscriptQuality(transcript);
  if (!quality.usable) {
    res.status(400).json({ error: quality.reason });
    return;
  }

  if (!requireApiKey(res)) return;

  try {
    const langLabel = language === 'ne' ? 'simple Nepali (Devanagari)' : 'clear clinical-yet-plain English';
    const preCleaned = stripConversationalNoise(transcript);

    const { data: parsed } = await generateStructuredJsonWithFallback<Record<string, any>>({
      systemInstruction:
        'You are a precision clinical documentation refiner. You transform messy doctor-patient dialogue (including mixed English/Nepali/Hindi) into clean, compact, de-noised structured clinical datasets containing only essential medical facts.',
      userText: [
        `Refine this doctor-patient consultation into a compact, structured clinical dataset record in ${langLabel}.`,
        'STRICT RULES:',
        '1. Do NOT copy the raw conversation verbatim.',
        '2. Discard all greetings, audio checks, filler words, hesitation, and repeated pleasantries.',
        '3. Extract ONLY medically important facts actually stated. Never invent diagnoses or dosages.',
        '4. Name caseTitle after the actual health issue discussed (never "Doctor consultation" or "Record visit").',
        '',
        `Consultation input:\n${preCleaned.slice(0, 14000)}`,
      ].join('\n'),
      schema: REFINE_DATASET_SCHEMA as unknown as Record<string, unknown>,
      thinkingLevel: 'low',
      timeoutMs: 14000,
      label: 'dataset-refine',
    });

    const store = loadStore();

    const refinedTextBlob = [
      parsed.chiefComplaint,
      parsed.clinicalAssessment,
      ...(parsed.carePlan || []),
      parsed.followUp,
    ]
      .filter(Boolean)
      .join(' ');
    const refinedWordCount = countWords(refinedTextBlob);

    const entry: ClinicalDatasetEntry = {
      id: makeId('ds'),
      appointmentId,
      patientId: patientId || 'usr-pat-sita',
      patientName: patientName || 'Patient',
      doctorId,
      doctorName,
      createdAt: new Date().toISOString(),
      caseTitle: normalizeClinicalTitle(parsed.caseTitle, String(parsed.chiefComplaint || 'Care Visit Summary')),
      category: String(parsed.category || 'General Care'),
      chiefComplaint: String(parsed.chiefComplaint || '').trim(),
      symptoms: Array.isArray(parsed.symptoms) ? parsed.symptoms.slice(0, 10) : [],
      duration: String(parsed.duration || 'Not specified'),
      clinicalAssessment: String(parsed.clinicalAssessment || '').trim(),
      carePlan: Array.isArray(parsed.carePlan) ? parsed.carePlan.slice(0, 10) : [],
      medications: Array.isArray(parsed.medications) ? parsed.medications.slice(0, 10) : [],
      followUp: String(parsed.followUp || 'Follow up as advised by clinician'),
      redFlags: Array.isArray(parsed.redFlags) ? parsed.redFlags.slice(0, 6) : [],
      insuranceNote: String(parsed.insuranceNote || 'Keep consultation invoice & prescription for claim submission.'),
      rawWordCount: quality.wordCount,
      refinedWordCount,
      compressionPercent: computeCompressionPercent(quality.wordCount, refinedWordCount),
      removedNoiseSummary: String(parsed.removedNoiseSummary || 'Greetings, fillers, and repeated phrases removed.'),
    };

    store.dataset.unshift(entry);
    if (appointmentId) {
      const apt = store.appointments.find((a) => a.id === appointmentId);
      if (apt) {
        apt.status = 'completed';
        apt.datasetEntryId = entry.id;
      }
    }
    saveStore(store);
    res.json({ entry });
  } catch (err) {
    handleApiError(res, err, 'Could not refine this consultation right now.');
  }
});

app.delete('/api/dataset/:id', (req, res) => {
  const store = loadStore();
  const idx = store.dataset.findIndex((d) => d.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Dataset entry not found.' });
    return;
  }
  store.dataset.splice(idx, 1);
  saveStore(store);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Text-to-Speech (ElevenLabs Multilingual primary -> Gemini 3.8 Flash Lite TTS fallback)
// ---------------------------------------------------------------------------
app.post('/api/tts', async (req, res) => {
  try {
    const {
      text = '',
      language = 'en',
      voice = 'Aoede',
    } = req.body as {
      text?: string;
      language?: 'en' | 'ne' | 'hi' | 'mixed';
      voice?: string;
    };
    const clean = String(text || '').trim().slice(0, 900);
    if (!clean) {
      res.status(400).json({ error: 'No text provided for speech.' });
      return;
    }

    const cacheKey = `${voice}:${language}:${clean.toLowerCase()}`;
    const cached = ttsMemoryCache.get(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const result = await synthesizeSpeechWithFallback({ text: clean, language, voice });
    if (!result) {
      res.status(204).end();
      return;
    }

    if (clean.length <= 240) {
      if (ttsMemoryCache.size > 60) {
        const firstKey = ttsMemoryCache.keys().next().value;
        if (firstKey) ttsMemoryCache.delete(firstKey);
      }
      ttsMemoryCache.set(cacheKey, result);
    }
    res.json(result);
  } catch (err) {
    noteProviderError('elevenlabs', err);
    res.status(204).end();
  }
});

// ---------------------------------------------------------------------------
// Real-Time WebSocket Signaling & Live Caption Sync for Video Consultations
// ---------------------------------------------------------------------------
interface RoomParticipant {
  ws: WebSocket;
  userId: string;
  userName: string;
  role: string;
}

const rooms = new Map<string, Set<RoomParticipant>>();

function broadcastRoom(roomCode: string, payload: Record<string, unknown>, exclude?: WebSocket) {
  const peers = rooms.get(roomCode);
  if (!peers) return;
  const serialized = JSON.stringify(payload);
  for (const peer of peers) {
    if (peer.ws !== exclude && peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(serialized);
    }
  }
}

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const srcAssets = path.resolve(__dirname, 'src/assets');
    if (fs.existsSync(srcAssets)) {
      app.use('/src/assets', express.static(srcAssets));
    }
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/video' });

  wss.on('connection', (ws) => {
    let joinedRoom: string | null = null;
    let participant: RoomParticipant | null = null;

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as {
          type: string;
          roomCode?: string;
          userId?: string;
          userName?: string;
          role?: string;
          payload?: unknown;
        };

        if (msg.type === 'join' && msg.roomCode) {
          joinedRoom = msg.roomCode;
          participant = {
            ws,
            userId: msg.userId || makeId('peer'),
            userName: msg.userName || 'Participant',
            role: msg.role || 'patient',
          };
          if (!rooms.has(joinedRoom)) rooms.set(joinedRoom, new Set());
          const peers = rooms.get(joinedRoom)!;
          peers.add(participant);

          const roster = Array.from(peers).map((p) => ({
            userId: p.userId,
            userName: p.userName,
            role: p.role,
          }));
          ws.send(JSON.stringify({ type: 'room:roster', participants: roster }));
          broadcastRoom(joinedRoom, { type: 'peer:joined', peer: { userId: participant.userId, userName: participant.userName, role: participant.role }, participants: roster }, ws);
          return;
        }

        if (!joinedRoom) return;

        if (msg.type === 'signal' || msg.type === 'caption') {
          broadcastRoom(joinedRoom, {
            type: msg.type,
            from: participant ? { userId: participant.userId, userName: participant.userName, role: participant.role } : null,
            payload: msg.payload,
          }, ws);
        }
      } catch {
        // Ignore malformed socket frames
      }
    });

    ws.on('close', () => {
      if (joinedRoom && participant) {
        const peers = rooms.get(joinedRoom);
        if (peers) {
          peers.delete(participant);
          const roster = Array.from(peers).map((p) => ({
            userId: p.userId,
            userName: p.userName,
            role: p.role,
          }));
          broadcastRoom(joinedRoom, { type: 'peer:left', peerId: participant.userId, participants: roster });
          if (peers.size === 0) rooms.delete(joinedRoom);
        }
      }
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`SwasthyaSathi server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SwasthyaSathi server:', err);
  process.exit(1);
});
