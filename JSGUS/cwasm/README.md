# GUS C/WASM Patch Generator and MIDI Studio

This folder contains a C99 GUS `.pat` generator compiled to WebAssembly, its JavaScript API, and a static web application. Patch rendering and MIDI playback/rendering run in the browser; there is no server-side application code.

## Build the WebAssembly module

The build script expects Emscripten at `D:\MagicServer\www\emsdk`. From this folder run:

```bat
build.bat
```

The script calls `D:\MagicServer\www\emsdk\emsdk_env.bat` and creates:

- `dist\gus_patch_generator.mjs`
- `dist\gus_patch_generator.wasm`

Rebuild after changing `gus_patch_generator.c`.

## Run the static application

Serve the repository with any static HTTP server and open `JSGUS/cwasm/index.html`. For the local IIS setup, the URL is typically:

```text
http://localhost/gusmalik/JSGUS/cwasm/
```

Do not open the page using `file://`: the app loads the preset JSON and WebAssembly module using `fetch()`. The page uses the local copies of `TimidityPlayer`, its libTiMidity WASM runtime, and JSZip. A browser with WebAssembly and Web Audio support is required.

The app can:

1. Select a preset genre and update its available melody/drum banks and instruments.
2. Generate one complete multi-zone `.pat` file for a selected instrument.
3. Generate every melody and drum patch in every configured bank, write a relative-path `timidity.cfg`, and download the package as a ZIP.
4. Load a MIDI file, generate its required patches on demand, play/pause/seek/stop, and render it offline to WAV.

## JavaScript API

```js
import {
  createTimidityCfg,
  createWasmPatchGenerator,
  getPresetBanks,
  getPrograms,
  loadPresetSet
} from "./wasm-patch-generator.js";

const [generator, presetSet] = await Promise.all([
  createWasmPatchGenerator(),
  loadPresetSet("gm")
]);

const banks = getPresetBanks(presetSet, false);
const instruments = getPrograms(presetSet, false, banks[0].bank);
const piano = instruments.find(({ program }) => program === 0);

const patch = await generator.generateInstrumentPatch({
  presetSet,
  isDrum: false,
  bank: 0,
  program: piano.program
});
// patch.bytes is the complete multi-zone GUS patch.
// patch.path is relative to the package root.

const configText = createTimidityCfg(presetSet);
```

### Preset loading and lookup

- `loadPresetSet(id, { baseUrl, bank })` reads `preset.json` and the melody/drum data. `baseUrl` defaults to `JSGUS/presets/`. It returns `{ presetSetId, bank, melodic, drum }`; banked source data is retained so other banks can be selected later.
- `getPresetBanks(presetSet, isDrum)` lists configured banks and instrument counts.
- `getPrograms(presetSet, isDrum, bank)` returns `{ program, name }` entries for a selected bank. Drum `program` values are MIDI note numbers.
- `resolvePresetBank(source, bank)` resolves one source bank.
- `getPitchRanges(isDrum, program, preset)` returns the pitch zones used by the generator.
- `getInstrumentPatchPath({ bank, isDrum, program, name })` creates a safe, relative patch path such as `bank-000/melodic/000_Acoustic_Grand_Piano.pat`.
- `createTimidityCfg(presetSet)` creates a TiMidity configuration containing every configured melody bank and drumset, with patch paths relative to `timidity.cfg`.

### Patch generation

`generator.generatePatch(options)` generates one sample zone for a custom or selected preset. `generator.generateFromPresetSet(options)` generates one selected pitch range from a genre preset. Both return `{ bytes, fileName, mimeType }`.

`generator.generateInstrumentPatch(options)` generates all pitch zones for one instrument and combines them into a single GUS patch:

```js
const result = await generator.generateInstrumentPatch({
  presetSet,
  isDrum: false,
  bank: 0,
  program: 0,
  seed: 1234,
  onProgress: ({ completed, total, pitchRange }) => {
    console.log(completed, total, pitchRange);
  }
});
// { bytes, fileName, path, mimeType, zoneCount }
```

Complete instrument patches write the sample rate as Hz in the GUS sample header, matching the `TimidityPlayer` patches produced by `instrument-generator.html`. `generatePatch()` and `generateFromPresetSet()` retain the encoder's adaptive GUS period format unless `sampleRateHzInHeader: true` is supplied. Generation accepts `signal: AbortSignal` and reports input/render errors by throwing an exception. The `onProgress` callback is optional.

### Browser generation speed benchmark

Compared generation of one complete patch for General MIDI bank 0, melodic program 0 (Acoustic Grand Piano, 12 zones). The C/WASM app (`JSGUS/cwasm/index.html`) and JavaScript export (`instrument-generator.html`) were already loaded in the same browser session. For each, one warm-up was followed by three measured runs; timing covered generation through patch assembly, with browser downloads prevented. The PHP result was measured with the same preset using `JSGUS/php/ProjectPatchGenerator.php` from PHP CLI; preset loading and process startup were outside the timed region. All three produced an 890,447-byte patch.

