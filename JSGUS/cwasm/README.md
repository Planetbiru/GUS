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

### `ProjectPatchGenerator` compatibility

`WasmPatchGenerator` mirrors the public `ProjectPatchGenerator` interface: `getPrograms(isDrum)`, `generate(options)`, `slugify(value)`, and its static range, pitch, sample-rate, and waveform helpers/constants. `generate(options)` returns the same patch metadata and nested patch structure, plus `bytes` containing that generated zone's `.pat`. The generator factory is asynchronous because it loads the WebAssembly module.

Initialize it with `createWasmPatchGenerator(options)`, passing the preset data and render settings used by `ProjectPatchGenerator`. For banked presets, provide `{ presetSet, bank }` to the factory or call `setPresetSet(presetSet, bank)` before `getPrograms()` and `generate()`. The C/WASM-specific multi-zone, loader, and export methods remain available as additional API.

```js
import {
  WasmPatchGenerator,
  createTimidityCfg,
  createWasmPatchGenerator,
  loadPresetSet,
  mergeGusPatchZones
} from "./wasm-patch-generator.js";

const presetSet = await loadPresetSet("gm");
const generator = await createWasmPatchGenerator({ presetSet, bank: 0 });

const piano = generator.getPrograms(false).find(({ id }) => id === 0);
if (!piano) throw new Error("Acoustic Grand Piano is unavailable.");
const preset = generator.library.melodic[piano.id].preset;
const ranges = WasmPatchGenerator.getPitchRanges(false, piano.id, preset);
const zones = ranges.map(({ pitchFrom, pitchTo }) => generator.generate({
  isDrum: false,
  program: piano.id,
  pitchFrom,
  pitchTo,
  seed: 1234
}));
const completePatch = mergeGusPatchZones(zones.map(({ bytes }) => bytes));

const configText = createTimidityCfg(presetSet);
```

### Preset loading and lookup

- `loadPresetSet(id, { baseUrl, bank })` reads `preset.json` and the melody/drum data. `baseUrl` defaults to `JSGUS/presets/`. It returns `{ presetSetId, bank, melodic, drum }`; banked source data is retained so other banks can be selected later.
- `getPresetBanks(presetSet, isDrum)` lists configured banks and instrument counts.
- The standalone `getPrograms(presetSet, isDrum, bank)` helper returns `{ program, name }` entries; drum `program` values are MIDI note numbers. The compatible instance method `generator.getPrograms(isDrum)` returns `{ id, name }`, matching `ProjectPatchGenerator`.
- `resolvePresetBank(source, bank)` resolves one source bank.
- The standalone `getPitchRanges(isDrum, program, preset)` helper returns ranges as `{ from, to }`. `WasmPatchGenerator.getPitchRanges(isDrum, program, preset)` uses `{ pitchFrom, pitchTo }`, matching `ProjectPatchGenerator`.
- `getInstrumentPatchPath({ bank, isDrum, program, name })` creates a safe, relative patch path such as `bank-000/melodic/000_Acoustic_Grand_Piano.pat`.
- `createTimidityCfg(presetSet)` creates a TiMidity configuration containing every configured melody bank and drumset, with patch paths relative to `timidity.cfg`.

### Patch generation

`generator.generate(options)` is the compatible API for rendering one pitch range. It returns `{ patch, name, program, isDrum, waveform, pitchFrom, pitchTo, bytes }`; `patch` has the same nested structure as `ProjectPatchGenerator.generate()`, and `bytes` contains the encoded single-zone patch.

The lower-level `generator.generatePatch(options)` generates a zone from a supplied preset, while `generator.generateFromPresetSet(options)` generates one selected range from a genre preset. Both return `{ bytes, fileName, mimeType }`.

For convenience, `generator.generateInstrumentPatch(options)` still generates and combines every zone for an instrument:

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

The following comparison is historical: it was measured before `instrument-generator.html` and `instrument-creator.html` switched their synthesis paths to C/WASM. Those pages now use this WASM generator for sample generation; the JavaScript row describes the legacy implementation, not the current UI.

At the time, this compared the standalone `JSGUS/cwasm` flow, the legacy JavaScript export in `instrument-generator.html`, and PHP for General MIDI bank 0, melodic program 0 (Acoustic Grand Piano, 12 zones). The browser apps and presets were loaded before timing. Each implementation had one warm-up followed by five measured runs. Browser timing covered patch generation and encoding, ending immediately before download handling; file transfer was excluded. PHP timing covered in-memory generation and encoding in PHP 8.2.12 CLI; preset loading and process startup were outside the timed region. All three produced a 890,447-byte patch.

