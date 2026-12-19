/*
 * For tests only: a stand-in for an S3-compatible bucket (R2), on this machine. It answers the
 * three requests the HRMS makes (PUT, GET, DELETE of one object, the bucket in the path), keeps
 * the objects in memory, and records every request as it arrived, so a test can check what the
 * real S3 client sent: where, how it was signed, and that no secret went over the wire.
 */
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeS3 {
  /** The endpoint to give the client: http://127.0.0.1:<port> */
  url: string;
  objects: Map<string, { bytes: Buffer; contentType: string }>;
  requests: { method: string; path: string; query: string; headers: IncomingHttpHeaders; body: Buffer }[];
  /** How many of the next requests answer 500, as a bucket having a bad moment would. */
  failNext: number;
  close(): Promise<void>;
}

const xmlError = (code: string, message: string) => `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`;

export async function startFakeS3(bucket: string): Promise<FakeS3> {
  const fake: FakeS3 = { url: '', objects: new Map(), requests: [], failNext: 0, close: async () => undefined };
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url ?? '/', 'http://bucket');
    fake.requests.push({ method: req.method ?? '', path: decodeURIComponent(url.pathname), query: url.search, headers: req.headers, body });

    if (fake.failNext > 0) {
      fake.failNext -= 1;
      res.writeHead(500, { 'Content-Type': 'application/xml' }).end(xmlError('InternalError', 'We encountered an internal error. Please try again.'));
      return;
    }
    const prefix = `/${bucket}/`;
    if (!url.pathname.startsWith(prefix)) {
      res.writeHead(404, { 'Content-Type': 'application/xml' }).end(xmlError('NoSuchBucket', 'The specified bucket does not exist.'));
      return;
    }
    const key = decodeURIComponent(url.pathname.slice(prefix.length));
    if (req.method === 'PUT') {
      fake.objects.set(key, { bytes: body, contentType: req.headers['content-type'] ?? '' });
      res.writeHead(200, { ETag: '"0"' }).end();
    } else if (req.method === 'GET') {
      const object = fake.objects.get(key);
      if (!object) res.writeHead(404, { 'Content-Type': 'application/xml' }).end(xmlError('NoSuchKey', 'The specified key does not exist.'));
      else res.writeHead(200, { 'Content-Type': object.contentType, 'Content-Length': object.bytes.length, ETag: '"0"' }).end(object.bytes);
    } else if (req.method === 'DELETE') {
      fake.objects.delete(key);
      res.writeHead(204).end();
    } else {
      res.writeHead(405).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fake.close = () => new Promise<void>((done) => server.close(() => done()));
  return fake;
}
