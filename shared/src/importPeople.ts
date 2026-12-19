import { toCsv } from './csv';
import { isLocalDate, type LocalDate } from './dates';
import type { Employee } from './org';
import { ROLES, type Role } from './roles';

/*
 * Adding many people at once from a spreadsheet saved as CSV. Reading the file and making
 * sense of each cell is here, shared, so the rules are the same wherever they run and can be
 * tested on their own; whether a row may be added (the email is free, the department and the
 * manager exist, the role may be given) is decided by the API against the data.
 */

/** At most this many people in one file. Each one is created with care (a password digest, a leave account), so a file is kept to what one request finishes comfortably. */
export const IMPORT_MAX_ROWS = 200;
/** A file of 200 people is a few dozen KB. Anything far bigger is not a list of people. */
export const IMPORT_MAX_BYTES = 150 * 1024;

export type ImportField = 'name' | 'email' | 'phone' | 'role' | 'department' | 'designation' | 'manager' | 'joinDate' | 'schedule' | 'scheduleFrom';

export interface ImportColumn {
  field: ImportField;
  /** The heading in the template. */
  header: string;
  required: boolean;
  /** Other headings understood as this column, compared without case, spaces or punctuation. */
  aliases: readonly string[];
  /** What to put in it, for the guide on the import page. */
  help: string;
}

export const IMPORT_COLUMNS: readonly ImportColumn[] = [
  { field: 'name', header: 'Name', required: true, aliases: ['fullname', 'employeename', 'employee'], help: 'Their full name.' },
  { field: 'email', header: 'Email', required: true, aliases: ['emailaddress', 'workemail', 'officialemail', 'officeemail', 'mail'], help: 'Their work email. They sign in with it, so no two people can share one.' },
  { field: 'phone', header: 'Phone', required: false, aliases: ['phonenumber', 'mobile', 'mobilenumber', 'contactnumber', 'contact'], help: 'Digits, spaces and + ( ) - only.' },
  { field: 'role', header: 'Role', required: false, aliases: ['accessrole', 'hrmsrole'], help: 'Employee, Manager, HR or Admin. Empty means Employee. Only an Admin can give HR and Admin.' },
  { field: 'department', header: 'Department', required: false, aliases: ['dept', 'team'], help: 'The name of a department that exists already (Employees → Departments).' },
  { field: 'designation', header: 'Designation', required: false, aliases: ['jobtitle', 'title', 'position'], help: 'Their job title.' },
  {
    field: 'manager',
    header: 'Manager email',
    required: false,
    aliases: ['manager', 'reportsto', 'reportingmanager', 'reportingto', 'managercode'],
    help: 'The email or employee code (EMP-0007) of who they report to: someone already in the HRMS, or someone further up or down this same file. They must be a Manager, HR or Admin.',
  },
  { field: 'joinDate', header: 'Join date', required: false, aliases: ['joiningdate', 'dateofjoining', 'doj', 'startdate'], help: 'For example 2026-12-18, 18/12/2026 or 18 Dec 2026. Day first.' },
  { field: 'schedule', header: 'Schedule', required: false, aliases: ['workschedule', 'shift'], help: 'The name of a standard work schedule. Empty means none yet: give one later.' },
  { field: 'scheduleFrom', header: 'Schedule starts', required: false, aliases: ['schedulestart', 'schedulestartdate', 'schedulefrom'], help: 'When that schedule starts: today or later. Empty means today.' },
];

/** The template a person fills in: the headings only, so nothing in it can be imported by mistake. */
export const importTemplateCsv = () => toCsv([IMPORT_COLUMNS.map((c) => c.header)]);

const headerKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Which field a heading names, or null for one this import does not use. */
export function fieldOfHeader(header: string): ImportField | null {
  const key = headerKey(header);
  if (!key) return null;
  return IMPORT_COLUMNS.find((c) => headerKey(c.header) === key || c.aliases.includes(key))?.field ?? null;
}

/**
 * Splits CSV text into rows of cells: quoted cells, quotes inside them written twice, line
 * breaks inside quotes, and CRLF, LF or CR line ends. A spreadsheet saved in some languages
 * uses semicolons, or announces its separator on a first line "sep=;": both are understood.
 */
export function parseCsv(input: string): { rows: string[][] } | { error: string } {
  let text = input.replace(/^﻿/, '');
  let separator = ',';
  const announced = /^sep=(.)\r?\n/i.exec(text);
  if (announced) {
    separator = announced[1]!;
    text = text.slice(announced[0].length);
  } else {
    // The separator is whichever of comma, semicolon and tab the first line uses most (outside quotes).
    const firstLine = (text.split(/\r\n|\n|\r/, 1)[0] ?? '').replace(/"[^"]*"/g, '');
    const count = (ch: string) => firstLine.split(ch).length - 1;
    const best = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0]!;
    if (count(best) > 0) separator = best;
  }

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      cell += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
      i += 1;
    } else if (ch === separator) {
      row.push(cell);
      cell = '';
      i += 1;
    } else if (ch === '\r' || ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
    } else {
      cell += ch;
      i += 1;
    }
  }
  if (quoted) return { error: 'A quote in the file is never closed, so it cannot be read. Save it again from the spreadsheet as CSV.' };
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return { rows };
}

