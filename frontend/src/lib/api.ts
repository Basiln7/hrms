import type { ErrorPayload } from '@delta-hrms/shared';

/** A failed request, carrying the server's own message and any per-field messages. */
export class ApiError extends Error {
  status: number;
  fields?: Record<string, string>;
  /** A machine-readable reason, for the few cases the app reacts to. */
  code?: string;
  /** More about the refusal, for the few cases the app shows it: what confirming would change. */
  details?: unknown;

  constructor(status: number, message: string, fields?: Record<string, string>, code?: string, details?: unknown) {
    super(message);
    this.status = status;
    this.fields = fields;
    this.code = code;
    this.details = details;
  }

  /** The request never got an answer from the API itself (offline, or the API is down or restarting). */
  get unreachable() {
    return this.status === 0 || this.status === UNREACHABLE_STATUS;
  }
}

/** Used when a proxy in front of the API answered for it. */
const UNREACHABLE_STATUS = 503;

const UNREACHABLE = 'The server cannot be reached right now. Check your connection and try again.';

/** Said for a 413 that a proxy sent in the API's place (the API's own say how big the file was). */
const TOO_BIG = 'That file is too big to send. Choose a smaller one.';

/**
 * Hears about every failed request before the caller does. The sign-in state uses it to
 * notice, wherever it happens, that the session has ended or the server has gone away.
 */
let failureListener: ((error: ApiError) => void) | null = null;
export function setFailureListener(listener: ((error: ApiError) => void) | null) {
  failureListener = listener;
}

interface RequestOptions {
  /** This failure is expected and handled by the caller (signing in, the first look for a session): do not report it. */
  quiet?: boolean;
}

async function request<T>(method: string, path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
  return send<T>(path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, options);
}

async function send<T>(path: string, init: RequestInit, options: RequestOptions = {}): Promise<T> {
  const fail = (error: ApiError): never => {
    if (!options.quiet) failureListener?.(error);
    throw error;
  };

  let response: Response;
  try {
    // The session is an httpOnly cookie; the browser sends it for us on same-origin requests.
    response = await fetch(`/api${path}`, { ...init, credentials: 'same-origin' });
  } catch {
    return fail(new ApiError(0, UNREACHABLE));
  }

  if (response.status === 204) return undefined as T;
  return settle<T>(response.status, (await response.json().catch(() => null)) as (T & Partial<ErrorPayload>) | null, fail);
}

/** What an answer from the API means: its body, or the error it carries. */
function settle<T>(status: number, payload: (T & Partial<ErrorPayload>) | null, fail: (error: ApiError) => never): T {
  if (status === 204) return undefined as T;
  if (status < 200 || status > 299) {
    // The API always answers errors as JSON. A 5xx without it came from a proxy standing in
    // for an API that is down (Vite in development, a load balancer in production).
    if (status >= 500 && !payload?.error) return fail(new ApiError(UNREACHABLE_STATUS, UNREACHABLE));
    if (status === 413 && !payload?.error) return fail(new ApiError(413, TOO_BIG));
    return fail(new ApiError(status, payload?.error ?? `The server answered with an error (${status}).`, payload?.fields, payload?.code, payload?.details));
  }
  return payload as T;
}

/**
 * How long one upload may take. Where the web app is on Vercel, Vercel gives up on a request it
 * forwards after two minutes, so waiting longer would only hide that it has failed.
 */
const UPLOAD_TIME_LIMIT_MS = 120_000;
/** How long to wait before sending a file again after the connection dropped. */
const UPLOAD_RETRY_AFTER_MS = 1500;

export interface UploadOptions {
  /** The file's own name, for the API to keep (a CV's). */
  name?: string;
  /** Hears how much has been sent, from 0 to 1, as it goes. */
  onProgress?: (fraction: number) => void;
}

type Sent = { kind: 'answered'; status: number; payload: unknown } | { kind: 'dropped' } | { kind: 'timeout' };

