import { useState } from 'react';
import type { FormEvent } from 'react';
import { X, AlertCircle } from 'lucide-react';
import { useApp } from '../context/AppContext';

export function AuthModal() {
  const { data, activeUser, authModalOpen, closeAuthModal, switchUser, registerAccount, setActiveView } = useApp();
  const [mode, setMode] = useState<'switch' | 'register_patient' | 'register_doctor'>('switch');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [specialty, setSpecialty] = useState('General Medicine');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [hospital, setHospital] = useState('');
  const [fee, setFee] = useState('1200');
  const [age, setAge] = useState('');
  const [bloodGroup, setBloodGroup] = useState('O+');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!authModalOpen) return null;

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const role = mode === 'register_doctor' ? 'doctor' : 'patient';
      const user = await registerAccount({
        role,
        fullName,
        email,
        phone,
        ...(role === 'doctor'
          ? { specialty, licenseNumber, hospital, consultationFee: Number(fee) || 1000, yearsExperience: 5 }
          : { age: age ? Number(age) : null, bloodGroup }),
      });
      setFullName('');
      setEmail('');
      setPhone('');
      setLicenseNumber('');
      setHospital('');
      setAge('');
      closeAuthModal();
      switchUser(user.id);
      setActiveView('overview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete registration.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-heading"
    >
      <div className="w-full max-w-xl rounded-2xl border border-[var(--color-line)] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[var(--color-line)] px-6 py-4">
          <h2 id="auth-modal-heading" className="text-[18px] font-semibold text-[var(--color-ink)]">
            Account &amp; Role Registration
          </h2>
          <button
            type="button"
            onClick={closeAuthModal}
            aria-label="Close account modal"
            className="rounded-lg p-1.5 text-[var(--color-ink-subtle)] hover:bg-[var(--color-surface-muted)] hover:text-[var(--color-ink)]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="flex items-center gap-1 rounded-lg bg-[var(--color-surface-muted)] p-1">
            {[
              { id: 'switch', label: 'Switch Account' },
              { id: 'register_patient', label: 'Register Patient' },
              { id: 'register_doctor', label: 'Register Doctor' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setMode(t.id as typeof mode);
                  setError(null);
                }}
                className={`flex-1 whitespace-nowrap rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors ${
                  mode === t.id ? 'bg-white text-[var(--color-ink)] shadow-xs' : 'text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {mode === 'switch' ? (
            <div className="max-h-[360px] divide-y divide-[var(--color-line)] overflow-y-auto">
              {data.users.map((u) => {
                const isCurrent = activeUser?.id === u.id;
                return (
                  <div key={u.id} className="flex items-center justify-between gap-4 py-3">
                    <div className="min-w-0">
                      <p className="text-[14px] font-semibold text-[var(--color-ink)]">{u.fullName}</p>
                      <p className="text-[12px] text-[var(--color-ink-muted)] capitalize">
                        {u.role} · {u.approvalStatus}
                        {u.specialty ? ` · ${u.specialty}` : ''}
                        {u.id === 'usr-pat-new' ? ' · Zero records' : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        switchUser(u.id);
                        closeAuthModal();
                      }}
                      className={`shrink-0 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-[12px] font-medium ${
                        isCurrent
                          ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]'
                          : 'border border-[var(--color-line-strong)] bg-white text-[var(--color-ink)] hover:border-[var(--color-ink)]'
                      }`}
                    >
                      {isCurrent ? 'Active' : 'Use Account'}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <form onSubmit={handleRegister} className="space-y-4">
              <p className="text-[13px] text-[var(--color-ink-muted)]">
                New {mode === 'register_doctor' ? 'doctor' : 'patient'} accounts enter the Admin Approval Queue before booking or receiving video visits.
              </p>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="reg-name" className="block text-[12px] font-medium text-[var(--color-ink)]">Full Name</label>
                  <input
                    id="reg-name"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={mode === 'register_doctor' ? 'Dr. Ramesh Karki' : 'Bibek Thapa'}
                    className="mt-1 w-full rounded-lg border border-[var(--color-line-strong)] px-3 py-2 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="reg-email" className="block text-[12px] font-medium text-[var(--color-ink)]">Email</label>
                  <input
                    id="reg-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[var(--color-line-strong)] px-3 py-2 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="reg-phone" className="block text-[12px] font-medium text-[var(--color-ink)]">Phone</label>
                  <input
                    id="reg-phone"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+977 98…"
                    className="mt-1 w-full rounded-lg border border-[var(--color-line-strong)] px-3 py-2 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
                  />
                </div>

                {mode === 'register_doctor' ? (
                  <>
                    <div>
                      <label htmlFor="reg-spec" className="block text-[12px] font-medium text-[var(--color-ink)]">Specialty</label>
                      <input
                        id="reg-spec"
                        required
                        value={specialty}
                        onChange={(e) => setSpecialty(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[var(--color-line-strong)] px-3 py-2 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-lic" className="block text-[12px] font-medium text-[var(--color-ink)]">Medical License #</label>
                      <input
                        id="reg-lic"
                        required
                        value={licenseNumber}
                        onChange={(e) => setLicenseNumber(e.target.value)}
                        placeholder="NMC-XXXXX"
                        className="mt-1 w-full rounded-lg border border-[var(--color-line-strong)] px-3 py-2 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-hosp" className="block text-[12px] font-medium text-[var(--color-ink)]">Hospital / Clinic</label>
                      <input
                        id="reg-hosp"
                        required
                        value={hospital}
                        onChange={(e) => setHospital(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[var(--color-line-strong)] px-3 py-2 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-fee" className="block text-[12px] font-medium text-[var(--color-ink)]">Fee (NPR)</label>
                      <input
                        id="reg-fee"
                        type="number"
                        value={fee}
                        onChange={(e) => setFee(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[var(--color-line-strong)] px-3 py-2 font-mono text-[14px] tabular-nums focus:border-[var(--color-accent)] focus:outline-none"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label htmlFor="reg-age" className="block text-[12px] font-medium text-[var(--color-ink)]">Age</label>
                      <input
                        id="reg-age"
                        type="number"
                        value={age}
                        onChange={(e) => setAge(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[var(--color-line-strong)] px-3 py-2 font-mono text-[14px] tabular-nums focus:border-[var(--color-accent)] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-blood" className="block text-[12px] font-medium text-[var(--color-ink)]">Blood Group</label>
                      <input
                        id="reg-blood"
                        value={bloodGroup}
                        onChange={(e) => setBloodGroup(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[var(--color-line-strong)] px-3 py-2 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
                      />
                    </div>
                  </>
                )}
              </div>

              {error && (
                <div className="flex items-center gap-2 rounded-lg bg-[var(--color-danger-soft)] px-3 py-2 text-[13px] text-[var(--color-danger)]">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 border-t border-[var(--color-line)] pt-4">
                <button
                  type="button"
                  onClick={closeAuthModal}
                  className="rounded-lg border border-[var(--color-line-strong)] px-4 py-2 text-[13px] font-medium text-[var(--color-ink)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-[var(--color-accent)] px-5 py-2 text-[13px] font-medium text-white hover:bg-[var(--color-accent-hover)] disabled:opacity-60"
                >
                  {submitting ? 'Submitting…' : 'Submit for Admin Approval'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
