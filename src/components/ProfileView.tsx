import { useState } from 'react';
import type { FormEvent } from 'react';
import { useApp } from '../context/AppContext';

export function ProfileView() {
  const { activeUser, updateProfile } = useApp();
  const [fullName, setFullName] = useState(activeUser?.fullName || '');
  const [phone, setPhone] = useState(activeUser?.phone || '');
  const [bloodGroup, setBloodGroup] = useState(activeUser?.bloodGroup || '');
  const [emergencyContact, setEmergencyContact] = useState(activeUser?.emergencyContact || '');
  const [allergiesText, setAllergiesText] = useState((activeUser?.allergies || []).join(', '));
  const [saving, setSaving] = useState(false);

  if (!activeUser) return null;

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!activeUser) return;
    setSaving(true);
    try {
      await updateProfile(activeUser.id, {
        fullName,
        phone,
        bloodGroup,
        emergencyContact,
        allergies: allergiesText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-[780px] space-y-6 px-5 py-8 sm:px-8">
      <header className="border-b border-[var(--color-line)] pb-5">
        <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[var(--color-ink)]">
          Profile &amp; Safety Info
        </h1>
        <p className="mt-1 text-[14px] text-[var(--color-ink-muted)]">
          {activeUser.role} · Status: {activeUser.approvalStatus}
          {activeUser.patientId ? ` · ID ${activeUser.patientId}` : ''}
        </p>
      </header>

      <form onSubmit={handleSave} className="space-y-5 rounded-xl border border-[var(--color-line)] bg-white p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="prof-name" className="block text-[13px] font-medium text-[var(--color-ink)]">Full Name</label>
            <input
              id="prof-name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-[var(--color-line-strong)] px-3.5 py-2 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="prof-phone" className="block text-[13px] font-medium text-[var(--color-ink)]">Phone</label>
            <input
              id="prof-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-[var(--color-line-strong)] px-3.5 py-2 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="prof-blood" className="block text-[13px] font-medium text-[var(--color-ink)]">Blood Group</label>
            <input
              id="prof-blood"
              value={bloodGroup}
              onChange={(e) => setBloodGroup(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-[var(--color-line-strong)] px-3.5 py-2 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="prof-emg" className="block text-[13px] font-medium text-[var(--color-ink)]">Emergency Contact</label>
            <input
              id="prof-emg"
              value={emergencyContact}
              onChange={(e) => setEmergencyContact(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-[var(--color-line-strong)] px-3.5 py-2 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="prof-alg" className="block text-[13px] font-medium text-[var(--color-ink)]">Known Allergies (comma-separated)</label>
            <input
              id="prof-alg"
              value={allergiesText}
              onChange={(e) => setAllergiesText(e.target.value)}
              placeholder="e.g. Penicillin, Sulfa"
              className="mt-1.5 w-full rounded-lg border border-[var(--color-line-strong)] px-3.5 py-2 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex justify-end border-t border-[var(--color-line)] pt-4">
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-[var(--color-accent)] px-5 py-2 text-[13px] font-medium text-white hover:bg-[var(--color-accent-hover)] disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  );
}
