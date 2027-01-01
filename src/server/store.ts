import fs from 'fs';
import path from 'path';
import type {
  AccountUser,
  Appointment,
  ClinicalDatasetEntry,
  DoctorThread,
  InsurancePolicy,
  InterpretedDocument,
  MedicineDose,
  PlatformSnapshot,
} from '../lib/types';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DATA_FILE = path.join(DATA_DIR, 'swasthya-store.json');

export function createSeedData(): PlatformSnapshot {
  const now = new Date();
  const iso = (daysAgo = 0) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString();
  const dayPlus = (daysAhead: number, hour: number, min = 0) => {
    const d = new Date(now.getTime() + daysAhead * 86_400_000);
    d.setHours(hour, min, 0, 0);
    return d.toISOString();
  };

  const users: AccountUser[] = [
    {
      id: 'usr-admin-1',
      role: 'admin',
      fullName: 'Maya Adhikari',
      email: 'admin@swasthyasathi.health',
      phone: '+977 9801001000',
      approvalStatus: 'approved',
      createdAt: iso(60),
    },
    {
      id: 'usr-pat-sita',
      role: 'patient',
      fullName: 'Sita Sharma',
      email: 'sita.sharma@example.com',
      phone: '+977 9841002211',
      approvalStatus: 'approved',
      age: 54,
      sex: 'Female',
      bloodGroup: 'O+',
      patientId: 'SS-2027-0842',
      allergies: ['Penicillin (rash & swelling)'],
      emergencyContact: 'Ramesh Sharma · +977 9851003344',
      createdAt: iso(45),
    },
    {
      id: 'usr-pat-new',
      role: 'patient',
      fullName: 'Kiran Tamang',
      email: 'kiran.new@example.com',
      phone: '+977 9849123400',
      approvalStatus: 'approved',
      age: 29,
      sex: 'Male',
      bloodGroup: 'Unknown',
      patientId: 'SS-2027-0991',
      allergies: [],
      emergencyContact: 'Not added yet',
      createdAt: iso(1),
    },
    {
      id: 'usr-pat-pending',
      role: 'patient',
      fullName: 'Anita Rai',
      email: 'anita.rai@example.com',
      phone: '+977 9860224411',
      approvalStatus: 'pending',
      age: 37,
      sex: 'Female',
      bloodGroup: 'A+',
      patientId: 'SS-2027-1024',
      allergies: ['Sulfa drugs'],
      emergencyContact: 'Bikram Rai · +977 9841556677',
      createdAt: iso(0),
    },
    {
      id: 'usr-doc-arjun',
      role: 'doctor',
      fullName: 'Dr. Arjun Sharma',
      email: 'arjun.sharma@citygeneral.org',
      phone: '+977 9841122334',
      approvalStatus: 'approved',
      specialty: 'Cardiology & Internal Medicine',
      licenseNumber: 'NMC-14820',
      hospital: 'City General Hospital',
      yearsExperience: 16,
      consultationFee: 1200,
      languages: ['English', 'Nepali', 'Hindi'],
      availableSlots: ['Today, 4:30 PM', 'Tomorrow, 10:00 AM', 'Tomorrow, 3:00 PM', 'Thu, 11:30 AM'],
      avatarUrl: '/src/assets/images/doctor_anil_koirala_1798813871485.jpg',
      bio: 'Senior internist focused on blood pressure, diabetes, thyroid balance, and chest symptom evaluation.',
      chatAllowed: true,
      createdAt: iso(120),
    },
    {
      id: 'usr-doc-priya',
      role: 'doctor',
      fullName: 'Dr. Priya Sharma, MD',
      email: 'priya.sharma@nwmedical.org',
      phone: '+977 9851229900',
      approvalStatus: 'approved',
      specialty: 'Pulmonology & Chest Imaging',
      licenseNumber: 'NMC-19342',
      hospital: 'Northwest Medical Center',
      yearsExperience: 11,
      consultationFee: 1500,
      languages: ['English', 'Nepali'],
      availableSlots: ['Today, 5:15 PM', 'Tomorrow, 9:30 AM', 'Thu, 2:00 PM', 'Fri, 4:00 PM'],
      avatarUrl: '/src/assets/images/doctor_meera_shrestha_1798813871820.jpg',
      bio: 'Specializes in chest X-ray interpretation, persistent cough, asthma, and post-infection recovery.',
      chatAllowed: true,
      createdAt: iso(95),
    },
    {
      id: 'usr-doc-samten',
      role: 'doctor',
      fullName: 'Dr. Samten Norbu, MD',
      email: 'samten.norbu@valleyclinic.org',
      phone: '+977 9803344556',
      approvalStatus: 'approved',
      specialty: 'Family Medicine',
      licenseNumber: 'NMC-22105',
      hospital: 'Valley Care Clinic',
      yearsExperience: 8,
      consultationFee: 900,
      languages: ['English', 'Nepali'],
      availableSlots: ['Today, 3:45 PM', 'Tomorrow, 11:00 AM', 'Tomorrow, 5:00 PM', 'Fri, 10:30 AM'],
      avatarUrl: '/src/assets/images/doctor_rohan_gurung_1798813872210.jpg',
      bio: 'Warm first-stop clinician for new patients without prior records, everyday fevers, lab reviews, and referrals.',
      chatAllowed: false,
      createdAt: iso(70),
    },
    {
      id: 'usr-doc-pending',
      role: 'doctor',
      fullName: 'Dr. Nisha Bhandari',
      email: 'nisha.bhandari@medcare.org',
      phone: '+977 9841778899',
      approvalStatus: 'pending',
      specialty: 'Endocrinology',
      licenseNumber: 'NMC-28410',
      hospital: 'Patan Health Institute',
      yearsExperience: 6,
      consultationFee: 1100,
      languages: ['English', 'Nepali'],
      availableSlots: ['Mon, 10:00 AM', 'Wed, 2:00 PM'],
      bio: 'Applied for specialist teleconsultation access — license verification awaiting admin review.',
      createdAt: iso(0),
    },
  ];

  const insurance: InsurancePolicy = {
    provider: 'Nepal Health Shield',
    policyNumber: 'NHS-2027-44918',
    planName: 'Family Comprehensive Plus',
    annualLimit: 100000,
    usedAmount: 24500,
    copayPercent: 15,
    deductible: 1000,
    validUntil: '2027-12-31',
    coveredServices: [
      'Outpatient doctor video & clinic visits (up to NPR 15,000/yr)',
      'Diagnostic imaging including chest X-rays & ultrasound',
      'Core lab panels (CBC, Thyroid, HbA1c, Lipid, Iron)',
      'Generic & essential prescription medicines',
      'Inpatient hospitalization & emergency stabilization',
    ],
    exclusions: [
      'Cosmetic or elective non-medical procedures',
      'Experimental supplements without prescription',
      'Dental veneers & orthodontics',
    ],
    plainSummary:
      'After a NPR 1,000 deductible, your plan pays 85% of covered doctor visits, X-rays, labs, and prescriptions. You have NPR 75,500 left this year.',
  };

  const documents: InterpretedDocument[] = [
    {
      id: 'doc-xray-chest',
      patientId: 'usr-pat-sita',
      kind: 'xray',
      problemTitle: 'Chest X-Ray Review — Clear Lung Fields',
      originalFileName: 'chest_pa_xray_2027.jpg',
      uploadedAt: iso(5),
      summary: 'PA chest radiograph shows symmetric expansion, clear lung zones, and normal heart silhouette size.',
      plainLanguageExplanation:
        'In everyday words: your lungs look clear and open on both sides with no obvious fluid buildup or large shadow. Your heart size appears normal for an adult. Because an AI reading is for understanding only, always confirm your final report with a radiologist or your doctor.',
      keyFindings: [
        { label: 'Lung Fields', value: 'Clear bilaterally', status: 'normal', note: 'No focal consolidation or gross opacity detected' },
        { label: 'Heart Silhouette', value: 'Normal ratio (< 0.50)', status: 'normal', note: 'Within standard cardiothoracic range' },
        { label: 'Ribcage & Clavicles', value: 'Intact alignment', status: 'normal', note: 'No visible acute fracture line' },
        { label: 'Costophrenic Angles', value: 'Sharp & clear', status: 'normal', note: 'No obvious pleural effusion seen' },
      ],
      questionsForDoctor: [
        'Does this clear chest X-ray rule out the cause of my occasional evening cough?',
        'Should I repeat imaging if my symptoms last longer than two weeks?',
      ],
      previewUrl: '/src/assets/images/chest_xray_reference_1798813871890.jpg',
      mimeType: 'image/jpeg',
    },
    {
      id: 'doc-lab-metabolic',
      patientId: 'usr-pat-sita',
      kind: 'medical_report',
      problemTitle: 'Thyroid Stable · Fasting Sugar & Iron Borderline',
      originalFileName: 'blood_panel_jan_2027.pdf',
      uploadedAt: iso(12),
      summary: 'TSH is well controlled on Levothyroxine 50 mcg. Fasting glucose is mildly elevated and ferritin sits at the low end.',
      plainLanguageExplanation:
        'Your thyroid level is in a steady, healthy range, so your current morning tablet is doing its job well. Two numbers deserve gentle attention: fasting blood sugar is slightly above ideal, and stored iron (ferritin) is a bit low, which can explain mild tiredness.',
      keyFindings: [
        { label: 'TSH (Thyroid)', value: '2.4 mIU/L', status: 'normal', note: 'Optimal target range: 0.4–4.0 mIU/L' },
        { label: 'Fasting Glucose', value: '112 mg/dL', status: 'attention', note: 'Slightly above normal (< 100 mg/dL); track diet & HbA1c' },
        { label: 'Serum Ferritin (Iron)', value: '24 ng/mL', status: 'attention', note: 'Low-normal reserve; discuss iron-rich meals or supplement' },
        { label: 'Hemoglobin', value: '12.6 g/dL', status: 'normal', note: 'Within standard adult female range' },
      ],
      questionsForDoctor: [
        'Should we add an HbA1c test at my next check-up because fasting sugar was 112?',
        'Can I take iron with my meals without affecting my morning thyroid tablet?',
      ],
    },
    {
      id: 'doc-ins-shield',
      patientId: 'usr-pat-sita',
      kind: 'insurance_policy',
      problemTitle: 'Nepal Health Shield — Active Coverage Sheet',
      originalFileName: 'family_shield_policy_2027.pdf',
      uploadedAt: iso(22),
      summary: 'Family Comprehensive Plus active through Dec 31, 2027 with NPR 75,500 remaining balance and 15% copay.',
      plainLanguageExplanation:
        'You are well covered for doctor video calls, blood tests, and X-rays. Whenever a covered bill arrives, the first NPR 1,000 deductible applies once, then your insurer pays 85% and you pay 15%.',
      keyFindings: [
        { label: 'Remaining Limit', value: 'NPR 75,500', status: 'normal', note: 'Out of NPR 100,000 annual maximum' },
        { label: 'Patient Copay', value: '15%', status: 'info', note: 'Insurer covers 85% of eligible charges' },
        { label: 'Imaging & Video Consults', value: 'Covered', status: 'normal', note: 'Up to outpatient cap with invoice & doctor note' },
      ],
      questionsForDoctor: [
        'Please include your NMC registration number and diagnosis code on the invoice for claim approval.',
      ],
    },
  ];

  const appointments: Appointment[] = [
    {
      id: 'apt-101',
      roomCode: 'ss-care-101',
      patientId: 'usr-pat-sita',
      patientName: 'Sita Sharma',
      doctorId: 'usr-doc-priya',
      doctorName: 'Dr. Priya Sharma, MD',
      doctorSpecialty: 'Pulmonology & Chest Imaging',
      doctorAvatarUrl: '/src/assets/images/doctor_meera_shrestha_1798813871820.jpg',
      dateTime: dayPlus(0, 17, 15),
      slotLabel: 'Today, 5:15 PM',
      reason: 'Chest X-ray review & mild evening cough check',
      status: 'scheduled',
      chatAllowed: true,
      createdAt: iso(1),
    },
    {
      id: 'apt-102',
      roomCode: 'ss-care-102',
      patientId: 'usr-pat-sita',
      patientName: 'Sita Sharma',
      doctorId: 'usr-doc-arjun',
      doctorName: 'Dr. Arjun Sharma',
      doctorSpecialty: 'Cardiology & Internal Medicine',
      doctorAvatarUrl: '/src/assets/images/doctor_anil_koirala_1798813871485.jpg',
      dateTime: dayPlus(-3, 11, 0),
      slotLabel: '3 days ago, 11:00 AM',
      reason: 'Borderline fasting glucose & iron follow-up',
      status: 'completed',
      datasetEntryId: 'ds-201',
      chatAllowed: true,
      createdAt: iso(6),
    },
  ];

  const dataset: ClinicalDatasetEntry[] = [
    {
      id: 'ds-201',
      appointmentId: 'apt-102',
      patientId: 'usr-pat-sita',
      patientName: 'Sita Sharma',
      doctorId: 'usr-doc-arjun',
      doctorName: 'Dr. Arjun Sharma',
      createdAt: iso(3),
      caseTitle: 'Borderline Fasting Glucose & Low Iron — Care Plan',
      category: 'Metabolic & Endocrine',
      chiefComplaint: 'Mild afternoon fatigue after routine blood panel showed glucose 112 mg/dL and ferritin 24 ng/mL.',
      symptoms: ['Afternoon fatigue', 'Occasional lightheadedness when standing quickly'],
      duration: '3 weeks',
      clinicalAssessment: 'Thyroid therapy well balanced (TSH 2.4). Mildly elevated fasting glucose warrants lifestyle tracking and HbA1c; low-normal ferritin likely contributing to fatigue.',
      carePlan: [
        'Continue morning Levothyroxine 50 mcg on an empty stomach, 45 minutes before tea or food.',
        'Space any iron-rich foods or supplements at least 4 hours away from Levothyroxine.',
        'Walk 25 minutes daily after dinner and reduce refined evening rice/sugar portions.',
        'Order HbA1c and repeat ferritin in 8 weeks.',
      ],
      medications: [
        { name: 'Levothyroxine', dose: '50 mcg once daily', timing: '7:00 AM empty stomach', purpose: 'Thyroid balance' },
        { name: 'Ferrous Sulfate (discussed)', dose: 'Pending HbA1c & tolerability check', timing: 'After lunch with vitamin C', purpose: 'Iron reserve support' },
      ],
      followUp: '8 weeks with repeat HbA1c and serum ferritin results.',
      redFlags: ['Persistent dizziness or fainting', 'Unusual thirst or frequent nighttime urination', 'Shortness of breath on mild walking'],
      insuranceNote: 'Outpatient consultation & lab orders eligible under Nepal Health Shield (15% copay applies).',
      rawWordCount: 412,
      refinedWordCount: 118,
      compressionPercent: 71,
      removedNoiseSummary: 'Removed greetings, connection checks, repeated acknowledgments, and off-topic conversation.',
    },
  ];

  const medicines: MedicineDose[] = createDefaultMedicines();
  const threads: DoctorThread[] = createDefaultThreads();

  return { users, documents, insurance, appointments, dataset, medicines, threads };
}

