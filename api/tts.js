/* ============================================================
   Anu AI — Vercel Serverless Function
   Text-to-speech via Gemini, using the server-side key.
   POST { text } -> { audio (base64), mime }.
   GET -> { ok, configured } (lets the web app know whether
   the server has a key, without ever exposing it).
   Never logs or returns the key. Plain error codes only.
   Same style as api/chat.js: Node ESM, no npm packages,
   native fetch only.
   ============================================================ */

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method === 'GET') {
    return res.status(200).json({ ok: true, configured: !!process.env.GEMINI_API_KEY });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
  if (!GEMINI_API_KEY) {
    return res.status(500).json({ error: 'not_configured' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = {}; }
  }
  let text = '';
  try { text = String((body && body.text) || '').trim(); } catch (e) {}
  if (!text) return res.status(400).json({ error: 'empty_text' });
  text = text.slice(0, 4000);

  // Primary: interactions API (current), WAV audio in steps[].content[].data
  try {
    const upstream = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'x-goog-api-key': GEMINI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-3.8-flash-tts',
        input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style: 'Read in a clear, natural voice.' }] }] }],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice: 'Kore' }] }
      })
    });
    if (upstream.ok) {
      const j = await upstream.json();
      const audio = findInteractionsAudio(j);
      if (audio) return res.status(200).json({ audio, mime: 'audio/wav' });
    }
  } catch (e) {}

  // Fallback: legacy generateContent TTS (raw PCM 24 kHz in inlineData)
  try {
    const upstream = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent', {
      method: 'POST',
      headers: { 'x-goog-api-key': GEMINI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } } }
      })
    });
    if (upstream.ok) {
      const j = await upstream.json();
      const parts = (j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
      const hit = parts.find((p) => p && p.inlineData && p.inlineData.data);
      if (hit) return res.status(200).json({ audio: hit.inlineData.data, mime: 'audio/l16;rate=24000' });
    }
  } catch (e) {}

  return res.status(500).json({ error: 'tts_unavailable' });
}

function findInteractionsAudio(j) {
  try {
    const steps = (j && j.steps) || [];
    for (const step of steps) {
      const items = (step && step.content) || [];
      for (const c of items) { if (c && c.data) return c.data; }
    }
    if (j && j.output_audio && j.output_audio.data) return j.output_audio.data;
    const parts = (j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
    const hit = parts.find((p) => p && p.inlineData && p.inlineData.data);
    if (hit) return hit.inlineData.data;
  } catch (e) {}
  return null;
}
