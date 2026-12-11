import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { extractNotes, validateTranscript, summaryPrompt, escapeHtml, MAX_TRANSCRIPT } from '../src/notes.mjs';
import { decodeWav } from '../src/wav.mjs';
import { voiceNotes } from '../src/qvac.mjs';
import { createServer } from '../src/server.mjs';

function wav(samples = [-32768, 0, 16384, 32767]) {
  const out = Buffer.alloc(44 + samples.length * 2);
  out.write('RIFF'); out.writeUInt32LE(out.length - 8, 4); out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(16000, 24); out.writeUInt32LE(32000, 28); out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => out.writeInt16LE(s, 44 + 2 * i));
  return out;
}

function fakeSdk({ failAt, failUnload = false, failClose = false, transcript = 'Sam will test by Friday.', content = 'Actions: Sam will test by Friday.' } = {}) {
  const calls = [];
  let loads = 0;
  return { calls,
    async loadModel(options) {
      calls.push(['load', options]); loads++;
      if (failAt === `load${loads}`) throw new Error(`load${loads} failed`);
      return `model-${loads}`;
    },
    async transcribe(options) { calls.push(['transcribe', options]); if (failAt === 'transcribe') throw new Error('transcribe failed'); return transcript; },
    completion(options) {
      calls.push(['completion', options]);
      if (failAt === 'completion') throw new Error('completion failed');
      return { final: failAt === 'final' ? Promise.reject(new Error('generation failed')) : Promise.resolve({ contentText: content }) };
    },
    async unloadModel(options) { calls.push(['unload', options]); if (failUnload) throw new Error('unload failed'); },
    async close() { calls.push(['close']); if (failClose) throw new Error('close failed'); }
  };
}
const run = sdk => voiceNotes({ sdk, audioBuffer: Buffer.alloc(4), speechModel: 'whisper.bin', languageModel: 'qwen.gguf' });

