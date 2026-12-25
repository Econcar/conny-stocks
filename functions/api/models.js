// Vilka Anthropic-modeller frontend får välja mellan (Cloudflare Pages Function).
// Samma lista som AI_MODELS i shared/ai-models.js (test/ai-models.test.mjs kontrollerar det).
export async function onRequest() {
  return new Response(JSON.stringify({
    allowed: [
      'claude-haiku-5-5',
      'claude-sonnet-5-6',
      'claude-opus-5-6',
      'claude-sonnet-5-5',
      'claude-opus-5-5',
      'claude-fable-5-2',
      'claude-haiku-4-5',
      'claude-sonnet-5',
      'claude-sonnet-4-6',
      'claude-opus-4-8',
      'claude-fable-5'
    ],
    default: 'claude-haiku-5-5'
  }), {
    headers: { 'Content-Type': 'application/json' }
  });
}
