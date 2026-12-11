import { useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import toast from 'react-hot-toast';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { useAuth } from '../../context/AuthContext';
import { errText } from '../../lib/errors';
import './records.css';

const MAX_MB = 20;
type Kind = 'request' | 'inventory';
interface FileRow { id: Id<'attachments'>; filename: string; size: number; at: number; by: string; url: string | null; canRemove: boolean }

const sizeText = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Uploads files to one request or stock item. Says which ones failed and carries on with the rest. */
export function useAttach(): (kind: Kind, id: string, files: File[]) => Promise<number> {
  const { token } = useAuth();
  const makeUrl = useMutation(api.attachedFiles.uploadUrl);
  const add = useMutation(api.attachedFiles.add);
  return async (kind, id, files) => {
    let saved = 0;
    for (const file of files) {
      try {
        if (file.size > MAX_MB * 1_048_576) throw new Error(`it is over ${MAX_MB} MB`);
        const res = await fetch(await makeUrl({ token: token! }), { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
        if (!res.ok) throw new Error('the upload did not finish');
        const { storageId } = (await res.json()) as { storageId: Id<'_storage'> };
        await add({ token: token!, entity_type: kind, entity_id: id, storage_id: storageId, filename: file.name });
        saved++;
      } catch (e) { toast.error(`${file.name} was not added: ${errText(e)}`); }
    }
    return saved;
  };
}

export function FileList({ kind, id, files, hint }: { kind: Kind; id: string; files: FileRow[]; hint: string }) {
  const { token } = useAuth();
  const attach = useAttach();
  const remove = useMutation(api.attachedFiles.remove);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const choose = async (list: FileList_) => {
    setBusy(true);
    await attach(kind, id, Array.from(list ?? []));
    if (input.current) input.current.value = '';
    setBusy(false);
  };
  const drop = async (f: FileRow) => {
    if (!window.confirm(`Remove ${f.filename}? This can't be undone.`)) return;
    try { await remove({ token: token!, id: f.id }); } catch (e) { toast.error(errText(e)); }
  };
  return (
    <div>
      {files.length === 0 ? <p className="rec-empty">{hint}</p> : (
        <ul className="rec-list">
          {files.map((f) => (
            <li key={f.id}>
              <span className="grow">{f.url ? <a href={f.url} target="_blank" rel="noopener noreferrer">{f.filename}</a> : f.filename}<br /><span className="rec-muted">{sizeText(f.size)}, added by {f.by} on {new Date(f.at).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span></span>
              {f.canRemove && <button className="rec-link" onClick={() => void drop(f)} aria-label={`Remove ${f.filename}`}>Remove</button>}
            </li>
          ))}
        </ul>
      )}
      <input ref={input} type="file" multiple hidden onChange={(e) => void choose(e.target.files)} />
      <button className="btn btn-sm btn-secondary" style={{ marginTop: 10 }} disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Adding…' : 'Add files'}</button>
    </div>
  );
}
type FileList_ = globalThis.FileList | null;
