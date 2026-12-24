// Golf betting voice recognizer: a Cloudflare Worker that turns a short recording into text with
// Whisper (Workers AI), and (Preview 17) reads a photo of a course scorecard at /scan.
// Paste this whole file into a Worker, add a Workers AI binding named AI, deploy.
// It answers only the golf app's own pages, keeps nothing, and needs no keys or passwords.
// Both run inside the Workers AI free daily allowance; on the free plan a day over it simply fails.
const APP = 'https://raadtechsolutions.github.io';
const MODEL = '@cf/openai/whisper-large-v3-turbo';
const MAX_BYTES = 4000000; // about 2 minutes of audio; a hole takes a few seconds
const VISION = ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/google/gemma-3-12b-it'];
const MAX_IMAGE = 3000000; // the app sends a 1600 px JPEG
// Preview 21: the app's spoken questions in a natural Mexican male voice (Deepgram Aura-2, Mexican Spanish).
// About 2.7 Neurons a character: a guided setup and a round's questions come to roughly 1,500 characters.
const VOICE = '@cf/deepgram/aura-2-es';
// Every Spanish voice Workers AI offers for aura-2-es. Aquila (Latin American, male) is the one Caddy Juan asks for.
const SPEAKERS = ['aquila', 'javier', 'sirio', 'nestor', 'alvaro', 'selena', 'estrella', 'celeste', 'carina', 'diana'];
// English voices (no accent) read by the English model: Orion can be picked in the app to compare.
const VOICE_EN = '@cf/deepgram/aura-2-en';
const SPEAKERS_EN = ['orion', 'apollo', 'arcas'];
const SCAN_PROMPT = 'This photo is a golf course scorecard. Read the PAR row and the HANDICAP row ' +
  '(also called HCP, HDCP, Stroke Index, S.I., or Ventaja) for holes 1 to 18. If there are several handicap rows, use the men\'s. ' +
  'Answer with JSON only, no other words: {"holes":[{"hole":1,"par":4,"hcp":7}]} with one entry per hole. ' +
  'Use null for any value you cannot read clearly. Never guess.';

async function scan(request, env, cors) {
  const img = new Uint8Array(await request.arrayBuffer());
  if (!img.length || img.length > MAX_IMAGE) return Response.json({ error: 'size' }, { status: 413, headers: cors });
  let bin = '';
  for (let i = 0; i < img.length; i += 0x8000) bin += String.fromCharCode(...img.subarray(i, i + 0x8000));
  const url = 'data:image/jpeg;base64,' + btoa(bin);
  let last = 'no model answered';
  for (const model of VISION) {
    try {
      const out = await env.AI.run(model, {
        messages: [{ role: 'user', content: [{ type: 'text', text: SCAN_PROMPT }, { type: 'image_url', image_url: { url } }] }],
        max_tokens: 1200, temperature: 0,
      });
      const r = out && out.response;
      const data = typeof r === 'object' && r ? r : JSON.parse(String(r || '').slice(String(r || '').indexOf('{'), String(r || '').lastIndexOf('}') + 1));
      if (data && Array.isArray(data.holes)) return Response.json({ holes: data.holes.slice(0, 18) }, { headers: cors });
      last = 'no holes in the answer';
    } catch (e) { last = String((e && e.message) || e).slice(0, 200); }
  }
  return Response.json({ error: last }, { status: 502, headers: cors });
}

// Listening test (Dec 24): the same recording read by Deepgram Nova-3, with the players' names and golf words
// given as key terms. Free plan: about 473 Neurons a minute of audio, from the same 10,000 a day.
const NOVA = '@cf/deepgram/nova-3';
async function nova(request, env, cors) {
  const audio = new Uint8Array(await request.arrayBuffer());
  if (!audio.length || audio.length > MAX_BYTES) return Response.json({ error: 'size' }, { status: 413, headers: cors });
  const url = new URL(request.url);
  const language = url.searchParams.get('lang') === 'es' ? 'es' : 'en';
  const keyterm = (url.searchParams.get('terms') || '').slice(0, 500);
  const input = { audio: { body: new Blob([audio]).stream(), contentType: request.headers.get('Content-Type') || 'audio/wav' }, language, smart_format: true, numerals: true };
  if (keyterm) input.keyterm = keyterm;
  try {
    const out = await env.AI.run(NOVA, input);
    const alt = out && out.results && out.results.channels && out.results.channels[0] && out.results.channels[0].alternatives && out.results.channels[0].alternatives[0];
    return Response.json({ text: (alt && alt.transcript) || '' }, { headers: cors });
  } catch (e) {
    return Response.json({ error: String((e && e.message) || e).slice(0, 200) }, { status: 502, headers: cors });
  }
}
export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': APP,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (origin !== APP) return new Response('This address only answers the golf app.', { status: 403, headers: cors });
    const path = new URL(request.url).pathname;
    if (path === '/say') {
      if (request.method === 'GET') return new Response(null, { status: 204, headers: cors }); // the app asks whether the voice is here
      if (request.method !== 'POST') return new Response('Send text with POST.', { status: 405, headers: cors });
      let body = {};
      try { body = await request.json(); } catch (e) {}
      const text = String(body.text || '').slice(0, 300).trim();
      const en = SPEAKERS_EN.includes(body.speaker);
      const speaker = en || SPEAKERS.includes(body.speaker) ? body.speaker : 'javier';
      if (!text) return Response.json({ error: 'text' }, { status: 400, headers: cors });
      try {
        const audio = await env.AI.run(en ? VOICE_EN : VOICE, { text, speaker, encoding: 'mp3' });
        return new Response(audio, { headers: { ...cors, 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' } });
      } catch (e) {
        return Response.json({ error: String((e && e.message) || e).slice(0, 200) }, { status: 502, headers: cors });
      }
    }
    if (request.method !== 'POST') return new Response('Send audio with POST.', { status: 405, headers: cors });
    if (new URL(request.url).pathname === '/scan') return scan(request, env, cors);
    if (path === '/nova') return nova(request, env, cors); // listening test: Deepgram Nova-3 beside Whisper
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
