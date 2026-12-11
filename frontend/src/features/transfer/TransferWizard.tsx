import { useState } from 'react';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { errText } from '../../lib/errors';
import { Modal } from '../../components/Modal';
import { ACCEPT, readFiles } from './readFiles';
import { DISCLAIMER, SOURCES, type TransferSource } from './sources';
import { useTransfer, type Transfer } from './useTransfer';
import { CheckStep, MatchStep } from './ReviewSteps';
import { ImportStep } from './ImportStep';
import './transfer.css';

const STEPS = ['Where from', 'Add files', 'Match columns', 'Check', 'Bring it in'];

interface Props {
  onClose: () => void;
  /** Shown on its own after sign-up, so the first screen says what it is and how to leave. */
  isOffer?: boolean;
}

/** Brings a lab's data in from another app or a spreadsheet. Nothing is saved until the last step, and an import can be undone. */
export default function TransferWizard({ onClose, isOffer }: Props) {
  const { token } = useAuth();
  const t = useTransfer(token);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);

  const busyDo = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast.error(errText(e)); } finally { setBusy(false); } };
  const importing = t.progress !== null;
  const hasWork = t.datasets.length > 0 && !t.outcomes.length;
  const close = () => {
    if (importing) { toast('Wait until the import finishes. Closing now would leave it half done.'); return; }
    if (hasWork && !window.confirm('Close without bringing the data in? Your files stay on your computer.')) return;
    onClose();
  };

  return (
    <Modal isOpen onClose={close} title="Move your data in" size="xl">
      <ol className="tw-steps" aria-label="Steps">
        {STEPS.map((label, i) => <li key={label} data-state={i < step ? 'done' : undefined} aria-current={i === step ? 'step' : undefined}>{i + 1}. {label}</li>)}
      </ol>
      {step === 0 && <SourceStep isOffer={isOffer} onSkip={onClose} onPick={(s) => { t.setSource(s); setStep(1); }} />}
      {step === 1 && t.source && <FilesStep t={t} source={t.source} busy={busy} busyDo={busyDo} onBack={() => setStep(0)} onNext={() => setStep(2)} />}
      {step === 2 && <MatchStep t={t} busy={busy} onBack={() => setStep(1)} onNext={() => busyDo(async () => { await t.findExisting(); setStep(3); })} />}
      {step === 3 && <CheckStep t={t} onBack={() => setStep(2)} onNext={() => { setStep(4); void busyDo(t.runImport); }} />}
      {step === 4 && <ImportStep t={t} onClose={onClose} />}
    </Modal>
  );
}

function SourceStep({ isOffer, onPick, onSkip }: { isOffer?: boolean; onPick: (s: TransferSource) => void; onSkip: () => void }) {
  return (
    <>
      <p className="tw-lead">
        {isOffer ? 'Already keep your samples, stock or orders somewhere else? Bring them with you. ' : ''}
        Choose where your data is now. Nothing is saved until you have checked it, your old app is not touched, and you can undo the whole import.
      </p>
      <div className="tw-sources">
        {SOURCES.map((s) => <button key={s.id} type="button" className="tw-source" data-generic={['spreadsheet', 'other'].includes(s.id) || undefined} onClick={() => onPick(s)}>{s.name}</button>)}
      </div>
      <div className="tw-actions">
        <span className="tw-note">{DISCLAIMER}</span>
        {isOffer && <button type="button" className="btn btn-secondary" onClick={onSkip}>Not now</button>}
      </div>
    </>
  );
}

interface FilesProps { t: Transfer; source: TransferSource; busy: boolean; busyDo: (fn: () => Promise<void>) => Promise<void>; onBack: () => void; onNext: () => void }

function FilesStep({ t, source, busy, busyDo, onBack, onNext }: FilesProps) {
  const [over, setOver] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const load = (files: File[]) => files.length && busyDo(async () => {
    const r = await readFiles(files);
    t.addTables(r.tables);
    setErrors(r.errors);
  });
  const generic = source.id === 'spreadsheet' || source.id === 'other';
  return (
    <>
      <div className="tw-split">
        <section aria-labelledby="tw-how">
          <h3 id="tw-how" style={{ fontSize: 16, marginBottom: 12 }}>{generic ? 'Get your files ready' : `Export from ${source.name}`}</h3>
          <ol className="tw-how">
            {source.steps.map((s) => <li key={s}>{s}</li>)}
            {source.notebook && <li>Notebook pages: {source.notebook} Text is brought over; pictures stay in your original files.</li>}
          </ol>
          {!generic && <p className="tw-note" style={{ marginTop: 14 }}>Menu names can change. Export only data your lab owns and is allowed to move.</p>}
        </section>
        <section>
          <label className="tw-drop" data-over={over}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); void load([...e.dataTransfer.files]); }}>
            <strong>{busy ? 'Reading your files…' : 'Drop your files here, or choose them'}</strong>
            <span className="tw-note">Excel, CSV, PDF, HTML, text. Add as many as you like.<br />They are read on this computer first.</span>
            <input type="file" multiple accept={ACCEPT} style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} disabled={busy}
              onChange={(e) => { void load([...(e.target.files ?? [])]); e.target.value = ''; }} />
          </label>
          {errors.map((e) => <p key={e} className="tw-bad" role="alert" style={{ fontSize: 13, marginTop: 10 }}>{e}</p>)}
          {t.datasets.length > 0 && (
            <ul style={{ listStyle: 'none', padding: 0, margin: '14px 0 0', display: 'grid', gap: 8 }}>
              {t.datasets.map((d) => (
                <li key={d.key} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14 }}>
                  <span style={{ flex: 1, overflowWrap: 'anywhere' }}><strong>{d.name}</strong> <span className="tw-note">{d.rows.length.toLocaleString()} {d.rows.length === 1 ? 'row' : 'rows'}{d.file.startsWith(d.name) ? '' : `, from ${d.file}`}</span></span>
                  <button type="button" className="btn btn-sm btn-secondary" aria-label={`Remove ${d.name}`} onClick={() => t.removeDataset(d.key)}>Remove</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <div className="tw-actions">
        <button type="button" className="btn btn-secondary" onClick={onBack}>Back</button>
        <button type="button" className="btn btn-primary" disabled={busy || !t.datasets.length} onClick={onNext}>Next: match columns</button>
      </div>
    </>
  );
}
