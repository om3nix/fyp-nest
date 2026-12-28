/**
 * The platform's outgoing mail server for the hosted demo. Mail to reserved test
 * domains (such as @acme.test) can never be delivered, so it is kept here and shown
 * in the web inbox. Everything else goes to the real mail provider and is not stored.
 *
 *   SMTP  127.0.0.1:1025
 *   Web   http://localhost:8025
 *
 * Without RELAY_PASS every email is kept here. Messages are kept in data/mail so a restart keeps them.
 */
const net = require('node:net');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, 'data', 'mail');
fs.mkdirSync(DIR, { recursive: true });

// ── Relay ───────────────────────────────────────────────────────────────────
const relay = process.env.RELAY_PASS
  ? require(process.env.NODEMAILER_PATH || 'nodemailer').createTransport({
      host: process.env.RELAY_HOST || 'smtp.resend.com',
      port: 465,
      secure: true,
      auth: { user: process.env.RELAY_USER || 'resend', pass: process.env.RELAY_PASS },
      connectionTimeout: 10_000,
      socketTimeout: 20_000,
    })
  : null;
const undeliverable = (address) =>
  /(@|\.)(test|example|invalid|localhost)$|@example\.(com|net|org)$/i.test(address);
const addressOf = (line) => /<([^<>\s]*)>/.exec(line)?.[1] ?? '';

/** Answers 250 only once the message is stored or the provider has accepted it. */
async function deliver(raw, from, recipients) {
  const real = relay ? recipients.filter((address) => !undeliverable(address)) : [];
  if (real.length > 0) {
    await relay.sendMail({ envelope: { from, to: real }, raw: Buffer.from(raw, 'latin1') });
    console.log(`relayed 1 message to ${real.length} recipient(s)`);
  }
  if (real.length < recipients.length) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    fs.writeFileSync(path.join(DIR, `${id}.eml`), raw, 'latin1');
  }
}

// ── SMTP ────────────────────────────────────────────────────────────────────
net
  .createServer((socket) => {
    let buffer = '';
    let inData = false;
    let from = '';
    let to = [];
    const say = (line) => socket.write(`${line}\r\n`);
    socket.setEncoding('latin1');
    socket.on('error', () => {});
    say('220 localhost AgentVault inbox');
    socket.on('data', (chunk) => {
      buffer += chunk;
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end < 0) return;
          const raw = buffer.slice(0, end).replace(/\r\n\.\./g, '\r\n.');
          buffer = buffer.slice(end + 5);
          inData = false;
          deliver(raw, from, to).then(
            () => say('250 OK'),
            (error) => {
              console.error('delivery failed:', error.message);
              say('451 The message could not be delivered, try again later');
            },
          );
          continue;
        }
        const eol = buffer.indexOf('\r\n');
        if (eol < 0) return;
        const line = buffer.slice(0, eol);
        buffer = buffer.slice(eol + 2);
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === 'EHLO') say('250-localhost\r\n250 8BITMIME');
        else if (verb === 'MAIL') (from = addressOf(line)), (to = []), say('250 OK');
        else if (verb === 'RCPT') to.push(addressOf(line)), say('250 OK');
        else if (verb === 'DATA') (inData = true), say('354 Go ahead');
        else if (verb === 'QUIT') return void socket.end('221 Bye\r\n');
        else say('250 OK');
      }
    });
  })
  .listen(1025, process.env.INBOX_HOST || '127.0.0.1');

