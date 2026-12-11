import { summaryPrompt, validateTranscript } from './notes.mjs';

// SDK 0.26 API contract; injecting the SDK enables lifecycle tests without native engines.
export async function voiceNotes({ sdk, audioBuffer, speechModel, languageModel }) {
  for (const name of ['loadModel', 'transcribe', 'completion', 'unloadModel', 'close']) {
    if (typeof sdk?.[name] !== 'function') throw new Error(`QVAC SDK is missing ${name}().`);
  }
  if (!Buffer.isBuffer(audioBuffer) || !audioBuffer.length || audioBuffer.length % 4)
    throw new Error('Expected nonempty f32le audio samples.');
  for (const source of [speechModel, languageModel]) {
    if (typeof source !== 'string' || !source.trim()) throw new Error('Both local model paths are required.');
  }
  let loaded;
  let failure;
  const cleanupErrors = [];
  const stages = [];
  let result;
  try {
    loaded = await sdk.loadModel({ modelSrc: speechModel, modelType: 'whispercpp-transcription', modelConfig: {
      audioFormat: 'f32le', strategy: 'greedy', language: 'en', temperature: 0,
      noTimestamps: true, contextParams: { useGpu: false }
    } });
    stages.push('speech loaded');
    const transcript = validateTranscript(await sdk.transcribe({ modelId: loaded, audioChunk: audioBuffer }));
    stages.push('audio transcribed');
    await sdk.unloadModel({ modelId: loaded, autoClose: false });
    loaded = undefined;
    stages.push('speech unloaded');
    loaded = await sdk.loadModel({ modelSrc: languageModel, modelType: 'llamacpp-completion', modelConfig: { ctxSize: 4096 } });
    stages.push('language loaded');
    const run = sdk.completion({ modelId: loaded,
      history: [{ role: 'user', content: summaryPrompt(transcript) }], stream: false,
      generationParams: { temperature: 0, predict: 512 } });
    const final = await run.final;
    if (typeof final?.contentText !== 'string' || !final.contentText.trim()) throw new Error('Language model returned empty notes.');
    stages.push('notes generated');
    result = { mode: 'native-qvac', transcript, notes: final.contentText.trim(), stages,
      evidence: 'Local speech and language inference through QVAC; check generated notes against the transcript.' };
  } catch (error) {
    failure = error;
  } finally {
    if (loaded !== undefined) {
      try { await sdk.unloadModel({ modelId: loaded, autoClose: false }); stages.push('model unloaded'); }
      catch (error) { cleanupErrors.push(error); }
    }
    try { await sdk.close(); stages.push('runtime closed'); }
    catch (error) { cleanupErrors.push(error); }
  }
  if (cleanupErrors.length) throw new AggregateError(failure ? [failure, ...cleanupErrors] : cleanupErrors,
    failure ? `Inference failed: ${failure.message}; cleanup also failed.` : 'Inference finished but cleanup failed.');
  if (failure) throw failure;
  return result;
}
