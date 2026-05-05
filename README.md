# tokenwatch

**A local proxy that shows what each LLM API call costs and cuts you off at a budget you set.**

Provider dashboards update hours late, and they don't stop anything. A retry loop
hitting a flaky endpoint, or an agent left running overnight, can burn through
real money before you notice. tokenwatch sits between your code and the
API, reads the `usage` block on every response, prices it, and starts returning
`429` as soon as you've spent your budget.

- Works with **OpenAI** and **Anthropic** (plus anything with a compatible `usage` shape)
- Meters both normal and **streaming** responses
- Prices **cached input tokens** at the cached rate
- **Hard budget** per day, month or all time: requests are blocked, not just logged
- Zero dependencies, one JSONL file, nothing leaves your machine

## Install

```bash
git clone https://github.com/rajnish-init/tokenwatch && cd tokenwatch
npm link        # puts `tokenwatch` on your PATH (Node 20+)
```

## Use

```bash
# OpenAI, $5 a month cap
tokenwatch serve --provider openai --budget 5
export OPENAI_BASE_URL=http://localhost:8787/v1

# Anthropic, $2 a day cap, on another port
tokenwatch serve --provider anthropic --budget 2 --period day --port 8788
export ANTHROPIC_BASE_URL=http://localhost:8788
```

Your API key still goes straight through in the request headers. tokenwatch never stores it.

Every call gets logged:

```
claude-sonnet-4-5 in=200000 out=20000 $0.90000  (month: $0.9000 / $5)
```

Once the budget is gone, callers get:

```json
HTTP 429
{"error":{"type":"tokenwatch_budget_exceeded","message":"tokenwatch: month budget of $5 reached ..."}}
```

### Reports

```bash
tokenwatch report                 # this month, by model
tokenwatch report --period day
curl localhost:8787/__tokenwatch  # same data as JSON
tokenwatch reset                  # clear the ledger
```

## Prices

Default prices (USD per 1M tokens) live in [`src/pricing.js`](src/pricing.js).
Providers change prices, so override them in `~/.tokenwatch/pricing.json`:

```json
{
  "gpt-4o": { "input": 2.5, "output": 10, "cachedInput": 1.25 },
  "my-finetune": { "input": 3, "output": 12 }
}
```

Model names match on the longest prefix, so `gpt-4o-mini-2024-07-18` uses the `gpt-4o-mini` price.
If tokenwatch sees a model it has no price for, it logs a warning and records the call at $0.

## Limits

- The budget is checked **before** each request. The one request that pushes you over
  still completes, and everything after it is blocked.
- For OpenAI streaming, pass `stream_options: { include_usage: true }`. Without it, OpenAI
  doesn't send usage, so there's nothing to meter.

## Development

```bash
npm test
```

## License

MIT
