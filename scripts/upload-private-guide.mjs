import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { get, put } from '@vercel/blob';

const path = process.argv[2] || 'guide.pdf';
const destination = 'private/72-hour-crisis-survival-guide.pdf';
if (!process.env.BLOB_READ_WRITE_TOKEN) {
  console.error('BLOB_READ_WRITE_TOKEN is required. Run with a private Vercel environment.');
  process.exitCode = 1;
} else {
  const bytes = await readFile(path);
  if (bytes.length < 1024 || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('Invalid or unexpectedly small PDF; refusing to upload.');
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const existing = await get(destination, { access: 'private', useCache: false });
  if (existing) {
    throw new Error('Private destination already exists. Refusing to overwrite an existing ebook.');
  }
  const blob = await put(destination, bytes, {
    access: 'private', contentType: 'application/pdf', addRandomSuffix: false,
  });
  const verified = await get(destination, { access: 'private', useCache: false });
  if (!verified || verified.statusCode !== 200 || !verified.stream) {
    throw new Error('Upload completed but private read-back verification failed.');
  }
  const uploaded = Buffer.from(await new Response(verified.stream).arrayBuffer());
  if (createHash('sha256').update(uploaded).digest('hex') !== sha256) {
    throw new Error('Uploaded PDF hash mismatch.');
  }
  console.log(JSON.stringify({ status: 'verified', pathname: destination, bytes: bytes.length, sha256 }, null, 2));
}
