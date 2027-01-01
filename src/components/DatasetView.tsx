import { useMemo, useState } from 'react';
import { Download, Search, Trash2 } from 'lucide-react';
import { useApp } from '../context/AppContext';

export function DatasetView() {
  const { data, deleteDatasetEntry, showToast } = useApp();
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState(data.dataset[0]?.id || '');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return data.dataset;
    return data.dataset.filter((d) =>
      [d.caseTitle, d.category, d.chiefComplaint, d.clinicalAssessment, d.patientName, d.doctorName || '']
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [data.dataset, query]);

  const activeEntry = filtered.find((d) => d.id === selectedId) || filtered[0];

  function exportJson() {
    const blob = new Blob([JSON.stringify(data.dataset, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `swasthyasathi-refined-dataset-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Refined dataset exported as JSON.');
  }

  return (
    <div className="mx-auto max-w-[1160px] space-y-8 px-5 py-8 sm:px-8">
      <header className="flex flex-col gap-4 border-b border-[var(--color-line)] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[var(--color-ink)]">
            Refined Clinical Dataset
          </h1>
          <p className="mt-1 max-w-2xl text-[14px] text-[var(--color-ink-muted)]">
            Structured clinical takeaways distilled from doctor–patient video consultations. Greetings, small talk, and filler words are discarded so only essential medical facts remain.
          </p>
        </div>
        <button
          type="button"
          onClick={exportJson}
          disabled={data.dataset.length === 0}
          className="inline-flex items-center gap-2 self-start whitespace-nowrap rounded-lg border border-[var(--color-line-strong)] bg-white px-4 py-2 text-[13px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)] disabled:opacity-50"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          Export Dataset (JSON)
        </button>
      </header>

      {/* Search */}
      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-ink-subtle)]" aria-hidden="true" />
        <input
          aria-label="Search refined dataset"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search condition, patient, doctor, or category…"
          className="w-full rounded-lg border border-[var(--color-line-strong)] bg-white py-2 pl-9 pr-3.5 text-[14px] focus:border-[var(--color-accent)] focus:outline-none"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-[var(--color-line)] bg-white p-8 text-center text-[14px] text-[var(--color-ink-muted)]">
          No refined clinical entries match your search yet. Complete a video call to add one.
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-2 lg:col-span-5">
            {filtered.map((entry) => {
              const selected = activeEntry?.id === entry.id;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setSelectedId(entry.id)}
                  className={`w-full rounded-xl border p-4 text-left transition-colors ${
                    selected
                      ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)]/50'
                      : 'border-[var(--color-line)] bg-white hover:border-[var(--color-line-strong)]'
                  }`}
                >
                  <p className="text-[12px] text-[var(--color-ink-subtle)] tabular-nums">
                    {entry.category} · {entry.compressionPercent}% noise removed · {new Date(entry.createdAt).toLocaleDateString()}
                  </p>
                  <p className="mt-1 text-[15px] font-semibold text-[var(--color-ink)]">{entry.caseTitle}</p>
                  <p className="mt-1 text-[13px] text-[var(--color-ink-muted)]">
                    {entry.patientName} · {entry.doctorName || 'AI Care'}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-7">
            {activeEntry && (
              <article className="space-y-6 rounded-xl border border-[var(--color-line)] bg-white p-6">
                <div className="flex items-start justify-between gap-4 border-b border-[var(--color-line)] pb-4">
                  <div>
                    <p className="text-[12px] text-[var(--color-ink-subtle)] tabular-nums">
                      {activeEntry.category} · {activeEntry.patientName} · {activeEntry.doctorName || 'Care Team'} · {new Date(activeEntry.createdAt).toLocaleDateString()}
                    </p>
                    <h2 className="mt-1 text-[21px] font-semibold text-[var(--color-ink)]">
                      {activeEntry.caseTitle}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => void deleteDatasetEntry(activeEntry.id)}
                    aria-label={`Delete dataset record ${activeEntry.caseTitle}`}
                    className="rounded-lg p-2 text-[var(--color-ink-subtle)] hover:bg-[var(--color-danger-soft)] hover:text-[var(--color-danger)]"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {/* Compression Metrics Strip */}
                <div className="grid grid-cols-3 gap-4 rounded-lg bg-[var(--color-surface-muted)] p-4 text-[13px]">
                  <div>
                    <p className="text-[11px] text-[var(--color-ink-subtle)]">Raw Speech</p>
                    <p className="font-mono text-[16px] font-semibold text-[var(--color-ink)] tabular-nums">
                      {activeEntry.rawWordCount} words
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[var(--color-ink-subtle)]">Refined Points</p>
                    <p className="font-mono text-[16px] font-semibold text-[var(--color-accent)] tabular-nums">
                      {activeEntry.refinedWordCount} words
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[var(--color-ink-subtle)]">Noise Removed</p>
                    <p className="font-mono text-[16px] font-semibold text-[var(--color-ink)] tabular-nums">
                      {activeEntry.compressionPercent}%
                    </p>
                  </div>
                </div>

                <div className="space-y-4 text-[14px]">
                  <div>
                    <h3 className="text-[12px] font-semibold text-[var(--color-ink-subtle)]">Chief Complaint &amp; Duration</h3>
                    <p className="mt-1 text-[var(--color-ink)]">{activeEntry.chiefComplaint} ({activeEntry.duration})</p>
                  </div>

                  <div>
                    <h3 className="text-[12px] font-semibold text-[var(--color-ink-subtle)]">Key Symptoms</h3>
                    <p className="mt-1 text-[var(--color-ink-muted)]">{activeEntry.symptoms.join(' · ')}</p>
                  </div>

                  <div>
                    <h3 className="text-[12px] font-semibold text-[var(--color-ink-subtle)]">Clinical Assessment</h3>
                    <p className="mt-1 leading-relaxed text-[var(--color-ink)]">{activeEntry.clinicalAssessment}</p>
                  </div>

                  <div>
                    <h3 className="text-[12px] font-semibold text-[var(--color-ink-subtle)]">Actionable Care Plan</h3>
                    <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[var(--color-ink-muted)]">
                      {activeEntry.carePlan.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ul>
                  </div>

                  {activeEntry.medications.length > 0 && (
                    <div>
                      <h3 className="mb-2 text-[12px] font-semibold text-[var(--color-ink-subtle)]">Medications Discussed</h3>
                      <div className="overflow-x-auto border-t border-[var(--color-line)]">
                        <table className="w-full text-left text-[13px]">
                          <thead className="border-b border-[var(--color-line)] text-[12px] text-[var(--color-ink-subtle)]">
                            <tr>
                              <th className="py-2 pr-3 font-medium">Medicine</th>
                              <th className="py-2 pr-3 font-medium">Dose</th>
                              <th className="py-2 pr-3 font-medium">Timing</th>
                              <th className="py-2 font-medium">Purpose</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--color-line)]">
                            {activeEntry.medications.map((m, idx) => (
                              <tr key={`${m.name}-${idx}`}>
                                <td className="py-2.5 pr-3 font-medium text-[var(--color-ink)]">{m.name}</td>
                                <td className="py-2.5 pr-3 font-mono text-[12px] tabular-nums">{m.dose}</td>
                                <td className="py-2.5 pr-3 text-[var(--color-ink-muted)]">{m.timing}</td>
                                <td className="py-2.5 text-[var(--color-ink-muted)]">{m.purpose}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  <div className="grid gap-4 border-t border-[var(--color-line)] pt-4 sm:grid-cols-2">
                    <div>
                      <h3 className="text-[12px] font-semibold text-[var(--color-ink-subtle)]">Follow-Up</h3>
                      <p className="mt-1 text-[var(--color-ink)]">{activeEntry.followUp}</p>
                    </div>
                    <div>
                      <h3 className="text-[12px] font-semibold text-[var(--color-danger)]">Red Flags to Watch</h3>
                      <p className="mt-1 text-[var(--color-ink-muted)]">{activeEntry.redFlags.join(' · ')}</p>
                    </div>
                  </div>

                  <div className="border-t border-[var(--color-line)] pt-3 text-[12px] text-[var(--color-ink-subtle)]">
                    <span className="font-medium text-[var(--color-ink-muted)]">Refinement log: </span>
                    {activeEntry.removedNoiseSummary} · {activeEntry.insuranceNote}
                  </div>
                </div>
              </article>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
