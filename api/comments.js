import { get, put } from '@vercel/blob';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

const PATH = process.env.VERCEL_ENV === 'preview' ? 'preview/comments.json' : 'comments.json';
const MAX_COMMENTS = 1000;
const DAY = 86400000;
const clean = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
const digest = value => createHash('sha256').update(value).digest('hex');
const publicComment = ({id,name,location,message,rating,createdAt}) => ({id,name,location,message,rating: Number.isInteger(rating) ? rating : null,createdAt});
const badText = /https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}|<\s*\/?\s*[a-z!]/iu;

function fail(status, message) { const error = new Error(message); error.status = status; throw error; }
async function read() {
  const blob = await get(PATH, {access:'private', useCache:false});
  if (!blob) return {rows:[], etag:null};
  if (blob.statusCode !== 200 || !blob.stream || !blob.blob.etag) throw new Error('Unreadable comment store');
  const rows = await new Response(blob.stream).json();
  if (!Array.isArray(rows)) throw new Error('Invalid comment store');
  return {rows, etag:blob.blob.etag};
}
async function write(rows, etag) {
  await put(PATH, JSON.stringify(rows), {
    access:'private', contentType:'application/json',
    addRandomSuffix:false, allowOverwrite:!!etag, ...(etag ? {ifMatch:etag} : {})
  });
}
async function change(mutator) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const {rows, etag} = await read();
    const result = mutator(rows);
    try { await write(result.rows, etag); return result.value; }
    catch (error) {
      if (error.name !== 'BlobPreconditionFailedError' && !/already exists|precondition/i.test(error.message || '')) throw error;
      if (attempt === 3) fail(503, 'Please try again in a moment.');
    }
  }
}
function parseBody(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) fail(415,'Please use the comment form.');
  let body = req.body;
  if (typeof body === 'string' || Buffer.isBuffer(body)) {
    try { body = JSON.parse(body.toString()); } catch { fail(400,'Invalid submission.'); }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) || JSON.stringify(body).length > 5000) fail(400,'Invalid submission.');
  return body;
}
function checkOrigin(req) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin && origin !== 'https://' + host) fail(403,'Please use the comment form on this website.');
  if (req.headers['sec-fetch-site'] === 'cross-site') fail(403,'Please use the comment form on this website.');
}
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Robots-Tag','noindex');
  try {
    if (req.method === 'GET') {
      const {rows} = await read();
      return res.status(200).json({comments:rows.slice(0,50).map(publicComment)});
    }
    if (!['POST','DELETE'].includes(req.method)) {res.setHeader('Allow','GET, POST, DELETE'); return res.status(405).json({error:'Method not allowed.'});}
    checkOrigin(req);
    const body = parseBody(req);
    if (req.method === 'POST') {
      const name = clean(body.name), location = clean(body.location), message = clean(body.message);
      const rating = Number(body.rating);
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) fail(400,'Please select a rating from 1 to 5 stars.');
      if (body.website) fail(400,'Invalid submission.');
      if (name.length < 2 || name.length > 60 || location.length > 80 || message.length < 10 || message.length > 1000) fail(400,'Enter a name and a comment of 10–1,000 characters.');
      if ([name,location,message].some(value => badText.test(value))) fail(400,'Please remove links, email addresses and HTML.');
      const now = Date.now(), date = Math.floor(now / DAY);
      const ip = String(req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
      const secret = process.env.BLOB_READ_WRITE_TOKEN;
      if (!secret) throw new Error('Comment storage credential missing');
      const rateKey = createHmac('sha256',secret).update(date + ':' + ip).digest('hex');
      const receipt = randomBytes(32).toString('hex');
      const row = {id:randomUUID(), name, location, message, rating, createdAt:new Date(now).toISOString(), rateKey, rateDay:date, receiptHash:digest(receipt)};
      const comment = await change(rows => {
        if (rows.length >= MAX_COMMENTS) fail(503,'The comment section is full. Please contact us.');
        if (rows.filter(r => r.rateKey === rateKey && r.rateDay === date).length >= 3) fail(429,'You have reached the daily comment limit. Please try again tomorrow.');
        if (rows.some(r => r.name === name && r.location === location && r.message === message)) fail(409,'This comment has already been posted.');
        const cleaned = rows.map(r => {if(r.rateDay === date) return r; const {rateKey,rateDay,...rest}=r; return rest;});
        return {rows:[row,...cleaned], value:publicComment(row)};
      });
      return res.status(201).json({comment,receipt});
    }
    const id = clean(body.id), receipt = clean(body.receipt);
    if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f]{64}$/i.test(receipt)) fail(400,'Invalid removal request.');
    const hash = Buffer.from(digest(receipt),'hex');
    await change(rows => {
      const row = rows.find(r => r.id === id);
      if (!row || typeof row.receiptHash !== 'string' || !/^[0-9a-f]{64}$/.test(row.receiptHash) || !timingSafeEqual(hash,Buffer.from(row.receiptHash,'hex'))) fail(404,'Comment not found or removal receipt invalid.');
      return {rows:rows.filter(r => r.id !== id),value:true};
    });
    return res.status(200).json({removed:true});
  } catch (error) {
    if (error.status) return res.status(error.status).json({error:error.message});
    console.error('Comments backend:', error.name);
    return res.status(503).json({error:'Comments are temporarily unavailable. Please try again.'});
  }
}
