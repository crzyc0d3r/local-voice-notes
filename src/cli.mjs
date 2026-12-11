import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { extractNotes } from './notes.mjs';
import { decodeWav } from './wav.mjs';
import { voiceNotes } from './qvac.mjs';

const usage = 'Usage: node src/cli.mjs [--text transcript.txt] OR --audio clip.wav --speech whisper.bin --language qwen.gguf';

async function main() {
  const args = process.argv.slice(2);
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--text', '--audio', '--speech', '--language'].includes(args[i]) || !args[i + 1] || options[args[i]]) throw new Error(usage);
    options[args[i]] = args[i + 1];
  }
  if (options['--text'] && Object.keys(options).length !== 1) throw new Error(usage);
  if (!options['--audio']) {
    if (options['--speech'] || options['--language']) throw new Error(usage);
    const path = options['--text'] ? resolve(options['--text']) : new URL('../sample-transcript.txt', import.meta.url);
    if ((await stat(path)).size > 48000) throw new Error('Transcript file is too large.');
    return extractNotes(await readFile(path, 'utf8'));
  }
  if (!options['--speech'] || !options['--language'] || Object.keys(options).length !== 3) throw new Error(usage);
  const audioPath = resolve(options['--audio']);
  if ((await stat(audioPath)).size > 2_000_000) throw new Error('Audio file is too large; use a clip of at most 60 seconds.');
  const { audioBuffer, seconds } = decodeWav(await readFile(audioPath));
  const speechModel = resolve(options['--speech']);
  const languageModel = resolve(options['--language']);
  for (const model of [speechModel, languageModel]) {
    if (!(await stat(model)).isFile()) throw new Error('Model paths must name local files.');
  }
  let sdk;
  try { sdk = await import('@qvac/sdk'); }
  catch (error) { throw new Error('Native mode requires npm install --no-save @qvac/sdk@0.26.0 and its host runtime.', { cause: error }); }
  return { ...await voiceNotes({ sdk, audioBuffer, speechModel, languageModel }), audioSeconds: seconds };
}

main().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
  console.error(error.message);
  if (error instanceof AggregateError) for (const detail of error.errors) console.error(`  ${detail.message}`);
  process.exitCode = 1;
});
