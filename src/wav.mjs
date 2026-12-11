export const MAX_AUDIO_SECONDS = 60;

// This decoder deliberately accepts one narrow, uncompressed WAV format.
export function decodeWav(input) {
  if (!Buffer.isBuffer(input) || input.length < 44) throw new Error('A complete WAV buffer is required.');
  if (input.toString('ascii', 0, 4) !== 'RIFF' || input.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Expected RIFF/WAVE audio.');
  const end = input.readUInt32LE(4) + 8;
  if (end !== input.length) throw new Error('WAV length does not match RIFF header.');
  let format;
  let data;
  for (let offset = 12; offset + 8 <= end;) {
    const tag = input.toString('ascii', offset, offset + 4);
    const size = input.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + size > end) throw new Error('Truncated WAV chunk.');
    if (tag === 'fmt ') {
      if (format || size < 16) throw new Error('Invalid WAV format chunk.');
      format = { encoding: input.readUInt16LE(start), channels: input.readUInt16LE(start + 2),
        rate: input.readUInt32LE(start + 4), byteRate: input.readUInt32LE(start + 8),
        align: input.readUInt16LE(start + 12), bits: input.readUInt16LE(start + 14) };
    }
    if (tag === 'data') {
      if (data) throw new Error('Multiple audio data chunks are unsupported.');
      data = input.subarray(start, start + size);
    }
    offset = start + size + (size % 2);
    if (offset > end) throw new Error('Missing WAV chunk padding.');
    if (offset < end && offset + 8 > end) throw new Error('Incomplete WAV chunk header.');
  }
  if (!format || !data) throw new Error('WAV requires format and data chunks.');
  const { encoding, channels, rate, bits, align, byteRate } = format;
  if (encoding !== 1 || channels !== 1 || rate !== 16000 || bits !== 16 || align !== 2 || byteRate !== 32000)
    throw new Error('Use mono 16000 Hz PCM16 WAV audio.');
  if (!data.length || data.length % 2 || data.length > 32000 * MAX_AUDIO_SECONDS)
    throw new Error(`Audio must contain 1 sample to ${MAX_AUDIO_SECONDS} seconds of PCM16.`);
  const audioBuffer = Buffer.alloc(data.length * 2);
  for (let i = 0; i < data.length / 2; i++) audioBuffer.writeFloatLE(data.readInt16LE(i * 2) / 32768, i * 4);
  return { audioBuffer, seconds: data.length / 32000, samples: data.length / 2 };
}
