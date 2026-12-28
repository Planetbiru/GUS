import {
  createTimidityCfg,
  createWasmPatchGenerator,
  getInstrumentPatchPath,
  getPresetBanks,
  loadPresetSet,
  mergeGusPatchZones
} from "./wasm-patch-generator.js";

const $ = (id) => document.getElementById(id);
const controls = {
  notice: $("appNotice"),
  genre: $("genreSelect"),
  genreMetadata: $("genreMetadata"),
  type: $("instrumentType"),
  bank: $("instrumentBank"),
  instrument: $("instrumentSelect"),
  generatePatch: $("generatePatchButton"),
  patchStatus: $("patchStatus"),
  generateZip: $("generateZipButton"),
  cancelZip: $("cancelZipButton"),
  zipProgress: $("zipProgress"),
  zipStatus: $("zipStatus"),
  midiInput: $("midiFileInput"),
  play: $("playButton"),
  pause: $("pauseButton"),
  stop: $("stopButton"),
  seek: $("midiSeek"),
  time: $("midiTime"),
  sampleRate: $("sampleRate"),
  render: $("renderButton"),
  renderProgress: $("renderProgress"),
  playerStatus: $("playerStatus"),
  requiredPatches: $("requiredPatchList")
};

let generator;
let catalog = [];
let presetSet;
let player;
let playerInitialized = false;
let songLoaded = false;
let midiBytes;
let midiFileName = "";
let songDuration = 0;
let isPlaying = false;
let switchingGenre = false;
let patchBusy = false;
let zipController;
let playerBusy = false;
let renderBusy = false;
let requiredPatchEntries = [];
const patchStatuses = new Map();

function setStatus(element, message, kind = "") {
  element.textContent = message;
  element.className = `status${kind ? ` ${kind}` : ""}`;
}

function setNotice(message, isError = false) {
  controls.notice.textContent = message;
  controls.notice.className = `notice${isError ? " error" : ""}`;
}

function updateControls() {
  const ready = Boolean(generator && presetSet);
  const generationBusy = patchBusy || Boolean(zipController) || playerBusy || renderBusy;
  controls.genre.disabled = !ready || switchingGenre || Boolean(zipController) || patchBusy || playerBusy || renderBusy;
  controls.type.disabled = !ready || patchBusy || Boolean(zipController) || playerBusy || renderBusy;
  controls.bank.disabled = !ready || patchBusy || Boolean(zipController) || playerBusy || renderBusy;
  controls.instrument.disabled = !ready || patchBusy || Boolean(zipController) || playerBusy || renderBusy;
  controls.generatePatch.disabled = !ready || generationBusy;
  controls.generateZip.disabled = !ready || generationBusy;
  controls.cancelZip.hidden = !zipController;
  controls.cancelZip.disabled = !zipController;
  controls.midiInput.disabled = !ready || generationBusy;
  controls.play.disabled = !ready || !midiBytes || generationBusy || isPlaying;
  controls.pause.disabled = !ready || !player || !isPlaying || generationBusy;
  controls.stop.disabled = !ready || !player || !songLoaded || generationBusy;
  controls.seek.disabled = !ready || !player || !songLoaded || generationBusy || songDuration <= 0;
  controls.sampleRate.disabled = !ready || generationBusy;
  controls.render.disabled = !ready || !midiBytes || generationBusy;
}

