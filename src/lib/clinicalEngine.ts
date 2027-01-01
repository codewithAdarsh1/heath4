import type { DocumentKind, EmergencyAlert, InsurancePolicy } from './types';

export const DOCUMENT_KIND_META: Record<
  DocumentKind,
  { labelEn: string; labelNe: string; hintEn: string }
> = {
  xray: {
    labelEn: 'X-Ray / Scan',
    labelNe: 'एक्स-रे / स्क्यान',
    hintEn: 'Chest, bone, dental, or CT/MRI image',
  },
  medical_report: {
    labelEn: 'Lab & Medical Report',
    labelNe: 'ल्याब तथा मेडिकल रिपोर्ट',
    hintEn: 'Blood panel, thyroid, urine, ECG, pathology',
  },
  prescription: {
    labelEn: 'Medicine Prescription',
    labelNe: 'औषधि पुर्जा',
    hintEn: 'Handwritten or printed doctor Rx',
  },
  user_profile: {
    labelEn: 'Patient Profile / ID',
    labelNe: 'बिरामी प्रोफाइल / परिचयपत्र',
    hintEn: 'ID card, hospital card, allergy sheet',
  },
  insurance_policy: {
    labelEn: 'Insurance Policy',
    labelNe: 'बीमा पोलिसी',
    hintEn: 'Coverage card, benefits table, limit sheet',
  },
  hospital_bill: {
    labelEn: 'Hospital Bill',
    labelNe: 'अस्पताल बिल',
    hintEn: 'Itemized receipt, pharmacy invoice, claim check',
  },
  other: {
    labelEn: 'Other Health Document',
    labelNe: 'अन्य स्वास्थ्य कागजात',
    hintEn: 'Discharge note, vaccination card, referral',
  },
};

export function countWords(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
}

/**
 * Prevents the noisy failure shown in older SwasthyaSathi screenshots where
 * greetings-only or cut-off clips got saved to the home screen as
 * "Doctor consultation — cut short before any medical details".
 */
