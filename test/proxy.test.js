import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProxy } from '../src/proxy.js';
import { Ledger } from '../src/ledger.js';
import { DEFAULT_PRICES } from '../src/pricing.js';

let upstream, dir;
const listen = (srv) => new Promise((r) => srv.listen(0, () => r(srv.address().port)));

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tokenwatch-'));
  upstream = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}');
      if (parsed.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: {"model":"${parsed.model}","choices":[{"delta":{"content":"hi"}}]}\n\n`);
        res.write(`data: {"model":"${parsed.model}","choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":500}}\n\n`);
        res.end('data: [DONE]\n\n');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        model: parsed.model,
        echoAuth: req.headers.authorization,
        usage: { prompt_tokens: 1_000_000, completion_tokens: 0 },
      }));
    });
  });
  upstream.port = await listen(upstream);
});

after(() => {
  upstream.close();
  rmSync(dir, { recursive: true, force: true });
});

async function withProxy(opts, fn) {
  const ledger = new Ledger(join(dir, `${Math.random()}.jsonl`));
  const proxy = createProxy({
    upstream: `http://127.0.0.1:${upstream.port}`,
    ledger,
    prices: DEFAULT_PRICES,
    log: () => {},
    ...opts,
  });
  const port = await listen(proxy);
  try {
    await fn(`http://127.0.0.1:${port}`, ledger);
  } finally {
    proxy.close();
  }
}

const post = (url, body) =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer sk-test' },
    body: JSON.stringify(body),
  });

test('forwards requests, passes auth through and records cost', async () => {
  await withProxy({}, async (base, ledger) => {
    const r = await post(`${base}/v1/chat/completions`, { model: 'gpt-4o-mini' });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.echoAuth, 'Bearer sk-test');
    const [e] = ledger.entries();
    assert.equal(e.model, 'gpt-4o-mini');
    assert.equal(e.inputTokens, 1_000_000);
    assert.equal(e.cost, 0.15);
  });
});

test('meters streamed responses', async () => {
  await withProxy({}, async (base, ledger) => {
    const r = await post(`${base}/v1/chat/completions`, { model: 'gpt-4o', stream: true });
    const text = await r.text();
    assert.match(text, /\[DONE\]/);
    await new Promise((r) => setTimeout(r, 20));
    const [e] = ledger.entries();
    assert.equal(e.outputTokens, 500);
    assert.equal(e.cost, (1000 * 2.5 + 500 * 10) / 1e6);
  });
});

test('blocks with 429 once the budget is spent', async () => {
  await withProxy({ budget: 0.2 }, async (base, ledger) => {
    assert.equal((await post(`${base}/v1/chat/completions`, { model: 'gpt-4o-mini' })).status, 200);
    assert.equal((await post(`${base}/v1/chat/completions`, { model: 'gpt-4o-mini' })).status, 200);
    // 0.30 spent, over the 0.20 budget
    const blocked = await post(`${base}/v1/chat/completions`, { model: 'gpt-4o-mini' });
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).error.type, 'tokenwatch_budget_exceeded');
    assert.equal(ledger.entries().length, 2);
  });
});

test('summary endpoint reports spend by model', async () => {
  await withProxy({}, async (base) => {
    await post(`${base}/v1/chat/completions`, { model: 'gpt-4o-mini' });
    const s = await (await fetch(`${base}/__tokenwatch`)).json();
    assert.equal(s.requests, 1);
    assert.equal(s.byModel['gpt-4o-mini'].requests, 1);
  });
});
