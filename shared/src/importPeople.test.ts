import { describe, expect, it } from 'vitest';
import { cleanFileName, formatBytes } from './files';
import { fieldOfHeader, IMPORT_COLUMNS, IMPORT_MAX_ROWS, importTemplateCsv, parseCsv, readImportDate, readImportFile, readImportRole } from './importPeople';

const rowsOf = (text: string) => {
  const parsed = parseCsv(text);
  if ('error' in parsed) throw new Error(parsed.error);
  return parsed.rows;
};

describe('reading CSV', () => {
  it('splits cells and rows, with every kind of line end', () => {
    expect(rowsOf('a,b,c\r\n1,2,3\n4,5,6\r7,8,9')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
      ['4', '5', '6'],
      ['7', '8', '9'],
    ]);
  });

  it('reads quoted cells: commas, quotes written twice and line breaks inside them', () => {
    expect(rowsOf('name,note\r\n"Das, Arjun","He said ""hi""\nthen left"\r\n')).toEqual([
      ['name', 'note'],
      ['Das, Arjun', 'He said "hi"\nthen left'],
    ]);
  });

  it("drops the byte-order mark Excel's \"CSV UTF-8\" starts with, and keeps names in any script", () => {
    expect(rowsOf('\uFEFFName,Email\r\nअनीता मेनन,anita@x.test\r\n')).toEqual([
      ['Name', 'Email'],
      ['अनीता मेनन', 'anita@x.test'],
    ]);
  });

  it('understands semicolons, tabs and an announced separator', () => {
    expect(rowsOf('Name;Email\nA;a@x.test')).toEqual([
      ['Name', 'Email'],
      ['A', 'a@x.test'],
    ]);
    expect(rowsOf('Name\tEmail\nA\ta@x.test')).toEqual([
      ['Name', 'Email'],
      ['A', 'a@x.test'],
    ]);
    expect(rowsOf('sep=;\r\nName;Email\r\n"Das; A";a@x.test')).toEqual([
      ['Name', 'Email'],
      ['Das; A', 'a@x.test'],
    ]);
  });

  it('says so when a quote is never closed', () => {
    expect(parseCsv('Name,Email\n"Arjun,a@x.test\n')).toEqual({ error: expect.stringMatching(/never closed/) });
  });
});

describe('the import file', () => {
  it('finds the columns by their headings, in any order, case or wording', () => {
    expect(fieldOfHeader('E-mail address')).toBe('email');
    expect(fieldOfHeader('Date of Joining')).toBe('joinDate');
    expect(fieldOfHeader('Reporting Manager')).toBe('manager');
    expect(fieldOfHeader('Manager Email')).toBe('manager');
    expect(fieldOfHeader('Schedule starts')).toBe('scheduleFrom');
    expect(fieldOfHeader('Blood group')).toBeNull();

    const file = readImportFile('Email,Full Name,Blood group,Join Date\r\n  ARJUN@X.TEST , Arjun   Das ,O+,18/12/2026\r\n,,,\r\n');
    if ('error' in file) throw new Error(file.error);
    expect(file.ignoredColumns).toEqual(['Blood group']);
    // The empty row is left out; row numbers are the spreadsheet's (the headings are row 1).
    expect(file.rows).toEqual([{ line: 2, values: { name: 'Arjun Das', email: 'ARJUN@X.TEST', phone: '', role: '', department: '', designation: '', manager: '', joinDate: '18/12/2026', schedule: '', scheduleFrom: '' } }]);
  });

  it('refuses a file without the columns it needs, with two of one column, or with nobody in it', () => {
    expect(readImportFile('')).toEqual({ error: expect.stringMatching(/empty/) });
    expect(readImportFile('Name,Phone\nA,1')).toEqual({ error: 'The file has no "Email" column. Its first row must be the headings, as in the template.' });
    expect(readImportFile('Email,Phone\na@x.test,1')).toEqual({ error: expect.stringMatching(/no "Name" column/) });
    expect(readImportFile('Name,Email,E-mail\nA,a@x.test,b@x.test')).toEqual({ error: 'The file has two "Email" columns. Keep one.' });
    expect(readImportFile('Name,Email\r\n,\r\n')).toEqual({ error: expect.stringMatching(/nobody in it/) });
  });

  it(`takes at most ${IMPORT_MAX_ROWS} people`, () => {
    const lines = (n: number) => ['Name,Email', ...Array.from({ length: n }, (_, i) => `Person ${i},p${i}@x.test`)].join('\n');
    expect('rows' in readImportFile(lines(IMPORT_MAX_ROWS))).toBe(true);
    expect(readImportFile(lines(IMPORT_MAX_ROWS + 1))).toEqual({ error: expect.stringMatching(/201 people\. Import at most 200/) });
  });

  it('has a template with every heading and nobody in it', () => {
    const template = importTemplateCsv();
    expect(template).toBe(`\uFEFF${IMPORT_COLUMNS.map((c) => c.header).join(',')}\r\n`);
    expect(readImportFile(template)).toEqual({ error: expect.stringMatching(/nobody in it/) });
  });
});

