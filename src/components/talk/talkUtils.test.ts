import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTimer, isDuplicateTranscriptLine } from './talkUtils';

test('formatTimer formats call durations cleanly as MM:SS', () => {
  assert.equal(formatTimer(0), '00:00');
  assert.equal(formatTimer(65), '01:05');
  assert.equal(formatTimer(600), '10:00');
});

test('isDuplicateTranscriptLine blocks repeated or subsumed phrases without blocking new info', () => {
  const existing = 'Doctor: Take paracetamol after food\nPatient: Should I avoid oily foods?';
  assert.equal(isDuplicateTranscriptLine(existing, 'Take paracetamol after food'), true);
  assert.equal(isDuplicateTranscriptLine(existing, 'should i avoid oily foods'), true);
  assert.equal(isDuplicateTranscriptLine(existing, 'Take paracetamol after food twice daily for three days'), false);
  assert.equal(isDuplicateTranscriptLine(existing, 'Come back on Monday for CBC test'), false);
});