export function assessTranscriptQuality(rawTranscript: string): {
  usable: boolean;
  wordCount: number;
  reason?: string;
} {
  const clean = rawTranscript.trim();
  const wordCount = countWords(clean);
  if (!clean || wordCount < 8) {
    return {
      usable: false,
      wordCount,
      reason: 'Conversation is too brief to refine into a clinical record. Capture at least a short symptom or care discussion.',
    };
  }

  // Strip speaker prefixes and common greetings/fillers
  const withoutFillers = clean
    .replace(/\b(doctor|patient|dr\.?)\s*:/gi, '')
    .replace(/\b(hello|hi|hey|namaste|good morning|good afternoon|good evening|how are you|i am fine|thank you|thanks|bye|goodbye|ok|okay|yeah|yes|no|um|uh|hmm|right|sure|take care)\b/gi, '')
    .replace(/[^a-zA-Z0-9\u0900-\u097F\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (countWords(withoutFillers) < 5) {
    return {
      usable: false,
      wordCount,
      reason: 'Only greetings or small talk were detected. Nothing medical was saved to keep your dataset clean.',
    };
  }

  return { usable: true, wordCount };
}

export function computeCompressionPercent(rawWords: number, refinedWords: number): number {
  if (rawWords <= 0) return 0;
  const ratio = ((rawWords - refinedWords) / rawWords) * 100;
  return Math.max(0, Math.min(95, Math.round(ratio)));
}

/**
 * Builds a meaningful problem-based title and prevents vague generic labels
 * such as "Record visit" or "Doctor consultation".
 */
export function normalizeClinicalTitle(candidate: string | undefined, fallbackTopic: string): string {
  const raw = (candidate || '').trim();
  const genericPatterns = /^(doctor consultation|record visit|visit summary|consultation|new visit|medical visit|untitled|document)$/i;
  if (!raw || genericPatterns.test(raw)) {
    const cleanTopic = fallbackTopic.trim();
    if (cleanTopic.length >= 4 && !genericPatterns.test(cleanTopic)) {
      return cleanTopic.length > 68 ? `${cleanTopic.slice(0, 65).trim()}…` : cleanTopic;
    }
    return 'Symptom Check & Care Plan';
  }
  return raw.length > 72 ? `${raw.slice(0, 69).trim()}…` : raw;
}

export function calculateInsuranceBalance(policy: Pick<InsurancePolicy, 'annualLimit' | 'usedAmount' | 'copayPercent' | 'deductible'>): {
  remaining: number;
  utilizationPercent: number;
} {
  const limit = Math.max(0, Number(policy.annualLimit) || 0);
  const used = Math.max(0, Number(policy.usedAmount) || 0);
  const remaining = Math.max(0, limit - used);
  const utilizationPercent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return { remaining, utilizationPercent };
}

export function estimatePatientResponsibility(
  billAmount: number,
  policy: Pick<InsurancePolicy, 'annualLimit' | 'usedAmount' | 'copayPercent' | 'deductible'>,
  isCovered: boolean,
): {
  insurerPays: number;
  patientPays: number;
  remainingAfter: number;
} {
  const amount = Math.max(0, Number(billAmount) || 0);
  const { remaining } = calculateInsuranceBalance(policy);
  if (!isCovered || remaining <= 0) {
    return {
      insurerPays: 0,
      patientPays: Math.round(amount),
      remainingAfter: remaining,
    };
  }
  const deductibleApplied = Math.min(amount, Math.max(0, policy.deductible || 0));
  const afterDeductible = Math.max(0, amount - deductibleApplied);
  const insurerShare = afterDeductible * (1 - Math.min(100, Math.max(0, policy.copayPercent || 0)) / 100);
  const insurerPays = Math.round(Math.min(remaining, insurerShare));
  const patientPays = Math.round(amount - insurerPays);
  return {
    insurerPays,
    patientPays,
    remainingAfter: Math.max(0, remaining - insurerPays),
  };
}

const EMERGENCY_RULES: Array<{
  category: string;
  patterns: RegExp[];
  titleEn: string;
  titleNe: string;
  guidanceEn: string;
  guidanceNe: string;
  hotlines: string[];
}> = [
  {
    category: 'cardiac',
    patterns: [
      /\b(chest pain|chest tightness|heart attack|crushing pain|left arm pain)\b/i,
      /छाती दुखे|छाती पोले|हृदयघात/,
    ],
    titleEn: 'Possible heart emergency — seek urgent care now',
    titleNe: 'सम्भावित मुटुको आपत्काल — तुरुन्त अस्पताल जानुहोस्',
    guidanceEn: 'Stop exerting yourself, sit upright calmly, and call emergency services or have someone take you to the nearest emergency room right away.',
    guidanceNe: 'तुरुन्त आराम गर्नुहोस् र नजिकको आकस्मिक कक्षमा जानुहोस् वा एम्बुलेन्स बोलाउनुहोस्।',
    hotlines: ['Ambulance: 102', 'Emergency: 100'],
  },
  {
    category: 'breathing',
    patterns: [
      /\b(can'?t breathe|cannot breathe|struggling to breathe|shortness of breath at rest|gasping|lips turning blue)\b/i,
      /सास फेर्न गाह्रो|सास अड्क/,
    ],
    titleEn: 'Severe breathing difficulty — get emergency help',
    titleNe: 'गम्भीर सास फेर्न कठिनाइ — तुरुन्त सहायता लिनुहोस्',
    guidanceEn: 'Sit upright, loosen tight clothing, and seek urgent medical care immediately if breathing is labored or lips look pale or bluish.',
    guidanceNe: 'सीधा बस्नुहोस् र तुरुन्त एम्बुलेन्स वा नजिकको अस्पतालमा सम्पर्क गर्नुहोस्।',
    hotlines: ['Ambulance: 102', 'Emergency: 100'],
  },
  {
    category: 'stroke',
    patterns: [
      /\b(face drooping|slurred speech|one side weak|sudden numbness|stroke symptoms)\b/i,
      /मुख बाङ्गिएको|बोली लरबरिएको|पक्षाघात/,
    ],
    titleEn: 'Possible stroke warning signs — act immediately',
    titleNe: 'मस्तिष्कघातको सम्भावित संकेत — तुरुन्त अस्पताल जानुहोस्',
    guidanceEn: 'Note the time symptoms started and go to the nearest hospital emergency department immediately. Do not wait to see if it passes.',
    guidanceNe: 'लक्षण सुरु भएको समय टिप्नुहोस् र तुरुन्तै अस्पताल पुग्नुहोस्।',
    hotlines: ['Ambulance: 102', 'Emergency: 100'],
  },
  {
    category: 'anaphylaxis',
    patterns: [
      /\b(throat swelling|tongue swelling|anaphylaxis|severe allergic reaction|closing throat)\b/i,
      /घाँटी सुन्निएको|जिब्रो सुन्निएको/,
    ],
    titleEn: 'Severe allergic reaction — urgent medical care needed',
    titleNe: 'गम्भीर एलर्जी प्रतिक्रिया — तुरुन्त उपचार आवश्यक',
    guidanceEn: 'Call emergency services right away. If an epinephrine auto-injector has been prescribed, use it as instructed.',
    guidanceNe: 'तुरुन्त एम्बुलेन्स बोलाउनुहोस् र नजिकको अस्पताल जानुहोस्।',
    hotlines: ['Ambulance: 102', 'Emergency: 100'],
  },
  {
    category: 'self_harm',
    patterns: [
      /\b(suicid|kill myself|end my life|want to die)\b/i,
      /आत्महत्या|मर्न मन/,
    ],
    titleEn: 'Immediate caring support is available',
    titleNe: 'तुरुन्त सहायता उपलब्ध छ',
    guidanceEn: 'You do not have to carry this alone. Please call a crisis helpline or reach out to a trusted person next to you right now.',
    guidanceNe: 'तपाईं एक्लै हुनुहुन्न। कृपया तुरुन्तै हेल्पलाइनमा फोन गर्नुहोस् वा नजिकको व्यक्तिलाई भन्नुहोस्।',
    hotlines: ['Mental Health Helpline: 1166', 'Emergency: 100 / 102'],
  },
];

export function detectEmergencyRedFlags(text: string): EmergencyAlert {
  const input = String(text || '');
  for (const rule of EMERGENCY_RULES) {
    if (rule.patterns.some((p) => p.test(input))) {
      return {
        isEmergency: true,
        category: rule.category,
        titleEn: rule.titleEn,
        titleNe: rule.titleNe,
        guidanceEn: rule.guidanceEn,
        guidanceNe: rule.guidanceNe,
        hotlines: rule.hotlines,
      };
    }
  }
  return {
    isEmergency: false,
    category: null,
    titleEn: '',
    titleNe: '',
    guidanceEn: '',
    guidanceNe: '',
    hotlines: [],
  };
}

/**
 * Deterministic fallback noise stripper used to illustrate how greetings & filler
 * are removed when computing dataset refinement metrics.
 */
export function stripConversationalNoise(transcript: string): string {
  return transcript
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      const body = line.replace(/^[A-Za-z.\s]+:\s*/, '').trim();
      return !/^(?:(?:hi|hello|hey|namaste|good morning|good afternoon|good evening|how are you|i am fine|thanks|thank you|bye|goodbye|take care|okay|ok|yes|sure|um+|uh+)[\s,.!?]*)+$/i.test(body);
    })
    .join('\n');
}

/**
 * Detects whether a user's message is written in Nepali (Devanagari script or common
 * Romanized Nepali words) so the AI replies naturally in the matching language.
 */
export function detectInputLanguage(text: string, fallback: 'en' | 'ne' = 'en'): 'en' | 'ne' {
  const input = String(text || '').trim();
  if (!input) return fallback;
  if (/[\u0900-\u097F]/.test(input)) return 'ne';
  const romanNepaliHits = (input.match(/\b(namaste|kasto|chha|xa|khane|khada|kahile|aushadhi|ausadhi|pet|dukhne|dukhyo|joro|khoki|tapai|mero|malai|bhanne|hunchha|hunxa|garnu|parne|ho|cha|chhaina)\b/gi) || []).length;
  if (romanNepaliHits >= 2) return 'ne';
  return fallback;
}

/**
 * Detects English, Nepali, Hindi, or natural code-switched mixed speech
 * (Devanagari + English, Romanized Nepanglish, or Hinglish).
 */
export function detectMixedLanguage(
  text: string,
  preferredMode: import('./types').TalkLanguageMode = 'auto',
): import('./types').DetectedLanguage {
  if (preferredMode !== 'auto') {
    const clean = String(text || '').trim();
    if (!clean) return preferredMode;
    // Even if user picked a language, detect clear code-switching so the AI mirrors naturally
    const hasDevanagari = /[\u0900-\u097F]/.test(clean);
    const latinWords = (clean.match(/[A-Za-z]{2,}/g) || []).filter(
      (w) => !/^(mg|ml|bp|tb|cr|sr|ors|ecg|cbc|tsh|hiv|hib|nmc|dr|ok|hi)$/i.test(w),
    );
    if (hasDevanagari && latinWords.length >= 2) return 'mixed';
    return preferredMode;
  }

  const input = String(text || '').trim();
  if (!input) return 'en';

  const hasDevanagari = /[\u0900-\u097F]/.test(input);
  const nepaliDevanagariMarkers = (input.match(/(छ|छैन|हो|होइन|गर्नु|खानु|मलाई|मेरो|तपाईं|तपाइँ|औषधि|ज्वरो|दुखाइ|कहिले|कस्तो|हुन्छ|पर्छ)/g) || []).length;
  const hindiDevanagariMarkers = (input.match(/(है|हैं|नहीं|नही|मेरा|मेरी|मुझे|आपका|दवा|दवाई|कब|कैसे|खाना|बुखार|दर्द|होगा|सकता|चाहिए|और|के लिए)/g) || []).length;

  const latinWords = (input.match(/[A-Za-z]{2,}/g) || []).filter(
    (w) => !/^(mg|ml|bp|tb|cr|sr|ors|ecg|cbc|tsh|hiv|hib|nmc|dr|ok)$/i.test(w),
  );
  const romanNepaliHits = (input.match(/\b(namaste|kasto|chha|xa|khane|khada|kahile|aushadhi|ausadhi|dukhne|dukhyo|joro|khoki|tapai|mero|malai|bhanne|hunchha|hunxa|garnu|parne|chhaina|sanchai|bima|agadi|pachadi|bataunus|cha)\b/gi) || []).length;
  const romanHindiHits = (input.match(/\b(mera|meri|mujhe|aapka|dawa|dawai|kab|kaise|lena|chahiye|bukhar|dard|khansi|pehle|baad|hai|hain|nahi|nhi|aur|kya|batao|bataiye|kitna|subah|shaam)\b/gi) || []).length;
  const englishHits = (input.match(/\b(what|when|how|should|take|after|before|food|meal|fever|pain|cough|medicine|pill|tablet|report|blood|pressure|sugar|thyroid|doctor|insurance|help|feel|feeling|headache|stomach|normal|check|show|please|morning|night|today|yesterday)\b/gi) || []).length;

  const southAsianRoman = romanNepaliHits + romanHindiHits;
  if (hasDevanagari && latinWords.length >= 1 && (englishHits >= 1 || latinWords.length >= 2)) {
    return 'mixed';
  }
  if (southAsianRoman >= 1 && englishHits >= 1) {
    return 'mixed';
  }
  if (romanNepaliHits >= 1 && romanHindiHits >= 1) {
    return 'mixed';
  }
  if (hasDevanagari) {
    if (hindiDevanagariMarkers > nepaliDevanagariMarkers) return 'hi';
    return 'ne';
  }
  if (romanHindiHits >= 2 && romanHindiHits > romanNepaliHits) return 'hi';
  if (romanNepaliHits >= 2) return 'ne';
  return 'en';
}

export function buildLanguagePromptInstruction(
  detected: import('./types').DetectedLanguage,
  preferredMode: import('./types').TalkLanguageMode = 'auto',
): string {
  if (detected === 'mixed' || (preferredMode === 'auto' && detected !== 'en')) {
    if (detected === 'mixed') {
      return 'natural code-switched language matching EXACTLY the mix the user just used (e.g., Nepali+English, Hindi+English, or Romanized Nepanglish/Hinglish). Keep medicine names and numbers in plain Latin/English script so they stay crystal clear and easy to pronounce aloud.';
    }
  }
  if (detected === 'ne') {
    return 'natural, warm Nepali (Devanagari script with everyday phrasing like a caring Nepali health helper; keep medicine brand names and mg doses clear).';
  }
  if (detected === 'hi') {
    return 'natural, warm Hindi (simple everyday Hindustani/Devanagari phrasing; keep medicine brand names and mg doses clear).';
  }
  return 'warm, plain everyday English.';
}

export function countUnreadRepliesForPatient(
  threads: Array<{ patientId: string; unreadForPatient: number }>,
  patientId?: string,
): number {
  if (!patientId) return 0;
  return threads
    .filter((t) => t.patientId === patientId)
    .reduce((sum, t) => sum + Math.max(0, Number(t.unreadForPatient) || 0), 0);
}

export function countUnreadThreadsForDoctor(
  threads: Array<{ doctorId: string; unreadForDoctor: number }>,
  doctorId?: string,
): number {
  if (!doctorId) return 0;
  return threads
    .filter((t) => t.doctorId === doctorId)
    .reduce((sum, t) => sum + Math.max(0, Number(t.unreadForDoctor) || 0), 0);
}

/**
 * Checks a Nepal-based health insurance policy (Health Insurance Board / private insurer)
 * for actionable issues such as expiry, low remaining balance, missing policy ID, or claim rules.
 */
export function detectInsuranceProblems(
  policy: Pick<
    import('./types').InsurancePolicy,
    'provider' | 'policyNumber' | 'annualLimit' | 'usedAmount' | 'copayPercent' | 'deductible' | 'validUntil'
  >,
  nowDate: Date = new Date(),
): import('./types').InsuranceAlert[] {
  const alerts: import('./types').InsuranceAlert[] = [];
  const { remaining, utilizationPercent } = calculateInsuranceBalance(policy);

  if (!String(policy.policyNumber || '').trim()) {
    alerts.push({
      id: 'ins-missing-policy',
      severity: 'critical',
      title: 'Policy number missing',
      detail: 'Add your Nepal insurance card or policy number so hospital and lab claims are not rejected.',
    });
  }

  if (policy.validUntil) {
    const expiry = new Date(policy.validUntil);
    if (!Number.isNaN(expiry.getTime())) {
      const daysLeft = Math.ceil((expiry.getTime() - nowDate.getTime()) / 86_400_000);
      if (daysLeft < 0) {
        alerts.push({
          id: 'ins-expired',
          severity: 'critical',
          title: 'Policy has expired',
          detail: `${policy.provider} ended on ${policy.validUntil}. Renew before your next visit or claims will be declined.`,
        });
      } else if (daysLeft <= 30) {
        alerts.push({
          id: 'ins-expiring-soon',
          severity: 'warning',
          title: `Policy renews in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`,
          detail: `Your ${policy.provider} coverage expires on ${policy.validUntil}. Renew early to avoid a gap.`,
        });
      }
    }
  }

  if (policy.annualLimit > 0 && remaining <= 0) {
    alerts.push({
      id: 'ins-limit-exhausted',
      severity: 'critical',
      title: 'Annual limit used up',
      detail: `You have reached NPR ${policy.annualLimit.toLocaleString()}. Additional visits will be paid out of pocket until renewal.`,
    });
  } else if (policy.annualLimit > 0 && (utilizationPercent >= 75 || remaining < 15000)) {
    alerts.push({
      id: 'ins-low-balance',
      severity: 'warning',
      title: `Low balance: NPR ${remaining.toLocaleString()} left`,
      detail: `${utilizationPercent}% of your annual NPR ${policy.annualLimit.toLocaleString()} Nepal policy limit is already used.`,
    });
  }

  if (policy.copayPercent >= 25) {
    alerts.push({
      id: 'ins-high-copay',
      severity: 'warning',
      title: `High co-pay (${policy.copayPercent}%)`,
      detail: 'Confirm pre-authorization with your insurer before non-emergency scans or inpatient care.',
    });
  }

  return alerts;
}


