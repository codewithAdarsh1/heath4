import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { FileUp, AlertCircle } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { DOCUMENT_KIND_META } from '../lib/clinicalEngine';
import type { InterpretedDocument } from '../lib/types';

const STATUS_STYLE: Record<string, { label: string; cls: string }> = {
  normal: { label: 'Normal', cls: 'text-[#0f6e56]' },
  attention: { label: 'Attention', cls: 'text-[#b45309]' },
  critical: { label: 'Critical', cls: 'text-[#be123c]' },
  info: { label: 'Note', cls: 'text-[#1d4ed8]' },
};

export function RecordsVaultView() {
  const { data, interpretDocument } = useApp();
  const [textNote, setTextNote] = useState('');
  const [fileName, setFileName] = useState('');
  const [mimeType, setMimeType] = useState('');
  const [base64Data, setBase64Data] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [lastDetected, setLastDetected] = useState<InterpretedDocument | null>(null);
  const [activeDocId, setActiveDocId] = useState<string>(data.documents[0]?.id || '');
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeDoc = data.documents.find((d) => d.id === activeDocId) || data.documents[0];

  function loadSelectedFile(file: File | undefined) {
    if (!file) return;
    setUploadError(null);
    setFileName(file.name);
    setMimeType(file.type || 'application/octet-stream');
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setBase64Data(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleInterpretSubmit(e: FormEvent) {
    e.preventDefault();
    if (!base64Data && !textNote.trim()) {
      setUploadError('Choose a photo, X-ray, PDF, or paste notes first.');
      return;
    }
    setSubmitting(true);
    setUploadError(null);
    try {
      // Automatically detects X-ray, lab report, prescription, profile, insurance, or bill
      const created = await interpretDocument({
        kind: 'auto',
        fileName: fileName || 'uploaded_record.txt',
        mimeType,
        base64Data,
        textNote,
      });
      setLastDetected(created);
      setActiveDocId(created.id);
      setBase64Data('');
      setFileName('');
      setMimeType('');
      setTextNote('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Could not read that file right now.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-[780px] space-y-8 px-5 py-10 sm:px-6">
      <header className="text-center">
        <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-[var(--color-ink)]">
          Upload any health file
        </h1>
        <p className="mx-auto mt-1.5 max-w-md text-[15px] text-[var(--color-ink-muted)]">
          Just drop an X-ray, lab report, prescription, ID card, bill, or insurance policy. We detect what it is automatically.
        </p>
      </header>

      {/* Single Automatic Dropzone — ZERO manual category picker */}
      <form
        onSubmit={handleInterpretSubmit}
        className="space-y-4 rounded-3xl bg-white p-6 shadow-[0_0_0_1px_#e9eeec] sm:p-7"
      >
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            loadSelectedFile(e.dataTransfer.files?.[0]);
          }}
          className={`flex flex-col items-center justify-center rounded-2xl border border-dashed px-5 py-9 text-center transition-colors ${
            dragOver
              ? 'border-[var(--color-accent)] bg-[var(--color-accent-soft)]'
              : 'border-[var(--color-line-strong)] bg-[#fafbfb]'
          }`}
        >
          <FileUp className="mb-3 h-7 w-7 text-[var(--color-accent)]" aria-hidden="true" />
          <p className="text-[15px] font-medium text-[var(--color-ink)]">
            {fileName ? fileName : 'Drop any photo, X-ray, or PDF here'}
          </p>
          <p className="mt-1 text-[13px] text-[var(--color-ink-subtle)]">
            Auto-detects scan · lab report · prescription · profile · insurance · bill
          </p>

          <input
            ref={fileInputRef}
            id="auto-file-input"
            type="file"
            accept="image/*,application/pdf"
            onChange={(e) => loadSelectedFile(e.target.files?.[0])}
            className="sr-only"
          />
          <label
            htmlFor="auto-file-input"
            className="mt-4 inline-flex cursor-pointer items-center rounded-full border border-[var(--color-line-strong)] bg-white px-5 py-2 text-[13px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)]"
          >
            {fileName ? 'Choose different file' : 'Choose file'}
          </label>
        </div>

        <input
          aria-label="Optional note or pasted text"
          value={textNote}
          onChange={(e) => setTextNote(e.target.value)}
          placeholder="Or paste text from a report or insurance sheet (optional)…"
          className="h-11 w-full rounded-full border border-[var(--color-line)] bg-[#fafbfb] px-4 text-[14px] text-[var(--color-ink)] placeholder:text-[var(--color-ink-subtle)] focus:border-[var(--color-accent)] focus:bg-white focus:outline-none"
        />

        {uploadError && (
          <div className="flex items-center gap-2 rounded-2xl bg-[var(--color-danger-soft)] px-4 py-2.5 text-[13px] text-[var(--color-danger)]">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{uploadError}</span>
          </div>
        )}

        {lastDetected && (
          <div className="rounded-2xl bg-[var(--color-accent-soft)] px-4 py-3 text-[13px] text-[var(--color-accent)]">
            Automatically detected as <strong>{DOCUMENT_KIND_META[lastDetected.kind].labelEn}</strong> — {lastDetected.problemTitle}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || (!base64Data && !textNote.trim())}
          className="h-11 w-full rounded-full bg-[var(--color-accent)] text-[14px] font-medium text-white transition-colors hover:bg-[var(--color-accent-hover)] disabled:opacity-50"
        >
          {submitting ? 'Detecting & reading…' : 'Read automatically'}
        </button>
      </form>

      {/* Clean Saved Records List */}
      <section className="space-y-3">
        <h2 className="px-1 text-[16px] font-semibold text-[var(--color-ink)]">
          Your saved files ({data.documents.length})
        </h2>

        <div className="space-y-2.5">
          {data.documents.map((doc) => {
            const selected = activeDoc?.id === doc.id;
            return (
              <div
                key={doc.id}
                className="overflow-hidden rounded-3xl bg-white shadow-[0_0_0_1px_#e9eeec]"
              >
                <button
                  type="button"
                  onClick={() => setActiveDocId(selected ? '' : doc.id)}
                  aria-expanded={selected}
                  className="flex w-full items-center justify-between gap-4 px-6 py-4 text-left"
                >
                  <div className="min-w-0">
                    <p className="text-[12px] text-[var(--color-accent)] tabular-nums">
                      Auto-detected · {DOCUMENT_KIND_META[doc.kind].labelEn} · {new Date(doc.uploadedAt).toLocaleDateString()}
                    </p>
                    <p className="mt-0.5 truncate text-[16px] font-semibold text-[var(--color-ink)]">
                      {doc.problemTitle}
                    </p>
                  </div>
                  <span className="shrink-0 text-[13px] font-medium text-[var(--color-ink-subtle)]">
                    {selected ? 'Hide' : 'Open'}
                  </span>
                </button>

                {selected && (
                  <div className="space-y-5 border-t border-[#edf1ef] px-6 py-5">
                    {doc.previewUrl && (
                      <div className="overflow-hidden rounded-2xl bg-[#0f172a]">
                        <img
                          src={doc.previewUrl}
                          alt={doc.problemTitle}
                          referrerPolicy="no-referrer"
                          className="max-h-[320px] w-full object-contain"
                        />
                      </div>
                    )}

                    <p className="text-[15px] leading-relaxed text-[var(--color-ink)]">
                      {doc.plainLanguageExplanation}
                    </p>

                    {doc.keyFindings.length > 0 && (
                      <ul className="divide-y divide-[#edf1ef] text-[14px]">
                        {doc.keyFindings.map((f, i) => {
                          const st = STATUS_STYLE[f.status] || STATUS_STYLE.info;
                          return (
                            <li key={`${f.label}-${i}`} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5">
                              <div>
                                <span className="font-medium text-[var(--color-ink)]">{f.label}</span>
                                <span className="ml-2 text-[13px] text-[var(--color-ink-muted)]">{f.note}</span>
                              </div>
                              <div className="flex items-center gap-3 tabular-nums">
                                <span className="font-mono text-[13px] text-[var(--color-ink)]">{f.value}</span>
                                <span className={`text-[12px] font-medium ${st.cls}`}>{st.label}</span>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