| Generator | Warm-up | Five measured runs | Median |
| --- | ---: | ---: | ---: |
| C/WASM (standalone app path) | 930 ms | 1,166 / 1,227 / 942 / 1,609 / 1,325 ms | 1,227 ms |
| JavaScript (legacy `instrument-generator.html` path) | 2,194 ms | 1,640 / 1,866 / 1,530 / 1,501 / 1,489 ms | 1,530 ms |
| PHP (`ProjectPatchGenerator.php`, CLI) | 9,192 ms | 8,541 / 9,203 / 9,310 / 9,485 / 10,142 ms | 9,310 ms |

In this run, C/WASM was about 1.25× faster than JavaScript. PHP was about 6.09× slower than JavaScript and 7.59× slower than C/WASM. These are machine-, runtime-, and workload-dependent measurements, not a universal performance guarantee.

The C/WASM measurement used the then-current standalone UI path: call the compatible `generate()` API for each zone, decode its patch metadata, then combine the zone bytes with `mergeGusPatchZones()`. The JavaScript measurement used `buildMidiPatch()` and `GusPatchEncoder.encode()` for the full patch. The PHP run rendered each zone with `ProjectPatchGenerator::generate()` and encoded the combined samples with `GusPatchEncoder::encode()`. The table therefore compares the application-level generation paths as they existed at measurement time, rather than the C renderer alone.

#### What contributes to the measured timings

The results reflect the implementations' call paths and data handling, not an inherent speed ranking between JavaScript, C, and PHP:

- The JavaScript export calls `buildMidiPatchData()` for the zones in-process, then `buildMidiPatch()` calls `GusPatchEncoder.encode()` once for the complete patch. Rendering uses `Float32Array`; the encoder allocates the final `ArrayBuffer` once and writes sample data directly into it.
- Each C/WASM zone call serializes a request to JSON, copies it into WASM memory, invokes C, copies the generated patch back to JavaScript, and frees the temporary memory. The compatible `generate()` method also decodes the patch metadata before the UI merges the zone bytes. The renderer caches preset parameters outside its per-sample/per-partial loop; the measurement includes the per-zone API and merge overhead.
- The PHP `ProjectPatchGenerator::generate()` and `MelodicRenderer` use PHP-level loops and regular arrays for rendered samples. PCM values are packed in blocks before appending to the binary string; rendering remains the dominant cost in this benchmark.

No profiler was used to attribute exact time to individual steps. These timings were measured on the same machine, but browser JavaScript/WASM and PHP CLI have different runtimes. They are a practical comparison for this workload, not a general ranking of the languages.

This compares PAT generation and encoding only. It does not measure MIDI playback preparation, patch loading for playback, or offline rendering. The PHP timing excludes the HTTP response and transfer of the 890,447-byte PAT from server to browser; that transfer time must be included when comparing actual user wait time, and depends on the server and network.

#### Follow-up C/WASM renderer optimization

An earlier, separate Node benchmark of `generateInstrumentPatch()` for the same GM Acoustic Grand Piano (12 zones, fixed seed) measured C/WASM at 4,740.9 ms median before the renderer optimization and 1,128.6 ms median after one warm-up and three measured runs (about 4.2× faster). The output remained 890,447 bytes and had the same SHA-256 hash before and after. This historical before/after check isolates the C/WASM path and is not directly comparable with the application-level benchmark table above.

#### Follow-up PHP renderer optimization

The PHP generator now packs PCM in 2,048-sample blocks, precomputes harmonic amplitudes and frequency stretch outside the sample loop, reuses the shared phase constant, and advances partial-decay envelopes recursively. It also keeps a bounded in-memory cache of decoded preset JSON and waveform harmonics; rendered audio is deliberately not cached because noise-based presets are randomized. On PHP 8.2.12 CLI, one warm-up and three measured runs for the same 12-zone piano produced a median of 10,068 ms, down from 14,745 ms (about 1.46× faster). With random seed 1234, the generated 890,447-byte patch matched the pre-optimization output byte for byte, including SHA-256 `4c82f4c6a6c850e6e74fcc058268ef9206ede61f595f9113ea7c02892f9379e8`. This local benchmark does not imply the same speedup for other presets or runtimes.

### Recommendation

- In the benchmark run, C/WASM's median was about 1.25× faster than JavaScript's; PHP CLI was about 6.09× slower than JavaScript and 7.59× slower than C/WASM. Treat this as a result for this machine, browser, preset, and measurement method—not a universal guarantee.
- The resulting `.pat` files were the same size. This benchmark did not measure RAM use, total page download size, or WASM startup time, so it does not establish which implementation is lighter overall. The timings were taken after both pages and generators had initialized.
- C/WASM is a reasonable choice when sharing the C generator with native or other non-browser targets, or when keeping a single C implementation is more important than single-patch latency. For large batch workloads, benchmark the actual workload before choosing an implementation.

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

The smoke tests cover preset loading, bank selection, patch generation, decoded sample-header metadata, JavaScript-compatible loop tail lengths, multi-zone patch headers, TiMidity configuration paths, dynamic instrument loading, and deterministic output.
