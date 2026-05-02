// Normalise the different usage shapes returned by OpenAI and Anthropic
// into { inputTokens, outputTokens, cachedInputTokens }.

export function normalizeUsage(u) {
  if (!u || typeof u !== 'object') return null;
  // OpenAI chat completions
  if ('prompt_tokens' in u || 'completion_tokens' in u) {
    return {
      inputTokens: u.prompt_tokens || 0,
      outputTokens: u.completion_tokens || 0,
      cachedInputTokens: u.prompt_tokens_details?.cached_tokens || 0,
    };
  }
  // OpenAI responses API
  if ('input_tokens' in u && 'input_tokens_details' in u) {
    return {
      inputTokens: u.input_tokens || 0,
      outputTokens: u.output_tokens || 0,
      cachedInputTokens: u.input_tokens_details?.cached_tokens || 0,
    };
  }
  // Anthropic messages. input_tokens excludes cache reads/writes, so add them back.
  if ('input_tokens' in u || 'output_tokens' in u) {
    const cacheRead = u.cache_read_input_tokens || 0;
    const cacheWrite = u.cache_creation_input_tokens || 0;
    return {
      inputTokens: (u.input_tokens || 0) + cacheRead + cacheWrite,
      outputTokens: u.output_tokens || 0,
      cachedInputTokens: cacheRead,
    };
  }
  return null;
}

export function usageFromJson(body) {
  return { model: body?.model, usage: normalizeUsage(body?.usage) };
}

// Server-sent events: collect the model and the last/accumulated usage seen.
// OpenAI sends usage in the final chunk (with stream_options.include_usage).
// Anthropic sends input usage in message_start and output usage in message_delta.
export class SseUsageTap {
  constructor() {
    this.buffer = '';
    this.model = null;
    this.usage = null;
  }

  push(chunk) {
    this.buffer += chunk;
    let idx;
    while ((idx = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (line.startsWith('data:')) this.#onData(line.slice(5).trim());
    }
  }

  #onData(data) {
    if (!data || data === '[DONE]') return;
    let evt;
    try {
      evt = JSON.parse(data);
    } catch {
      return;
    }
    const msg = evt.message || evt.response || evt;
    if (msg.model) this.model = msg.model;
    const raw = msg.usage || evt.usage;
    const u = normalizeUsage(raw);
    if (!u) return;
    if (evt.type === 'message_delta' && this.usage) {
      // Anthropic: keep input from message_start, take the newest output count
      this.usage = { ...this.usage, outputTokens: u.outputTokens };
    } else {
      this.usage = u;
    }
  }

  result() {
    return { model: this.model, usage: this.usage };
  }
}