export function createDefaultThreads(): DoctorThread[] {
  const now = new Date();
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  return [
    {
      id: 'thr-thyroid-iron',
      patientId: 'usr-pat-sita',
      patientName: 'Sita Sharma',
      doctorId: 'usr-doc-arjun',
      doctorName: 'Dr. Arjun Sharma',
      doctorSpecialty: 'Cardiology & Internal Medicine',
      doctorAvatarUrl: '/src/assets/images/doctor_anil_koirala_1798813871485.jpg',
      topic: 'Timing iron supplement with morning Thyronorm',
      aiContextBrief: 'Patient takes Thyronorm 50 mcg at 7:00 AM empty stomach. TSH 2.4 (stable), Ferritin 24 (low-normal), Glucose 112 (borderline).',
      status: 'doctor_replied',
      unreadForPatient: 1,
      unreadForDoctor: 0,
      updatedAt: hoursAgo(2),
      messages: [
        {
          id: 'msg-1',
          senderRole: 'ai_bridge',
          senderName: 'SwasthyaSathi AI',
          text: 'Sita asked whether taking an iron tablet after breakfast can interfere with her morning Thyronorm 50 mcg. Current labs: TSH 2.4 mIU/L, Ferritin 24 ng/mL.',
          createdAt: hoursAgo(3),
          language: 'en',
        },
        {
          id: 'msg-2',
          senderRole: 'doctor',
          senderName: 'Dr. Arjun Sharma',
          text: 'Keep Thyronorm 50 mcg at 7:00 AM on an empty stomach. Please space any iron supplement at least 4 hours later (after lunch with lemon or fruit) so absorption stays strong.',
          createdAt: hoursAgo(2),
          language: 'en',
        },
      ],
    },
  ];
}

