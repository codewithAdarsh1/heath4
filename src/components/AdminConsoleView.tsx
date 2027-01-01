import { useMemo, useState } from 'react';
import { Check, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { ApprovalStatus } from '../lib/types';

export function AdminConsoleView() {
  const { data, reviewUser, openAuthModal } = useApp();
  const [tab, setTab] = useState<ApprovalStatus>('pending');
  const [busyId, setBusyId] = useState<string | null>(null);

  const nonAdmins = useMemo(() => data.users.filter((u) => u.role !== 'admin'), [data.users]);
  const counts = {
    pending: nonAdmins.filter((u) => u.approvalStatus === 'pending').length,
    approved: nonAdmins.filter((u) => u.approvalStatus === 'approved').length,
    rejected: nonAdmins.filter((u) => u.approvalStatus === 'rejected').length,
  };
  const visible = nonAdmins.filter((u) => u.approvalStatus === tab);

  async function handleDecision(userId: string, decision: 'approved' | 'rejected') {
    setBusyId(userId);
    try {
      await reviewUser(
        userId,
        decision,
        decision === 'approved' ? 'Verified by administrator' : 'Needs updated registration credentials',
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mx-auto max-w-[1160px] space-y-8 px-5 py-8 sm:px-8">
      <header className="flex flex-col gap-4 border-b border-[var(--color-line)] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[var(--color-ink)]">
            Admin Approval Queue
          </h1>
          <p className="mt-1 max-w-2xl text-[14px] text-[var(--color-ink-muted)]">
            Verify and approve registered doctors and patients. Approved doctors immediately appear inside the booking directory for video consultations.
          </p>
        </div>
        <button
          type="button"
          onClick={openAuthModal}
          className="whitespace-nowrap self-start rounded-lg bg-[var(--color-ink)] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#1f352f]"
        >
          + Add / Register Account
        </button>
      </header>

      {/* Queue Tabs */}
      <div className="flex items-center gap-1 rounded-lg bg-[var(--color-surface-muted)] p-1 w-fit" role="tablist" aria-label="Approval status filter">
        {(['pending', 'approved', 'rejected'] as const).map((status) => (
          <button
            key={status}
            type="button"
            role="tab"
            aria-selected={tab === status}
            onClick={() => setTab(status)}
            className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-[13px] font-medium capitalize tabular-nums transition-colors ${
              tab === status ? 'bg-white text-[var(--color-ink)] shadow-xs' : 'text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
            }`}
          >
            {status} ({counts[status]})
          </button>
        ))}
      </div>

      {/* Accounts Table */}
      <section className="overflow-hidden rounded-xl border border-[var(--color-line)] bg-white">
        {visible.length === 0 ? (
          <div className="p-8 text-center text-[14px] text-[var(--color-ink-muted)]">
            No {tab} registrations right now.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[14px]">
              <thead className="border-b border-[var(--color-line)] bg-[var(--color-canvas)] text-[12px] text-[var(--color-ink-subtle)]">
                <tr>
                  <th className="px-5 py-3 font-medium">Name &amp; Contact</th>
                  <th className="px-5 py-3 font-medium">Role</th>
                  <th className="px-5 py-3 font-medium">Credentials / Details</th>
                  <th className="px-5 py-3 font-medium">Registered</th>
                  <th className="px-5 py-3 text-right font-medium">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line)]">
                {visible.map((u) => (
                  <tr key={u.id} className="hover:bg-[var(--color-canvas)]/70">
                    <td className="px-5 py-4">
                      <p className="font-semibold text-[var(--color-ink)]">{u.fullName}</p>
                      <p className="text-[12px] text-[var(--color-ink-muted)]">
                        {u.email} · {u.phone}
                      </p>
                    </td>
                    <td className="px-5 py-4 capitalize text-[var(--color-ink)]">{u.role}</td>
                    <td className="px-5 py-4 text-[13px] text-[var(--color-ink-muted)]">
                      {u.role === 'doctor' ? (
                        <span>
                          {u.specialty} · <span className="font-mono text-[12px]">{u.licenseNumber}</span> · {u.hospital}
                        </span>
                      ) : (
                        <span>
                          Age {u.age ?? '—'} · Blood {u.bloodGroup || 'Unknown'} · ID{' '}
                          <span className="font-mono text-[12px]">{u.patientId}</span>
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-4 font-mono text-[12px] text-[var(--color-ink-subtle)] tabular-nums">
                      {new Date(u.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-5 py-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        {u.approvalStatus !== 'approved' && (
                          <button
                            type="button"
                            disabled={busyId === u.id}
                            onClick={() => void handleDecision(u.id, 'approved')}
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-[var(--color-accent)] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--color-accent-hover)] disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            Approve
                          </button>
                        )}
                        {u.approvalStatus !== 'rejected' && (
                          <button
                            type="button"
                            disabled={busyId === u.id}
                            onClick={() => void handleDecision(u.id, 'rejected')}
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-[var(--color-line-strong)] bg-white px-3 py-1.5 text-[12px] font-medium text-[var(--color-ink-muted)] hover:border-[var(--color-danger)] hover:text-[var(--color-danger)] disabled:opacity-50"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                            Reject
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
