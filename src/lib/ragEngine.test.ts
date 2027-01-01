import test from 'node:test';
import assert from 'node:assert/strict';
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
} from './ragEngine.ts';

test('retrieveMedicalKnowledge matches brand names and generic medicines', () => {
  const thyroid = retrieveMedicalKnowledge('When should I take Thyronorm?', 2);
  assert.equal(thyroid[0]?.id, 'med-levothyroxine');

  const tegrital = retrieveMedicalKnowledge('Can I drink grapefruit with Tegrital CR?', 2);
  assert.equal(tegrital[0]?.id, 'med-carbamazepine');

  const cetamol = retrieveMedicalKnowledge('Cetamol fever dose limit', 2);
  assert.equal(cetamol[0]?.id, 'med-paracetamol');
});

test('retrieveMedicalKnowledge matches Nepali Devanagari and Romanized queries', () => {
  const dengue = retrieveMedicalKnowledge('डेंगी ज्वरोमा के खाने र के नखाने?', 2);
  assert.equal(dengue[0]?.id, 'dis-dengue');

  const gastric = retrieveMedicalKnowledge('gastrik ko lagi khana aghi ki pachi', 2);
  assert.ok(gastric.some((e) => e.id === 'med-ppi' || e.id === 'dis-gastritis'));

  const ors = retrieveMedicalKnowledge('जीवनजल कसरी घोल्ने?', 2);
  assert.equal(ors[0]?.id, 'med-ors-zinc');
});

test('formatKnowledgeForPrompt formats grounded reference chunks cleanly', () => {
  const matches = retrieveMedicalKnowledge('dengue fever ibuprofen', 1);
  const formatted = formatKnowledgeForPrompt(matches);
  assert.match(formatted, /Dengue Fever/);
  assert.match(formatted, /Timing\/Care:/);
  assert.match(formatted, /Precautions\/Avoid:/);
});

test('buildLocalHybridReply combines patient medicine schedule and verified food precautions', () => {
  const res = buildLocalHybridReply({
    query: 'When do I take Thyronorm and what should I avoid?',
    language: 'en',
    patientMeds: [
      {
        id: 'm1',
        patientId: 'p1',
        name: 'Thyronorm',
        strength: '50 mcg',
        time: '7:00 AM',
        hour24: 7,
        minute: 0,
        instruction: '1 tablet empty stomach',
        takenToday: false,
        reminderEnabled: true,
      },
    ],
  });
  assert.match(res.reply, /7:00 AM/);
  assert.match(res.reply, /empty stomach/i);
  assert.match(res.reply, /4 hours/i);
});

test('buildLocalHybridReply answers insurance balance directly in Nepali', () => {
  const res = buildLocalHybridReply({
    query: 'बीमामा कति पैसा बाँकी छ?',
    language: 'ne',
    remainingInsurance: 75500,
  });
  assert.match(res.reply, /75,500/);
  assert.match(res.reply, /NMC/);
});

test('interpretDoctorReplyLocal summarizes urgent and timing cues plainly', () => {
  const summary = interpretDoctorReplyLocal('Stop ibuprofen right away, take paracetamol after food, and come back in 3 days for a blood test.', 'en');
  assert.match(summary, /stopping/i);
  assert.match(summary, /meal timing/i);
  assert.match(summary, /lab test/i);
});

test('suggestAdaptiveVisitQuestions shows zero pre-made questions when silent and adapts only when needed', () => {
  const empty = suggestAdaptiveVisitQuestions({
    transcript: '',
    askedQuestions: [],
    language: 'en',
  });
  assert.equal(empty.length, 0);

  const first = suggestAdaptiveVisitQuestions({
    transcript: 'Doctor: You have high fever and dengue test is pending.',
    askedQuestions: [],
    language: 'en',
  });
  assert.ok(first.some((q) => /dengue|typhoid/i.test(q)));
  assert.ok(first.length <= 3);

  const replaced = suggestAdaptiveVisitQuestions({
    transcript: 'Doctor: You have high fever and dengue test is pending.',
    askedQuestions: [first[0]],
    language: 'en',
  });
  assert.ok(!replaced.includes(first[0]));
});