| Generator | Warm-up | Three measured runs | Median |
| --- | ---: | ---: | ---: |
| C/WASM | 3,906 ms | 4,188 / 3,691 / 3,701 ms | 3,701 ms |
| JavaScript (`instrument-generator.html`) | 1,811 ms | 1,445 / 1,447 / 1,489 ms | 1,447 ms |
| PHP (`ProjectPatchGenerator.php`, CLI) | Performed, not timed | 15,892 / 14,745 / 14,291 ms | 14,745 ms |

In this run, JavaScript was about 2.56× faster than C/WASM and about 10.19× faster than PHP; C/WASM was about 3.98× faster than PHP. These are machine- and runtime-dependent measurements, not a universal performance guarantee.

#### Why JavaScript was faster in this run

The result is more likely explained by these implementations' call paths and data handling than by JavaScript being inherently faster than C or PHP:

- The JavaScript export calls `buildMidiPatchData()` for the zones in-process, then `buildMidiPatch()` calls `GusPatchEncoder.encode()` once for the complete patch. Rendering uses `Float32Array`; the encoder allocates the final `ArrayBuffer` once and writes sample data directly into it.
- `WasmPatchGenerator.generateInstrumentPatch()` calls `generatePatch()` once per zone. Each call serializes a request to JSON, copies it into WASM memory, invokes C, copies the generated single-zone patch back to JavaScript, and frees the temporary memory. It then merges the zone patches with `mergeGusPatchZones()`. The loop also yields to the browser and reports progress for each zone. Those steps are included in the measured UI time, so the result is not a measurement of the C renderer alone.
- The PHP `ProjectPatchGenerator::generate()` and `MelodicRenderer` use PHP-level loops and regular arrays for rendered samples. `generate()` then converts each PCM value with `pack('v', ...)` while building a binary string. That per-sample work and data conversion add overhead compared with the JavaScript typed-array path in this case.

No profiler was used to attribute exact time to individual steps. These are code-path explanations for this specific benchmark, not a general ranking of the languages or runtimes.

This compares PAT generation and encoding only. It does not measure MIDI playback preparation, patch loading for playback, or offline rendering. The PHP timing excludes the HTTP response and transfer of the 890,447-byte PAT from server to browser; that transfer time must be included when comparing actual user wait time, and depends on the server and network.

### Recommendation

- For generating one or a few instruments quickly in the browser, prefer the JavaScript generator for now: the measured median was about 2.56× faster.
- The resulting `.pat` files were the same size. This benchmark did not measure RAM use, total page download size, or WASM startup time, so it does not establish which implementation is lighter overall. The timings were taken after both pages and generators had initialized.
- C/WASM is a reasonable choice when sharing the C generator with native or other non-browser targets, or when keeping a single C implementation is more important than single-patch latency. For large batch workloads, benchmark the actual workload before choosing it; this single-instrument test shows no speed advantage for WASM.

`generator.createInstrumentLoader(presetSet, options)` creates a cached loader compatible with `TimidityPlayer`:

```js
const player = new TimidityPlayer({
  patchUrlBase: "gus-patch",
  timidityCfgLoader: () => createTimidityCfg(presetSet),
  instrumentLoader: generator.createInstrumentLoader(presetSet)
});
await player.init();
await player.load(midiBytes);
player.play();
const wav = await player.renderOffline({ sampleRate: 44100 });
```

The static app configures its player at 48 kHz with instrument panning and clipping prevention enabled, matching the instrument-generator player.

### Full genre package generation

`generator.generateGenreFiles(presetSet, options)` generates every configured instrument in every bank. It returns `{ presetSetId, timidityCfg, manifest, files }`; pass `onFile` to stream each generated `{ bank, isDrum, program, path, bytes }` to a ZIP writer without retaining all patch bytes in the returned `files` array. `onProgress` receives zone/file progress events. `signal` can cancel between zones and files.

```js
const zip = new JSZip();
const result = await generator.generateGenreFiles(presetSet, {
  signal: abortController.signal,
  onFile: ({ path, bytes }) => zip.file(path, bytes)
});
zip.file("timidity.cfg", result.timidityCfg);
zip.file("manifest.json", JSON.stringify(result.manifest, null, 2));
const blob = await zip.generateAsync({ type: "blob" });
```

`mergeGusPatchZones(zonePatches)` is also exported for combining compatible single-zone GUS patch byte arrays.

### Custom presets

```js
const patch = generator.generatePatch({
  preset: { frequency: 440, length: 22050, loop: false, harmonics: [1] },
  name: "My Instrument",
  shortName: "My Inst",
  description: "A custom instrument preset.",
  masterGain: 1,
  program: 0,
  pitchFrom: 48,
  pitchTo: 72,
  sampleRate: 22050,
  duration: 0.25,
  waveform: null,
  rootFrequency: null,
  seed: 1234
});
```

`waveform` may be a supported waveform name, a harmonic array, or `null` for the preset waveform. The C/WASM generator supports melody and drum presets, multi-zone rendering, looped samples, noise, filters, envelopes, equalization, formants, amplifier/distortion stages, and deterministic seeds.

## Tests

After building the WASM module, run from this folder:

```bat
node test.mjs
```

The smoke tests cover preset loading, bank selection, patch generation, multi-zone patch headers, TiMidity configuration paths, dynamic instrument loading, and deterministic output.
