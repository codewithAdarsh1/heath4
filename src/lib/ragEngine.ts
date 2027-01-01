import { MEDICAL_KNOWLEDGE, type MedicalKnowledgeEntry } from './medicalKnowledge';
import type {
  ClinicalDatasetEntry,
  DoctorThread,
  InsurancePolicy,
  InterpretedDocument,
  MedicineDose,
  RagSource,
} from './types';

function tokenize(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[?.,!;:'"()[\]{}/\\।-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

// Common Romanized Nepali / Hindi -> canonical English medical synonyms for cross-lingual RAG
const MULTILINGUAL_SYNONYMS: Record<string, string[]> = {
  bukhar: ['fever', 'dengue', 'typhoid'],
  joro: ['fever', 'dengue', 'typhoid'],
  jwaro: ['fever', 'dengue', 'typhoid'],
  dard: ['pain', 'headache', 'ibuprofen'],
  dukhai: ['pain', 'headache', 'ibuprofen'],
  dukhne: ['pain', 'headache'],
  dukhyo: ['pain', 'headache'],
  tauko: ['headache', 'migraine'],
  sir: ['headache', 'migraine'],
  sar: ['headache', 'migraine'],
  pet: ['gastritis', 'stomach', 'diarrhea', 'acid'],
  khoki: ['cough', 'asthma', 'cold', 'uri'],
  khansi: ['cough', 'asthma', 'cold', 'uri'],
  saans: ['asthma', 'breath', 'salbutamol'],
  saas: ['asthma', 'breath', 'salbutamol'],
  dawa: ['medicine', 'schedule'],
  dawai: ['medicine', 'schedule'],
  aushadhi: ['medicine', 'schedule'],
  ausadhi: ['medicine', 'schedule'],
  goli: ['medicine', 'tablet'],
  bima: ['insurance', 'claim', 'hib'],
  khali: ['empty stomach', 'thyronorm', 'ppi'],
  pachadi: ['after food'],
  agadi: ['before food'],
  pehle: ['before food'],
  baad: ['after food'],
  pisab: ['uti', 'urine'],
  peshab: ['uti', 'urine'],
  jalan: ['uti', 'gastritis', 'acid'],
  chhati: ['chest', 'heart', 'emergency'],
  thandai: ['cold', 'uri'],
  pakhala: ['diarrhea', 'ors', 'jeevan jal'],
  dast: ['diarrhea', 'ors'],
  sugar: ['diabetes', 'metformin'],
  presar: ['hypertension', 'blood pressure', 'amlodipine', 'losartan'],
  pressure: ['hypertension', 'amlodipine', 'losartan'],
  bp: ['hypertension', 'amlodipine', 'losartan'],
  thyroid: ['levothyroxine', 'thyronorm', 'hypothyroidism'],
  citamol: ['cetamol', 'paracetamol'],
  paaresetamol: ['paracetamol'],
  thyronum: ['thyronorm', 'levothyroxine'],
  tegritol: ['tegrital', 'carbamazepine'],
};

const QUERY_STOP_WORDS = new Set([
  'the', 'and', 'for', 'you', 'are', 'how', 'can', 'not', 'all', 'our', 'who', 'now', 'but',
  'with', 'this', 'that', 'have', 'what', 'when', 'take', 'from', 'should', 'could', 'would',
  'kya', 'hai', 'hain', 'aur', 'mein', 'ko', 'ka', 'ki', 'mera', 'meri', 'mero', 'malai',
  'tapai', 'cha', 'chha', 'xa', 'ho', 'pani', 'ra', 'ma', 'bata', 'ko', 'lena', 'khana',
]);

/**
 * Bounded Levenshtein edit distance — fast for short medical brand tokens
 * (e.g. "thyronum" vs "thyronorm", "citamol" vs "cetamol", "dengu" vs "dengue").
 */
export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > 3) return 99;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}

function expandTokensWithSynonyms(rawTokens: string[]): string[] {
  const expanded = new Set<string>(rawTokens);
  for (const tok of rawTokens) {
    const syns = MULTILINGUAL_SYNONYMS[tok];
    if (syns) {
      for (const s of syns) {
        for (const piece of tokenize(s)) expanded.add(piece);
      }
    }
  }
  return Array.from(expanded);
}

function isFuzzyTokenMatch(queryTok: string, targetTok: string): boolean {
  if (queryTok.length < 4 || targetTok.length < 4) return false;
  if (queryTok === targetTok) return true;
  if (targetTok.includes(queryTok) && queryTok.length >= 4) return true;
  const maxDist = Math.max(queryTok.length, targetTok.length) >= 8 ? 2 : 1;
  return levenshteinDistance(queryTok, targetTok) <= maxDist;
}

/**
 * Typo-tolerant, synonym-expanded hybrid RAG retriever over the bundled
 * WHO / EDCD Nepal medicine & disease knowledge base.
 * Supports English, Devanagari Nepali, Hindi, and Romanized Nepanglish / Hinglish.
 */