test('questionAlreadyCoveredInTranscript detects paraphrased questions in English and Nepali', () => {
  assert.equal(
    questionAlreadyCoveredInTranscript(
      'What foods or drinks should I avoid with this?',
      'Doctor: Do not eat spicy food or milk for three days.',
    ),
    true,
  );
  assert.equal(
    questionAlreadyCoveredInTranscript(
      'यो औषधि खाना अघि खाने कि पछि?',
      'डाक्टर: यो चक्की बिहान खाना पछि खानुहोस्।',
    ),
    true,
  );
  const covered = findCoveredQuestionsLocal(
    ['When should I come back if I am not better?', 'What side effects should I watch out for?'],
    'Please follow up after 5 days if the fever stays.',
  );
  assert.deepEqual(covered, ['When should I come back if I am not better?']);
});

test('casual conversation responds warmly without matching insurance checklists', () => {
  const hits = retrieveMedicalKnowledge('Hi, how are you?', 3);
  assert.equal(hits.length, 0);

  const en = matchCasualConversation('Hi, how are you?', 'en', 'Sita');
  assert.ok(en);
  assert.match(en.reply, /Sita/);
  assert.doesNotMatch(en.reply, /insurance|hib|ambulance/i);

  const ne = matchCasualConversation('नमस्ते कस्तो छ?', 'ne', 'सीता');
  assert.ok(ne);
  assert.match(ne.reply, /नमस्ते/);
});

test('retrieveMedicalKnowledge handles STT typos and Romanized Hindi/Nepali synonyms', () => {
  const fuzzyThyroid = retrieveMedicalKnowledge('when to take thyronum tablet', 2);
  assert.ok(fuzzyThyroid.some((e) => e.id === 'med-levothyroxine'));

  const fuzzyDengue = retrieveMedicalKnowledge('could this be dengu fever', 2);
  assert.ok(fuzzyDengue.some((e) => e.id === 'dis-dengue'));

  const hindiFever = retrieveMedicalKnowledge('mujhe bukhar hai kya dawai leni chahiye', 3);
  assert.ok(hindiFever.length >= 1);

  const uti = retrieveMedicalKnowledge('pisab polne problem', 2);
  assert.ok(uti.some((e) => e.id === 'dis-uti'));
});

test('retrievePatientContextChunks surfaces relevant personal records and builds citations', () => {
  const chunks = retrievePatientContextChunks({
    query: 'What did my doctor say about my thyroid report?',
    patientMeds: [
      {
        id: 'm1',
        patientId: 'p1',
        name: 'Thyronorm',
        strength: '50 mcg',
        time: '7:00 AM',
        hour24: 7,
        minute: 0,
        instruction: 'empty stomach',
        takenToday: false,
        reminderEnabled: true,
      },
    ],
    patientDocs: [
      {
        id: 'd1',
        patientId: 'p1',
        kind: 'medical_report',
        problemTitle: 'TSH & Thyroid Lab Panel',
        originalFileName: 'tsh.png',
        uploadedAt: '2027-01-01T00:00:00Z',
        summary: 'Mildly elevated TSH.',
        plainLanguageExplanation: 'Needs follow-up in 6 weeks.',
        keyFindings: [{ label: 'TSH', value: '6.4 mIU/L', status: 'attention', note: 'Slightly high' }],
        questionsForDoctor: [],
      },
    ],
    topK: 3,
  });
  assert.ok(chunks.some((c) => c.category === 'record' && c.title.includes('Thyroid')));
  const kb = retrieveMedicalKnowledge('thyroid', 2);
  const sources = buildRagSources(kb, chunks);
  assert.ok(sources.length >= 2);
  assert.equal(sources[0].category, 'record');

  // Offline hybrid reply should cite exact on-file lab finding when AI is unavailable
  const offline = buildLocalHybridReply({
    query: 'What did my thyroid report show?',
    language: 'en',
    matches: kb,
    recordChunks: chunks,
  });
  assert.ok(offline.reply.includes('TSH & Thyroid Lab Panel'));
  assert.ok(offline.reply.includes('6.4 mIU/L'));
});
