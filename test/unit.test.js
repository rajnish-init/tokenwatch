import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPrice, costOf, DEFAULT_PRICES } from '../src/pricing.js';
import { normalizeUsage, SseUsageTap } from '../src/usage.js';

test('findPrice prefers the longest matching prefix', () => {
  assert.equal(findPrice('gpt-4o-mini-2024-07-18', DEFAULT_PRICES), DEFAULT_PRICES['gpt-4o-mini']);
  assert.equal(findPrice('gpt-4o-2024-08-06', DEFAULT_PRICES), DEFAULT_PRICES['gpt-4o']);
  assert.equal(findPrice('claude-sonnet-4-5', DEFAULT_PRICES), DEFAULT_PRICES['claude-sonnet']);
  assert.equal(findPrice('claude-3-5-haiku-latest', DEFAULT_PRICES), DEFAULT_PRICES['claude-haiku']);
  assert.equal(findPrice('mystery-model', DEFAULT_PRICES), null);
});

test('costOf charges cached input at the cached rate', () => {
  const price = { input: 2, output: 8, cachedInput: 0.5 };
  const c = costOf({ inputTokens: 1_000_000, cachedInputTokens: 400_000, outputTokens: 100_000 }, price);
  // 600k fresh * 2 + 400k * 0.5 + 100k * 8, per 1M
  assert.equal(c, 1.2 + 0.2 + 0.8);
});

test('normalizeUsage handles OpenAI and Anthropic shapes', () => {
  assert.deepEqual(
    normalizeUsage({ prompt_tokens: 10, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 2 } }),
    { inputTokens: 10, outputTokens: 5, cachedInputTokens: 2 },
  );
  assert.deepEqual(
    normalizeUsage({ input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }),
    { inputTokens: 130, outputTokens: 5, cachedInputTokens: 100 },
  );
  assert.equal(normalizeUsage(undefined), null);
});

test('SseUsageTap reads Anthropic stream usage across events', () => {
  const tap = new SseUsageTap();
  tap.push('event: message_start\ndata: {"type":"message_start","message":{"model":"claude-sonnet-4-5","usage":{"input_tokens":50,"output_tokens":1}}}\n\n');
  tap.push('event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":');
  tap.push('42}}\n\n');
  const r = tap.result();
  assert.equal(r.model, 'claude-sonnet-4-5');
  assert.deepEqual(r.usage, { inputTokens: 50, outputTokens: 42, cachedInputTokens: 0 });
});

test('SseUsageTap reads OpenAI final usage chunk', () => {
  const tap = new SseUsageTap();
  tap.push('data: {"model":"gpt-4o-mini","choices":[{"delta":{"content":"hi"}}]}\n\n');
  tap.push('data: {"model":"gpt-4o-mini","choices":[],"usage":{"prompt_tokens":7,"completion_tokens":3}}\n\n');
  tap.push('data: [DONE]\n\n');
  assert.deepEqual(tap.result().usage, { inputTokens: 7, outputTokens: 3, cachedInputTokens: 0 });
});