export function retrieveMedicalKnowledge(query: string, topK = 3): MedicalKnowledgeEntry[] {
  const cleaned = query.trim().toLowerCase();
  if (!cleaned) return [];
  const rawTokens = tokenize(cleaned);
  const tokens = expandTokensWithSynonyms(rawTokens);

  const scored = MEDICAL_KNOWLEDGE.map((entry) => {
    let score = 0;

    // 1. Exact & boundary-checked phrase hits on aliases (strongest signal)
    entry.aliases.forEach((alias, idx) => {
      const a = alias.toLowerCase().trim();
      if (!a) return;
      const isAsciiShort = /^[a-z0-9\s]{1,4}$/.test(a);
      const hit = isAsciiShort
        ? new RegExp(`(?:^|[^a-z0-9])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9])`, 'i').test(cleaned)
        : cleaned.includes(a);
      if (hit) {
        const isPrimary = idx <= 2;
        const base = a.length >= 5 ? 12 : 8;
        score += base + (isPrimary ? 8 : 0) + (entry.category === 'disease' && a.length >= 4 ? 5 : 0);
      } else if (/^[a-z]{5,}$/.test(a)) {
        // Fuzzy STT typo recovery on alias words (e.g. "thyronum" -> "thyronorm", "dengu" -> "dengue")
        const fuzzyHit = rawTokens.some((tok) => tok.length >= 5 && isFuzzyTokenMatch(tok, a));
        if (fuzzyHit) {
          score += idx <= 2 ? 14 : 9;
        }
      }
    });

    // 2. Title, tags, and bilingual content BM25-inspired boosts
    const titleLower = entry.title.toLowerCase();
    const titleTokens = tokenize(titleLower);
    const summaryEnLower = entry.summaryEn.toLowerCase();
    const summaryNeLower = entry.summaryNe.toLowerCase();
    const careEnLower = entry.timingOrCareEn.toLowerCase();
    const avoidEnLower = entry.avoidOrPrecautionsEn.toLowerCase();

    for (const tok of tokens) {
      if (tok.length < 3 || QUERY_STOP_WORDS.has(tok)) continue;
      if (titleLower.includes(tok)) {
        score += 6;
      } else if (tok.length >= 5 && titleTokens.some((tt) => isFuzzyTokenMatch(tok, tt))) {
        score += 4.5;
      }
      if (entry.tags.some((t) => t.includes(tok))) score += 2.5;
      if (summaryEnLower.includes(tok)) score += 1.2;
      if (summaryNeLower.includes(tok)) score += 1.2;
      if (careEnLower.includes(tok)) score += 0.6;
      if (avoidEnLower.includes(tok)) score += 0.6;
    }

    return { entry, score };
  })
    .filter((item) => item.score >= 6)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  return scored.map((item) => item.entry);
}

export interface PatientRecordChunk {
  id: string;
  category: RagSource['category'];
  title: string;
  text: string;
  score: number;
}

/**
 * Dynamically indexes and ranks the patient's OWN records (medicines, reports,
 * X-rays, refined consultation plans, insurance, and doctor replies) so even long
 * histories surface the sharpest relevant snippets for the current question.
 */
export function retrievePatientContextChunks(input: {
  query: string;
  patientMeds?: MedicineDose[];
  patientDocs?: InterpretedDocument[];
  patientDataset?: ClinicalDatasetEntry[];
  patientThreads?: DoctorThread[];
  insurance?: InsurancePolicy | null;
  topK?: number;
}): PatientRecordChunk[] {
  const {
    query,
    patientMeds = [],
    patientDocs = [],
    patientDataset = [],
    patientThreads = [],
    insurance = null,
    topK = 4,
  } = input;

  const cleaned = query.trim().toLowerCase();
  if (!cleaned) return [];
  const rawTokens = tokenize(cleaned);
  const tokens = expandTokensWithSynonyms(rawTokens).filter(
    (t) => t.length >= 2 && !QUERY_STOP_WORDS.has(t),
  );

  const chunks: Array<Omit<PatientRecordChunk, 'score'>> = [];

  for (const m of patientMeds) {
    chunks.push({
      id: `med-${m.id}`,
      category: 'schedule',
      title: `${m.name} ${m.strength}`,
      text: `${m.name} ${m.strength} at ${m.time} (${m.instruction}) — ${m.takenToday ? 'taken today' : 'not taken yet'}.`,
    });
  }

  for (const d of patientDocs) {
    const findings = (d.keyFindings || [])
      .slice(0, 6)
      .map((f) => `${f.label}: ${f.value} (${f.status})`)
      .join('; ');
    chunks.push({
      id: `doc-${d.id}`,
      category: 'record',
      title: d.problemTitle,
      text: `${d.problemTitle} [${d.kind}]: ${d.summary}${findings ? ` Findings: ${findings}.` : ''}`,
    });
  }

  for (const c of patientDataset) {
    chunks.push({
      id: `ds-${c.id}`,
      category: 'care_plan',
      title: c.caseTitle,
      text: `${c.caseTitle}: ${c.clinicalAssessment} Care plan: ${(c.carePlan || []).join(' ')} Follow-up: ${c.followUp}.`,
    });
  }

  for (const t of patientThreads) {
    const last = (t.messages || []).slice(-2).map((m) => `${m.senderName}: ${m.text}`).join(' | ');
    if (last) {
      chunks.push({
        id: `thr-${t.id}`,
        category: 'doctor_reply',
        title: `Doctor chat: ${t.topic}`,
        text: `${t.topic} with ${t.doctorName}: ${last}`,
      });
    }
  }

  if (insurance) {
    const rem = Math.max(0, insurance.annualLimit - insurance.usedAmount);
    chunks.push({
      id: 'ins-policy',
      category: 'insurance',
      title: `${insurance.provider} Policy`,
      text: `Insurance ${insurance.provider} (${insurance.planName}, Policy ${insurance.policyNumber}): NPR ${rem} remaining of NPR ${insurance.annualLimit}. Copay ${insurance.copayPercent}%, deductible NPR ${insurance.deductible}. Covered: ${insurance.coveredServices.join(', ')}. Exclusions: ${insurance.exclusions.join(', ')}.`,
    });
  }

  const scored = chunks
    .map((chunk) => {
      const hay = `${chunk.title} ${chunk.text}`.toLowerCase();
      const hayTitle = chunk.title.toLowerCase();
      const hayTokens = tokenize(hayTitle);
      let score = 0;

      // Intent boosts
      if (chunk.category === 'insurance' && /insurance|claim|hib|balance|bill|cost|coverage|बीमा|दाबी|पैसा/.test(cleaned)) {
        score += 10;
      }
      if (chunk.category === 'schedule' && /medicine|meds|pill|tablet|dose|schedule|today|morning|night|dawa|dawai|aushadhi|औषधि|खाने/.test(cleaned)) {
        score += 4;
      }
      if (chunk.category === 'record' && /report|x-ray|xray|lab|test|scan|blood|रिपोर्ट|एक्स-रे|जाँच/.test(cleaned)) {
        score += 4;
      }
      if (chunk.category === 'doctor_reply' && /doctor|reply|message|told|advised|डाक्टर/.test(cleaned)) {
        score += 5;
      }

      for (const tok of tokens) {
        if (hayTitle.includes(tok)) score += 6;
        else if (tok.length >= 5 && hayTokens.some((ht) => isFuzzyTokenMatch(tok, ht))) score += 4;
        if (hay.includes(tok)) score += 2;
      }

      return { ...chunk, score };
    })
    .filter((c) => c.score >= 4)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  return scored;
}

