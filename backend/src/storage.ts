import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { config, type R2Settings } from './config';
import { HttpError } from './http/errors';

/*
 * Where the bytes of photos and CVs are kept (plan.md D107).
 *
 * With R2 set up (R2_* settings), in a private Cloudflare R2 bucket. MongoDB still holds what
 * each file is (name, type, size, fingerprint, who added it, and the bucket key), so lists and
 * permission checks never touch the bucket, and every file still comes and goes through the API:
 * checked by its bytes on the way in, and only to those allowed on the way out. Nothing links to
 * the bucket directly, and the bucket itself is never public.
 *
 * Without R2, the bytes stay in MongoDB beside the records, as before. Both kinds can be there at
 * once: a file kept in MongoDB is still read after R2 is turned on, and `npm run files-to-r2`
 * moves the old ones across.
 */

/** A place to keep files by name ("key"). Only what the HRMS needs of a bucket. */
export interface ObjectStore {
  /** Where the files are, for the log and messages: never a secret. */
  readonly description: string;
  put(key: string, bytes: Buffer, contentType: string): Promise<void>;
  /** The file's bytes, or null when there is none under that key. */
  get(key: string): Promise<Buffer | null>;
  /** Removes the file. Removing one that is not there is not an error. */
  delete(key: string): Promise<void>;
}

/**
 * The bucket could not be reached, or refused. The person sees a plain sentence; the log gets the
 * kind of error only (the SDK's messages can carry request details, never the secret).
 */
export class FileStoreUnavailable extends HttpError {
  readonly kind: string;
  constructor(error: unknown) {
    super(503, 'Files cannot be reached right now. Please try again in a minute.');
    this.name = 'FileStoreUnavailable';
    const known = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    this.kind = `${known?.name ?? 'Unknown error'}${known?.$metadata?.httpStatusCode ? ` (HTTP ${known.$metadata.httpStatusCode})` : ''}`;
  }
}

/** The bucket's key for one file. A new file gets a new key, so the old one is never overwritten while it may still be read. */
export const objectKeyFor = (employeeId: string, kind: string, version: string) => `employees/${employeeId}/${kind}/${version}`;

/** A Cloudflare R2 bucket, through its S3-compatible API. */
export function r2Store(settings: R2Settings): ObjectStore {
  const client = new S3Client({
    region: 'auto',
    endpoint: settings.endpoint,
    credentials: { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey },
    // The bucket in the path rather than in the host name: one host for every bucket, as R2 allows.
    forcePathStyle: true,
    // Checksums only where S3 requires them: the newer optional ones are not all understood by
    // every S3-compatible store. Each file's SHA-256 is checked by the HRMS itself on reading.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    // A request on Vercel may run 30 seconds in all: a bucket that does not answer must not use them up.
    maxAttempts: 3,
    requestHandler: { connectionTimeout: 5_000, requestTimeout: 15_000 },
  });
  const Bucket = settings.bucket;

  const attempt = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof HttpError) throw error;
      const unavailable = new FileStoreUnavailable(error);
      console.error(`[files] The R2 bucket "${Bucket}" did not answer as expected: ${unavailable.kind}.`);
      throw unavailable;
    }
  };

  return {
    description: `the R2 bucket "${Bucket}"`,
    put: (Key, bytes, ContentType) =>
      attempt(async () => {
        await client.send(new PutObjectCommand({ Bucket, Key, Body: bytes, ContentType, ContentLength: bytes.length }));
      }),
    get: (Key) =>
      attempt(async () => {
        try {
          const answer = await client.send(new GetObjectCommand({ Bucket, Key }));
          if (!answer.Body) return null;
          return Buffer.from(await answer.Body.transformToByteArray());
        } catch (error) {
          const known = error as { name?: string; $metadata?: { httpStatusCode?: number } };
          if (known?.name === 'NoSuchKey' || known?.$metadata?.httpStatusCode === 404) return null;
          throw error;
        }
      }),
    delete: (Key) =>
      attempt(async () => {
        await client.send(new DeleteObjectCommand({ Bucket, Key }));
      }),
  };
}

let current: ObjectStore | null | undefined;

/** The bucket files go to, or null when they are kept in MongoDB. Made once, from the settings. */
export function objectStore(): ObjectStore | null {
  if (current === undefined) current = config.r2 ? r2Store(config.r2) : null;
  return current;
}

/** For tests: files go to this store (or to MongoDB, with null) from now on. */
export function useObjectStore(store: ObjectStore | null) {
  current = store;
}
