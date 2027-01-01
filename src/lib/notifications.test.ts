import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDailyReminderPayloads, msUntilNextDose } from './notifications';
import type { MedicineDose } from './types';

test('buildDailyReminderPayloads includes only enabled and untaken medicines', () => {
  const meds: MedicineDose[] = [
    {
      id: '1',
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
    {
      id: '2',
      patientId: 'p1',
      name: 'Tegrital CR',
      strength: '200 mg',
      time: '8:00 AM',
      hour24: 8,
      minute: 0,
      instruction: '1 tablet after food',
      takenToday: true,
      reminderEnabled: true,
    },
    {
      id: '3',
      patientId: 'p1',
      name: 'Cetamol',
      strength: '500 mg',
      time: '1:00 PM',
      hour24: 13,
      minute: 0,
      instruction: '1 tablet when needed',
      takenToday: false,
      reminderEnabled: false,
    },
  ];
  const payloads = buildDailyReminderPayloads(meds);
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].title, 'Time for Thyronorm 50 mcg');
  assert.equal(payloads[0].hour, 7);
  assert.equal(payloads[0].minute, 0);
  assert.equal(payloads[0].repeats, true);
});

test('msUntilNextDose schedules tomorrow when today time already passed', () => {
  const now = new Date('2027-01-01T09:00:00');
  const nextSameDay = msUntilNextDose(10, 0, now);
  assert.equal(nextSameDay, 60 * 60 * 1000);

  const nextTomorrow = msUntilNextDose(7, 0, now);
  assert.equal(nextTomorrow, 22 * 60 * 60 * 1000);
});
