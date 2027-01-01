import type { MedicineDose } from './types';

export interface ReminderPayload {
  id: string;
  title: string;
  body: string;
  hour: number;
  minute: number;
  repeats: true;
}

/**
 * Pure helper mapping medicine schedules into daily reminder payloads.
 * Works directly for Web Notification scheduling here and mirrors the exact
 * daily trigger shape used by expo-notifications (`hour`, `minute`, `repeats`)
 * in a React Native / Expo app.
 */
export function buildDailyReminderPayloads(medicines: MedicineDose[]): ReminderPayload[] {
  return medicines
    .filter((m) => m.reminderEnabled && !m.takenToday)
    .map((m) => ({
      id: `med-reminder-${m.id}`,
      title: `Time for ${m.name} ${m.strength}`,
      body: `${m.time} · ${m.instruction}`,
      hour: m.hour24,
      minute: m.minute,
      repeats: true,
    }));
}

export function msUntilNextDose(hour24: number, minute: number, now = new Date()): number {
  const target = new Date(now);
  target.setHours(hour24, minute, 0, 0);
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime() - now.getTime();
}

export async function requestBrowserNotificationPermission(): Promise<'granted' | 'denied' | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  const result = await Notification.requestPermission();
  return result === 'granted' ? 'granted' : 'denied';
}

export function showBrowserReminder(title: string, body: string): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;
  new Notification(title, { body });
  return true;
}
