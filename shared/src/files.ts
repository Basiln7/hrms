/*
 * A person's files: a profile photo and a CV. The limits are here so the web app can say "too
 * big" before sending anything; the API checks again, and checks what the file really is from
 * its first bytes, never from its name or the type the browser claims.
 */

/**
 * A photo as the web app sends it: drawn square and small in the browser first, which also
 * leaves out what a camera writes into a picture (the place it was taken, the device).
 */
export const PHOTO_SIZE_PX = 512;
/** The most the API takes for a photo. The web app's are far smaller. */
export const PHOTO_MAX_BYTES = 1024 * 1024;
/** A picture larger than this on either side is refused, so nobody is sent one that is costly to open. */
export const PHOTO_MAX_SIDE_PX = 2048;
/** The most a picture chosen in the browser may be before it is made small. */
export const PHOTO_SOURCE_MAX_BYTES = 15 * 1024 * 1024;

/** The most a CV may be, on a server of the HRMS's own (docs/deploy-vps.md). Scanned CVs run to several MB. */
export const CV_MAX_BYTES = 10 * 1024 * 1024;
/** The most a CV may be when the API runs on Vercel, which takes at most 4.5 MB in one request. */
export const CV_MAX_BYTES_ON_VERCEL = 4 * 1024 * 1024;
/** The CV limit where the API runs. The API says which in the documents it sends. */
export const cvMaxBytesFor = (onVercel: boolean) => (onVercel ? CV_MAX_BYTES_ON_VERCEL : CV_MAX_BYTES);

export type PhotoType = 'image/jpeg' | 'image/png' | 'image/webp';
export type DocumentType = 'application/pdf' | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' | 'application/msword';

export const PHOTO_TYPES: readonly PhotoType[] = ['image/jpeg', 'image/png', 'image/webp'];

/** The kinds of CV the HRMS keeps, with the extension each is saved under. */
export const CV_TYPES: Record<DocumentType, { label: string; extension: string }> = {
  'application/pdf': { label: 'PDF', extension: 'pdf' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { label: 'Word (.docx)', extension: 'docx' },
  'application/msword': { label: 'Word 97–2003 (.doc)', extension: 'doc' },
};

/** For a file input's `accept`: what the chooser offers first. */
export const CV_ACCEPT = '.pdf,.docx,.doc,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword';
export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp';

/** A stored file, as the API describes it. The bytes are fetched separately. */
export interface FileInfo {
  name: string;
  contentType: string;
  size: number;
  uploadedAt: string;
  /** Who added it, as they were called then. */
  uploadedBy: { id: string; name: string } | null;
}

/** A person's documents. Only HR, Admin and the person may see these. */
export interface DocumentsPayload {
  cv: FileInfo | null;
  /** The most a CV may be on this server, for the web app to say before sending one. */
  cvMaxBytes: number;
}

/** "320 KB", "1.4 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}

/**
 * A file name that is safe to store and to hand back in a download: no folders, no control
 * characters, nothing a header could be split on, and not too long. The extension is kept.
 */
export function cleanFileName(raw: string, fallback: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f"<>:|?*;]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= 120) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  const extension = dot > 0 && cleaned.length - dot <= 8 ? cleaned.slice(dot) : '';
  return `${cleaned.slice(0, 120 - extension.length).trimEnd()}${extension}`;
}
