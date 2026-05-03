import http from 'node:http';
import { Readable } from 'node:stream';
import { findPrice, costOf } from './pricing.js';
import { usageFromJson, SseUsageTap } from './usage.js';

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'host',
  'content-length', 'content-encoding',
]);

/**
 * opts: { upstream, ledger, prices, budget, period, warnAt, log }
 * budget: number in USD, or null for "track only".
 */
export function createProxy(opts) {
  const { upstream, ledger, prices, budget = null, period = 'month', warnAt = 0.8 } = opts;
  const log = opts.log ?? ((m) => console.log(m));
  let warned = false;

  return http.createServer(async (req, res) => {
    if (req.url === '/__tokenwatch') return sendJson(res, 200, ledger.summary(period));

    const spent = ledger.spent(period);
    if (budget != null && spent >= budget) {
      log(`blocked ${req.method} ${req.url}: spent $${spent.toFixed(4)} of $${budget} ${period} budget`);
      return sendJson(res, 429, {
        error: {
          type: 'tokenwatch_budget_exceeded',
          message: `tokenwatch: ${period} budget of $${budget} reached ($${spent.toFixed(4)} spent). Raise it with --budget or run "tokenwatch reset".`,
        },
      });
    }

    const body = await readBody(req);
    const target = new URL(req.url, upstream);
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (!HOP_BY_HOP.has(k)) headers[k] = v;
    // Ask for uncompressed bodies so usage can be read without decoding.
    headers['accept-encoding'] = 'identity';

    let up;
    try {
      up = await fetch(target, {
        method: req.method,
        headers,
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
      });
    } catch (err) {
      log(`upstream error: ${err.message}`);
      return sendJson(res, 502, { error: { type: 'tokenwatch_upstream_error', message: err.message } });
    }

    const outHeaders = {};
    up.headers.forEach((v, k) => {
      if (!HOP_BY_HOP.has(k)) outHeaders[k] = v;
    });
    res.writeHead(up.status, outHeaders);

    const isSse = (up.headers.get('content-type') || '').includes('text/event-stream');
    const finish = (model, usage) => {
      if (!usage) return;
      const reqModel = safeModel(body);
      const m = model || reqModel;
      const price = findPrice(m, prices);
      const cost = costOf(usage, price);
      ledger.record({ model: m, path: req.url, status: up.status, ...usage, cost, priced: !!price });
      const total = ledger.spent(period);
      log(`${m} in=${usage.inputTokens} out=${usage.outputTokens} $${cost.toFixed(5)}  (${period}: $${total.toFixed(4)}${budget != null ? ` / $${budget}` : ''})`);
      if (!price) log(`  warning: no price for model "${m}", recorded as $0. Add it to pricing.json.`);
      if (budget != null && !warned && total >= budget * warnAt) {
        warned = true;
        log(`  heads up: ${Math.round((total / budget) * 100)}% of ${period} budget used`);
      }
    };

    if (!up.body) {
      res.end();
      return;
    }

    if (isSse) {
      const tap = new SseUsageTap();
      const decoder = new TextDecoder();
      const stream = Readable.fromWeb(up.body);
      stream.on('data', (chunk) => {
        tap.push(decoder.decode(chunk, { stream: true }));
        res.write(chunk);
      });
      stream.on('end', () => {
        res.end();
        const r = tap.result();
        finish(r.model, r.usage);
      });
      stream.on('error', () => res.end());
      return;
    }

    const buf = Buffer.from(await up.arrayBuffer());
    res.end(buf);
    try {
      const r = usageFromJson(JSON.parse(buf.toString('utf8')));
      finish(r.model, r.usage);
    } catch {
      // not JSON (e.g. audio, files) - nothing to meter
    }
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function safeModel(buf) {
  try {
    return JSON.parse(buf.toString('utf8')).model;
  } catch {
    return undefined;
  }
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
}