describe('dates and roles as people type them', () => {
  it('reads dates day first, in the usual ways', () => {
    for (const typed of ['2026-12-18', '2026/12/18', '18/12/2026', '18-12-2026', '18.12.2026', '18 Dec 2026', '18-Dec-2026', '18 December 2026', '18 dec. 2026']) {
      expect(readImportDate(typed), typed).toEqual({ date: '2026-12-18' });
    }
    expect(readImportDate('1/2/2027')).toEqual({ date: '2027-02-01' });
    expect(readImportDate('')).toEqual({ date: null });
  });

  it('refuses dates that do not exist, two-digit years and anything else', () => {
    expect(readImportDate('31/02/2026')).toEqual({ error: expect.stringMatching(/not a date that exists/) });
    expect(readImportDate('12/18/2026')).toEqual({ error: expect.stringMatching(/day first/) });
    expect(readImportDate('18/12/26')).toEqual({ error: expect.stringMatching(/year in full/) });
    expect(readImportDate('18-Dec-26')).toEqual({ error: expect.stringMatching(/year in full/) });
    expect(readImportDate('next Monday')).toEqual({ error: expect.stringMatching(/import can read/) });
    expect(readImportDate('18 Foo 2026')).toEqual({ error: expect.stringMatching(/import can read/) });
  });

  it('reads roles in any case, and empty as Employee', () => {
    expect(readImportRole('')).toBe('Employee');
    expect(readImportRole(' manager ')).toBe('Manager');
    expect(readImportRole('HR')).toBe('HR');
    expect(readImportRole('Super Admin')).toBeNull();
  });
});

describe('file names and sizes', () => {
  it('keeps a name safe to store and to send back', () => {
    expect(cleanFileName('C:\\Users\\me\\Desktop\\CV.pdf', 'x')).toBe('CV.pdf');
    expect(cleanFileName('../../etc/passwd', 'x')).toBe('passwd');
    expect(cleanFileName('a"b\r\nc;d<e>.pdf', 'x')).toBe('abcde.pdf');
    expect(cleanFileName('...hidden', 'x')).toBe('hidden');
    expect(cleanFileName('   ', 'fallback')).toBe('fallback');
    const long = cleanFileName(`${'a'.repeat(300)}.docx`, 'x');
    expect(long).toHaveLength(120);
    expect(long.endsWith('.docx')).toBe(true);
  });

  it('says sizes as people do', () => {
    expect(formatBytes(512)).toBe('512 bytes');
    expect(formatBytes(1500)).toBe('1 KB');
    expect(formatBytes(320 * 1024)).toBe('320 KB');
    expect(formatBytes(1.45 * 1024 * 1024)).toBe('1.4 MB');
    expect(formatBytes(4 * 1024 * 1024)).toBe('4 MB');
  });
});
