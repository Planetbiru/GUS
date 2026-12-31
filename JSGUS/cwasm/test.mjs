import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import {
  createTimidityCfg,
  createWasmPatchGenerator,
  getInstrumentPatchPath,
  getPresetBanks,
  getPitchRanges,
  getPrograms,
  loadPresetSet,
  WasmPatchGenerator,
  decodeGeneratedPatch
} from "./wasm-patch-generator.js";

const root = new URL("../presets/", import.meta.url);
const presetDirectory = resolve(fileURLToPath(root));
async function readPreset(relativePath) {
  return JSON.parse(await readFile(new URL(relativePath, root), "utf8"));
}

const server = createServer(async (request, response) => {
  const relativePath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  const filePath = resolve(presetDirectory, `.${relativePath}`);
  if (!filePath.startsWith(`${presetDirectory}${sep}`)) {
    response.writeHead(403).end();
    return;
  }
  try {
    const content = await readFile(filePath);
    response.writeHead(200, { "content-type": "application/json" });
    response.end(content);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    response.writeHead(404).end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  const loadedPresets = await loadPresetSet("gm", {
    baseUrl: `http://127.0.0.1:${server.address().port}/`
  });
  assert.equal(getPrograms(loadedPresets).length, 128);
  const drumPrograms = getPrograms(loadedPresets, true);
  assert.ok(drumPrograms.length > 0);
  assert.ok(drumPrograms.some(({ program }) => program === 37));
} finally {
  const closed = once(server, "close");
  server.close();
  server.closeAllConnections();
  await closed;
}

const [melodic, drum] = await Promise.all([
  readPreset("gm/melodic.json"),
  readPreset("gm/drum.json")
]);
const piano = melodic.banks[0].instruments.find(({ program }) => program === 0);
assert.deepEqual(getPitchRanges(false, 0, piano.preset)[0], { from: 0, to: 24 });
assert.deepEqual(getPresetBanks({ melodic, drum }).map(({ bank }) => bank), [0, 1, 2, 3, 4]);
assert.equal(getPrograms({ melodic, drum }, false, 1).length, 1);

const bankOneInstrument = melodic.banks[1].instruments[0];
const bankOneProgram = bankOneInstrument.program;
const bankOnePianoPath = getInstrumentPatchPath({
  bank: 1,
  program: bankOneProgram,
  name: bankOneInstrument.name
});
const timidityCfg = createTimidityCfg({ melodic, drum });
assert.ok(timidityCfg.includes(`bank 1\n${bankOneProgram} ${bankOnePianoPath}`));
assert.ok(timidityCfg.includes("drumset 0\n"));

const generator = await createWasmPatchGenerator();
generator.setPresetSet({ melodic, drum });
const acousticBassDrum = drum.banks[0].instruments.find(({ note }) => note === 35);
assert.equal(acousticBassDrum.preset.onsetDelay, 0.001);
const delayedKickPatch = generator.generateFromPresetSet({
  presetSet: { melodic, drum },
  isDrum: true,
  program: 35,
  sampleRate: 22050,
  seed: 1
});
const delayedKickHeader = new DataView(
  delayedKickPatch.bytes.buffer,
  delayedKickPatch.bytes.byteOffset,
  delayedKickPatch.bytes.byteLength
);
assert.equal(
  delayedKickHeader.getUint32(247, true),
  (Math.round(acousticBassDrum.preset.duration * 22050)
    + Math.floor(acousticBassDrum.preset.onsetDelay * 22050 + 0.5)) * 2
);
const kickWithoutDelayPresetSet = {
  melodic,
  drum: {
    ...drum,
    banks: drum.banks.map((bank) => ({
      ...bank,
      instruments: bank.instruments.map((instrument) => instrument.note === 35
        ? { ...instrument, preset: { ...instrument.preset, onsetDelay: 0 } }
        : instrument)
    }))
  }
};
const kickWithoutDelayPatch = generator.generateFromPresetSet({
  presetSet: kickWithoutDelayPresetSet,
  isDrum: true,
  program: 35,
  sampleRate: 22050,
  seed: 1
});
const delayedKickSample = decodeGeneratedPatch(delayedKickPatch.bytes, {
  description: acousticBassDrum.description,
  shortName: acousticBassDrum.shortName
}).instruments[0].layers[0].samples[0];
const kickWithoutDelaySample = decodeGeneratedPatch(kickWithoutDelayPatch.bytes, {
  description: acousticBassDrum.description,
  shortName: acousticBassDrum.shortName
}).instruments[0].layers[0].samples[0];
const onsetDelaySamples = Math.floor(acousticBassDrum.preset.onsetDelay * 22050 + 0.5);
assert.ok(delayedKickSample.pcm.subarray(0, onsetDelaySamples * 2).every((sample) => sample === 0));
assert.deepEqual(delayedKickSample.pcm.subarray(onsetDelaySamples * 2), kickWithoutDelaySample.pcm);
for (const onsetDelay of [-0.001, "0.001", 1000]) {
  const invalidKickPresetSet = {
    melodic,
    drum: {
      ...drum,
      banks: drum.banks.map((bank) => ({
        ...bank,
        instruments: bank.instruments.map((instrument) => instrument.note === 35
          ? { ...instrument, preset: { ...instrument.preset, onsetDelay } }
          : instrument)
      }))
    }
  };
  assert.throws(() => generator.generateFromPresetSet({
    presetSet: invalidKickPresetSet,
    isDrum: true,
    program: 35,
    sampleRate: 22050,
    seed: 1
  }), /Drum onset delay must be a finite non-negative number|Rendered sample length is invalid or too large/);
}
for (const name of ["getPrograms", "generate", "slugify"]) {
  assert.equal(typeof generator[name], "function");
}
for (const name of [
  "getPitchRanges",
  "midiPitchToFrequency",
  "normalizePitchRange",
  "frequencyToMidiPitch",
  "getSampleRateForFundamental",
  "waveformHarmonics"
]) {
  assert.equal(typeof WasmPatchGenerator[name], "function");
}
assert.deepEqual(generator.getPrograms(false)[0], { id: 0, name: piano.name });
assert.ok(generator.getPrograms(true).some(({ id }) => id === 37));
assert.deepEqual(
  WasmPatchGenerator.getPitchRanges(false, 0, piano.preset)[0],
  { pitchFrom: 0, pitchTo: 24 }
);
assert.deepEqual(WasmPatchGenerator.normalizePitchRange("48", "72"), {
  pitchFrom: 48,
  pitchTo: 72
});
assert.equal(WasmPatchGenerator.waveformHarmonics("sine", 3)[0], 1);
const apiCompatiblePatch = generator.generate({
  program: 0,
  pitchFrom: 48,
  pitchTo: 72,
  seed: 1
});
const repeatedApiCompatiblePatch = generator.generate({
  program: 0,
  pitchFrom: 48,
  pitchTo: 72,
  seed: 1
});
const apiCompatibleSample = apiCompatiblePatch.patch.instruments[0].layers[0].samples[0];
assert.equal(apiCompatiblePatch.name, piano.name);
assert.equal(apiCompatiblePatch.program, 0);
assert.equal(apiCompatiblePatch.pitchFrom, 48);
assert.equal(apiCompatiblePatch.pitchTo, 72);
assert.deepEqual(
  Object.keys(apiCompatiblePatch).filter((key) => key !== "bytes"),
  ["patch", "name", "program", "isDrum", "waveform", "pitchFrom", "pitchTo"]
);
assert.ok(apiCompatibleSample.pcm instanceof Uint8Array);
assert.equal(apiCompatibleSample.dataSize, apiCompatibleSample.pcm.length);
assert.ok(apiCompatiblePatch.bytes instanceof Uint8Array);
assert.deepEqual(repeatedApiCompatiblePatch.bytes, apiCompatiblePatch.bytes);
const viola = melodic.banks[0].instruments.find(({ program }) => program === 41);
assert.ok(viola);
const violaPatch = generator.generate({
  program: 41,
  pitchFrom: 67,
  pitchTo: 71,
  seed: 1
});
const violaSample = violaPatch.patch.instruments[0].layers[0].samples[0];
const violaSampleHeaderOffset = 239;
const violaPatchView = new DataView(
  violaPatch.bytes.buffer,
  violaPatch.bytes.byteOffset,
  violaPatch.bytes.byteLength
);
assert.equal(violaSample.modes, violaPatchView.getUint8(violaSampleHeaderOffset + 55));
assert.equal(violaSample.modes, 0x65);
assert.equal(violaSample.scaleFreq, violaPatchView.getUint16(violaSampleHeaderOffset + 56, true));
assert.equal(violaSample.scaleFreq, 69);
assert.throws(
  () => generator.generate({ program: 0, waveform: "unsupported-waveform" }),
  {
    message: "Unknown waveform: unsupported-waveform. Use one of: sine, triangle, square, saw, pulse, organ, flute, clarinet, reed, string, bell, pluck, hammer, bow, breath, or an array of harmonic amplitudes."
  }
);
generator.setPresetSet({ melodic, drum }, 1);
assert.deepEqual(generator.getPrograms(false), [{
  id: bankOneProgram,
  name: bankOneInstrument.name
}]);
generator.setPresetSet({ melodic, drum }, 0);

function assertPatch(patch) {
  assert.ok(patch.bytes instanceof Uint8Array);
  assert.ok(patch.bytes.length > 129);
  assert.equal(new TextDecoder().decode(patch.bytes.subarray(0, 11)), "GF1PATCH110");
  assert.equal(patch.bytes[85], 1);
  assert.equal(patch.bytes[86], 0);
  assert.equal(patch.mimeType, "application/octet-stream");
}

const melodicPatch = generator.generateFromPresetSet({
  presetSet: { melodic, drum },
  program: 0,
  pitchFrom: 48,
  pitchTo: 72,
  seed: 1
});
const repeatMelodicPatch = generator.generateFromPresetSet({
  presetSet: { melodic, drum },
  program: 0,
  pitchFrom: 48,
  pitchTo: 72,
  seed: 1
});
assertPatch(melodicPatch);
assert.deepEqual(repeatMelodicPatch.bytes, melodicPatch.bytes);

const multiZonePatch = await generator.generateInstrumentPatch({
  presetSet: { melodic, drum },
  program: 0,
  seed: 1
});
const pianoZoneCount = getPitchRanges(false, 0, piano.preset).length;
const multiZoneHeader = new DataView(
  multiZonePatch.bytes.buffer,
  multiZonePatch.bytes.byteOffset,
  multiZonePatch.bytes.byteLength
);
assert.equal(multiZonePatch.zoneCount, pianoZoneCount);
assert.equal(multiZoneHeader.getUint16(85, true), pianoZoneCount);
assert.equal(multiZoneHeader.getUint8(198), pianoZoneCount);
assert.equal(multiZoneHeader.getUint16(259, true), 22050);
assert.equal(multiZonePatch.path, getInstrumentPatchPath({
  bank: 0,
  program: 0,
  name: piano.name
}));
assert.ok(multiZonePatch.bytes.length > melodicPatch.bytes.length);
assert.equal(new DataView(melodicPatch.bytes.buffer).getUint16(259, true),
  Math.round(1_000_000_000 / 22050));

const drumNote37 = drum.banks[0].instruments.find(({ note }) => note === 37);
const bankOneInstrumentWithPan = {
  ...bankOneInstrument,
  preset: { ...bankOneInstrument.preset, pan: 32 }
};
const smallPresetSet = {
  presetSetId: "small-test",
  melodic: {
    gain: melodic.gain,
    banks: [{ bank: 1, instruments: [bankOneInstrumentWithPan] }]
  },
  drum: {
    gain: drum.gain,
    banks: [{ bank: 2, instruments: [drumNote37] }]
  }
};
const generatedFiles = [];
const generatedSet = await generator.generateGenreFiles(smallPresetSet, {
  seed: 1,
  onFile: (file) => generatedFiles.push(file)
});
assert.equal(generatedSet.manifest.length, 2);
assert.deepEqual(generatedFiles.map(({ path }) => path), [
  bankOnePianoPath,
  getInstrumentPatchPath({ bank: 2, isDrum: true, program: 37, name: drumNote37.name })
]);
assert.ok(generatedSet.timidityCfg.includes("drumset 2\n37 "));
assert.ok(generatedSet.timidityCfg.includes(`${bankOneProgram} ${bankOnePianoPath} pan=32`));
const abortedGeneration = new AbortController();
abortedGeneration.abort();
await assert.rejects(
  generator.generateGenreFiles(smallPresetSet, { signal: abortedGeneration.signal }),
  { name: "AbortError" }
);

const instrumentLoader = generator.createInstrumentLoader({ melodic, drum });
const loadedPatchBytes = await instrumentLoader(1, false, bankOneProgram, bankOnePianoPath);
assert.ok(loadedPatchBytes instanceof Uint8Array);
assert.equal(new DataView(loadedPatchBytes.buffer).getUint16(85, true),
  getPitchRanges(false, bankOneProgram, bankOneInstrument.preset).length);

const presetCatalog = await readPreset("preset.json");
for (const entry of presetCatalog.presets) {
  const pair = entry.presetId === "gm"
    ? [melodic, drum]
    : await Promise.all([
      readPreset(entry.melodic),
      readPreset(entry.drum)
    ]);
  const presetSet = { melodic: pair[0], drum: pair[1] };
  assertPatch(generator.generateFromPresetSet({ presetSet, program: 0, seed: 1 }));
  assertPatch(generator.generateFromPresetSet({
    presetSet,
    isDrum: true,
    program: 37,
    seed: 1
  }));
}

assertPatch(generator.generateFromPresetSet({
  presetSet: { melodic, drum },
  program: 4,
  pitchFrom: 24,
  pitchTo: 48,
  seed: 1
}));
assertPatch(generator.generateFromPresetSet({
  presetSet: { melodic, drum },
  program: 78,
  pitchFrom: 48,
  pitchTo: 72,
  seed: 1
}));
assertPatch(generator.generateFromPresetSet({
  presetSet: { melodic, drum },
  program: 0,
  waveform: "saw",
  pitchFrom: 48,
  pitchTo: 72,
  seed: 1
}));
assertPatch(generator.generateFromPresetSet({
  presetSet: { melodic, drum },
  isDrum: true,
  program: 58,
  seed: 1
}));
assertPatch(generator.generatePatch({
  preset: { frequency: 440, length: 2_000_000, loop: false, harmonics: [1] },
  name: "Memory Growth",
  shortName: "Growth",
  description: "Exercise WASM memory growth.",
  masterGain: 1,
  program: 0,
  sampleRate: 22050,
  duration: 0.25,
  seed: 1
}));
const loopTailPatch = generator.generatePatch({
  preset: {
    frequency: 220,
    loop: true,
    cycleSamples: 300,
    loopSkip: 0,
    cycles: 0,
    tailCycles: 0,
    harmonics: [1],
    envelope: { release: 0.3 }
  },
  name: "Loop Tail",
  shortName: "Loop Tail",
  description: "Check JavaScript-compatible loop tail length.",
  masterGain: 1,
  program: 0,
  rootFrequency: 74,
  sampleRate: 22050,
  seed: 1
});
const loopTailHeader = new DataView(
  loopTailPatch.bytes.buffer,
  loopTailPatch.bytes.byteOffset,
  loopTailPatch.bytes.byteLength
);
assert.equal(loopTailHeader.getUint32(247, true), (12 + Math.ceil(74 * 0.3)) * 300 * 2);
assert.equal(loopTailHeader.getUint32(251, true), 3 * 300 * 2);
const roundedLoopTailPatch = generator.generatePatch({
  preset: {
    frequency: 220,
    loop: true,
    cycleSamples: 300,
    cycles: 14,
    harmonics: [1],
    envelope: { release: 0.3 }
  },
  name: "Rounded Loop Tail",
  shortName: "Rounded",
  description: "Check loop tail cycle rounding.",
  masterGain: 1,
  program: 0,
  rootFrequency: 74,
  sampleRate: 22050,
  seed: 1
});
const roundedLoopTailHeader = new DataView(
  roundedLoopTailPatch.bytes.buffer,
  roundedLoopTailPatch.bytes.byteOffset,
  roundedLoopTailPatch.bytes.byteLength
);
assert.equal(roundedLoopTailHeader.getUint32(247, true), (14 + Math.ceil(74 * 0.3)) * 300 * 2);
const roundedRootPatch = generator.generatePatch({
  preset: { frequency: 440, length: 64, harmonics: [1] },
  name: "Rounded Root",
  shortName: "Rounded",
  description: "Check JavaScript-compatible half-semitone rounding.",
  masterGain: 1,
  program: 0,
  pitchFrom: 16,
  pitchTo: 21,
  sampleRate: 22050,
  seed: 1
});
const roundedRootHeader = new DataView(
  roundedRootPatch.bytes.buffer,
  roundedRootPatch.bytes.byteOffset,
  roundedRootPatch.bytes.byteLength
);
assert.equal(
  roundedRootHeader.getUint32(269, true),
  Math.round(WasmPatchGenerator.midiPitchToFrequency(19) * 1000)
);
const loopPreset = {
  frequency: 220,
  loop: true,
  cycleSamples: 300,
  cycles: 14,
  harmonics: [1, 0.56, 0.4],
  envelope: { release: 0.3 }
};
const generateDetuneLoopPatch = (detune) => generator.generatePatch({
  preset: { ...loopPreset, detune },
  name: "Detuned Loop",
  shortName: "Detuned",
  description: "Check that looped samples ignore detune voices.",
  masterGain: 1,
  program: 0,
  rootFrequency: 74,
  sampleRate: 22050,
  seed: 1
});
assert.deepEqual(
  generateDetuneLoopPatch([0, 8]).bytes,
  generateDetuneLoopPatch([0]).bytes
);
const loopPhases = (phases) => generator.generatePatch({
  preset: { ...loopPreset, phases },
  name: "Phased Loop",
  shortName: "Phased",
  description: "Check phase offsets on looped samples.",
  masterGain: 1,
  program: 0,
  rootFrequency: 74,
  sampleRate: 22050,
  seed: 1
});
assert.notDeepEqual(loopPhases([0, 0.3, 0.6]).bytes, loopPhases([0, 0, 0]).bytes);
assert.throws(() => generator.generateFromPresetSet({
  presetSet: { melodic, drum },
  program: 0,
  waveform: "unsupported-waveform"
}), /Unknown waveform/);

function generatePresencePatch(presence) {
  const guitarAmplifier = { drive: 1, mix: 1 };
  if (presence !== undefined) guitarAmplifier.presence = presence;
  return generator.generatePatch({
    preset: {
      length: 22050,
      frequency: 3500,
      harmonics: [1],
      noise: 0,
      envelope: { attack: 0, decay: 0, sustain: 1, release: 0 },
      guitarAmplifier
    },
    name: "Presence Test",
    shortName: "Presence",
    description: "Test guitar amplifier presence.",
    rootFrequency: 3500,
    sampleRate: 48000,
    seed: 1
  });
}
function harmonicMagnitude(patch, frequency) {
  const view = new DataView(patch.bytes.buffer, patch.bytes.byteOffset, patch.bytes.byteLength);
  const sampleCount = (patch.bytes.length - 335) / 2;
  let real = 0;
  let imaginary = 0;
  for (let i = 0; i < sampleCount; i++) {
    const sample = view.getInt16(335 + i * 2, true);
    const phase = 2 * Math.PI * frequency * i / 48000;
    real += sample * Math.cos(phase);
    imaginary += sample * Math.sin(phase);
  }
  return Math.hypot(real, imaginary);
}
const baselinePresencePatch = generatePresencePatch();
const zeroPresencePatch = generatePresencePatch(0);
assert.deepEqual(baselinePresencePatch.bytes, zeroPresencePatch.bytes);
const boostedPresencePatch = generatePresencePatch(3);
const baselineRatio = harmonicMagnitude(baselinePresencePatch, 3500)
  / harmonicMagnitude(baselinePresencePatch, 10500);
const boostedRatio = harmonicMagnitude(boostedPresencePatch, 3500)
  / harmonicMagnitude(boostedPresencePatch, 10500);
assert.ok(boostedRatio > baselineRatio * 1.1, "presence should boost upper-mid character");
assert.notDeepEqual(
  generatePresencePatch().bytes.subarray(335),
  generatePresencePatch(3).bytes.subarray(335),
  "presence should change the rendered sample"
);
assert.throws(
  () => generatePresencePatch(12.1),
  /Guitar amplifier presence must be a finite number from -12 to 12 dB/
);

function generateMiddlePatch(middle, midFrequency = 850) {
  return generator.generatePatch({
    preset: {
      length: 22050,
      frequency: 850,
      harmonics: [1],
      noise: 0,
      envelope: { attack: 0, decay: 0, sustain: 1, release: 0 },
      guitarAmplifier: { drive: 1, mix: 1, middle, midFrequency }
    },
    name: "Middle Test",
    shortName: "Middle",
    description: "Test guitar amplifier middle EQ.",
    rootFrequency: 850,
    sampleRate: 48000,
    seed: 1
  });
}
const flatMiddlePatch = generateMiddlePatch(0);
const boostedMiddlePatch = generateMiddlePatch(6);
const flatMiddleRatio = harmonicMagnitude(flatMiddlePatch, 850)
  / harmonicMagnitude(flatMiddlePatch, 2550);
const boostedMiddleRatio = harmonicMagnitude(boostedMiddlePatch, 850)
  / harmonicMagnitude(boostedMiddlePatch, 2550);
assert.ok(boostedMiddleRatio > flatMiddleRatio * 1.1, "middle EQ should change the midrange");
assert.throws(
  () => generateMiddlePatch(12.1),
  /Guitar amplifier tone gains must be finite numbers from -12 to 12 dB/
);
assert.throws(
  () => generateMiddlePatch(0, 2500.1),
  /Guitar amplifier midFrequency must be a finite number from 400 to 2500 Hz/
);

console.log("WASM patch generation smoke tests passed.");