/** One try at sending a file: XMLHttpRequest, because fetch cannot say how much of a body has gone. */
function sendFile(path: string, file: Blob, { name, onProgress }: UploadOptions): Promise<Sent> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open('PUT', `/api${path}`);
    request.timeout = UPLOAD_TIME_LIMIT_MS;
    request.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    if (name) request.setRequestHeader('X-File-Name', encodeURIComponent(name));
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(Math.min(1, event.loaded / event.total));
    };
    request.onload = () => {
      let payload: unknown = null;
      try {
        payload = request.responseText ? JSON.parse(request.responseText) : null;
      } catch {
        // Not the API's JSON: a proxy answered. settle() says what that means.
      }
      resolve({ kind: 'answered', status: request.status, payload });
    };
    request.onerror = () => resolve({ kind: 'dropped' });
    request.ontimeout = () => resolve({ kind: 'timeout' });
    request.send(file);
  });
}

/**
 * Sends a file (a photo, a CV) as the request's whole body, as it is, with its name in a
 * header. The API decides what the file is from its bytes, whatever its type here says.
 *
 * It reports how much has gone, gives up after two minutes, and sends once more if the
 * connection dropped before any answer came (a phone between networks, say). Sending the same
 * file again is safe: it takes the place of the person's photo or CV, as the first try would have.
 */
export async function upload<T>(path: string, file: Blob, options: UploadOptions = {}): Promise<T> {
  const fail = (error: ApiError): never => {
    failureListener?.(error);
    throw error;
  };
  for (let attempt = 1; ; attempt += 1) {
    options.onProgress?.(0);
    const sent = await sendFile(path, file, options);
    if (sent.kind === 'answered') return settle<T>(sent.status, sent.payload as (T & Partial<ErrorPayload>) | null, fail);
    if (sent.kind === 'timeout') return fail(new ApiError(408, 'Sending the file took too long. Check the connection and try again; a smaller file goes faster.'));
    if (attempt === 2) return fail(new ApiError(0, UNREACHABLE));
    await new Promise((resolve) => window.setTimeout(resolve, UPLOAD_RETRY_AFTER_MS));
  }
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) => request<T>('GET', path, undefined, options),
  post: <T = void>(path: string, body?: unknown, options?: RequestOptions) => request<T>('POST', path, body, options),
  put: <T = void>(path: string, body?: unknown, options?: RequestOptions) => request<T>('PUT', path, body, options),
  patch: <T = void>(path: string, body?: unknown, options?: RequestOptions) => request<T>('PATCH', path, body, options),
  delete: <T = void>(path: string, options?: RequestOptions) => request<T>('DELETE', path, undefined, options),
};

/**
 * Fetches a file from the API and hands it to the browser to save, under the name the API
 * gave it. A refusal comes back as the API's own message, like any other failed request.
 */
export async function download(path: string): Promise<void> {
  const fail = (error: ApiError): never => {
    failureListener?.(error);
    throw error;
  };
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { credentials: 'same-origin' });
  } catch {
    return fail(new ApiError(0, UNREACHABLE));
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as Partial<ErrorPayload> | null;
    if (response.status >= 500 && !payload?.error) return fail(new ApiError(UNREACHABLE_STATUS, UNREACHABLE));
    return fail(new ApiError(response.status, payload?.error ?? `The server answered with an error (${response.status}).`, payload?.fields, payload?.code));
  }
  // The exact name when the API gives one (any script), else the plain one.
  const disposition = response.headers.get('content-disposition') ?? '';
  const exact = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  let name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'download.csv';
  if (exact) {
    try {
      name = decodeURIComponent(exact);
    } catch {
      // Keep the plain name.
    }
  }
  saveBlob(await response.blob(), name);
}

/** Hands a file made here (a template, a list) to the browser to save. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // The browser has the file by now; the address is only a handle on it.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong.');

/** The per-field messages of a failed request, or none. */
export const fieldsOf = (error: unknown): Record<string, string> => (error instanceof ApiError && error.fields ? error.fields : {});

/**
 * How a form should show a failed save: the messages for its own fields, and a message for
 * the whole form only when none of them landed beside a field (so nothing is said twice, and
 * nothing is lost when the problem is with something the form does not show).
 */
export function formFailure(error: unknown, shownFields: readonly string[]): { fields: Record<string, string>; message: string | null } {
  const fields = fieldsOf(error);
  const landed = shownFields.some((name) => fields[name]);
  return { fields, message: landed ? null : messageOf(error) };
}