export type ImportValues = Record<ImportField, string>;

export interface ImportFileRow {
  /** The row's number in the spreadsheet: the headings are row 1. */
  line: number;
  values: ImportValues;
}

export interface ImportFile {
  rows: ImportFileRow[];
  /** Headings in the file that this import does not use. They are left out, and the page says so. */
  ignoredColumns: string[];
}

/** Reads a whole file: finds the columns by their headings and keeps every row that has anything in it. */
export function readImportFile(text: string): ImportFile | { error: string } {
  const parsed = parseCsv(text);
  if ('error' in parsed) return parsed;
  const [header, ...body] = parsed.rows;
  if (!header || header.every((h) => h.trim() === '')) return { error: 'The file is empty. Download the template, fill it in and choose it again.' };

  const columns = new Map<ImportField, number>();
  const ignoredColumns: string[] = [];
  for (const [index, heading] of header.entries()) {
    const field = fieldOfHeader(heading);
    if (!field) {
      if (heading.trim()) ignoredColumns.push(heading.trim());
      continue;
    }
    if (columns.has(field)) return { error: `The file has two "${IMPORT_COLUMNS.find((c) => c.field === field)!.header}" columns. Keep one.` };
    columns.set(field, index);
  }
  const missing = IMPORT_COLUMNS.filter((c) => c.required && !columns.has(c.field)).map((c) => `"${c.header}"`);
  if (missing.length > 0) {
    return { error: `The file has no ${missing.join(' or ')} column. Its first row must be the headings, as in the template.` };
  }

  const rows: ImportFileRow[] = [];
  for (const [index, cells] of body.entries()) {
    if (cells.every((c) => c.trim() === '')) continue;
    const values = Object.fromEntries(IMPORT_COLUMNS.map((c) => [c.field, (columns.has(c.field) ? (cells[columns.get(c.field)!] ?? '') : '').replace(/\s+/g, ' ').trim()])) as ImportValues;
    rows.push({ line: index + 2, values });
  }
  if (rows.length === 0) return { error: 'The file has headings but nobody in it. Add one person per row under the headings.' };
  if (rows.length > IMPORT_MAX_ROWS) return { error: `The file has ${rows.length} people. Import at most ${IMPORT_MAX_ROWS} at a time: split it into smaller files.` };
  return { rows, ignoredColumns };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const asDate = (year: number, month: number, day: number): LocalDate | null => {
  const value = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isLocalDate(value) ? value : null;
};

/**
 * A date as people type it in a spreadsheet, day first: 2026-12-18, 18/12/2026, 18-12-2026,
 * 18.12.2026, 18 Dec 2026, 18-Dec-2026. Empty is no date. A two-digit year is refused rather
 * than guessed.
 */
export function readImportDate(value: string): { date: LocalDate | null } | { error: string } {
  const text = value.trim();
  if (!text) return { date: null };
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (match) {
    const date = asDate(Number(match[1]), Number(match[2]), Number(match[3]));
    return date ? { date } : { error: `"${text}" is not a date that exists.` };
  }
  match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(text);
  if (match) {
    if (match[3]!.length !== 4) return { error: `"${text}": write the year in full, for example 18/12/2026.` };
    const date = asDate(Number(match[3]), Number(match[2]), Number(match[1]));
    return date ? { date } : { error: `"${text}" is not a date that exists. Dates are read day first.` };
  }
  match = /^(\d{1,2})[\s-]+([a-z]+)\.?[\s,-]+(\d{2,4})$/i.exec(text);
  if (match) {
    const month = MONTHS.indexOf(match[2]!.slice(0, 3).toLowerCase()) + 1;
    if (month === 0) return { error: `"${text}" is not a date this import can read.` };
    if (match[3]!.length !== 4) return { error: `"${text}": write the year in full, for example 18 Dec 2026.` };
    const date = asDate(Number(match[3]), month, Number(match[1]));
    return date ? { date } : { error: `"${text}" is not a date that exists.` };
  }
  return { error: `"${text}" is not a date this import can read. Use 2026-12-18 or 18/12/2026.` };
}

/** A role as typed, in any case. Empty means Employee. */
export function readImportRole(value: string): Role | null {
  const text = value.trim().toLowerCase();
  if (!text) return 'Employee';
  return ROLES.find((role) => role.toLowerCase() === text) ?? null;
}

/** One row as the check found it. */
export interface ImportRowCheck {
  line: number;
  name: string;
  email: string;
  role: string;
  departmentName: string | null;
  designation: string;
  /** Who they will report to, as a name, or what was written when it could not be found. */
  managerLabel: string | null;
  joinDate: LocalDate | null;
  scheduleName: string | null;
  scheduleFrom: LocalDate | null;
  /** Empty when the row can be added. */
  problems: string[];
}

export interface ImportCheckPayload {
  rows: ImportRowCheck[];
  /** How many rows can be added as they are. */
  ready: number;
  ignoredColumns: string[];
}

export interface ImportedPerson {
  line: number;
  employee: Employee;
  /** Shown this once, like the one given when a person is added by hand. */
  temporaryPassword: string;
}

export interface ImportResultPayload {
  created: ImportedPerson[];
}
