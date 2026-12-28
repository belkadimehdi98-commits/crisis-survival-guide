import { get } from '@vercel/blob';

const EXPECTED_PAYMENT_LINK = 'plink_1UrbO050pz2SntARiDqCwaLI';
const PRIVATE_PDF = 'private/72-hour-crisis-survival-guide.pdf';
const SESSION_PATTERN = /^cs_(?:live|test)_[a-zA-Z0-9]{12,}$/;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; sandbox");
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const sessionId = req.query?.session_id;
  if (typeof sessionId !== 'string' || !SESSION_PATTERN.test(sessionId)) {
    return res.status(400).json({ error: 'A valid payment session is required.' });
  }
  if (!process.env.STRIPE_TEST_SECRET_KEY || !process.env.BLOB_READ_WRITE_TOKEN) {
    console.error('Download service is missing a required server-side credential.');
    return res.status(503).json({ error: 'Download temporarily unavailable.' });
  }
  try {
    const response = await fetch('https://api.stripe.com/v1/checkout/sessions/' + encodeURIComponent(sessionId), {
      headers: { Authorization: 'Bearer ' + process.env.STRIPE_TEST_SECRET_KEY },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      if (response.status === 404 || response.status === 403 || response.status === 401) {
        return res.status(403).json({ error: 'Unable to verify this payment.' });
      }
      throw new Error('Stripe session retrieval failed: HTTP ' + response.status);
    }
    const session = await response.json();
    if (session.id !== sessionId || session.mode !== 'payment' || session.payment_status !== 'paid' || session.status !== 'complete' || session.payment_link !== EXPECTED_PAYMENT_LINK || session.amount_total !== 900 || session.currency?.toLowerCase() !== 'eur' || session.livemode !== false) {
      return res.status(403).json({ error: 'A completed €9 purchase is required.' });
    }
    const blob = await get(PRIVATE_PDF, { access: 'private', useCache: false });
    if (!blob || blob.statusCode !== 200 || !blob.stream) throw new Error('Private ebook not found.');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="72-Hour-Crisis-Survival-Guide.pdf"');
    const bytes = Buffer.from(await new Response(blob.stream).arrayBuffer());
    res.setHeader('Content-Length', String(bytes.length));
    return res.status(200).end(bytes);
  } catch (error) {
    console.error('Secure download error:', error?.message || 'Unknown error');
    return res.status(503).json({ error: 'Unable to complete download. Please retry shortly.' });
  }
}
