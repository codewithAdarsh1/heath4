import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessTranscriptQuality,
  calculateInsuranceBalance,
  computeCompressionPercent,
  countUnreadRepliesForPatient,
  countUnreadThreadsForDoctor,
  detectEmergencyRedFlags,
  detectInputLanguage,
  detectMixedLanguage,
  detectInsuranceProblems,
  estimatePatientResponsibility,
  normalizeClinicalTitle,
  stripConversationalNoise,
} from './clinicalEngine';

test('assessTranscriptQuality rejects greetings-only or cut-off transcripts', () => {
  const shortResult = assessTranscriptQuality('Hello doctor.');
  assert.equal(shortResult.usable, false);

  const greetingOnly = assessTranscriptQuality('Doctor: Hello good morning. Patient: Hi hello thank you okay bye take care.');
  assert.equal(greetingOnly.usable, false);
  assert.match(greetingOnly.reason || '', /greetings/i);

  const clinical = assessTranscriptQuality(
    'Patient: I have had a dry cough and mild fever for four days with chest tightness when climbing stairs.',
  );
  assert.equal(clinical.usable, true);
  assert.ok(clinical.wordCount >= 12);
});

test('normalizeClinicalTitle prevents generic Record visit or Doctor consultation titles', () => {
  assert.equal(
    normalizeClinicalTitle('Doctor consultation', 'Persistent dry cough and wheezing'),
    'Persistent dry cough and wheezing',
  );
  assert.equal(
    normalizeClinicalTitle('Record visit', 'Chest X-Ray review for cough'),
    'Chest X-Ray review for cough',
  );
  assert.equal(
    normalizeClinicalTitle('Thyroid Follow-Up & Levothyroxine Adjustment', 'ignored'),
    'Thyroid Follow-Up & Levothyroxine Adjustment',
  );
});

test('computeCompressionPercent calculates accurate noise reduction ratio', () => {
  assert.equal(computeCompressionPercent(200, 50), 75);
  assert.equal(computeCompressionPercent(0, 0), 0);
  assert.equal(computeCompressionPercent(50, 80), 0);
});

test('insurance balance and responsibility math handles deductible and copay', () => {
  const policy = {
    annualLimit: 100000,
    usedAmount: 28000,
    copayPercent: 20,
    deductible: 1000,
  };
  const balance = calculateInsuranceBalance(policy);
  assert.equal(balance.remaining, 72000);
  assert.equal(balance.utilizationPercent, 28);

  const est = estimatePatientResponsibility(11000, policy, true);
  // deductible 1000 -> remaining bill 10000 -> insurer pays 80% = 8000 -> patient pays 3000
  assert.equal(est.insurerPays, 8000);
  assert.equal(est.patientPays, 3000);
  assert.equal(est.remainingAfter, 64000);

  const excluded = estimatePatientResponsibility(5000, policy, false);
  assert.equal(excluded.insurerPays, 0);
  assert.equal(excluded.patientPays, 5000);
});

test('detectEmergencyRedFlags triggers on cardiac and breathing emergencies', () => {
  assert.equal(detectEmergencyRedFlags('I have sudden crushing chest pain').isEmergency, true);
  assert.equal(detectEmergencyRedFlags('Cannot breathe and lips turning blue').isEmergency, true);
  assert.equal(detectEmergencyRedFlags('Mild seasonal runny nose since yesterday').isEmergency, false);
});

test('stripConversationalNoise removes greeting turns cleanly', () => {
  const raw = [
    'Doctor: Hello good morning',
    'Patient: Hi',
    'Patient: I have had lower back pain for three weeks after lifting.',
    'Doctor: Okay',
    'Patient: Thank you',
  ].join('\n');
  const cleaned = stripConversationalNoise(raw);
  assert.equal(cleaned, 'Patient: I have had lower back pain for three weeks after lifting.');
});

test('detectInputLanguage detects Nepali Devanagari and Romanized Nepali phrases', () => {
  assert.equal(detectInputLanguage('यो औषधि कहिले खाने?', 'en'), 'ne');
  assert.equal(detectInputLanguage('yo aushadhi kahile khane', 'en'), 'ne');
  assert.equal(detectInputLanguage('Should I take this tablet after food?', 'en'), 'en');
});

test('unread doctor and patient thread counters scope strictly by user id', () => {
  const sample = [
    { patientId: 'p1', doctorId: 'd1', unreadForPatient: 2, unreadForDoctor: 0 },
    { patientId: 'p1', doctorId: 'd2', unreadForPatient: 1, unreadForDoctor: 1 },
    { patientId: 'p2', doctorId: 'd1', unreadForPatient: 3, unreadForDoctor: 2 },
  ];
  assert.equal(countUnreadRepliesForPatient(sample, 'p1'), 3);
  assert.equal(countUnreadRepliesForPatient(sample, 'p2'), 3);
  assert.equal(countUnreadThreadsForDoctor(sample, 'd1'), 2);
  assert.equal(countUnreadThreadsForDoctor(sample, 'd2'), 1);
});

test('detectInsuranceProblems flags expiry, low balance, and missing policy id', () => {
  const now = new Date('2027-01-15T00:00:00Z');
  const problematic = detectInsuranceProblems(
    {
      provider: 'Nepal Health Shield',
      policyNumber: '',
      annualLimit: 100000,
      usedAmount: 88000,
      copayPercent: 30,
      deductible: 1000,
      validUntil: '2027-01-25',
    },
    now,
  );
  assert.equal(problematic.some((a) => a.id === 'ins-missing-policy'), true);
  assert.equal(problematic.some((a) => a.id === 'ins-expiring-soon'), true);
  assert.equal(problematic.some((a) => a.id === 'ins-low-balance'), true);
  assert.equal(problematic.some((a) => a.id === 'ins-high-copay'), true);

  const healthy = detectInsuranceProblems(
    {
      provider: 'Nepal Health Shield',
      policyNumber: 'NHS-2027-44918',
      annualLimit: 100000,
      usedAmount: 24500,
      copayPercent: 15,
      deductible: 1000,
      validUntil: '2027-12-31',
    },
    now,
  );
  assert.equal(healthy.length, 0);
});

test('detectMixedLanguage detects English, Nepali, Hindi, and code-switched mixed inputs', () => {
  assert.equal(detectMixedLanguage('When should I take my thyroid pill?'), 'en');
  assert.equal(detectMixedLanguage('malai fever cha aur paracetamol kab lena chahiye?'), 'mixed');
  assert.equal(detectMixedLanguage('मेरो BP report normal छ?'), 'mixed');
  assert.equal(detectMixedLanguage('मेरो थाइरोइडको औषधि कहिले खाने?'), 'ne');
  assert.equal(detectMixedLanguage('मुझे बुखार है और दवाई कब लेनी चाहिए'), 'hi');
  assert.equal(detectMixedLanguage('mera pet me dard hai aur khansi'), 'hi');
});
