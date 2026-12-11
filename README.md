# Local voice notes

Turn a short meeting recording into a transcript and notes while keeping inference on your machine. The audio command uses QVAC to run Whisper, releases the speech model, then runs a local Qwen-compatible language model. This sequential design avoids keeping both models resident at once.

The immediately runnable text mode uses explicit sentence-selection rules. It is useful for inspecting the flow and checking source evidence without downloading models. It does **not** perform speech recognition or LLM inference. The browser always labels this mode and reports native inference as **NOT RUN**.

## Run the text preview

Use Node.js 22.17 or newer. No package installation, API key or network access is needed for these commands:

```powershell
node --test
node src/cli.mjs
node src/cli.mjs --text sample-transcript.txt
node src/server.mjs
```

Open <http://127.0.0.1:8908/>. Paste a transcript and select **Create notes**. Notes copy exact sentences into summary, decisions, action and open-question groups. Sentences can appear in multiple groups; keyword matching is intentionally simple and may misclassify them. The server stores no transcript files. Submitted text appears in the local browser URL/history because the form uses GET.

## Run local speech and language inference

Install the optional native SDK separately:

```powershell
npm install --no-save @qvac/sdk@0.26.0
node src/cli.mjs --audio "C:\audio\meeting.wav" --speech "C:\models\whisper-tiny.bin" --language "C:\models\qwen-instruct.gguf"
```

Supply your own compatible Whisper `.bin` and Qwen chat/instruct `.gguf` model files from trusted upstream distributions. The command requires local files and does not select or download weights. QVAC's install includes native dependencies and can use substantial disk space. On Windows x64, the speech engine requires AVX2 and Vulkan 1.4 or newer, even with CPU inference selected; see the [platform requirements](https://docs.qvac.tether.io/sdk/platform-support/). Model memory, host drivers and runtime availability must be checked for your machine.

Input is limited to **60 seconds of mono, 16000 Hz, PCM16 WAV**. Convert other formats before running. The WAV reader checks RIFF/chunk lengths and normalizes PCM16 samples to a headerless float32 little-endian buffer, matching the speech model's `audioFormat: 'f32le'`. Native output includes the transcript, generated notes and completed lifecycle stages. Notes need human comparison against the transcript. The prompt requests evidence-bound notes but cannot guarantee grounding or defend against every malicious transcript. Generation is capped at 512 tokens; long transcripts can exceed a chosen model's context.

The adapter uses QVAC's canonical model types `whispercpp-transcription` and `llamacpp-completion`. Calls route by the IDs returned from `loadModel()`. It reads `completion(...).final.contentText`, unloads the loaded model after a failure or success, and always attempts `close()`. Inference and cleanup errors remain visible. A model can still exceed host memory; sequential loading does not establish that a model fits.

**Verification limit:** native engines and model inference have not run here. Tests use an explicitly simulated SDK to check request shapes, model-ID routing and cleanup/error handling; those tests are not proof of native compatibility. Text extraction, WAV parsing, CLI text mode and HTTP preview are runnable without the SDK. No microphone recording, mobile build, finetuning or other media capability is implemented.

## Code map

| File | Responsibility |
| --- | --- |
| `src/notes.mjs` | Validates transcript bounds, selects exact sentences, constructs the native prompt and escapes HTML. |
| `src/wav.mjs` | Validates narrow PCM16 WAV input and converts its samples into an f32le buffer. |
| `src/qvac.mjs` | Runs the sequential speech/transcript/notes lifecycle with model-ID routing and complete cleanup attempts. |
| `src/cli.mjs` | Selects text or native mode, validates local input/model files and prints JSON. |
| `src/server.mjs` | Serves the text form, JSON results and status on loopback; accepts GET requests only. |
| `test/notes.test.mjs` | Exercises evidence selection, WAV format and chunk boundaries, lifecycle failures and real HTTP behavior. |
| `sample-transcript.txt` | Synthetic meeting text for the offline example. |
| `package.json` | Defines commands, Node requirement and the optional pinned SDK peer dependency. |
| `.gitignore` | Excludes model/audio files, dependencies, secrets, caches and generated output. |
| `README.md` | Setup, architecture, code map and verification limits. |

```mermaid
flowchart LR
  A[PCM16 WAV] --> B[Validate and convert to f32le]
  B --> C[Load Whisper and transcribe]
  C --> D[Unload speech model]
  D --> E[Load local Qwen model]
  E --> F[Completion final contentText]
  F --> G[Unload model and close runtime]
  T[Supplied transcript] --> R[Extract exact sentences]
  R --> P[CLI JSON or local browser preview]
```

## HTTP routes

| Route | Result |
| --- | --- |
| `/` | Text input and actual extractive notes; `?text=...` changes the supplied transcript. |
| `/api/demo` | Sample extraction JSON. |
| `/api/notes?text=...` | Extraction JSON for supplied text. |
| `/api/status` | Explicit preview mode, native verification status and prerequisites. |
| `/health` | Process health and active mode. |

Unknown routes return 404, invalid text returns 400 and non-GET requests return 405. The server binds only to `127.0.0.1`; set `PORT` to change its port. It provides no remote authentication or native audio endpoint.

## Upstream references

- [QVAC source](https://github.com/tetherto/qvac), inspected at revision `f5512ad70af875ceeab21b51e6e4a6a883284fdf` (SDK package version `0.26.0`).
- [JS/TS setup](https://docs.qvac.tether.io/sdk/js-ts-sdk/), [transcription](https://docs.qvac.tether.io/sdk/ai-capabilities/transcription/) and [text generation](https://docs.qvac.tether.io/sdk/ai-capabilities/text-generation/).
- Source API checks: `packages/sdk/src/client/api/load-model.ts`, `transcribe.ts`, `completion-stream.ts`, `unload-model.ts`, `packages/sdk/src/utils/aggregate-events.ts` and `packages/sdk/examples/asr/whispercpp-filesystem.ts`.

This is a small independent example of the two-stage workflow. It does not redistribute upstream code or model weights.