// ── MIME (what nodemailer produces) ─────────────────────────────────────────
function decodeWords(value) {
  return value
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_, _cs, enc, text) =>
      enc.toUpperCase() === 'B'
        ? Buffer.from(text, 'base64').toString('utf8')
        : quotedPrintable(text.replace(/_/g, ' ')),
    );
}
function quotedPrintable(text) {
  const bytes = text
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  return Buffer.from(bytes, 'latin1').toString('utf8');
}
function parse(raw) {
  const split = raw.indexOf('\r\n\r\n');
  const headers = {};
  for (const line of raw.slice(0, split).replace(/\r\n[ \t]+/g, ' ').split('\r\n')) {
    const colon = line.indexOf(':');
    headers[line.slice(0, colon).toLowerCase()] = line.slice(colon + 1).trim();
  }
  const body = raw.slice(split + 4);
  const type = headers['content-type'] || 'text/plain';
  const boundary = /boundary="?([^";]+)"?/i.exec(type)?.[1];
  const found = { headers, html: '', text: '' };
  if (boundary) {
    for (const part of body.split(`--${boundary}`).slice(1, -1)) {
      const inner = parse(part.replace(/^\r\n/, ''));
      found.html ||= inner.html;
      found.text ||= inner.text;
    }
    return found;
  }
  const encoding = (headers['content-transfer-encoding'] || '').toLowerCase();
  const content =
    encoding === 'base64'
      ? Buffer.from(body, 'base64').toString('utf8')
      : encoding === 'quoted-printable'
        ? quotedPrintable(body)
        : Buffer.from(body, 'latin1').toString('utf8');
  if (/text\/html/i.test(type)) found.html = content;
  else found.text = content;
  return found;
}

// ── Web ─────────────────────────────────────────────────────────────────────
const esc = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const load = (id) => parse(fs.readFileSync(path.join(DIR, `${id}.eml`), 'latin1'));
const page = (body, refresh) => `<!doctype html><meta charset="utf-8"><title>Local inbox</title>
${refresh ? '<meta http-equiv="refresh" content="4">' : ''}
<style>body{font:15px system-ui;margin:0;background:#f6f7f9;color:#1c2330}header{background:#fff;border-bottom:1px solid #e3e6ec;padding:16px 28px;font-weight:600}
main{max-width:900px;margin:24px auto;padding:0 16px}a{color:#2456d6;text-decoration:none}.m{display:flex;gap:16px;background:#fff;border:1px solid #e3e6ec;border-radius:8px;padding:12px 16px;margin-bottom:8px;color:inherit}
.m b{flex:1}.d{color:#69738a}iframe{width:100%;height:75vh;border:1px solid #e3e6ec;border-radius:8px;background:#fff}</style>
<header>Local inbox <span class="d">· every email the platform sends</span></header><main>${body}</main>`;

http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const id = /^\/(m|body)\/([\w-]+)$/.exec(url.pathname);
    res.setHeader('content-type', 'text/html; charset=utf-8');
    try {
      if (id?.[1] === 'body') {
        const mail = load(id[2]);
        return res.end(`<base target="_blank">${mail.html || `<pre>${esc(mail.text)}</pre>`}`);
      }
      if (id) {
        const mail = load(id[2]);
        return res.end(
          page(`<p><a href="/">&larr; Inbox</a></p><h2>${esc(decodeWords(mail.headers.subject || ''))}</h2>
<p class="d">To ${esc(mail.headers.to)}</p><iframe src="/body/${id[2]}" sandbox="allow-popups allow-popups-to-escape-sandbox"></iframe>`),
        );
      }
      const ids = fs.readdirSync(DIR).filter((f) => f.endsWith('.eml')).map((f) => f.slice(0, -4)).sort().reverse();
      const rows = ids.slice(0, 100).map((i) => {
        const { headers } = load(i);
        return `<a class="m" href="/m/${i}"><b>${esc(decodeWords(headers.subject || ''))}</b><span>${esc(headers.to)}</span><span class="d">${new Date(+i.split('-')[0]).toLocaleTimeString()}</span></a>`;
      });
      res.end(page(rows.join('') || '<p class="d">No emails yet.</p>', true));
    } catch {
      res.statusCode = 404;
      res.end(page('<p>Not found. <a href="/">Inbox</a></p>'));
    }
  })
  .listen(8025, process.env.INBOX_HOST || '127.0.0.1', () => console.log('Inbox on http://localhost:8025'));
