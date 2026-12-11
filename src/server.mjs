import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { extractNotes, escapeHtml, MAX_TRANSCRIPT } from './notes.mjs';

const sample = await readFile(new URL('../sample-transcript.txt', import.meta.url), 'utf8');

export function createServer() {
  return http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    const send = (status, body, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, { 'Content-Type': type }); res.end(body);
    };
    if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return send(405, '{"error":"GET only"}'); }
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/favicon.ico') return send(204, '');
      if (url.pathname === '/health') return send(200, JSON.stringify({ status: 'ok', mode: 'extractive-text' }));
      if (!['/', '/api/demo', '/api/notes', '/api/status'].includes(url.pathname)) return send(404, '{"error":"Not found"}');
      if (url.pathname === '/api/status') return send(200, JSON.stringify({ preview: 'extractive-text', nativeInference: 'NOT RUN',
        nativePrerequisites: 'QVAC SDK 0.26.0, compatible host runtime, local Whisper and Qwen model files; CLI audio mode only.' }));
      const text = url.searchParams.has('text') ? url.searchParams.get('text') : sample;
      const notes = extractNotes(text);
      if (url.pathname !== '/') return send(200, JSON.stringify(notes, null, 2));
      const list = values => values.length ? '<ul>' + values.map(s => '<li>' + escapeHtml(s) + '</li>').join('') + '</ul>' : '<p>None matched the rules.</p>';
      const groups = ['summary', 'decisions', 'actions', 'questions'].map(key => '<section><h2>' + key[0].toUpperCase() + key.slice(1) + '</h2>' + list(notes[key]) + '</section>').join('');
      send(200, '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Local voice notes</title>' +
        '<style>body{font:17px/1.6 system-ui;background:#f7f5ef;color:#19302c;max-width:1000px;margin:3rem auto;padding:0 1.2rem}h1{font-size:2.8rem;line-height:1.1}textarea{width:100%;box-sizing:border-box;font:inherit;padding:1rem;border:1px solid #78968b;border-radius:8px}button{font:inherit;background:#12584a;color:white;border:0;border-radius:7px;padding:.6rem 1rem;margin:.7rem 0}section{background:white;border:1px solid #d6dfd8;padding:1rem 1.4rem;border-radius:10px}main{display:grid;grid-template-columns:1fr 1fr;gap:1rem}.mode{background:#e4eee8;padding:.8rem;border-radius:8px}a{color:#12624e}@media(max-width:650px){main{grid-template-columns:1fr}h1{font-size:2rem}}</style>' +
        '<h1>Local voice notes</h1><p class="mode"><strong>Text preview · extractive rules</strong><br>No speech recognition or language model runs in this browser preview.</p>' +
        '<p>Review a transcript and see the exact sentences selected for your notes.</p><form method="get" action="/"><label for="text">Transcript</label>' +
        '<textarea id="text" name="text" rows="7" maxlength="' + MAX_TRANSCRIPT + '" required>' + escapeHtml(notes.transcript) + '</textarea><button type="submit">Create notes</button></form>' +
        '<main>' + groups + '</main><h2>Audio pipeline</h2><p>WAV → local Whisper → transcript → local Qwen → notes. The command line adapter loads one model at a time, unloads it, then closes the runtime.</p>' +
        '<p><strong>Native inference: NOT RUN.</strong> The native path needs QVAC 0.26.0, suitable host libraries and local model weights. See README for setup and the audio command.</p>' +
        '<p><a href="/api/demo">Sample JSON</a> · <a href="/api/status">Runtime status</a> · <a href="/health">Health</a></p></html>', 'text/html; charset=utf-8');
    } catch (error) { send(400, JSON.stringify({ error: error.message })); }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 8908);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be 1..65535.');
  createServer().listen(port, '127.0.0.1', () => console.log(`Local voice notes: http://127.0.0.1:${port}/`));
}
