import { useRef, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { formatBytes, IMPORT_COLUMNS, IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, importTemplateCsv, toCsv, type ImportCheckPayload, type ImportResultPayload } from '@delta-hrms/shared';
import { Badge, Modal } from '../../components/ui';
import { api, messageOf, saveBlob } from '../../lib/api';
import { dayDate } from '../../lib/format';

type Step = { kind: 'choose' } | { kind: 'checked'; fileName: string; csv: string; check: ImportCheckPayload } | { kind: 'done'; fileName: string; result: ImportResultPayload };

/**
 * Reads a chosen file as text. Excel's "CSV UTF-8" is read as it is; a file saved as plain
 * "CSV" by an older Excel is in the Windows code page, which UTF-8 cannot read, and is read
 * in that instead, so names with accents come through.
 */
async function textOf(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  const utf8 = new TextDecoder('utf-8').decode(bytes);
  return utf8.includes('�') ? new TextDecoder('windows-1252').decode(bytes) : utf8;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Adding many people at once from a spreadsheet. The file is checked first, row by row; the
 * people are added only when every row is right, and each one's temporary password is shown
 * once at the end, as when one person is added.
 */
export function ImportDialog({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>({ kind: 'choose' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [copied, setCopied] = useState(false);

  const choose = async (file: File | undefined) => {
    setError('');
    if (!file) return;
    if (/\.(xlsx|xls|xlsm|ods|numbers)$/i.test(file.name)) {
      setError('That is a spreadsheet workbook. In Excel, choose File → Save As → “CSV UTF-8 (Comma delimited)”, and choose the .csv file it saves.');
      return;
    }
    if (file.size > IMPORT_MAX_BYTES) {
      setError(`That file is ${formatBytes(file.size)}, too big for a list of people. Import at most ${IMPORT_MAX_ROWS} at a time.`);
      return;
    }
    setBusy(true);
    try {
      const csv = await textOf(file);
      const check = await api.post<ImportCheckPayload>('/employees/import/check', { csv, fileName: file.name });
      setStep({ kind: 'checked', fileName: file.name, csv, check });
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  };

  const importAll = async () => {
    if (step.kind !== 'checked') return;
    setBusy(true);
    setError('');
    try {
      const result = await api.post<ImportResultPayload>('/employees/import', { csv: step.csv, fileName: step.fileName });
      setStep({ kind: 'done', fileName: step.fileName, result });
      onImported();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  };

  const signInDetails = (result: ImportResultPayload) => toCsv([['Name', 'Email', 'Employee code', 'Temporary password'], ...result.created.map((c) => [c.employee.name, c.employee.email, c.employee.code, c.temporaryPassword])]);
  const copyAll = async (result: ImportResultPayload) => {
    try {
      await navigator.clipboard.writeText(result.created.map((c) => `${c.employee.name}\t${c.employee.email}\t${c.temporaryPassword}`).join('\n'));
      setCopied(true);
    } catch {
      // No clipboard access: the passwords are on screen and in the download.
    }
  };

  const chooser = (
    <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={(e) => void choose(e.target.files?.[0])} onClick={(e) => (e.currentTarget.value = '')} />
  );
  const errorLine = error && (
    <p className="field-error" role="alert" style={{ marginTop: 12 }}>
      {error}
    </p>
  );

  if (step.kind === 'done') {
    const { result } = step;
    return (
      <Modal
        title={`${plural(result.created.length, 'person is', 'people are')} added`}
        onClose={onClose}
        width={820}
        footer={
          <>
            <button type="button" className="btn ghost on-surface" onClick={() => void copyAll(result)}>
              {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? 'Copied' : 'Copy all'}
            </button>
            <button type="button" className="btn ghost on-surface" onClick={() => saveBlob(new Blob([signInDetails(result)], { type: 'text/csv;charset=utf-8' }), 'sign-in details.csv')}>
              <Download size={16} /> Download sign-in details
            </button>
            <button type="button" className="btn" onClick={onClose}>
              Done
            </button>
          </>
        }
      >
        <div className="import-done">
          <CheckCircle2 size={22} aria-hidden="true" />
          <p>
            Everyone in <b>{step.fileName}</b> is in the HRMS, invited. Give each person their temporary password privately: they sign in with their email and then choose their own.
          </p>
        </div>
        <div className="table-wrap import-table">
          <table className="table compact">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Email</th>
                <th scope="col">Code</th>
                <th scope="col">Temporary password</th>
              </tr>
            </thead>
            <tbody>
              {result.created.map((c) => (
                <tr key={c.employee.id}>
                  <td>{c.employee.name}</td>
                  <td>{c.employee.email}</td>
                  <td className="nowrap">{c.employee.code}</td>
                  <td>
                    <code className="secret inline">{c.temporaryPassword}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="note" style={{ marginTop: 14 }}>
          Shown only once. If one is lost, open that person and use “Reset password”. Delete the downloaded list once everyone has signed in.
        </p>
      </Modal>
    );
  }

  if (step.kind === 'checked') {
    const { check } = step;
    const problems = check.rows.length - check.ready;
    // Rows with problems first, so they are seen without scrolling; each keeps its row number.
    const rows = [...check.rows].sort((a, b) => Number(b.problems.length > 0) - Number(a.problems.length > 0) || a.line - b.line);
    return (
      <Modal
        title="Check the people to add"
        onClose={onClose}
        width={980}
        footer={
          <>
            {chooser}
            <button type="button" className="btn ghost on-surface" onClick={() => input.current?.click()} disabled={busy}>
              <Upload size={16} /> {problems > 0 ? 'Choose the corrected file' : 'Choose another file'}
            </button>
            <button type="button" className="btn" onClick={() => void importAll()} disabled={busy || problems > 0}>
              {busy ? 'Adding…' : `Add ${plural(check.rows.length, 'person', 'people')}`}
            </button>
          </>
        }
      >
        <div className={`import-summary${problems > 0 ? ' warn' : ''}`} role="status">
          {problems > 0 ? <AlertTriangle size={20} aria-hidden="true" /> : <CheckCircle2 size={20} aria-hidden="true" />}
          <div>
            <b>{problems > 0 ? `${plural(problems, 'row needs', 'rows need')} correcting` : `All ${plural(check.rows.length, 'person is', 'people are')} ready to add`}</b>
            <span>
              {step.fileName} · {plural(check.rows.length, 'person', 'people')}
              {problems > 0 ? `, ${check.ready} ready. Correct the rows below in the spreadsheet, save it, and choose it again. Nobody is added until every row is right.` : '. Each one gets a temporary password, shown on the next screen.'}
            </span>
          </div>
        </div>
        {check.ignoredColumns.length > 0 && (
          <p className="note" style={{ marginBottom: 12 }}>
            Not used: {check.ignoredColumns.map((c) => `“${c}”`).join(', ')}. Only the template’s columns are read.
          </p>
        )}
        <div className="table-wrap import-table import-check">
          <table className="table compact">
            <thead>
              <tr>
                <th scope="col">Row</th>
                <th scope="col">Person</th>
                <th scope="col">Role</th>
                <th scope="col">Department</th>
                <th scope="col">Reports to</th>
                <th scope="col">Schedule</th>
                <th scope="col">Check</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.line} className={r.problems.length > 0 ? 'row-problem' : undefined}>
                  <td className="nowrap" data-label="Row">{r.line}</td>
                  <td data-label="Person">
                    <b>{r.name || <span className="cell-none">No name</span>}</b>
                    <span className="cell-sub">{r.email || 'No email'}</span>
                  </td>
                  <td data-label="Role">{r.role}</td>
                  <td className={r.departmentName ? undefined : 'cell-none'} data-label="Department">{r.departmentName ?? 'None'}</td>
                  <td className={r.managerLabel ? undefined : 'cell-none'} data-label="Reports to">{r.managerLabel ?? 'Nobody'}</td>
                  <td className={r.scheduleName ? undefined : 'cell-none'} data-label="Schedule">
                    {r.scheduleName ?? 'None yet'}
                    {r.scheduleName && r.scheduleFrom && <span className="cell-sub">from {dayDate(r.scheduleFrom)}</span>}
                  </td>
                  <td data-label="Check">
                    {r.problems.length === 0 ? (
                      <Badge color="var(--green)" dot>
                        Ready
                      </Badge>
                    ) : (
                      <ul className="problems">
                        {r.problems.map((p) => (
                          <li key={p}>{p}</li>
                        ))}
                      </ul>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {errorLine}
      </Modal>
    );
  }

  return (
    <Modal
      title="Import employees"
      onClose={onClose}
      width={720}
      footer={
        <>
          <button type="button" className="btn ghost on-surface" onClick={() => saveBlob(new Blob([importTemplateCsv()], { type: 'text/csv;charset=utf-8' }), 'employee import template.csv')}>
            <Download size={16} /> Download the template
          </button>
          <button type="button" className="btn" onClick={() => input.current?.click()} disabled={busy}>
            <Upload size={16} /> {busy ? 'Checking…' : 'Choose a CSV file'}
          </button>
        </>
      }
    >
      {chooser}
      <ol className="import-steps">
        <li>Download the template and open it in Excel or Google Sheets.</li>
        <li>Add one person per row, up to {IMPORT_MAX_ROWS}. Only Name and Email are required.</li>
        <li>
          Save it as <b>CSV UTF-8</b> (Excel: File → Save As) and choose it here. Every row is checked before anyone is added.
        </li>
      </ol>
      <div
        className={`dropzone${dragOver ? ' over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void choose(e.dataTransfer.files[0]);
        }}
      >
        <FileSpreadsheet size={34} aria-hidden="true" />
        <p>
          <b>{busy ? 'Checking the file…' : 'Drop the CSV file here'}</b> or choose it below.
        </p>
      </div>
      {errorLine}
      <details className="import-guide">
        <summary>What goes in each column</summary>
        <div className="table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                <th scope="col">Column</th>
                <th scope="col">What to put</th>
              </tr>
            </thead>
            <tbody>
              {IMPORT_COLUMNS.map((c) => (
                <tr key={c.field}>
                  <td className="nowrap">
                    <b>{c.header}</b>
                    {c.required && <span className="cell-sub">Required</span>}
                  </td>
                  <td>{c.help}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted" style={{ marginTop: 10 }}>
          Everyone added is invited, with a temporary password, on the company’s default leave policy, as when one person is added. Photos and CVs are added on each person’s page.
        </p>
      </details>
    </Modal>
  );
}
