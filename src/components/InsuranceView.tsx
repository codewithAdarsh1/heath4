import { useState } from 'react';
import { AlertTriangle, Bell, CheckCircle2 } from 'lucide-react';
import { calculateInsuranceBalance, detectInsuranceProblems, estimatePatientResponsibility } from '../lib/clinicalEngine';
import { requestBrowserNotificationPermission } from '../lib/notifications';
import { useApp } from '../context/AppContext';

export function InsuranceView() {
  const { data, setActiveView, showToast } = useApp();
  const policy = data.insurance;
  const { remaining, utilizationPercent } = calculateInsuranceBalance(policy);
  const alerts = detectInsuranceProblems(policy);

  const [billAmount, setBillAmount] = useState('4500');
  const [isCovered, setIsCovered] = useState(true);

  const numericBill = Number(billAmount) || 0;
  const estimate = estimatePatientResponsibility(numericBill, policy, isCovered);

  async function handleEnableAlerts() {
    const perm = await requestBrowserNotificationPermission();
    if (perm === 'granted') {
      showToast('Insurance problem alerts turned on.');
    } else if (perm === 'denied') {
      showToast('Enable notifications in browser settings to receive policy alerts.');
    }
  }

  return (
    <div className="mx-auto max-w-[1160px] space-y-8 px-5 py-8 sm:px-8">
      <header className="flex flex-col gap-4 border-b border-[var(--color-line)] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[12px] font-medium text-[var(--color-accent)]">Nepal Health Insurance</p>
          <h1 className="mt-0.5 text-[28px] font-semibold tracking-[-0.02em] text-[var(--color-ink)]">
            Insurance Coverage
          </h1>
          <p className="mt-1 text-[14px] text-[var(--color-ink-muted)]">
            {policy.provider} · {policy.planName} · Policy {policy.policyNumber || 'Not added'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleEnableAlerts()}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--color-line)] bg-white px-4 py-2 text-[13px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)]"
          >
            <Bell className="h-3.5 w-3.5 text-[var(--color-accent)]" aria-hidden="true" />
            Policy alerts
          </button>
          <button
            type="button"
            onClick={() => setActiveView('records')}
            className="whitespace-nowrap rounded-full bg-[var(--color-accent)] px-4 py-2 text-[13px] font-medium text-white hover:bg-[var(--color-accent-hover)]"
          >
            Upload Policy or Bill
          </button>
        </div>
      </header>

      {/* Automatic Nepal Insurance Problem Alerts */}
      {alerts.length > 0 ? (
        <section aria-label="Insurance policy alerts" className="space-y-2.5">
          {alerts.map((alert) => (
            <div
              key={alert.id}
              className={`flex items-start gap-3 rounded-2xl px-5 py-4 text-[14px] ${
                alert.severity === 'critical'
                  ? 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
                  : 'bg-[#fffbeb] text-[#92400e]'
              }`}
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">{alert.title}</p>
                <p className="mt-0.5 text-[13px] opacity-90">{alert.detail}</p>
              </div>
            </div>
          ))}
        </section>
      ) : (
        <div className="flex items-center gap-2.5 rounded-2xl bg-[#eef6f3] px-5 py-3.5 text-[13px] text-[var(--color-accent)]">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>No policy problems detected. Your Nepal coverage is active with NPR {remaining.toLocaleString()} left this year.</span>
        </div>
      )}

      {/* Plain-English Interpretation */}
      <section className="rounded-xl border border-[var(--color-line)] bg-white p-6 space-y-5">
        <div>
          <p className="text-[12px] font-medium text-[var(--color-accent)]">Plain-language policy interpretation</p>
          <p className="mt-2 max-w-3xl text-[16px] leading-relaxed text-[var(--color-ink)]">
            {policy.plainSummary}
          </p>
        </div>

        {/* Utilization bar */}
        <div className="space-y-2 border-t border-[var(--color-line)] pt-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-[13px]">
            <span className="font-medium text-[var(--color-ink)]">Annual Limit Used</span>
            <span className="font-mono text-[13px] text-[var(--color-ink-muted)] tabular-nums">
              NPR {policy.usedAmount.toLocaleString()} of NPR {policy.annualLimit.toLocaleString()} ({utilizationPercent}%)
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--color-surface-muted)]">
            <div
              className="h-full rounded-full bg-[var(--color-accent)] transition-transform"
              style={{ width: `${Math.max(2, utilizationPercent)}%` }}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-6 border-t border-[var(--color-line)] pt-5 sm:grid-cols-4">
          <div>
            <p className="text-[12px] text-[var(--color-ink-subtle)]">Remaining Balance</p>
            <p className="mt-1 font-mono text-[20px] font-semibold text-[var(--color-ink)] tabular-nums">
              NPR {remaining.toLocaleString()}
            </p>
          </div>
          <div>
            <p className="text-[12px] text-[var(--color-ink-subtle)]">Patient Copay</p>
            <p className="mt-1 font-mono text-[20px] font-semibold text-[var(--color-ink)] tabular-nums">
              {policy.copayPercent}%
            </p>
          </div>
          <div>
            <p className="text-[12px] text-[var(--color-ink-subtle)]">Deductible</p>
            <p className="mt-1 font-mono text-[20px] font-semibold text-[var(--color-ink)] tabular-nums">
              NPR {policy.deductible.toLocaleString()}
            </p>
          </div>
          <div>
            <p className="text-[12px] text-[var(--color-ink-subtle)]">Valid Until</p>
            <p className="mt-1 font-mono text-[20px] font-semibold text-[var(--color-ink)] tabular-nums">
              {policy.validUntil || 'Active'}
            </p>
          </div>
        </div>
      </section>

      {/* Coverage vs Exclusions + Estimator */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="space-y-6 rounded-xl border border-[var(--color-line)] bg-white p-6 lg:col-span-7">
          <div>
            <h2 className="text-[16px] font-semibold text-[var(--color-ink)]">Covered Services</h2>
            <ul className="mt-3 divide-y divide-[var(--color-line)] text-[14px] text-[var(--color-ink-muted)]">
              {policy.coveredServices.map((item) => (
                <li key={item} className="flex items-start justify-between gap-4 py-2.5">
                  <span>{item}</span>
                  <span className="shrink-0 text-[12px] font-medium text-[var(--color-accent)]">Covered</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="border-t border-[var(--color-line)] pt-5">
            <h2 className="text-[16px] font-semibold text-[var(--color-ink)]">Not Covered (Exclusions)</h2>
            <ul className="mt-3 divide-y divide-[var(--color-line)] text-[14px] text-[var(--color-ink-muted)]">
              {policy.exclusions.map((item) => (
                <li key={item} className="flex items-start justify-between gap-4 py-2.5">
                  <span>{item}</span>
                  <span className="shrink-0 text-[12px] font-medium text-[var(--color-danger)]">Excluded</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="rounded-xl border border-[var(--color-line)] bg-white p-6 lg:col-span-5 space-y-5">
          <div>
            <h2 className="text-[16px] font-semibold text-[var(--color-ink)]">Out-of-Pocket Bill Estimator</h2>
            <p className="mt-1 text-[13px] text-[var(--color-ink-muted)]">
              Check roughly how much you pay for a doctor visit, X-ray, or hospital invoice.
            </p>
          </div>

          <div className="space-y-4">
            <div>
              <label htmlFor="est-bill-amt" className="block text-[13px] font-medium text-[var(--color-ink)]">
                Estimated Bill (NPR)
              </label>
              <input
                id="est-bill-amt"
                type="number"
                min="0"
                step="100"
                value={billAmount}
                onChange={(e) => setBillAmount(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[var(--color-line-strong)] px-3.5 py-2 font-mono text-[15px] tabular-nums focus:border-[var(--color-accent)] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-[var(--color-surface-muted)] p-1">
              <button
                type="button"
                onClick={() => setIsCovered(true)}
                className={`flex-1 rounded-md py-1.5 text-[13px] font-medium ${
                  isCovered ? 'bg-white text-[var(--color-ink)] shadow-xs' : 'text-[var(--color-ink-muted)]'
                }`}
              >
                Covered Service
              </button>
              <button
                type="button"
                onClick={() => setIsCovered(false)}
                className={`flex-1 rounded-md py-1.5 text-[13px] font-medium ${
                  !isCovered ? 'bg-white text-[var(--color-ink)] shadow-xs' : 'text-[var(--color-ink-muted)]'
                }`}
              >
                Excluded Service
              </button>
            </div>
          </div>

          <div className="space-y-3 border-t border-[var(--color-line)] pt-4 text-[14px]">
            <div className="flex justify-between">
              <span className="text-[var(--color-ink-muted)]">Insurer Estimated Share</span>
              <span className="font-mono font-semibold text-[var(--color-accent)] tabular-nums">
                NPR {estimate.insurerPays.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--color-ink-muted)]">Your Estimated Share</span>
              <span className="font-mono font-semibold text-[var(--color-ink)] tabular-nums">
                NPR {estimate.patientPays.toLocaleString()}
              </span>
            </div>
            <div className="flex justify-between border-t border-[var(--color-line)] pt-3">
              <span className="text-[var(--color-ink-muted)]">Remaining After Claim</span>
              <span className="font-mono font-medium text-[var(--color-ink)] tabular-nums">
                NPR {estimate.remainingAfter.toLocaleString()}
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Nepal Claim Checklist */}
      <section className="rounded-xl border border-[var(--color-line)] bg-white p-6">
        <h2 className="text-[15px] font-semibold text-[var(--color-ink)]">Nepal Claim Checklist (HIB &amp; Private Policies)</h2>
        <ul className="mt-3 grid gap-2 text-[13px] text-[var(--color-ink-muted)] sm:grid-cols-2">
          <li>• Ask for the doctor’s NMC registration number and diagnosis on the prescription.</li>
          <li>• Keep itemized hospital, lab, and pharmacy invoices in NPR.</li>
          <li>• Check referral requirements if using Nepal Health Insurance Board (HIB) first-point hospitals.</li>
          <li>• Submit outpatient and X-ray claims within your insurer’s claim window.</li>
        </ul>
      </section>
    </div>
  );
}
