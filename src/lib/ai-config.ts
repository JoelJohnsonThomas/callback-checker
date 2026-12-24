// The only file to change when switching AI provider or model. It works with
// any provider that accepts OpenAI-style chat requests with a JSON schema.
//
// The key itself is never written here, only the name of the variable in
// .env.local that holds it.

export const AI_CONFIG = {
  providerName: "Groq",
  url: "https://api.groq.com/openai/v1/chat/completions",
  model: "openai/gpt-oss-120b",
  apiKeyVariable: "GROQ_API_KEY",

  timeoutMs: 10_000,
  maxOutputTokens: 1024, // includes the model's hidden reasoning
  reasoningEffort: "low",

  // Groq's free plan for this model, from console.groq.com/docs/rate-limits,
  // read on December 23, 2026. The evaluation script will use these numbers.
  freeLimits: { requestsPerMinute: 10, requestsPerDay: 100, tokensPerMinute: 8_000 },

  // The most real AI requests the public page may use per day, for all visitors
  // together. The rest of the free plan is left for the evaluation script.
  demoRequestsPerDay: 60,
};