function formatTime(seconds) {
  const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const minutes = Math.floor(safeSeconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(safeSeconds % 60).padStart(2, "0")}`;
}

function updateTime(seconds) {
  const current = Math.max(0, Math.min(seconds || 0, songDuration));
  controls.seek.value = String(current);
  controls.time.textContent = `${formatTime(current)} / ${formatTime(songDuration)}`;
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeFilePart(value) {
  return String(value).replace(/[^a-zA-Z0-9_-]/g, "_").replace(/^_+|_+$/g, "") || "preset";
}

function renderRequiredPatches() {
  controls.requiredPatches.replaceChildren();
  for (const entry of requiredPatchEntries) {
    const item = document.createElement("li");
    const file = document.createElement("span");
    const status = document.createElement("span");
    const label = entry.bank === null
      ? entry.file
      : `${entry.isDrum ? "Drum" : "Melody"} · bank ${entry.bank} · ${entry.program}: ${entry.file}`;
    file.textContent = label;
    status.className = "badge";
    status.textContent = patchStatuses.get(entry.file) || entry.status;
    item.append(file, status);
    controls.requiredPatches.append(item);
  }
}

async function disposePlayer() {
  const oldPlayer = player;
  const wasInitialized = playerInitialized;
  player = null;
  playerInitialized = false;
  songLoaded = false;
  isPlaying = false;
  songDuration = 0;
  requiredPatchEntries = [];
  patchStatuses.clear();
  renderRequiredPatches();
  updateTime(0);
  updateControls();
  if (oldPlayer && wasInitialized) {
    oldPlayer.panic();
    await oldPlayer.shutdown();
  }
}

function populateInstrumentSelectors() {
  const isDrum = controls.type.value === "drum";
  const banks = getPresetBanks(presetSet, isDrum);
  controls.bank.replaceChildren();
  for (const bank of banks) {
    const option = document.createElement("option");
    option.value = String(bank.bank);
    option.textContent = `${bank.bank} · ${bank.name} (${bank.instrumentCount})`;
    controls.bank.append(option);
  }
  controls.bank.disabled = banks.length === 0;
  populateInstrumentList();
}

function populateInstrumentList() {
  const isDrum = controls.type.value === "drum";
  const bank = Number(controls.bank.value);
  generator.setPresetSet(presetSet, bank);
  const instruments = generator.getPrograms(isDrum);
  controls.instrument.replaceChildren();
  for (const instrument of instruments) {
    const option = document.createElement("option");
    option.value = String(instrument.id);
    option.textContent = `${String(instrument.id).padStart(3, "0")} · ${instrument.name}`;
    controls.instrument.append(option);
  }
  controls.instrument.disabled = instruments.length === 0;
}

async function switchGenre(presetSetId) {
  switchingGenre = true;
  updateControls();
  try {
    await disposePlayer();
    presetSet = await loadPresetSet(presetSetId, {
      baseUrl: new URL("../presets/", import.meta.url)
    });
    const selected = catalog.find((entry) => entry.presetId === presetSetId);
    const melodicBanks = getPresetBanks(presetSet, false);
    const drumBanks = getPresetBanks(presetSet, true);
    controls.genreMetadata.textContent = `${selected?.description || selected?.name || presetSetId} · ${melodicBanks.length} bank melody · ${drumBanks.length} bank drum`;
    populateInstrumentSelectors();
    setStatus(controls.patchStatus, "");
    setStatus(controls.zipStatus, "");
    if (midiBytes) {
      setStatus(controls.playerStatus, `Genre diubah ke ${selected?.name || presetSetId}; MIDI akan dimuat ulang saat diputar atau dirender.`);
    }
    setNotice(`Preset ${selected?.name || presetSetId} siap.`);
  } finally {
    if (presetSet && presetSet.presetSetId !== presetSetId) {
      controls.genre.value = presetSet.presetSetId;
    }
    switchingGenre = false;
    updateControls();
  }
}

function attachPlayerEvents(instance) {
  instance.onError((message) => {
    setStatus(controls.playerStatus, String(message), "error");
  });
  instance.onMidiLoaded((_midi, duration) => {
    songLoaded = true;
    songDuration = Number.isFinite(duration) ? duration : 0;
    controls.seek.max = String(songDuration);
    updateTime(0);
    setStatus(controls.playerStatus, `MIDI siap: ${midiFileName} · ${formatTime(songDuration)}.`);
    updateControls();
  });
  instance.onInstrumentList((entries) => {
    requiredPatchEntries = entries;
    patchStatuses.clear();
    for (const entry of entries) patchStatuses.set(entry.file, entry.status);
    renderRequiredPatches();
  });
  instance.onInstrumentStatus((file, status) => {
    patchStatuses.set(file, status);
    renderRequiredPatches();
  });
  instance.onInstrumentLoading((loaded, total, file) => {
    if (total > 0) {
      setStatus(controls.playerStatus, file
        ? `Memuat patch ${loaded}/${total}: ${file}`
        : `Menyiapkan ${total} patch untuk MIDI…`);
    }
  });
  instance.onInstrumentLoaded((total) => {
    setStatus(controls.playerStatus, `${total} patch berhasil dimuat.`);
  });
  instance.onPlay(() => {
    isPlaying = true;
    updateControls();
  });
  instance.onPause(() => {
    isPlaying = false;
    updateControls();
  });
  instance.onStop(() => {
    isPlaying = false;
    songLoaded = false;
    updateControls();
  });
  instance.onEnded(() => {
    isPlaying = false;
    updateControls();
  });
  instance.onPlaying((_tick, seconds) => updateTime(seconds));
  instance.onSeek((_tick, seconds) => updateTime(seconds));
  instance.onRenderStart(() => {
    controls.renderProgress.hidden = false;
    controls.renderProgress.value = "0";
    setStatus(controls.playerStatus, "Render WAV dimulai…");
  });
  instance.onRenderProgress((progress) => {
    controls.renderProgress.value = String(progress);
    setStatus(controls.playerStatus, `Merender WAV… ${Math.round(progress)}%`);
  });
  instance.onRenderComplete(() => {
    controls.renderProgress.value = "100";
  });
}

async function ensureSongLoaded() {
  if (!midiBytes) throw new Error("Pilih file MIDI terlebih dahulu.");
  if (!player) {
    if (typeof TimidityPlayer !== "function") {
      throw new Error("TimidityPlayer tidak berhasil dimuat. Periksa path library di halaman ini.");
    }
    player = new TimidityPlayer({
      sampleRate: 48000,
      bufferSize: 4096,
      bufferSizeRealtime: 512,
      instrumentPanning: true,
      preventClipping: true,
      patchUrlBase: "gus-patch",
      timidityCfgLoader: () => createTimidityCfg(presetSet),
      instrumentLoader: generator.createInstrumentLoader(presetSet)
    });
    attachPlayerEvents(player);
  }
  if (!playerInitialized) {
    const initialized = await player.init();
    if (!initialized) throw new Error("Inisialisasi pemutar TiMidity gagal.");
    playerInitialized = true;
  }
  if (!songLoaded) {
    const loaded = await player.load(midiBytes);
    if (!loaded) throw new Error(`Gagal memuat MIDI: ${midiFileName}.`);
    songLoaded = true;
  }
}

async function generateSinglePatch() {
  patchBusy = true;
  updateControls();
  const isDrum = controls.type.value === "drum";
  const bank = Number(controls.bank.value);
  const program = Number(controls.instrument.value);
  try {
    const instrument = generator.getPrograms(isDrum).find(({ id }) => id === program);
    if (!instrument) {
      throw new RangeError(`Instrumen ${program} tidak tersedia pada bank ${bank}.`);
    }
    const preset = isDrum
      ? generator.library.findDrum(program)?.preset
      : generator.library.melodic[program]?.preset;
    const ranges = generator.constructor.getPitchRanges(isDrum, program, preset);
    const zonePatches = [];
    for (let index = 0; index < ranges.length; index += 1) {
      const pitchRange = ranges[index];
      const result = generator.generate({
        isDrum,
        program,
        pitchFrom: pitchRange.pitchFrom,
        pitchTo: pitchRange.pitchTo
      });
      zonePatches.push(result.bytes);
      setStatus(
        controls.patchStatus,
        `Membangun zona ${index + 1}/${ranges.length} · nada ${pitchRange.pitchFrom}–${pitchRange.pitchTo}…`
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const bytes = mergeGusPatchZones(zonePatches);
    const path = getInstrumentPatchPath({
      bank,
      isDrum,
      program,
      name: instrument.name
    });
    const fileName = path.slice(path.lastIndexOf("/") + 1);
    downloadBlob(new Blob([bytes], { type: "application/octet-stream" }), fileName);
    setStatus(controls.patchStatus, `Patch multi-zona diunduh (${ranges.length} zona).`, "success");
  } catch (error) {
    setStatus(controls.patchStatus, error.message || String(error), "error");
  } finally {
    patchBusy = false;
    updateControls();
  }
}

async function generateZip() {
  if (typeof JSZip !== "function") {
    setStatus(controls.zipStatus, "JSZip tidak berhasil dimuat.", "error");
    return;
  }
  const zip = new JSZip();
  const controller = new AbortController();
  zipController = controller;
  controls.zipProgress.hidden = false;
  controls.zipProgress.value = "0";
  setStatus(controls.zipStatus, "Menyiapkan seluruh patch genre…");
  updateControls();
  try {
    const result = await generator.generateGenreFiles(presetSet, {
      signal: controller.signal,
      onFile: ({ path, bytes }) => zip.file(path, bytes),
      onProgress: (progress) => {
        if (progress.stage === "zone" && progress.fileTotal > 0) {
          const fraction = (progress.fileCompleted + progress.completed / progress.total) / progress.fileTotal;
          controls.zipProgress.value = String(fraction * 0.9);
          setStatus(
            controls.zipStatus,
            `Patch ${progress.fileCompleted + 1}/${progress.fileTotal} · zona ${progress.completed}/${progress.total}…`
          );
        } else if (progress.stage === "file") {
          controls.zipProgress.value = String(progress.completed / progress.total * 0.9);
          setStatus(controls.zipStatus, `Patch ${progress.completed}/${progress.total} selesai.`);
        }
      }
    });
    zip.file("timidity.cfg", result.timidityCfg);
    zip.file("manifest.json", JSON.stringify({
      presetSetId: result.presetSetId,
      patchCount: result.manifest.length,
      patches: result.manifest
    }, null, 2));
    setStatus(controls.zipStatus, "Mengompres paket ZIP…");
    const blob = await zip.generateAsync({
      type: "blob",
      compression: "DEFLATE",
      compressionOptions: { level: 6 }
    }, (metadata) => {
      controls.zipProgress.value = String(0.9 + metadata.percent / 1000);
    });
    controls.zipProgress.value = "1";
    downloadBlob(blob, `${safeFilePart(result.presetSetId)}-timidity-patches.zip`);
    setStatus(controls.zipStatus, `ZIP selesai: ${result.manifest.length} patch + timidity.cfg.`, "success");
  } catch (error) {
    if (error.name === "AbortError") {
      setStatus(controls.zipStatus, "Pembuatan ZIP dibatalkan.");
    } else {
      setStatus(controls.zipStatus, error.message || String(error), "error");
    }
  } finally {
    zipController = undefined;
    updateControls();
  }
}

async function playMidi() {
  playerBusy = true;
  updateControls();
  try {
    await ensureSongLoaded();
    playerBusy = false;
    updateControls();
    await player.play(0, { volume: 100 });
  } catch (error) {
    setStatus(controls.playerStatus, error.message || String(error), "error");
  } finally {
    playerBusy = false;
    updateControls();
  }
}

async function renderMidi() {
  playerBusy = true;
  updateControls();
  try {
    await ensureSongLoaded();
    renderBusy = true;
    playerBusy = false;
    updateControls();
    const blob = await player.renderOffline({
      sampleRate: Number(controls.sampleRate.value)
    });
    if (!(blob instanceof Blob)) {
      throw new Error("Pemutar tidak menghasilkan file WAV.");
    }
    downloadBlob(blob, `${safeFilePart(midiFileName.replace(/\.[^.]+$/, ""))}.wav`);
    setStatus(controls.playerStatus, "WAV berhasil dirender dan diunduh.", "success");
  } catch (error) {
    setStatus(controls.playerStatus, error.message || String(error), "error");
  } finally {
    renderBusy = false;
    playerBusy = false;
    controls.renderProgress.hidden = true;
    updateControls();
  }
}

async function loadMidiFile(file) {
  playerBusy = true;
  updateControls();
  try {
    midiBytes = new Uint8Array(await file.arrayBuffer());
    midiFileName = file.name;
    if (player && songLoaded) {
      player.stop();
      songLoaded = false;
    }
    songDuration = 0;
    controls.seek.max = "0";
    updateTime(0);
    setStatus(controls.playerStatus, `File dipilih: ${midiFileName}. Tekan Putar atau Render untuk memuat patch yang dibutuhkan.`);
  } catch (error) {
    setStatus(controls.playerStatus, error.message || String(error), "error");
  } finally {
    playerBusy = false;
    updateControls();
  }
}

async function initialize() {
  try {
    generator = await createWasmPatchGenerator();
    const response = await fetch(new URL("../presets/preset.json", import.meta.url));
    if (!response.ok) throw new Error(`Gagal memuat katalog preset (HTTP ${response.status}).`);
    const presetCatalog = await response.json();
    if (!Array.isArray(presetCatalog.presets) || presetCatalog.presets.length === 0) {
      throw new Error("Katalog preset tidak memiliki genre yang valid.");
    }
    catalog = presetCatalog.presets;
    controls.genre.replaceChildren();
    for (const preset of catalog) {
      const option = document.createElement("option");
      option.value = preset.presetId;
      option.textContent = preset.name || preset.presetId;
      controls.genre.append(option);
    }
    await switchGenre(catalog[0].presetId);
    const [restoredFile] = controls.midiInput.files || [];
    if (restoredFile) await loadMidiFile(restoredFile);
    controls.midiInput.disabled = false;
    setNotice("Generator WASM dan preset siap digunakan.");
  } catch (error) {
    setNotice(error.message || String(error), true);
  } finally {
    updateControls();
  }
}

controls.genre.addEventListener("change", () => {
  switchGenre(controls.genre.value).catch((error) => {
    setNotice(error.message || String(error), true);
  });
});
controls.type.addEventListener("change", populateInstrumentSelectors);
controls.bank.addEventListener("change", populateInstrumentList);
controls.generatePatch.addEventListener("click", generateSinglePatch);
controls.generateZip.addEventListener("click", generateZip);
controls.cancelZip.addEventListener("click", () => zipController?.abort());
controls.midiInput.addEventListener("change", () => {
  const [file] = controls.midiInput.files || [];
  if (file) loadMidiFile(file);
});
controls.play.addEventListener("click", playMidi);
controls.pause.addEventListener("click", () => {
  player?.pause();
});
controls.stop.addEventListener("click", () => {
  if (!player) return;
  player.stop();
  songLoaded = false;
  updateTime(0);
  updateControls();
});
controls.seek.addEventListener("change", () => {
  if (player && songLoaded) player.seek(Number(controls.seek.value));
});
controls.render.addEventListener("click", renderMidi);

window.addEventListener("pagehide", () => {
  if (player && playerInitialized) {
    player.panic();
    player.shutdown().catch((error) => console.error("Gagal menutup pemutar MIDI:", error));
  }
});

initialize();
