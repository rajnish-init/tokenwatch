import { readFileSync, existsSync } from 'node:fs';

// USD per 1M tokens. These are starting defaults: providers change prices,
// so override them with a pricing.json (see README) instead of trusting these blindly.
export const DEFAULT_PRICES = {
  'gpt-4o-mini': { input: 0.15, output: 0.6, cachedInput: 0.075 },
  'gpt-4o': { input: 2.5, output: 10, cachedInput: 1.25 },
  'gpt-4.1-mini': { input: 0.4, output: 1.6, cachedInput: 0.1 },
  'gpt-4.1': { input: 2, output: 8, cachedInput: 0.5 },
  'o4-mini': { input: 1.1, output: 4.4, cachedInput: 0.275 },
  'claude-haiku': { input: 1, output: 5, cachedInput: 0.1 },
  'claude-sonnet': { input: 3, output: 15, cachedInput: 0.3 },
  'claude-opus': { input: 15, output: 75, cachedInput: 1.5 },
};

export function loadPrices(file) {
  if (!file || !existsSync(file)) return { ...DEFAULT_PRICES };
  const custom = JSON.parse(readFileSync(file, 'utf8'));
  return { ...DEFAULT_PRICES, ...custom };
}

// Longest-prefix match so "claude-sonnet-4-5-20250929" resolves to "claude-sonnet"
// and "gpt-4o-mini-2024-07-18" resolves to "gpt-4o-mini", not "gpt-4o".
export function findPrice(model, prices) {
  if (!model) return null;
  if (prices[model]) return prices[model];
  let best = null;
  let bestLen = 0;
  for (const key of Object.keys(prices)) {
    if (model.startsWith(key) && key.length > bestLen) {
      best = prices[key];
      bestLen = key.length;
    }
  }
  if (best) return best;
  // claude-3-5-sonnet-... style names: match on the family word
  for (const fam of ['opus', 'sonnet', 'haiku']) {
    if (model.includes(fam) && prices[`claude-${fam}`]) return prices[`claude-${fam}`];
  }
  return null;
}

export function costOf(usage, price) {
  if (!price) return 0;
  const cached = usage.cachedInputTokens || 0;
  const freshInput = Math.max(0, (usage.inputTokens || 0) - cached);
  const cachedRate = price.cachedInput ?? price.input;
  return (
    (freshInput * price.input + cached * cachedRate + (usage.outputTokens || 0) * price.output) / 1e6
  );
}
