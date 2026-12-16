// Golf betting voice recognizer: a Cloudflare Worker that turns a short recording into text with
// Whisper (Workers AI). Paste this whole file into a Worker, add a Workers AI binding named AI, deploy.
// It answers only the golf app's own pages, keeps nothing, and needs no keys or passwords.
const APP = 'https://raadtechsolutions.github.io';
const MODEL = '@cf/openai/whisper-large-v3-turbo';
const MAX_BYTES = 4000000; // about 2 minutes of audio; a hole takes a few seconds

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': APP,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (origin !== APP) return new Response('This address only answers the golf app.', { status: 403, headers: cors });
    if (request.method !== 'POST') return new Response('Send audio with POST.', { status: 405, headers: cors });
    const audio = new Uint8Array(await request.arrayBuffer());
    if (!audio.length || audio.length > MAX_BYTES) return Response.json({ error: 'size' }, { status: 413, headers: cors });
    let bin = '';
    for (let i = 0; i < audio.length; i += 0x8000) bin += String.fromCharCode(...audio.subarray(i, i + 0x8000));
    const url = new URL(request.url);
    const language = url.searchParams.get('lang') === 'es' ? 'es' : 'en';
    const prompt = (url.searchParams.get('prompt') || '').slice(0, 500);
    try {
      const input = { audio: btoa(bin), task: 'transcribe', language };
      if (prompt) input.initial_prompt = prompt;
      const out = await env.AI.run(MODEL, input);
      return Response.json({ text: (out && out.text) || '' }, { headers: cors });
    } catch (e) {
      return Response.json({ error: String((e && e.message) || e).slice(0, 200) }, { status: 502, headers: cors });
    }
  },
};