export function buildRagSources(
  kbMatches: MedicalKnowledgeEntry[],
  recordChunks: PatientRecordChunk[] = [],
): RagSource[] {
  const sources: RagSource[] = [];
  const seen = new Set<string>();

  for (const r of recordChunks) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    sources.push({
      id: r.id,
      title: r.title,
      category: r.category,
      score: Math.round(r.score),
      snippet: r.text.slice(0, 140),
    });
  }
  for (const m of kbMatches) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    sources.push({
      id: m.id,
      title: m.title,
      category: m.category,
      score: 10,
      snippet: m.summaryEn.slice(0, 140),
    });
  }
  return sources.slice(0, 5);
}

export function formatKnowledgeForPrompt(matches: MedicalKnowledgeEntry[]): string {
  if (!matches.length) return '';
  return matches
    .map(
      (m) =>
        `- ${m.title} (${m.category}): ${m.summaryEn} Timing/Care: ${m.timingOrCareEn} Precautions/Avoid: ${m.avoidOrPrecautionsEn} Red flags: ${m.redFlagsEn}`,
    )
    .join('\n');
}

export interface LocalHybridReplyInput {
  query: string;
  language: 'en' | 'ne';
  patientMeds?: MedicineDose[];
  patientDocs?: InterpretedDocument[];
  remainingInsurance?: number;
  matches?: MedicalKnowledgeEntry[];
  recordChunks?: PatientRecordChunk[];
}

export interface LocalHybridReplyResult {
  reply: string;
  followUpQuestions: string[];
  suggestedActions: string[];
  matchedTitles: string[];
}

/**
 * Instant friendly everyday conversation matcher so users can chat normally
 * (greetings, check-ins, moods, thanks, light talk) without waiting or getting
 * unrelated medical checklists.
 */
