import { useRef, useState } from 'react';
import { Download, FileText, RefreshCw, Trash2, Upload } from 'lucide-react';
import { CV_ACCEPT, CV_TYPES, formatBytes, type DocumentsPayload } from '@delta-hrms/shared';
import { LoadError, SkeletonLines } from '../../components/states';
import { Confirm } from '../../components/ui';
import { useMe } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { api, download, messageOf, upload } from '../../lib/api';
import { shortDate } from '../../lib/format';
import { useLoad } from '../../lib/useLoad';

/** What a chosen file looks like it is, by its name or type, to refuse the obvious before sending. The API checks the bytes. */
const looksLikeCv = (file: File) => Object.keys(CV_TYPES).includes(file.type) || /\.(pdf|docx?)$/i.test(file.name);

/**
 * A person's documents: their CV, to download, and for HR and Admin to add, replace or remove.
 * Shown only to HR, Admin and the person themself; the API refuses anyone else.
 */
export function PersonDocuments({ person, mayChange, mine }: { person: { id: string; name: string }; mayChange: boolean; mine: boolean }) {
  const { company } = useMe();
  const toast = useToast();
  const documents = useLoad<DocumentsPayload>(`/employees/${person.id}/documents`);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'upload' | 'download' | null>(null);
  /** How much of the file being sent has gone, from 0 to 1. */
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);

  const send = async (file: File | undefined) => {
    setError('');
    if (!file) return;
    if (!looksLikeCv(file)) {
      setError('Choose a PDF or a Word document (.docx or .doc).');
      return;
    }
    const limit = documents.data?.cvMaxBytes;
    if (limit && file.size > limit) {
      setError(`That file is ${formatBytes(file.size)}. A CV can be at most ${formatBytes(limit)}: save it as a smaller PDF.`);
      return;
    }
    setBusy('upload');
    setProgress(0);
    try {
      await upload(`/employees/${person.id}/cv`, file, { name: file.name, onProgress: setProgress });
      toast(documents.data?.cv ? 'The CV is replaced.' : 'The CV is added.');
      documents.reload();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setBusy('download');
    try {
      await download(`/employees/${person.id}/cv`);
    } catch (failure) {
      toast(messageOf(failure), 'error');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    try {
      await api.delete(`/employees/${person.id}/cv`);
      toast('The CV is removed.');
    } catch (failure) {
      toast(messageOf(failure), 'error');
    }
    documents.reload();
  };

  const cv = documents.data?.cv;
  const percent = Math.round(progress * 100);
  /** While a CV is going: how far it has got, said and drawn. At the end, the API is still checking it. */
  const sending = busy === 'upload' && (
    <div className="upload-progress" role="progressbar" aria-label="Sending the CV" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <span style={{ width: `${percent}%` }} />
    </div>
  );
  const sendingLabel = percent < 100 ? `Uploading… ${percent}%` : 'Checking…';
  return (
    <>
      <h3 className="subhead">Documents</h3>
      <input ref={input} type="file" accept={CV_ACCEPT} hidden onChange={(e) => void send(e.target.files?.[0])} onClick={(e) => (e.currentTarget.value = '')} />
      {documents.error ? (
        <LoadError message={documents.error} onRetry={documents.reload} />
      ) : !documents.data ? (
        <SkeletonLines lines={2} />
      ) : cv ? (
        <div className="doc-row">
          <span className="doc-icon" aria-hidden="true">
            <FileText size={20} />
          </span>
          <div className="doc-main">
            <b>CV</b>
            <span title={cv.name}>{cv.name}</span>
            <span className="cell-sub">
              {formatBytes(cv.size)} · added {shortDate(cv.uploadedAt, company.timeZone)}
              {cv.uploadedBy ? ` by ${cv.uploadedBy.name}` : ''}
            </span>
          </div>
          <div className="doc-actions">
            <button type="button" className="btn ghost sm" onClick={() => void save()} disabled={busy !== null} aria-label={`Download the CV, ${cv.name}`}>
              <Download size={15} /> {busy === 'download' ? 'Downloading…' : 'Download'}
            </button>
            {mayChange && (
              <>
                <button type="button" className="btn ghost sm" onClick={() => input.current?.click()} disabled={busy !== null}>
                  <RefreshCw size={15} /> {busy === 'upload' ? sendingLabel : 'Replace'}
                </button>
                <button type="button" className="icon-btn sm" onClick={() => setRemoving(true)} disabled={busy !== null} aria-label="Remove the CV" title="Remove the CV">
                  <Trash2 size={16} />
                </button>
              </>
            )}
          </div>
          {sending}
        </div>
      ) : mayChange ? (
        <button
          type="button"
          className="dropzone compact"
          onClick={() => input.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void send(e.dataTransfer.files[0]);
          }}
          disabled={busy !== null}
        >
          <Upload size={18} aria-hidden="true" />
          <span>
            <b>{busy === 'upload' ? sendingLabel : 'Upload a CV'}</b>
            <span className="muted"> PDF or Word, up to {formatBytes(documents.data.cvMaxBytes)}. Drop it here or click.</span>
          </span>
          {sending}
        </button>
      ) : (
        <p className="muted">{mine ? 'HR has not added your CV.' : 'No CV yet.'}</p>
      )}
      {error && (
        <p className="field-error" role="alert" style={{ marginTop: 10 }}>
          {error}
        </p>
      )}
      {removing && cv && <Confirm title="Remove the CV?" body={`${cv.name} will be deleted from ${person.name}’s record. This cannot be undone.`} confirmLabel="Remove CV" onConfirm={() => void remove()} onClose={() => setRemoving(false)} />}
    </>
  );
}
