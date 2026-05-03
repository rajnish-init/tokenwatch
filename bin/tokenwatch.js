#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createProxy } from '../src/proxy.js';
import { Ledger } from '../src/ledger.js';
import { loadPrices } from '../src/pricing.js';

const UPSTREAMS = {
  openai: 'https://api.openai.com',
  anthropic: 'https://api.anthropic.com',
};

const HELP = `tokenwatch - see what your LLM calls cost, and stop them at a budget

Usage:
  tokenwatch serve [options]     start the proxy
  tokenwatch report [--period]   print spend by model
  tokenwatch reset               clear the ledger

Options:
  --provider <openai|anthropic>  upstream API (default: openai)
  --upstream <url>               custom upstream (overrides --provider)
  --port <n>                     port to listen on (default: 8787)
  --budget <usd>                 block requests once this much is spent
  --period <day|month|all>       budget window (default: month)
  --ledger <file>                ledger path (default: ~/.tokenwatch/ledger.jsonl)
  --pricing <file>               JSON price overrides, USD per 1M tokens

Then point your SDK at the proxy, e.g.
  OPENAI_BASE_URL=http://localhost:8787/v1
  ANTHROPIC_BASE_URL=http://localhost:8787
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    provider: { type: 'string', default: 'openai' },
    upstream: { type: 'string' },
    port: { type: 'string', default: '8787' },
    budget: { type: 'string' },
    period: { type: 'string', default: 'month' },
    ledger: { type: 'string', default: join(homedir(), '.tokenwatch', 'ledger.jsonl') },
    pricing: { type: 'string', default: join(homedir(), '.tokenwatch', 'pricing.json') },
    help: { type: 'boolean', short: 'h' },
  },
});

const cmd = positionals[0];
if (values.help || !cmd) {
  console.log(HELP);
  process.exit(cmd ? 0 : 1);
}

if (!['day', 'month', 'all'].includes(values.period)) {
  console.error(`--period must be day, month or all`);
  process.exit(1);
}

const ledger = new Ledger(values.ledger);

if (cmd === 'serve') {
  const upstream = values.upstream || UPSTREAMS[values.provider];
  if (!upstream) {
    console.error(`unknown provider "${values.provider}"`);
    process.exit(1);
  }
  const budget = values.budget != null ? Number(values.budget) : null;
  if (budget != null && !(budget >= 0)) {
    console.error('--budget must be a number of dollars');
    process.exit(1);
  }
  const server = createProxy({
    upstream,
    ledger,
    prices: loadPrices(values.pricing),
    budget,
    period: values.period,
  });
  const port = Number(values.port);
  server.listen(port, () => {
    console.log(`tokenwatch proxying ${upstream} on http://localhost:${port}`);
    console.log(`ledger: ${values.ledger}`);
    if (budget != null) {
      console.log(`budget: $${budget} per ${values.period}, spent so far $${ledger.spent(values.period).toFixed(4)}`);
    } else {
      console.log('no budget set: tracking only');
    }
  });
} else if (cmd === 'report') {
  const s = ledger.summary(values.period);
  console.log(`Spend this ${values.period}: $${s.total.toFixed(4)} across ${s.requests} requests\n`);
  const rows = Object.entries(s.byModel).sort((a, b) => b[1].cost - a[1].cost);
  if (!rows.length) console.log('(nothing recorded yet)');
  for (const [model, r] of rows) {
    console.log(
      `${model.padEnd(36)} ${String(r.requests).padStart(6)} req  ` +
        `${String(r.inputTokens).padStart(10)} in  ${String(r.outputTokens).padStart(9)} out  $${r.cost.toFixed(4)}`,
    );
  }
} else if (cmd === 'reset') {
  ledger.reset();
  console.log(`cleared ${values.ledger}`);
} else {
  console.error(`unknown command "${cmd}"\n`);
  console.log(HELP);
  process.exit(1);
}