test('extractive output copies evidence and labels the mode', () => {
  const result = extractNotes('We agreed to delay the demo. Sam will test on Friday. We still need to decide whether to record it.');
  assert.equal(result.mode, 'extractive-text');
  assert.deepEqual(result.decisions, ['We agreed to delay the demo.']);
  assert.ok(result.actions.includes('Sam will test on Friday.'));
  assert.ok(result.questions.includes('We still need to decide whether to record it.'));
  for (const sentence of Object.values(result).filter(Array.isArray).flat()) assert.ok(result.transcript.includes(sentence));
});
test('text with no final punctuation remains visible', () => assert.deepEqual(extractNotes('A final thought').summary, ['A final thought']));
test('empty categories remain empty rather than inventing tasks', () => {
  const result = extractNotes('The dashboard is blue.');
  assert.deepEqual(result.actions, []); assert.deepEqual(result.decisions, []); assert.deepEqual(result.questions, []);
});
test('transcript bounds and types are enforced', () => {
  for (const input of ['', '   ', null, 12, 'a'.repeat(MAX_TRANSCRIPT + 1)]) assert.throws(() => validateTranscript(input));
  assert.equal(validateTranscript('  ok  '), 'ok');
});
test('summary prompt quotes the transcript and requests grounded notes', () => {
  assert.ok(summaryPrompt('Sam will test.').includes('<transcript>\nSam will test.\n</transcript>'));
  assert.ok(summaryPrompt('Hello.').includes('Do not invent owners or deadlines'));
});
test('HTML escapes every markup delimiter', () => assert.equal(escapeHtml(`<script x="'">&`), '&lt;script x=&quot;&#39;&quot;&gt;&amp;'));
test('PCM16 WAV decoding normalizes signed samples to f32le', () => {
  const decoded = decodeWav(wav());
  assert.equal(decoded.samples, 4); assert.equal(decoded.seconds, 4 / 16000);
  assert.deepEqual([0, 4, 8, 12].map(i => decoded.audioBuffer.readFloatLE(i)), [-1, 0, .5, 32767 / 32768]);
});
test('WAV parser rejects invalid format, header, rate and missing chunks', () => {
  for (const mutate of [b => b.write('MP3!'), b => b.writeUInt32LE(8000, 24), b => b.writeUInt16LE(2, 22), b => b.writeUInt16LE(3, 20), b => b.writeUInt16LE(32, 34), b => b.write('JUNK', 36), b => b.writeUInt32LE(12345, 4)]) {
    const b = wav(); mutate(b); assert.throws(() => decodeWav(b));
  }
});
test('WAV parser rejects oversized, odd and truncated data', () => {
  assert.throws(() => decodeWav(wav([])));
  assert.throws(() => decodeWav(wav(new Array(16000 * 60 + 1).fill(0))));
  const odd = wav(); odd.writeUInt32LE(7, 40); assert.throws(() => decodeWav(odd));
  const truncated = wav(); truncated.writeUInt32LE(900, 40); assert.throws(() => decodeWav(truncated));
});
test('WAV parser skips well-formed ancillary chunks', () => {
  const base = wav(); const chunk = Buffer.alloc(10); chunk.write('JUNK'); chunk.writeUInt32LE(1, 4);
  const extended = Buffer.concat([base.subarray(0, 36), chunk, base.subarray(36)]);
  extended.writeUInt32LE(extended.length - 8, 4);
  assert.equal(decodeWav(extended).samples, 4);
});
test('native contract routes the model IDs and releases one model before loading the next', async () => {
  const sdk = fakeSdk(); const result = await run(sdk);
  assert.deepEqual(sdk.calls.map(c => c[0]), ['load', 'transcribe', 'unload', 'load', 'completion', 'unload', 'close']);
  assert.equal(sdk.calls[0][1].modelType, 'whispercpp-transcription');
  assert.equal(sdk.calls[1][1].modelId, 'model-1');
  assert.deepEqual(sdk.calls[2][1], { modelId: 'model-1', autoClose: false });
  assert.equal(sdk.calls[3][1].modelType, 'llamacpp-completion');
  assert.equal(sdk.calls[4][1].modelId, 'model-2');
  assert.equal(sdk.calls[4][1].generationParams.predict, 512);
  assert.equal(result.notes, 'Actions: Sam will test by Friday.');
  assert.equal(result.stages.at(-1), 'runtime closed');
});
for (const failure of ['load1', 'transcribe', 'load2', 'completion', 'final']) {
  test(`native contract closes runtime after ${failure} failure`, async () => {
    const sdk = fakeSdk({ failAt: failure });
    await assert.rejects(run(sdk), /failed/);
    assert.equal(sdk.calls.at(-1)[0], 'close');
    const expectedUnloadCount = failure === 'load1' ? 0 : failure === 'load2' ? 1 : failure === 'transcribe' ? 1 : 2;
    assert.equal(sdk.calls.filter(c => c[0] === 'unload').length, expectedUnloadCount);
  });
}
test('empty native transcript releases speech model and does not load a language model', async () => {
  const sdk = fakeSdk({ transcript: ' ' });
  await assert.rejects(run(sdk), /Transcript/);
  assert.equal(sdk.calls.filter(c => c[0] === 'load').length, 1);
  assert.equal(sdk.calls.at(-1)[0], 'close');
});
test('empty model notes are rejected and resources cleaned', async () => {
  const sdk = fakeSdk({ content: '' });
  await assert.rejects(run(sdk), /empty notes/);
  assert.equal(sdk.calls.at(-2)[0], 'unload'); assert.equal(sdk.calls.at(-1)[0], 'close');
});
test('cleanup errors are surfaced alongside original inference failure', async () => {
  const sdk = fakeSdk({ failAt: 'transcribe', failUnload: true, failClose: true });
  await assert.rejects(run(sdk), error => error instanceof AggregateError && error.errors.length === 3 && error.errors[0].message === 'transcribe failed');
});
test('invalid native inputs never start a runtime', async () => {
  const sdk = fakeSdk();
  await assert.rejects(voiceNotes({ sdk, audioBuffer: Buffer.alloc(3), speechModel: 'a', languageModel: 'b' }), /f32le/);
  await assert.rejects(voiceNotes({ sdk, audioBuffer: Buffer.alloc(4), speechModel: '', languageModel: 'b' }), /model paths/);
  await assert.rejects(run({}), /missing loadModel/);
  assert.deepEqual(sdk.calls, []);
});
test('HTTP preview serves real extraction, explicit native status and rejects mutations', async () => {
  const server = createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const html = await fetch(url + '/?text=' + encodeURIComponent('<script>alert(1)</script>. Sam will test.'));
    assert.equal(html.status, 200); const body = await html.text();
    assert.ok(body.includes('&lt;script&gt;')); assert.ok(!body.includes('<script>')); assert.ok(body.includes('Native inference: NOT RUN'));
    const notes = await (await fetch(url + '/api/notes?text=Sam%20will%20test.')).json();
    assert.deepEqual(notes.actions, ['Sam will test.']);
    assert.equal((await (await fetch(url + '/api/status')).json()).nativeInference, 'NOT RUN');
    assert.equal((await fetch(url + '/health')).status, 200);
    assert.equal((await fetch(url + '/api/demo')).status, 200);
    assert.equal((await fetch(url + '/?text=')).status, 400);
    assert.equal((await fetch(url + '/missing')).status, 404);
    assert.equal((await fetch(url, { method: 'POST' })).status, 405);
  } finally { server.close(); await once(server, 'close'); }
});