export function matchCasualConversation(
  query: string,
  language: 'en' | 'ne',
  firstName = '',
): LocalHybridReplyResult | null {
  const clean = query.trim().toLowerCase().replace(/[.!?।]+$/g, '').trim();
  if (!clean) return null;
  const wordCount = clean.split(/\s+/).length;
  const isNe = language === 'ne' || /[\u0900-\u097F]/.test(query);
  const nameTag = firstName ? ` ${firstName}` : '';

  // Never hijack real symptom/medicine/insurance questions
  if (/fever|pain|cough|medicine|pill|tablet|report|x-ray|xray|insurance|bill|claim|doctor|blood|thyronorm|tegrital|cetamol|dengue|typhoid|sugar|pressure|bp|headache|stomach|vomit|rash|bleed|burn|dizzy|औषधि|ज्वरो|दुखाइ|खोकी|बीमा|रिपोर्ट|डाक्टर|रगत|टाउको|पेट|डेंगी|टाइफाइड/i.test(clean)) {
    return null;
  }

  const pick = <T,>(arr: T[]): T => arr[Math.abs(clean.length + clean.charCodeAt(0)) % arr.length];

  const hasGreeting =
    wordCount <= 6 &&
    (/^(hi|hello|hey|hii+|helo|namaste|namaskar|good morning|good afternoon|good evening|morning|evening|yo)\b/i.test(clean) ||
      /^(नमस्ते|नमस्कार|हेलो|हाई)(?:\s|$)/.test(clean));

  if (hasGreeting) {
    if (/how are you|kasto cha|kasto chha|sanchai|कस्तो छ|सन्चै/i.test(clean)) {
      return {
        reply: isNe
          ? `नमस्ते${nameTag}! म एकदम ठीक छु, धन्यवाद। तपाईंलाई आज कस्तो छ? मनको कुरा वा स्वास्थ्यको कुनै कुरा, जे भन्न मन छ भन्नुहोस्।`
          : pick([
              `Hi${nameTag}! I'm doing great, thank you for asking. How are you feeling today?`,
              `Hey${nameTag}! Doing really well here. How's your day going so far?`,
            ]),
        followUpQuestions: isNe
          ? ['आज कस्तो छ?', 'आजको औषधि बताऊ']
          : ["I'm doing good", 'Check my medicines today'],
        suggestedActions: [],
        matchedTitles: [],
      };
    }
    return {
      reply: isNe
        ? pick([
            `नमस्ते${nameTag}! कस्तो छ आज? हामी आरामले सामान्य कुरा गर्न सक्छौं, वा स्वास्थ्यबारे जे सोध्न मन छ सोध्नुहोस्।`,
            `हेलो${nameTag}! म यहाँ छु। आजको दिन कस्तो बित्दैछ?`,
          ])
        : pick([
            `Hey${nameTag}! So nice to talk with you. How's your day going?`,
            `Hi${nameTag}! I'm right here listening. How are you doing today?`,
          ]),
      followUpQuestions: isNe
        ? ['कस्तो छ?', 'आज अलि थकाइ लागेको छ']
        : ['How are you?', "I'm feeling a bit tired today"],
      suggestedActions: [],
      matchedTitles: [],
    };
  }

  if (
    wordCount <= 7 &&
    (/\b(how are you|how r u|how's it going|what's up|whats up|k cha|k chha|sanchai|kasto cha|kasto chha)\b/i.test(clean) ||
      /(कस्तो छ|सन्चै|के छ)/.test(clean))
  ) {
    return {
      reply: isNe
        ? `म एकदम सन्चै छु${nameTag}, सोध्नुभएकोमा धन्यवाद! तपाईंको दिन कस्तो छ, आराम भयो कि व्यस्त?`
        : `I'm doing wonderful${nameTag}, thanks for checking in! How are you feeling today — relaxed or busy?`,
      followUpQuestions: [],
      suggestedActions: [],
      matchedTitles: [],
    };
  }

  if (
    wordCount <= 8 &&
    (/\b(thank you|thanks|thx|dhanyabad|dherai dhanyabad)\b/i.test(clean) || /(धन्यवाद|थ्यांक यु)/.test(clean))
  ) {
    return {
      reply: isNe
        ? `स्वागत छ${nameTag}! म सधैं तपाईंको साथमा छु। अरू केही कुरा गर्न मन छ?`
        : `You're so welcome${nameTag}! I'm always here whenever you want to chat.`,
      followUpQuestions: [],
      suggestedActions: [],
      matchedTitles: [],
    };
  }

  if (
    wordCount <= 5 &&
    (/\b(bye|goodbye|see you|good night|goodnight|gn|take care)\b/i.test(clean) || /(शुभ रात्रि|बाई)/.test(clean))
  ) {
    return {
      reply: isNe
        ? `हुन्छ${nameTag}, आफ्नो ख्याल राख्नुहोला! फेरि कुरा गरौंला, शुभ समय!`
        : `Take good care of yourself${nameTag}! Talk to you soon — I'm right here whenever you need me.`,
      followUpQuestions: [],
      suggestedActions: [],
      matchedTitles: [],
    };
  }

  if (
    wordCount <= 8 &&
    (/\b(who are you|what is your name|what's your name|your name|what can you do)\b/i.test(clean) || /(तिमी को हौ|नाम के हो)/.test(clean))
  ) {
    return {
      reply: isNe
        ? `म स्वास्थ्यसाथी हुँ — तपाईंको साथी जस्तै स्वास्थ्य सहायक। हामी सामान्य कुरा गर्न पनि सक्छौं, अनि औषधि, रिपोर्ट, वा डाक्टरसँग भेट्न पनि म सघाउँछु।`
        : `I'm SwasthyaSathi, your friendly health companion! We can just chat casually like friends, or I can help with medicines, reports, insurance, and connecting with doctors.`,
      followUpQuestions: [],
      suggestedActions: [],
      matchedTitles: [],
    };
  }

  if (
    wordCount <= 10 &&
    (/\b(tired|sleepy|exhausted|stressed|sad|lonely|bored|happy|good day|great day|feeling good|i'm fine|i am fine|im good|i'm good)\b/i.test(clean) ||
      /(थकाइ|टेन्सन|दुखी|बोर|खुसी|ठीक छु|सन्चै छु)/.test(clean))
  ) {
    if (/\b(tired|sleepy|exhausted|stressed|sad|lonely)\b/i.test(clean) || /(थकाइ|टेन्सन|दुखी)/.test(clean)) {
      return {
        reply: isNe
          ? `त्यस्तो बेला अलि आराम लिनु एकदम जरुरी हुन्छ${nameTag}। एक गिलास पानी पिउनुहोस् र गहिरो सास लिनुहोस्। के भइरहेको छ, मलाई भन्न मन छ?`
          : `I hear you${nameTag} — it sounds like you could really use a gentle break. Grab some water, take a slow breath, and tell me what's on your mind if you want to talk.`,
        followUpQuestions: [],
        suggestedActions: [],
        matchedTitles: [],
      };
    }
    return {
      reply: isNe
        ? `यो सुनेर मलाई एकदम खुसी लाग्यो${nameTag}! यस्तै राम्रो दिन भइरहोस्। आज केही खास योजना छ?`
        : `That makes me so happy to hear${nameTag}! I hope your day keeps feeling this good. Anything fun planned today?`,
      followUpQuestions: [],
      suggestedActions: [],
      matchedTitles: [],
    };
  }

  if (wordCount <= 6 && (/\b(tell me a joke|joke|make me laugh|funny)\b/i.test(clean) || /चुट्किला/.test(clean))) {
    return {
      reply: isNe
        ? `हाहा, सुन्नुहोस् त: बिरामीले डाक्टरलाई सोधेछ, "डाक्टर साप, म बाँचूँला त?" डाक्टरले भनेछन्, "तपाईंको निद्रा ठीक छ भने त पक्कै, मेरो त राति फोन बजेरै सकियो!"`
        : `Here's a quick one: Why did the apple stop going to the doctor? Because it already kept him away!`,
      followUpQuestions: [],
      suggestedActions: [],
      matchedTitles: [],
    };
  }

  if (wordCount <= 3 && /^(ok|okay|hmm+|nice|cool|great|sure|yes|no|haha|hehe|हजुर|हुन्छ|ए|ठीक छ|हो)$/i.test(clean)) {
    return {
      reply: isNe
        ? `हजुर${nameTag}, म सुन्दैछु! जे भन्न मन छ, ढुक्क भएर भन्नुहोस्।`
        : `I'm listening${nameTag}! Go ahead whenever you're ready.`,
      followUpQuestions: [],
      suggestedActions: [],
      matchedTitles: [],
    };
  }

  return null;
}

/**
 * Generates a warm, grounded English or Nepali answer combining the patient's
 * personal records with the verified local medical knowledge base.
 * Used silently when live AI or internet connectivity is unavailable.
 */
export function buildLocalHybridReply(input: LocalHybridReplyInput): LocalHybridReplyResult {
  const { query, language, patientMeds = [], patientDocs = [], remainingInsurance = 0 } = input;
  const qLower = query.toLowerCase();
  const isNe = language === 'ne' || /[\u0900-\u097F]/.test(query);

  const casual = matchCasualConversation(query, language);
  if (casual) return casual;

  const matches = input.matches ?? retrieveMedicalKnowledge(query, 2);
  const recordChunks = input.recordChunks ?? [];

  // Check if question asks about personal insurance balance
  const asksInsurance = /insurance|balance|claim|hib|coverage|बीमा|बाँकी|पैसा|दाबी/i.test(qLower);
  if (asksInsurance) {
    return {
      reply: isNe
        ? `तपाईंको बीमामा अहिले NPR ${remainingInsurance.toLocaleString()} बाँकी छ। दाबी गर्दा विस्तृत NPR बिल, NMC नम्बर भएको डाक्टरको पुर्जा, रिपोर्ट र रोगको नाम राख्नुहोला।`
        : `You currently have NPR ${remainingInsurance.toLocaleString()} left on your insurance plan this year. When submitting a claim, keep itemized NPR bills, the doctor's prescription with NMC number, diagnosis note, and your lab reports.`,
      followUpQuestions: isNe
        ? ['कुन-कुन सेवा बीमामा पर्छन्?', 'दाबीको लागि कुन कागजात चाहिन्छ?']
        : ['What services are covered?', 'Are there any policy alerts?'],
      suggestedActions: [isNe ? 'बीमा पृष्ठ खोल्नुहोस्' : 'Review Insurance'],
      matchedTitles: ['Insurance Coverage'],
    };
  }

  // On-file personal record RAG (lab values, X-rays, care plans, doctor replies)
  const topRecord = recordChunks.find(
    (c) => c.category === 'record' || c.category === 'care_plan' || c.category === 'doctor_reply',
  );
  if (topRecord && topRecord.score >= 6) {
    const kbNote = matches[0]
      ? ` ${isNe ? matches[0].timingOrCareNe : matches[0].timingOrCareEn}`
      : '';
    return {
      reply: isNe
        ? `तपाईंको सेभ भएको "${topRecord.title}" अनुसार: ${topRecord.text}${kbNote}`
        : `From your saved "${topRecord.title}": ${topRecord.text}${kbNote}`,
      followUpQuestions: isNe
        ? ['डाक्टरसँग सल्लाह लिने?', 'आजको औषधि तालिका बताऊ']
        : ['Should I share this with my doctor?', 'Check my medicine schedule'],
      suggestedActions: [isNe ? 'रेकर्ड खण्ड खोल्नुहोस्' : 'Open Records'],
      matchedTitles: [topRecord.title, ...matches.slice(0, 1).map((m) => m.title)],
    };
  }

  // Check if question mentions any of the patient's own daily medicines
  const matchedPatientMed = patientMeds.find((m) => {
    const firstWord = m.name.toLowerCase().split(' ')[0];
    return firstWord.length >= 3 && qLower.includes(firstWord);
  });

  if (matchedPatientMed && matches.length > 0) {
    const kb = matches[0];
    return {
      reply: isNe
        ? `तपाईंको तालिका अनुसार ${matchedPatientMed.name} ${matchedPatientMed.strength} ${matchedPatientMed.time} मा (${matchedPatientMed.instruction}) खाने हो। ${kb.timingOrCareNe} सावधानी: ${kb.avoidOrPrecautionsNe}`
        : `On your schedule, ${matchedPatientMed.name} ${matchedPatientMed.strength} is set for ${matchedPatientMed.time} (${matchedPatientMed.instruction}). ${kb.timingOrCareEn} ${kb.avoidOrPrecautionsEn}`,
      followUpQuestions: isNe
        ? ['कुन-कुन खाना बार्नुपर्छ?', 'डोज छुटे के गर्ने?']
        : ['What foods should I avoid?', 'What if I miss a dose?'],
      suggestedActions: [isNe ? 'डाक्टरसँग सल्लाह लिनुहोस्' : 'Confirm any dose change with your doctor'],
      matchedTitles: [kb.title],
    };
  }

  if (matches.length > 0) {
    const kb = matches[0];
    return {
      reply: isNe
        ? `${kb.title}: ${kb.summaryNe} ${kb.timingOrCareNe} ${kb.avoidOrPrecautionsNe}`
        : `${kb.title}: ${kb.summaryEn} ${kb.timingOrCareEn} ${kb.avoidOrPrecautionsEn}`,
      followUpQuestions: isNe
        ? ['कहिले डाक्टरलाई देखाउनुपर्छ?', 'कुन-कुन खाना बार्नुपर्छ?']
        : ['When should I see a doctor?', 'What warning signs should I watch for?'],
      suggestedActions: [isNe ? 'लक्षण बढेमा डाक्टर भेट्नुहोस्' : 'Check in with a doctor if symptoms worsen'],
      matchedTitles: matches.map((m) => m.title),
    };
  }

  // Personal medicine schedule overview fallback
  const asksSchedule = /medicine|meds|schedule|today|take|pill|औषधि|तालिका|कहिले|खाने/i.test(qLower);
  if (asksSchedule && patientMeds.length > 0) {
    const list = patientMeds
      .slice(0, 4)
      .map((m) => `${m.name} ${m.strength} (${m.time}, ${m.instruction})`)
      .join('; ');
    return {
      reply: isNe
        ? `तपाईंको आजको औषधि तालिका: ${list}। कुनै औषधि परिवर्तन गर्नुअघि डाक्टरसँग सल्लाह लिनुहोस्।`
        : `Here is your daily medicine schedule: ${list}. Always check with your doctor before changing any dose.`,
      followUpQuestions: isNe
        ? ['कुन खाना बार्नुपर्छ?', 'आइरन वा क्याल्सियम कहिले खाने?']
        : ['What foods should I avoid?', 'How should I space my medicines?'],
      suggestedActions: [isNe ? 'आजको औषधि चिन्ह लगाउनुहोस्' : 'Mark doses taken on Home'],
      matchedTitles: ['Patient Medicine Schedule'],
    };
  }

  // Reports summary fallback
  const asksReports = /report|x-ray|xray|lab|test|रिपोर्ट|एक्स-रे|जाँच/i.test(qLower);
  if (asksReports && patientDocs.length > 0) {
    const titles = patientDocs.slice(0, 3).map((d) => d.problemTitle).join(', ');
    return {
      reply: isNe
        ? `तपाईंसँग ${patientDocs.length} वटा सेभ गरिएका रिपोर्ट छन्: ${titles}। विस्तृत जानकारीका लागि रिपोर्ट खण्ड हेर्नुहोस् वा डाक्टरसँग भिडियो भेट बुक गर्नुहोस्।`
        : `You have ${patientDocs.length} saved health records: ${titles}. Open Records to review full findings or book a visit with a doctor to walk through them.`,
      followUpQuestions: isNe
        ? ['बीमामा कति पैसा बाँकी छ?', 'आजको औषधि तालिका बताउनुस्']
        : ['How much insurance is left?', 'Remind me of my medicine times'],
      suggestedActions: [isNe ? 'रिपोर्ट खोल्नुहोस्' : 'Open Records'],
      matchedTitles: ['Saved Patient Records'],
    };
  }

  return {
    reply: isNe
      ? 'म तपाईंलाई औषधि खाने समय, बार्नुपर्ने खाना, डेंगी/टाइफाइड/ग्यास्ट्रिक जस्ता सामान्य रोग र बीमा बारे मद्दत गर्न सक्छु। औषधि वा लक्षणको नाम लेखेर वा बोलेर सोध्नुहोस्।'
      : 'I can help with medicine timing, foods to avoid, common conditions like dengue, typhoid, gastritis, high BP, or diabetes, and your insurance balance. Tell me the medicine name or symptom you are asking about.',
    followUpQuestions: isNe
      ? ['Thyronorm कहिले खाने?', 'कुन खाना बार्नुपर्छ?', 'बीमामा कति पैसा बाँकी छ?']
      : ['When do I take Thyronorm?', 'What foods should I avoid?', 'How much insurance is left?'],
    suggestedActions: [],
    matchedTitles: [],
  };
}

/**
 * Instant plain-language interpretation of a doctor's reply message
 * (used immediately offline or as backup when summarizing doctor notes).
 */
export function interpretDoctorReplyLocal(rawText: string, language: 'en' | 'ne' = 'en'): string {
  const clean = rawText.trim().replace(/\s+/g, ' ');
  if (!clean) return '';
  const isNe = language === 'ne' || /[\u0900-\u097F]/.test(clean);
  const actions: string[] = [];

  if (/stop|discontinue|रोक्नु|बन्द/i.test(clean)) {
    actions.push(isNe ? 'डाक्टरले हालको औषधि रोक्ने वा परिवर्तन गर्ने सल्लाह दिनुभएको छ' : 'Doctor advises stopping or adjusting a current medicine');
  }
  if (/after food|with meal|before breakfast|empty stomach|खाना अघि|खाना पछि|खाली पेट/i.test(clean)) {
    actions.push(isNe ? 'औषधि खाने समयमा ध्यान दिनुहोस्' : 'Pay attention to medicine meal timing');
  }
  if (/blood|test|x-ray|lab|cbc|scan|जाँच|रिपोर्ट|रगत/i.test(clean)) {
    actions.push(isNe ? 'नयाँ जाँच वा रिपोर्ट गराउन भन्नुभएको छ' : 'A lab test or scan was requested');
  }
  if (/hospital|emergency|urgent|immediately|अस्पताल|तुरुन्त/i.test(clean)) {
    actions.push(isNe ? 'तुरुन्त अस्पताल वा डाक्टर भेट्नुहोस्' : 'Urgent in-person check recommended');
  }
  if (/follow.?up|come back|days|week|फेरि|भेट्नु/i.test(clean)) {
    actions.push(isNe ? 'तोकिएको समयमा फलो-अप गर्नुहोस्' : 'Follow-up timing mentioned');
  }

  const shortExcerpt = clean.length > 130 ? `${clean.slice(0, 127).trim()}…` : clean;
  if (actions.length === 0) return isNe ? `डाक्टरको मुख्य सल्लाह: ${shortExcerpt}` : `In short: ${shortExcerpt}`;
  return `${actions.join(' · ')}. ${isNe ? 'सन्देश:' : 'Note:'} ${shortExcerpt}`;
}

interface QuestionTemplate {
  topic: RegExp;
  en: string;
  ne: string;
}

const ADAPTIVE_VISIT_POOL: QuestionTemplate[] = [
  { topic: /food|eat|avoid|diet|tea|milk|rice|spicy|खाना|बार्न/i, en: 'What foods or drinks should I avoid with this?', ne: 'यसमा कुन-कुन खाना वा पेय बार्नुपर्छ?' },
  { topic: /before|after|empty|morning|night|time|timing|dose|mg|tablet|pill|औषधि|अघि|पछि/i, en: 'Should I take this medicine before or after eating?', ne: 'यो औषधि खाना अघि खाने कि पछि?' },
  { topic: /effect|drowsy|dizzy|rash|nausea|vomit|side|साइड/i, en: 'What side effects should I watch out for?', ne: 'यसको साइड इफेक्ट के-के देखिन सक्छ?' },
  { topic: /follow|back|again|days|week|return|फेरि|कहिले/i, en: 'When should I come back if I am not better?', ne: 'सन्चो नभए फेरि जँचाउन कहिले आउनुपर्छ?' },
  { topic: /fever|dengue|typhoid|temp|hot|ज्वरो|डेंगी|टाइफाइड/i, en: 'Could this be dengue or typhoid, and which painkiller is safe?', ne: 'के यो डेंगी वा टाइफाइड हुन सक्छ? कुन ज्वरोको औषधि सुरक्षित छ?' },
  { topic: /pain|swelling|injury|twisted|fall|hurt|दुखाइ|सुन्निएको|चोट/i, en: 'Do I need an X-ray or should I rest and ice it?', ne: 'के एक्स-रे चाहिन्छ कि आराम र सेक्नुपर्छ?' },
  { topic: /antibiotic|amox|azith|course|एन्टिबायोटिक/i, en: 'How many full days must I finish this antibiotic?', ne: 'यो एन्टिबायोटिक कति दिन पूरा खानुपर्छ?' },
  { topic: /test|lab|blood|report|scan|जाँच|रगत|रिपोर्ट/i, en: 'Do I need to fast before this blood test?', ne: 'यो रगत जाँचअघि खाली पेट बस्नुपर्छ?' },
  { topic: /bp|pressure|sugar|thyroid|diabetes|प्रेसर|सुगर|थाइरोइड/i, en: 'Can I take this safely alongside my daily medicines?', ne: 'के यो मेरो नियमित औषधिसँगै खान सुरक्षित छ?' },
  { topic: /insurance|bill|claim|cost|hib|बीमा|बिल/i, en: 'Can you include the diagnosis & NMC number for my insurance claim?', ne: 'बीमा दाबीको लागि पुर्जामा रोगको नाम र NMC नम्बर लेखिदिनुहुन्छ?' },
  { topic: /cough|cold|asthma|breath|wheez|खोकी|दम|सास/i, en: 'What breathing warning signs mean I should go to emergency?', ne: 'कस्ता सासका लक्षण देखिए तुरुन्त इमर्जेन्सी जानुपर्छ?' },
  { topic: /gastric|stomach|acid|burn|loose|diarrhea|ग्यास्ट्रिक|पेट|पखाला/i, en: 'Should I take ORS (Jeevan Jal) or avoid spicy/dairy foods right now?', ne: 'अहिले जीवनजल पिउने कि पिरो/दूधजन्य खाना बार्ने?' },
];

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'what', 'when', 'how', 'can', 'could',
  'should', 'would', 'about', 'from', 'have', 'has', 'are', 'was', 'were', 'your',
  'you', 'not', 'but', 'any', 'take', 'get', 'will', 'mean', 'also', 'into', 'like',
  'के', 'यो', 'र', 'छ', 'हो', 'वा', 'कुन', 'कहिले', 'कति', 'मलाई', 'मेरो', 'सक्छ', 'पर्छ',
]);

