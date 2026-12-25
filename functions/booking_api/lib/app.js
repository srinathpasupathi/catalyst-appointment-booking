'use strict';
const { createBooking } = require('./booking');
const { AppError } = require('./errors');

const MAX_BODY_BYTES = 8 * 1024;

function createHandler({ getStore, business, now, log = console }) {
  return async (req, res) => {
    try {
      const url = new URL(req.url, 'http://local');
      const booking = async () => createBooking({ store: await getStore(req), business, now, log });
      switch (`${req.method} ${url.pathname.replace(/\/+$/, '')}`) {
        case 'GET /info':
          return send(res, 200, createBooking({ business, now }).info());
        case 'GET /slots':
          return send(res, 200, { slots: await (await booking()).freeSlots(Object.fromEntries(url.searchParams)) });
        case 'POST /appointments': {
          const { created, appointment } = await (await booking()).book(await readJson(req));
          return send(res, created ? 201 : 200, appointment);
        }
        // The token is a password for one appointment. It travels in the body,
        // because addresses end up in access logs and browser history.
        case 'POST /appointments/lookup':
          return send(res, 200, await (await booking()).lookup(await readJson(req)));
        case 'POST /appointments/cancel':
          return send(res, 200, await (await booking()).cancel(await readJson(req)));
        default:
          throw new AppError(404, 'not_found', 'No such route');
      }
    } catch (err) {
      if (err instanceof AppError) return send(res, err.status, { error: err.code, message: err.message });
      // The SDK rejects with plain objects, so there may be no stack. Never send this to the caller.
      log.error(`booking_api failed: ${err && (err.statusCode || '')} ${err && (err.code || '')} ${err && err.message}`);
      return send(res, 500, { error: 'server_error', message: 'Something went wrong. It is safe to try again.' });
    }
  };
}

async function readJson(req) {
  // A form on another site cannot send this content type without a CORS preflight.
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    throw new AppError(415, 'not_json', 'Send Content-Type: application/json');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) throw new AppError(413, 'too_large', 'Body is too large');
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new AppError(400, 'invalid_json', 'Body is not valid JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AppError(400, 'invalid_json', 'Body must be a JSON object');
  return body;
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

module.exports = { createHandler };