export function createDefaultMedicines(): MedicineDose[] {
  return [
    {
      id: 'med-thyronorm-50',
      patientId: 'usr-pat-sita',
      name: 'Thyronorm',
      strength: '50 mcg',
      time: '7:00 AM',
      hour24: 7,
      minute: 0,
      instruction: '1 tablet empty stomach',
      takenToday: false,
      reminderEnabled: true,
    },
    {
      id: 'med-tegrital-am',
      patientId: 'usr-pat-sita',
      name: 'Tegrital CR',
      strength: '200 mg',
      time: '8:00 AM',
      hour24: 8,
      minute: 0,
      instruction: '1 tablet after food',
      takenToday: false,
      reminderEnabled: true,
    },
    {
      id: 'med-cetamol-pm',
      patientId: 'usr-pat-sita',
      name: 'Cetamol',
      strength: '500 mg',
      time: '1:00 PM',
      hour24: 13,
      minute: 0,
      instruction: '1 tablet when needed',
      takenToday: false,
      reminderEnabled: false,
    },
    {
      id: 'med-tegrital-pm',
      patientId: 'usr-pat-sita',
      name: 'Tegrital CR',
      strength: '200 mg',
      time: '8:00 PM',
      hour24: 20,
      minute: 0,
      instruction: '1 tablet after food',
      takenToday: false,
      reminderEnabled: true,
    },
  ];
}