/**
 * Checks whether a question's meaning has already been asked/addressed in the
 * live transcript — even if phrased differently (English or Nepali).
 */
export function questionAlreadyCoveredInTranscript(question: string, transcript: string): boolean {
  const cleanT = transcript.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ');
  if (!cleanT.trim()) return false;

  // Match core intent groups so paraphrases like "can I eat rice?" vs "what foods to avoid?" match
  const intentGroups: Array<{ q: RegExp; t: RegExp }> = [
    { q: /food|eat|diet|avoid|drink|meal|spicy|milk|खाना|बार्न|पेय/i, t: /(avoid|don.?t eat|no spicy|no oil|diet|food|eat|drink|milk|rice|बार्नु|नखानु|खाना|सादा)/i },
    { q: /before|after|empty stomach|timing|schedule|when to take|अघि|पछि|खाली पेट|कहिले खाने/i, t: /(before food|after food|with food|empty stomach|after meal|before meal|morning|night|खाना अघि|खाना पछि|खाली पेट)/i },
    { q: /side effect|drowsy|dizzy|nausea|rash|reaction|साइड इफेक्ट|रिंगटा/i, t: /(side effect|drowsy|dizzy|stomach upset|allergy|rash|साइड इफेक्ट|रिंगटा|एलर्जी)/i },
    { q: /come back|follow.?up|return|days|week|recheck|फलो|फेरि/i, t: /(come back|follow.?up|after \d+ days|next week|return if|फेरि आउन|जँचाउन|फलो.?अप)/i },
    { q: /painkiller|ibuprofen|paracetamol|cetamol|ज्वरोको औषधि/i, t: /(only paracetamol|take paracetamol|avoid ibuprofen|cetamol|no aspirin|सिटामोल|इबुप्रोफेन)/i },
    { q: /fast|empty|blood test|before.*test|रगत जाँच/i, t: /(fasting|no need to fast|empty stomach for test|eat normally before|खाली पेट.*जाँच|भोकै)/i },
    { q: /antibiotic|course|finish|how many days|एन्टिबायोटिक/i, t: /(complete the course|finish all|for \d+ days|पूरा \d+ दिन|कोर्स पूरा)/i },
    { q: /daily medicine|regular medicine|alongside|interact|नियमित औषधि/i, t: /(continue your regular|keep taking|safe with|alongside your|नियमित औषधि.*निरन्तर)/i },
    { q: /insurance|claim|nmc|diagnosis|बीमा|दाबी/i, t: /(nmc number|insurance claim|written on prescription|बीमा दाबी|पुर्जामा लेख)/i },
    { q: /ors|jeevan jal|dehydrat|जीवनजल/i, t: /(jeevan jal|ors|plenty of fluids|drink water|जीवनजल|पानी धेरै)/i },
  ];

  const qLower = question.toLowerCase();
  for (const group of intentGroups) {
    if (group.q.test(qLower) && group.t.test(cleanT)) {
      return true;
    }
  }

  // Fallback keyword overlap (works for arbitrary dynamic questions)
  const qTokens = qLower
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
  if (qTokens.length < 2) return false;
  const matched = qTokens.filter((tok) => cleanT.includes(tok));
  return matched.length >= Math.min(3, Math.ceil(qTokens.length * 0.6));
}