let memoryStore: PlatformSnapshot | null = null;

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function loadStore(): PlatformSnapshot {
  if (memoryStore) return memoryStore;
  try {
    if (fs.existsSync(DATA_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8')) as PlatformSnapshot;
      if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.appointments)) {
        if (!Array.isArray(parsed.medicines) || parsed.medicines.length === 0) {
          parsed.medicines = createDefaultMedicines();
          saveStore(parsed);
        }
        if (!Array.isArray(parsed.threads)) {
          parsed.threads = createDefaultThreads();
          saveStore(parsed);
        }
        // Backfill chatAllowed on existing seeded doctors/appointments
        let changed = false;
        for (const u of parsed.users) {
          if (u.role === 'doctor' && typeof u.chatAllowed !== 'boolean') {
            u.chatAllowed = u.id === 'usr-doc-arjun' || u.id === 'usr-doc-priya';
            changed = true;
          }
        }
        for (const a of parsed.appointments) {
          if (typeof a.chatAllowed !== 'boolean') {
            a.chatAllowed = true;
            changed = true;
          }
        }
        if (changed) saveStore(parsed);
        memoryStore = parsed;
        return memoryStore;
      }
    }
  } catch (err) {
    console.warn('Could not load persisted store, re-seeding:', err);
  }
  memoryStore = createSeedData();
  saveStore(memoryStore);
  return memoryStore;
}

export function saveStore(store: PlatformSnapshot): void {
  memoryStore = store;
  try {
    ensureDir();
    const tmpPath = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf-8');
    fs.renameSync(tmpPath, DATA_FILE);
  } catch (err) {
    console.warn('Failed to persist store to disk:', err);
  }
}

export function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