export function findCoveredQuestionsLocal(questions: string[], transcript: string): string[] {
  if (!transcript.trim()) return [];
  return questions.filter((q) => questionAlreadyCoveredInTranscript(q, transcript));
}

/**
 * Returns 0-3 necessary, conversation-triggered Visit Listen questions.
 * Returns [] when nobody has spoken meaningfully yet (NO pre-made questions at 00:00).
 */
export function suggestAdaptiveVisitQuestions(input: {
  transcript: string;
  askedQuestions: string[];
  language: 'en' | 'ne';
  maxCount?: number;
}): string[] {
  const { transcript, askedQuestions, language, maxCount = 3 } = input;
  const cleanTranscript = transcript.trim();
  const wordCount = cleanTranscript.split(/\s+/).filter(Boolean).length;
  // Never show pre-made questions before real conversation begins
  if (wordCount < 4) return [];

  const isNe = language === 'ne' || /[\u0900-\u097F]/.test(cleanTranscript);
  const askedSet = new Set(askedQuestions.map((q) => q.trim().toLowerCase()));
  const textLower = cleanTranscript.toLowerCase();

  const ranked = ADAPTIVE_VISIT_POOL.map((item, idx) => {
    const label = isNe ? item.ne : item.en;
    const matched = item.topic.test(textLower);
    return { label, matched, idx };
  })
    .filter((item) => item.matched)
    .filter((item) => !askedSet.has(item.label.trim().toLowerCase()))
    .filter((item) => !questionAlreadyCoveredInTranscript(item.label, cleanTranscript))
    .sort((a, b) => a.idx - b.idx);

  return ranked.slice(0, maxCount).map((r) => r.label);
}
