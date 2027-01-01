
// ----------------------------------------------------------------
// 1.7  AudioPreview — Web Audio API wrapper
// ----------------------------------------------------------------
class AudioPreview {
    constructor() {
        this.ctx = null;
        this.source = null;
        this.analysers = null;
        this.playRequestId = 0;
        this.onPlay = null;
        this.onStop = null;
    }

    getCtx() {
        if (!this.ctx || this.ctx.state === 'closed') {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            this.ctx = new Ctx();
            this.analysers = null;
        }
        return this.ctx;
    }

    getAnalysers() {
        if (!this.analysers) {
            const ctx = this.getCtx();
            const splitter = ctx.createChannelSplitter(2);
            const merger = ctx.createChannelMerger(2);
            const left = ctx.createAnalyser();
            const right = ctx.createAnalyser();
            for (const analyser of [left, right]) {
                analyser.fftSize = 1024;
                analyser.smoothingTimeConstant = 0.15;
            }
            splitter.connect(left, 0);
            splitter.connect(right, 1);
            left.connect(merger, 0, 0);
            right.connect(merger, 0, 1);
            merger.connect(ctx.destination);
            this.analysers = {left, right, splitter};
        }
        return this.analysers;
    }

    async play(pcm, SR, rate = 1.0, pan = 64) {
        if (!Number.isInteger(pan) || pan < 0 || pan > 127) {
            throw new RangeError('Preview pan must be an integer from 0 to 127.');
        }
        const requestId = ++this.playRequestId;
        this.stopSource();
        const ctx = this.getCtx();
        if (ctx.state !== 'running') await ctx.resume();
        if (requestId !== this.playRequestId) return false;
        if (ctx.state !== 'running') {
            throw new Error('Audio preview context could not be resumed.');
        }

        const buf = ctx.createBuffer(2, pcm.length, SR);
        buf.getChannelData(0).set(pcm);
        buf.getChannelData(1).set(pcm);

        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = rate;
        const panner = ctx.createStereoPanner();
        panner.pan.value = pan < 64 ? (pan - 64) / 64 : (pan - 64) / 63;
        const analysers = this.getAnalysers();
        src.connect(panner);
        panner.connect(analysers.splitter);
        src.onended = () => {
            if (this.source === src) {
                this.source = null;
                if (this.onStop) this.onStop();
            }
        };
        src.start();
        this.source = src;
        if (this.onPlay) this.onPlay(analysers);
        return true;
    }

    stop() {
        this.playRequestId++;
        this.stopSource();
    }

    stopSource() {
        if (this.source) {
            const source = this.source;
            this.source = null;
            source.onended = null;
            try { source.stop(); } catch (e) { }
            if (this.onStop) this.onStop();
        }
    }
}

// ----------------------------------------------------------------
// 1.8  FileDownloader — unduh blob / zip
// ----------------------------------------------------------------
class FileDownloader {
    static download(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }

    static downloadBytes(bytes, filename) {
        FileDownloader.download(new Blob([bytes], { type: 'application/octet-stream' }), filename);
    }
}

// ----------------------------------------------------------------
// 1.9  GusPatchApp — controller utama UI
// ----------------------------------------------------------------
const PATCH_CACHE_PREFIX = 'pig:';
const PATCH_CACHE_VERSION = 21;
const PATCH_CACHE_ENABLED_STORAGE_KEY = 'gus-patch-generator-patch-cache-enabled-v1';
const WAVEFORM_VERTICAL_ZOOM_STORAGE_KEY = 'gus-patch-generator-waveform-vertical-zoom-v1';
const INSTRUMENT_PRESET_FILTER_STORAGE_KEY = 'gus-patch-generator-instrument-preset-filter-v1';
const MIDI_VOLUME_STORAGE_KEY = 'gus-patch-generator-midi-volume-v1';
const MIDI_FILE_DB_NAME = 'gus-patch-generator-midi-file';
const PATCH_CACHE_DB_NAME = 'gus-patch-generator-patch-cache';
const PATCH_CACHE_DB_STORE = 'patches';
const MIDI_FILE_DB_STORE = 'files';
const LAST_MIDI_FILE_KEY = 'last-selected';
const MIDI_CLIPPING_SAMPLE_RATE = 11025;
const VU_WARNING_LEVEL = 0.9;
const VU_DANGER_LEVEL = 0.98;
const MIDI_CLIPPING_WARNING_LEVEL = VU_WARNING_LEVEL;
const MIDI_CLIPPING_DANGER_LEVEL = VU_DANGER_LEVEL;

class PresetCatalog {
    static async load(manifestPath) {
        const manifestUrl = new URL(manifestPath, document.baseURI);
        const response = await fetch(manifestUrl, {cache: 'no-cache'});
        if (!response.ok) {
            throw new Error(`Could not load preset catalog: HTTP ${response.status}.`);
        }
        const manifest = await response.json();
        if (!manifest || !Array.isArray(manifest.presets) || manifest.presets.length === 0) {
            throw new Error('Preset catalog must contain a non-empty presets list.');
        }

        const presetIds = new Set();
        const presetSets = await Promise.all(manifest.presets.map(async entry => {
            const id = entry && entry.presetId;
            const name = entry && entry.name;
            if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/i.test(id)
                || presetIds.has(id) || typeof name !== 'string' || !name.trim()) {
                throw new Error('Preset catalog contains an invalid or duplicate preset entry.');
            }
            presetIds.add(id);

            const melodicUrl = this.resolvePresetUrl(entry.melodic, manifestUrl);
            const drumUrl = this.resolvePresetUrl(entry.drum, manifestUrl);
            const [melodicResponse, drumResponse] = await Promise.all([
                fetch(melodicUrl, {cache: 'no-cache'}),
                fetch(drumUrl, {cache: 'no-cache'}),
            ]);
            if (!melodicResponse.ok || !drumResponse.ok) {
                throw new Error(`Could not load preset data for "${name}".`);
            }
            const [melodic, drum] = await Promise.all([
                melodicResponse.json(),
                drumResponse.json(),
            ]);
            if (!melodic || typeof melodic !== 'object' || melodic.type !== 'melodic'
                || !drum || typeof drum !== 'object' || drum.type !== 'drum') {
                throw new Error(`Preset data types do not match "${name}".`);
            }
            const library = new InstrumentLibrary(melodic, drum);
            const hasMissingGmName = [...library.melodic, ...library.drums].some(instrument =>
                typeof instrument.gmName !== 'string' || !instrument.gmName.trim()
            );
            if (hasMissingGmName) {
                throw new Error(`Preset data for "${name}" must define gmName for every instrument.`);
            }
            return {id, name: name.trim(), melodic, drum};
        }));

        const defaultPresetId = manifest.defaultPresetId === undefined
            ? presetSets[0].id
            : manifest.defaultPresetId;
        if (!presetSets.some(presetSet => presetSet.id === defaultPresetId)) {
            throw new Error(`Unknown default preset reference: ${defaultPresetId}.`);
        }
        return {defaultPresetId, presetSets};
    }

    static resolvePresetUrl(path, manifestUrl) {
        if (typeof path !== 'string' || !path.trim()
            || path.startsWith('/') || path.includes('\\')) {
            throw new Error('Preset data paths must be relative to the preset catalog.');
        }
        const baseUrl = new URL('.', manifestUrl);
        const presetUrl = new URL(path, manifestUrl);
        if (presetUrl.origin !== baseUrl.origin || !presetUrl.pathname.startsWith(baseUrl.pathname)) {
            throw new Error('Preset data path must stay inside the preset catalog directory.');
        }
        return presetUrl;
    }
}

class GusPatchApp {
    constructor(presetCatalog, wasmGeneratorModule) {
        this.presetCatalog = presetCatalog;
        this.wasmGeneratorModule = wasmGeneratorModule;
        this.wasmGenerator = null;
        this.defaultPresetId = presetCatalog.defaultPresetId;
        this.activePresetSetId = this.defaultPresetId;
        this.lib = this.createInstrumentLibrary(this.activePresetSetId);
        this.audio = new AudioPreview();
        this.timidityPlayer = null;
        this.timidityPlayerReady = null;
        this.midiData = null;
        this.midiFileName = '';
        this.midiFileLoadPromises = new Set();
        this.midiFileClearGeneration = 0;
        this.midiFileDb = null;
        this.midiFileDbReady = null;
        this.midiFileClearing = false;
        this.patchCacheDb = null;
        this.patchCacheDbReady = null;
        this.midiDuration = 0;
        this.midiPosition = 0;
        this.midiTick = 0;
        this.midiSeeking = false;
        this.midiRenderInProgress = false;
        this.midiRenderOperation = '';
        this.midiRenderProgressRange = null;
        this.midiRenderSelectionFormat = null;
        this.midiRenderSelectionItems = [];
        this.midiClippingAnalysis = null;
        this.midiClippingAnalysisInProgress = false;
        this.midiClippingGeneration = 0;
        this.exportProgressValue = 0;
        this.midiInstrumentList = new Map();
        this.midiInstrumentElements = new Map();
        this.midiInstrumentFiles = new Map();
        this.midiChannelsUsed = [];
        this.midiChannelStates = new Map();
        this.midiMixerControllerValues = new Map();
        this.midiChannelPrograms = new Map();
        this.activeMidiNoteOwners = new Map();
        this.activeMidiInstrumentNotes = new Map();
        this.activeMidiChannelNotes = new Map();
        this.collectingMidiInstruments = false;
        this.generatorState = {
            selected: null,
            instruments: {},
            presets: {},
            removedBankInstruments: {},
            bankMetadata: {},
        };
        this.instrumentPresetFilter = 'all';
        this.instrumentListBankFilter = 'all';
        this.projects = [];
        this.currentProjectId = null;
        this.projectDb = null;
        this.midiPatchReloadTimer = null;
        this.midiInstrumentProgressHideTimer = null;
        this.autoApplyPreset = false;
        this.autoApplyPresetTimer = null;
        this.autoApplyPresetGeneration = 0;
        this.autoApplyPresetQueue = Promise.resolve();
        this.presetApplyGeneration = 0;
        this.prebuiltMidiPatchBuffers = new Map();
        this.pendingPatchCacheWrites = new Map();
        this.patchCacheWriteTimer = null;
        this.midiMode = 'file';
        this.midiControllerAccess = null;
        this.midiControllerInput = null;
        this.midiControllerPrograms = new Array(16).fill(0);
        this.midiControllerBanks = new Array(16).fill(0);
        this.midiControllerActiveNotes = new Set();
        this.midiControllerPendingNotes = new Set();
        this.sequencerPlaying = false;
        this.sequencerPaused = false;
        this.sequencerReady = false;
        this.sequencerMidiData = null;
        this.sequencerGeneration = 0;
        this.sequencerLoadPromise = Promise.resolve();
        this.sequencerUpdateTimer = null;
        this.liveWaveformAnalysers = null;
        this.liveWaveformData = null;
        this.liveWaveformFrame = null;
        this.liveWaveformPaused = false;
        this.liveWaveformMode = 'amplitude';
        this.liveVuPeakLeft = 0;
        this.liveVuPeakRight = 0;
        this.waveformVerticalZoom = 1;
        this.patchCacheEnabled = true;
        this.currentType = null;
        this.currentMidi = null;
        this.currentBank = 0;
        this.managedBankNumber = 0;
        this.managedBankNumber = 0;
        this.logEl = null;
        this._presetModel = null;
        this.dialogOpenOrder = [];
        this.pendingPresetArrayRemoval = null;
        this.graphicEqualizerDraft = null;
        this.graphicEqualizerResetAction = null;
        this.zoneTestNotes = new Map();
        this.zoneTestSelection = null;
        this.zoneKeyboardNotes = new Map();
    }

    $(id) { return document.getElementById(id); }

    findPresetSet(presetSetId) {
        return this.presetCatalog.presetSets.find(presetSet => presetSet.id === presetSetId);
    }

    normalizePresetSetId(presetSetId) {
        return this.findPresetSet(presetSetId) ? presetSetId : this.defaultPresetId;
    }

    createInstrumentLibrary(presetSetId) {
        const presetSet = this.findPresetSet(presetSetId);
        if (!presetSet) throw new Error(`Unknown preset reference: ${presetSetId}.`);
        return new InstrumentLibrary(presetSet.melodic, presetSet.drum);
    }

    setActivePresetSet(presetSetId) {
        const normalizedPresetSetId = this.normalizePresetSetId(presetSetId);
        this.lib = this.createInstrumentLibrary(normalizedPresetSetId);
        this.activePresetSetId = normalizedPresetSetId;
        this.refreshMidiInstrumentLabels();
    }

    refreshMidiInstrumentLabels() {
        for (const instrument of this.midiInstrumentList.values()) {
            const activeInstrument = instrument.type === 'drum'
                ? this.lib.findDrum(instrument.program)
                : this.lib.melodic[instrument.program];
            instrument.name = activeInstrument?.name || 'Unknown instrument';
        }
        this.renderMidiInstrumentList();
        this.renderMidiChannelList();
    }

    getFactoryPresetCollection(type) {
        const presetSet = this.findPresetSet(this.activePresetSetId);
        return presetSet && presetSet[type] ? presetSet[type] : null;
    }

    getFactoryBank(type, bankNumber) {
        const collection = this.getFactoryPresetCollection(type);
        if (!collection) return null;
        if (Array.isArray(collection.banks)) {
            return collection.banks.find(bank => bank && bank.bank === bankNumber) || null;
        }
        return bankNumber === 0 && Array.isArray(collection.instruments)
            ? {bank: 0, name: 'Factory', description: 'Factory preset bank', instruments: collection.instruments}
            : null;
    }

    getFactoryInstrument(type, midi, bankNumber = 0) {
        const bank = this.getFactoryBank(type, bankNumber);
        const idProperty = type === 'drum' ? 'note' : 'program';
        return bank && Array.isArray(bank.instruments)
            ? bank.instruments.find(instrument => Number(instrument[idProperty]) === Number(midi)) || null
            : null;
    }

    getPresetKey(type, midi, bankNumber = 0) {
        return bankNumber === 0
            ? `${type}:${midi}`
            : `${type}:${bankNumber}:${midi}`;
    }

    getRemovedBankInstrumentKey(type, midi, bankNumber) {
        return `${type}:${bankNumber}:${midi}`;
    }

    isBankInstrumentRemoved(type, midi, bankNumber) {
        return (this.generatorState.removedBankInstruments || {})[
            this.getRemovedBankInstrumentKey(type, midi, bankNumber)
        ] === true;
    }

    getAvailableBankNumbers(type, midi) {
        const banks = new Set();
        const collection = this.getFactoryPresetCollection(type);
        if (collection && Array.isArray(collection.banks)) {
            for (const bank of collection.banks) {
                if (bank && Array.isArray(bank.instruments)
                    && bank.instruments.some(instrument => Number(instrument[type === 'drum' ? 'note' : 'program']) === Number(midi))
                    && !this.isBankInstrumentRemoved(type, midi, bank.bank)) {
                    banks.add(bank.bank);
                }
            }
        } else if (Number(midi) >= 0) {
            banks.add(0);
        }

        for (const key of Object.keys(this.generatorState.presets)) {
            const parts = key.split(':');
            const bankNumber = parts.length === 2 ? 0 : Number(parts[1]);
            const instrumentId = Number(parts.length === 2 ? parts[1] : parts[2]);
            if (parts[0] === type && instrumentId === Number(midi)
                && Number.isInteger(bankNumber) && bankNumber >= 0
                && !this.isBankInstrumentRemoved(type, midi, bankNumber)) {
                banks.add(bankNumber);
            }
        }
        return [...banks].sort((a, b) => a - b);
    }

    getProjectBankNumbers() {
        const banks = new Set([0]);
        for (const type of ['melodic', 'drum']) {
            const collection = this.getFactoryPresetCollection(type);
            if (collection && Array.isArray(collection.banks)) {
                for (const bank of collection.banks) {
                    if (bank && Array.isArray(bank.instruments) && bank.instruments.length) {
                        banks.add(bank.bank);
                    }
                }
            }
        }
        for (const key of Object.keys(this.generatorState.presets)) {
            const parts = key.split(':');
            const bankNumber = parts.length === 2 ? 0 : Number(parts[1]);
            if (Number.isInteger(bankNumber) && bankNumber >= 0) banks.add(bankNumber);
        }
        for (const bankNumber of Object.keys(this.generatorState.bankMetadata || {}).map(Number)) {
            if (Number.isInteger(bankNumber) && bankNumber >= 0) banks.add(bankNumber);
        }
        return [...banks].sort((a, b) => a - b);
    }

    getNextProjectBankNumber() {
        const banks = new Set(this.getProjectBankNumbers());
        let bankNumber = 1;
        while (banks.has(bankNumber)) bankNumber++;
        return bankNumber;
    }

    getProjectBankName(type, bankNumber) {
        const customName = this.generatorState.bankMetadata?.[String(bankNumber)]?.name;
        if (typeof customName === 'string' && customName.trim()) return customName.trim();
        const bank = this.getFactoryBank(type, bankNumber);
        return bank && typeof bank.name === 'string' && bank.name.trim()
            ? bank.name.trim()
            : `Bank ${bankNumber}`;
    }

    getBankInstrumentEntries(type, bankNumber) {
        const idProperty = type === 'drum' ? 'note' : 'program';
        const entries = new Map();
        const factoryBank = this.getFactoryBank(type, bankNumber);
        for (const instrument of factoryBank?.instruments || []) {
            const midi = Number(instrument[idProperty]);
            if (!this.isBankInstrumentRemoved(type, midi, bankNumber)) {
                entries.set(midi, instrument);
            }
        }
        for (const [key, preset] of Object.entries(this.generatorState.presets)) {
            const parts = key.split(':');
            const entryType = parts[0];
            const entryBank = parts.length === 2 ? 0 : Number(parts[1]);
            const midi = Number(parts.length === 2 ? parts[1] : parts[2]);
            if (entryType !== type || entryBank !== bankNumber || !Number.isInteger(midi)
                || this.isBankInstrumentRemoved(type, midi, bankNumber)) {
                continue;
            }
            const base = entries.get(midi) || this.getFactoryInstrument(type, midi, 0);
            if (base) entries.set(midi, {...base, preset});
        }
        return [...entries.values()];
    }

    getBankInstrumentCount(bankNumber) {
        return ['melodic', 'drum'].reduce(
            (total, type) => total + this.getBankInstrumentEntries(type, bankNumber).length,
            0
        );
    }

    getExportBankGroups() {
        return this.getProjectBankNumbers().map(bankNumber => ({
            bankNumber,
            melodic: this.getBankInstrumentEntries('melodic', bankNumber)
                .sort((a, b) => Number(a.program) - Number(b.program)),
            drum: this.getBankInstrumentEntries('drum', bankNumber)
                .sort((a, b) => Number(a.note) - Number(b.note)),
        })).filter(bank => bank.melodic.length || bank.drum.length);
    }

    getExportZoneCount(bankGroups = this.getExportBankGroups()) {
        return bankGroups.reduce((total, bank) => {
            const melodicZones = bank.melodic.reduce(
                (count, instrument) => count + ProjectPatchGenerator.getPitchRanges(
                    false,
                    Number(instrument.program),
                    this.getInstrumentPreset('melodic', Number(instrument.program), bank.bankNumber)
                ).length,
                0
            );
            return total + melodicZones + bank.drum.length;
        }, 0);
    }

    populatePresetSetSelect(elementId, selectedPresetSetId) {
        const select = this.$(elementId);
        if (!select) return;
        select.replaceChildren(...this.presetCatalog.presetSets.map(presetSet => {
            const option = document.createElement('option');
            option.value = presetSet.id;
            option.textContent = presetSet.name;
            return option;
        }));
        select.value = this.normalizePresetSetId(selectedPresetSetId);
    }

    // ---- Utility ----
    slugify(s) { return s.replace(/[^A-Za-z0-9]/g, '_'); }

    getProjectZipFilename() {
        const projectName = this.projects.find(project => project.id === this.currentProjectId)?.name || 'GUS Project';
        let safeName = projectName.trim()
            .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
            .replace(/[. ]+$/g, '')
            .slice(0, 120);
        if (!safeName) safeName = 'GUS Project';
        if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(safeName)) {
            safeName = `_${safeName}`;
        }
        return `${safeName}.zip`;
    }

    applyOutputGain(rendered, preset, masterGain) {
        const instrumentGain = preset.gain == null ? 1 : preset.gain;
        if (!Number.isFinite(masterGain) || masterGain < 0
            || !Number.isFinite(instrumentGain) || instrumentGain < 0) {
            throw new Error('Invalid output gain.');
        }
        const outputGain = preset.mute === true ? 0 : masterGain * instrumentGain;
        if (outputGain === 1) return rendered;
        return {
            ...rendered,
            pcm: rendered.pcm.map(sample => sample * outputGain),
        };
    }

    log(msg, cls = '') {
        const t = new Date().toTimeString().slice(0, 8);
        this.logEl.innerHTML +=
            `<div><span style="opacity:.5">[${t}]</span> <span class="${cls}">${msg}</span></div>`;
        this.logEl.scrollTop = this.logEl.scrollHeight;
    }

    reportPatchCacheError(action, error) {
        this.log(`Patch cache ${action} failed: ${error.message}`, 'err');
    }

    loadPatchCachePreference() {
        try {
            const stored = localStorage.getItem(PATCH_CACHE_ENABLED_STORAGE_KEY);
            return stored === null || stored === 'true';
        } catch (error) {
            this.reportPatchCacheError('preference read', error);
            return true;
        }
    }

    restoreMidiVolumePreference() {
        const input = this.$('midiVolume');
        try {
            const stored = localStorage.getItem(MIDI_VOLUME_STORAGE_KEY);
            if (stored !== null) {
                const volume = Number(stored);
                if (stored.trim() !== '' && Number.isInteger(volume) && volume >= 0 && volume <= 100) {
                    input.value = String(volume);
                } else {
                    this.log('Ignoring invalid MIDI volume preference.', 'err');
                }
            }
        } catch (error) {
            this.log(`MIDI volume preference read failed: ${error.message}`, 'err');
        }
        this.$('midiVolumeValue').value = `${this.getMidiVolume()}%`;
    }

    persistMidiVolumePreference(volume) {
        try {
            localStorage.setItem(MIDI_VOLUME_STORAGE_KEY, String(volume));
        } catch (error) {
            this.log(`MIDI volume preference save failed: ${error.message}`, 'err');
        }
    }

    updatePatchCacheToggle() {
        const button = this.$('btnTogglePatchCache');
        const label = this.$('patchCacheToggleLabel');
        if (label) {
            label.textContent = `Patch Cache: ${this.patchCacheEnabled ? 'On' : 'Off'}`;
        }
        button.setAttribute('aria-pressed', String(this.patchCacheEnabled));
    }

    togglePatchCache() {
        this.patchCacheEnabled = !this.patchCacheEnabled;
        if (!this.patchCacheEnabled) {
            for (const {generatedKey} of this.pendingPatchCacheWrites.values()) {
                this.prebuiltMidiPatchBuffers.delete(generatedKey);
            }
            this.pendingPatchCacheWrites.clear();
        }
        this.updatePatchCacheToggle();
        try {
            localStorage.setItem(PATCH_CACHE_ENABLED_STORAGE_KEY, String(this.patchCacheEnabled));
        } catch (error) {
            this.reportPatchCacheError('preference save', error);
        }
        this.log(`Patch cache ${this.patchCacheEnabled ? 'enabled' : 'disabled'}.`, 'info');
    }

    getPatchCacheKey(projectId, type, program, bankNumber = 0) {
        if (typeof projectId !== 'string' || !projectId || !['drum', 'melodic'].includes(type)
            || !Number.isInteger(program) || program < 0 || program > 127
            || !Number.isInteger(bankNumber) || bankNumber < 0) return null;
        const bankSuffix = bankNumber === 0 ? '' : `:bank:${bankNumber}`;
        return `${PATCH_CACHE_PREFIX}${encodeURIComponent(projectId)}:v${PATCH_CACHE_VERSION}:${type}:${program}${bankSuffix}`;
    }

    decodeLegacyPatchCacheValue(binary) {
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index++) {
            bytes[index] = binary.charCodeAt(index);
        }
        return bytes;
    }

    async readPatchCacheValue(cacheKey) {
        const db = await this.openPatchCacheDb();
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(PATCH_CACHE_DB_STORE, 'readonly');
            const request = transaction.objectStore(PATCH_CACHE_DB_STORE).get(cacheKey);
            let patchData = null;
            request.onsuccess = () => {
                if (request.result == null) return;
                if (!(request.result instanceof ArrayBuffer)) {
                    reject(new Error('Cached patch data is invalid.'));
                    return;
                }
                patchData = new Uint8Array(request.result);
            };
            request.onerror = () => reject(request.error || new Error('Could not read cached patch.'));
            transaction.oncomplete = () => resolve(patchData);
            transaction.onerror = () => reject(transaction.error || new Error('Patch cache read failed.'));
            transaction.onabort = () => reject(transaction.error || new Error('Patch cache read was aborted.'));
        });
    }

    async writePatchCacheValue(cacheKey, patchData) {
        const db = await this.openPatchCacheDb();
        const bytes = new Uint8Array(patchData).slice();
        await new Promise((resolve, reject) => {
            const transaction = db.transaction(PATCH_CACHE_DB_STORE, 'readwrite');
            transaction.objectStore(PATCH_CACHE_DB_STORE).put(bytes.buffer, cacheKey);
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error || new Error('Could not write cached patch.'));
            transaction.onabort = () => reject(transaction.error || new Error('Patch cache write was aborted.'));
        });
    }

    async deletePatchCacheValue(cacheKey) {
        const db = await this.openPatchCacheDb();
        await new Promise((resolve, reject) => {
            const transaction = db.transaction(PATCH_CACHE_DB_STORE, 'readwrite');
            transaction.objectStore(PATCH_CACHE_DB_STORE).delete(cacheKey);
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error || new Error('Could not remove cached patch.'));
            transaction.onabort = () => reject(transaction.error || new Error('Patch cache removal was aborted.'));
        });
    }

    async migrateLegacyPatchCacheValue(cacheKey) {
        let legacyValue;
        try {
            legacyValue = localStorage.getItem(cacheKey);
        } catch (error) {
            this.reportPatchCacheError('legacy cache read', error);
            return null;
        }
        if (legacyValue === null) return null;

        const patchData = this.decodeLegacyPatchCacheValue(legacyValue);
        try {
            await this.writePatchCacheValue(cacheKey, patchData);
        } catch (error) {
            this.reportPatchCacheError('legacy cache migration', error);
            return patchData;
        }
        try {
            localStorage.removeItem(cacheKey);
        } catch (error) {
            this.reportPatchCacheError('legacy cache removal', error);
        }
        return patchData;
    }

    async getCachedOrBuildMidiPatch(isDrum, program, requestedBank = 0) {
        const type = isDrum ? 'drum' : 'melodic';
        const availableBanks = this.getAvailableBankNumbers(type, program);
        const bankNumber = availableBanks.includes(requestedBank) ? requestedBank : 0;
        const cacheKey = this.getPatchCacheKey(this.currentProjectId, type, program, bankNumber);
        const generatedKey = cacheKey || (bankNumber === 0
            ? `${type}:${program}`
            : `${type}:${program}:${bankNumber}`);
        const buildBankPatch = () => this.buildMidiPatch(
            isDrum,
            program,
            this.getInstrumentPreset(type, program, bankNumber),
            bankNumber
        );
        const generatedPatch = this.prebuiltMidiPatchBuffers.get(generatedKey);
        if (generatedPatch) return generatedPatch;
        if (!this.patchCacheEnabled || !cacheKey) return buildBankPatch();

        let cachedPatch;
        try {
            cachedPatch = await this.readPatchCacheValue(cacheKey);
        } catch (error) {
            this.reportPatchCacheError('read', error);
            return buildBankPatch();
        }
        if (!this.patchCacheEnabled) return buildBankPatch();
        if (cachedPatch) return cachedPatch;

        const legacyPatch = await this.migrateLegacyPatchCacheValue(cacheKey);
        if (legacyPatch) return legacyPatch;

        const patchData = buildBankPatch();
        if (this.patchCacheEnabled) {
            try {
                await this.writePatchCacheValue(cacheKey, patchData);
            } catch (error) {
                this.reportPatchCacheError('write', error);
            }
        }
        return patchData;
    }

    queuePatchCacheWrite(cacheKey, generatedKey, patchData) {
        if (!this.patchCacheEnabled || !cacheKey) {
            this.prebuiltMidiPatchBuffers.delete(generatedKey);
            return;
        }
        this.pendingPatchCacheWrites.set(cacheKey, {generatedKey, patchData});
        if (this.patchCacheWriteTimer !== null) return;

        const flush = async () => {
            this.patchCacheWriteTimer = null;
            const midiIsPlaying = this.timidityPlayer?.isPlaying && !this.timidityPlayer.isPaused;
            const controllerHasNotes = this.midiMode === 'controller'
                && this.midiControllerActiveNotes.size > 0;
            if (midiIsPlaying || controllerHasNotes) {
                this.patchCacheWriteTimer = setTimeout(() => {
                    flush().catch(error => this.reportPatchCacheError('write', error));
                }, 250);
                return;
            }

            for (const [key, pending] of [...this.pendingPatchCacheWrites]) {
                if (this.pendingPatchCacheWrites.get(key) !== pending) continue;
                if (!this.patchCacheEnabled) {
                    this.pendingPatchCacheWrites.delete(key);
                    this.prebuiltMidiPatchBuffers.delete(pending.generatedKey);
                    continue;
                }
                try {
                    await this.writePatchCacheValue(key, pending.patchData);
                } catch (error) {
                    this.reportPatchCacheError('write', error);
                } finally {
                    if (this.pendingPatchCacheWrites.get(key) === pending) {
                        this.pendingPatchCacheWrites.delete(key);
                        this.prebuiltMidiPatchBuffers.delete(pending.generatedKey);
                    }
                }
            }
        };
        this.patchCacheWriteTimer = setTimeout(() => {
            flush().catch(error => this.reportPatchCacheError('write', error));
        }, 0);
    }

    async removePatchCacheEntry(projectId, type, program) {
        const cacheKey = this.getPatchCacheKey(projectId, type, program);
        const generatedKey = cacheKey || `${type}:${program}`;
        this.prebuiltMidiPatchBuffers.delete(generatedKey);
        if (cacheKey) this.pendingPatchCacheWrites.delete(cacheKey);
        if (!cacheKey) return;
        try {
            localStorage.removeItem(cacheKey);
        } catch (error) {
            this.reportPatchCacheError('entry removal', error);
        }
        try {
            await this.deletePatchCacheValue(cacheKey);
        } catch (error) {
            this.reportPatchCacheError('entry removal', error);
        }
    }

    removeLegacyPatchCacheEntries(prefix) {
        const cacheKeys = [];
        for (let index = 0; index < localStorage.length; index++) {
            const key = localStorage.key(index);
            if (key && key.startsWith(prefix)) cacheKeys.push(key);
        }
        for (const key of cacheKeys) localStorage.removeItem(key);
        return cacheKeys.length;
    }

    async clearPatchCacheForProject(projectId) {
        if (typeof projectId !== 'string' || !projectId) return;
        const projectPrefix = `${PATCH_CACHE_PREFIX}${encodeURIComponent(projectId)}:`;
        for (const key of this.prebuiltMidiPatchBuffers.keys()) {
            if (key.startsWith(projectPrefix)) this.prebuiltMidiPatchBuffers.delete(key);
        }
        for (const key of this.pendingPatchCacheWrites.keys()) {
            if (key.startsWith(projectPrefix)) this.pendingPatchCacheWrites.delete(key);
        }
        try {
            this.removeLegacyPatchCacheEntries(projectPrefix);
        } catch (error) {
            this.reportPatchCacheError('legacy project clear', error);
        }
        try {
            const db = await this.openPatchCacheDb();
            await new Promise((resolve, reject) => {
                const transaction = db.transaction(PATCH_CACHE_DB_STORE, 'readwrite');
                const store = transaction.objectStore(PATCH_CACHE_DB_STORE);
                const request = store.getAllKeys();
                request.onsuccess = () => {
                    for (const key of request.result) {
                        if (typeof key === 'string' && key.startsWith(projectPrefix)) {
                            store.delete(key);
                        }
                    }
                };
                request.onerror = () => reject(request.error || new Error('Could not list cached patches.'));
                transaction.oncomplete = () => resolve();
                transaction.onerror = () => reject(transaction.error || new Error('Project patch cache clear failed.'));
                transaction.onabort = () => reject(transaction.error || new Error('Project patch cache clear was aborted.'));
            });
        } catch (error) {
            this.reportPatchCacheError('project clear', error);
        }
    }

    async clearAllPatchCache() {
        this.prebuiltMidiPatchBuffers.clear();
        this.pendingPatchCacheWrites.clear();
        if (this.patchCacheWriteTimer !== null) {
            clearTimeout(this.patchCacheWriteTimer);
            this.patchCacheWriteTimer = null;
        }

        let patchCount = null;
        let legacyCount = null;
        try {
            const db = await this.openPatchCacheDb();
            patchCount = await new Promise((resolve, reject) => {
                const transaction = db.transaction(PATCH_CACHE_DB_STORE, 'readwrite');
                const store = transaction.objectStore(PATCH_CACHE_DB_STORE);
                let count = 0;
                const countRequest = store.count();
                countRequest.onsuccess = () => { count = countRequest.result; };
                countRequest.onerror = () => reject(countRequest.error || new Error('Could not count cached patches.'));
                store.clear();
                transaction.oncomplete = () => resolve(count);
                transaction.onerror = () => reject(transaction.error || new Error('Patch cache clear failed.'));
                transaction.onabort = () => reject(transaction.error || new Error('Patch cache clear was aborted.'));
            });
        } catch (error) {
            this.reportPatchCacheError('clear', error);
        }
        try {
            legacyCount = this.removeLegacyPatchCacheEntries(PATCH_CACHE_PREFIX);
        } catch (error) {
            this.reportPatchCacheError('legacy clear', error);
        }
        if (patchCount === null || legacyCount === null) {
            this.log('Patch cache clear was incomplete; see the error log.', 'err');
            return;
        }
        this.log(`Cleared ${patchCount + legacyCount} cached patches across all projects.`, 'ok');
    }

    // ---- Inisialisasi ----
    async init() {
        this.logEl = this.$('log');
        if (!this.wasmGeneratorModule
            || typeof this.wasmGeneratorModule.createWasmPatchGenerator !== 'function') {
            throw new Error('The WASM patch generator is unavailable.');
        }
        this.wasmGenerator = await this.wasmGeneratorModule.createWasmPatchGenerator();
        this.patchCacheEnabled = this.loadPatchCachePreference();
        this.restoreMidiVolumePreference();
        this.restoreWaveformVerticalZoom();
        await this.initializeProjects();
        this.buildSidebar();
        this.restoreInstrumentSearch();
        this.bindUI();
        this.enhanceNumberInputs();
        this.bindDraggableDialogs();
        this.bindKeyboard();
        this.audio.onPlay = () => this.restoreLiveWaveformSource();
        this.audio.onStop = () => this.restoreLiveWaveformSource();
        const waveCanvas = this.$('waveCanvas');
        if (typeof ResizeObserver === 'function') {
            this.waveCanvasResizeObserver = new ResizeObserver(() => this.drawPreview());
            this.waveCanvasResizeObserver.observe(waveCanvas);
        }
        window.addEventListener('resize', () => this.drawPreview());
        const liveWaveCanvas = this.$('liveWaveCanvas');
        liveWaveCanvas.addEventListener('click', () => this.toggleLiveWaveformMode());
        liveWaveCanvas.addEventListener('keydown', event => {
            if (event.code === 'Enter' || event.code === 'Space') {
                event.preventDefault();
                this.toggleLiveWaveformMode();
            }
        });
        if (typeof ResizeObserver === 'function') {
            this.liveWaveformResizeObserver = new ResizeObserver(() => this.drawLiveWaveform());
            this.liveWaveformResizeObserver.observe(liveWaveCanvas);
        }
        window.addEventListener('resize', () => this.drawLiveWaveform());
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                if (this.liveWaveformFrame !== null) {
                    cancelAnimationFrame(this.liveWaveformFrame);
                }
                this.liveWaveformFrame = null;
                return;
            }
            this.drawLiveWaveform();
        });
        this.drawLiveWaveform();
        this.log('Application ready. Choose an instrument from the list.', 'ok');
        this.log('Shortcuts: F2 = search instruments, Up/Down = navigate, Space = preview', 'info');
        const selected = this.generatorState.selected;
        let type = selected && selected.type === 'drum' ? 'drum' : 'melodic';
        let midi = Number(selected && selected.midi);
        if (type === 'drum' && !this.lib.findDrum(midi)) {
            type = 'melodic';
            midi = 0;
        } else if (type === 'melodic' && !this.lib.melodic[midi]) {
            midi = 0;
        }
        this.selectInstrument(type, midi, selected && selected.bank);

        const btn = document.getElementById('btnFullscreen');

        btn.addEventListener('click', async () => {
            try {
                if (!document.fullscreenElement) {
                    await document.documentElement.requestFullscreen();
                } else {
                    await document.exitFullscreen();
                }
            } catch (err) {
                console.error(err);
            }

            this.updateButton();
        });

        document.addEventListener('fullscreenchange', () => this.updateButton());

        this.updateButton();
        await this.restoreLastMidiFile();
    }

    updateButton() {
        const btn = document.getElementById('btnFullscreen');
        btn.textContent = document.fullscreenElement
            ? btn.getAttribute('aria-label-2')
            : btn.getAttribute('aria-label-1');
    }

    bindDraggableDialogs() {
        let dragState = null;

        document.addEventListener('pointerdown', event => {
            if (event.button !== 0 || event.isPrimary === false) return;
            const target = event.target instanceof Element ? event.target : null;
            const handle = target?.closest('dialog .dialog-header, dialog .dialog-footer');
            const dialog = handle?.closest('dialog');
            if (!dialog?.open) return;
            if (target.closest(
                'button, a, input, select, textarea, label, summary, ' +
                '[contenteditable="true"], [role="button"], [role="link"], [role="checkbox"], [role="radio"]'
            )) return;

            const rect = dialog.getBoundingClientRect();
            dragState = {
                dialog,
                pointerId: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                offsetX: event.clientX - rect.left,
                offsetY: event.clientY - rect.top,
                rect,
                dragged: false,
            };
            handle.setPointerCapture(event.pointerId);
        });

        document.addEventListener('pointermove', event => {
            if (!dragState || event.pointerId !== dragState.pointerId) return;
            const deltaX = event.clientX - dragState.startX;
            const deltaY = event.clientY - dragState.startY;
            if (!dragState.dragged && Math.hypot(deltaX, deltaY) < 3) return;

            dragState.dragged = true;
            dragState.dialog.classList.add('is-dragging');
            event.preventDefault();
            const left = Math.max(0, Math.min(
                window.innerWidth - dragState.rect.width,
                event.clientX - dragState.offsetX
            ));
            const top = Math.max(0, Math.min(
                window.innerHeight - dragState.rect.height,
                event.clientY - dragState.offsetY
            ));
            dragState.dialog.style.left = `${left}px`;
            dragState.dialog.style.top = `${top}px`;
            dragState.dialog.style.transform = 'none';
            dragState.dialog.style.margin = '0';
        });

        const stopDragging = event => {
            if (!dragState || event.pointerId !== dragState.pointerId) return;
            const dragged = dragState.dragged;
            dragState.dialog.classList.remove('is-dragging');
            dragState = null;
            if (!dragged || event.type === 'pointercancel') return;

            const suppressClick = clickEvent => {
                if (clickEvent.detail === 0) return;
                clickEvent.preventDefault();
                clickEvent.stopImmediatePropagation();
                document.removeEventListener('click', suppressClick, true);
            };
            document.addEventListener('click', suppressClick, true);
            window.setTimeout(() => {
                document.removeEventListener('click', suppressClick, true);
            }, 0);
        };
        document.addEventListener('pointerup', stopDragging);
        document.addEventListener('pointercancel', stopDragging);
    }

    showDialogCentered(dialog) {
        dialog.style.removeProperty('left');
        dialog.style.removeProperty('top');
        dialog.style.removeProperty('transform');
        dialog.style.removeProperty('margin');
        dialog.showModal();
        this.dialogOpenOrder = this.dialogOpenOrder.filter(openDialog => openDialog.open);
        this.dialogOpenOrder.push(dialog);
    }

    buildSidebar() {
        const listEl = this.$('instrumentList');
        const searchWrap = this.$('instrumentSearch').closest('.instrument-search-wrap');
        const bankFilterWrap = this.$('instrumentListBankFilter').closest('.instrument-list-bank-filter');
        const selectedType = this.generatorState.selected?.type === 'drum' ? 'drum' : 'melodic';
        const toolbar = document.createElement('div');
        toolbar.className = 'instrument-toolbar';
        const tabs = document.createElement('div');
        tabs.className = 'instrument-tabs';
        tabs.setAttribute('role', 'tablist');
        tabs.setAttribute('aria-label', 'Instrument type');

        for (const [type, label] of [['melodic', 'Melodic'], ['drum', 'Drum Kit']]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'instrument-tab';
            button.dataset.instrumentType = type;
            button.setAttribute('role', 'tab');
            button.setAttribute('aria-controls', `${type}InstrumentList`);
            button.addEventListener('click', () => this.setActiveInstrumentList(type));
            button.textContent = label;
            tabs.appendChild(button);
        }

        const melodicList = document.createElement('div');
        melodicList.id = 'melodicInstrumentList';
        melodicList.className = 'instrument-list-panel';
        melodicList.setAttribute('role', 'tabpanel');
        const drumList = document.createElement('div');
        drumList.id = 'drumInstrumentList';
        drumList.className = 'instrument-list-panel';
        drumList.setAttribute('role', 'tabpanel');
        toolbar.append(tabs, bankFilterWrap, searchWrap);
        listEl.replaceChildren(toolbar, melodicList, drumList);

        let lastFamily = '';

        // Melodic 128
        this.lib.melodic.forEach(({family, name}, i) => {
            if (family !== lastFamily) {
                const h = document.createElement('div');
                h.className = 'family';
                h.textContent = family;
                melodicList.appendChild(h);
                lastFamily = family;
            }
            melodicList.appendChild(this._makeItem({
                type: 'melodic', midi: i, name, num: String(i).padStart(3, '0')
            }));
        });

        this.lib.drums.forEach(({note, name}) => {
            drumList.appendChild(this._makeItem({
                type: 'drum', midi: note, name, num: note
            }));
        });
        this.setActiveInstrumentList(selectedType);
        this.refreshInstrumentListBankFilter();
        this.filterInstrumentList();
    }

    refreshInstrumentListBankFilter() {
        const select = this.$('instrumentListBankFilter');
        if (!select) return;

        const bankNumbers = this.getProjectBankNumbers();
        const requestedBank = String(this.instrumentListBankFilter || select.value || 'all');
        const selectedBank = requestedBank === 'all' || !bankNumbers.includes(Number(requestedBank))
            ? 'all'
            : String(Number(requestedBank));
        const options = [];
        const allBanksOption = document.createElement('option');
        allBanksOption.value = 'all';
        allBanksOption.textContent = 'All banks';
        options.push(allBanksOption);

        for (const bankNumber of bankNumbers) {
            const melodicName = this.getProjectBankName('melodic', bankNumber);
            const bankName = melodicName === `Bank ${bankNumber}`
                ? this.getProjectBankName('drum', bankNumber)
                : melodicName;
            const option = document.createElement('option');
            option.value = String(bankNumber);
            option.textContent = `Bank ${bankNumber} — ${bankName}`;
            options.push(option);
        }
        select.replaceChildren(...options);
        select.value = selectedBank;
        this.instrumentListBankFilter = selectedBank;
        return selectedBank !== requestedBank;
    }

    setActiveInstrumentList(type) {
        this.activeInstrumentList = type === 'drum' ? 'drum' : 'melodic';
        const isDrum = this.activeInstrumentList === 'drum';
        const melodicList = this.$('melodicInstrumentList');
        const drumList = this.$('drumInstrumentList');
        if (melodicList) melodicList.hidden = isDrum;
        if (drumList) drumList.hidden = !isDrum;
        this.$('instrumentList').querySelectorAll('.instrument-tab').forEach(button => {
            const selected = button.dataset.instrumentType === this.activeInstrumentList;
            button.classList.toggle('active', selected);
            button.setAttribute('aria-selected', String(selected));
            button.tabIndex = selected ? 0 : -1;
        });
    }

    filterInstrumentList() {
        const searchInput = this.$('instrumentSearch');
        const clearSearchButton = this.$('btnClearInstrumentSearch');
        if (clearSearchButton) {
            clearSearchButton.hidden = !searchInput || searchInput.value.length === 0;
        }
        const melodicPanel = this.$('melodicInstrumentList');
        const drumPanel = this.$('drumInstrumentList');
        if (!searchInput || !melodicPanel || !drumPanel) return;

        const query = searchInput.value.trim().toLocaleLowerCase();
        const presetFilter = this.instrumentPresetFilter;
        const bankFilter = this.instrumentListBankFilter || 'all';
        const hasFilters = query !== '' || presetFilter !== 'all' || bankFilter !== 'all';
        const isNumericQuery = /^\d+$/.test(query);
        const panels = ['melodic', 'drum'].map(type => ({
            type,
            panel: this.$(`${type}InstrumentList`),
        }));
        let totalMatches = 0;

        for (const {panel} of panels) {
            const children = [...panel.children];
            let familyHasMatch = false;
            for (let i = children.length - 1; i >= 0; i--) {
                const item = children[i];
                if (item.classList.contains('family')) {
                    item.hidden = hasFilters && !familyHasMatch;
                    familyHasMatch = false;
                    continue;
                }
                if (!item.classList.contains('inst')) continue;
                const name = item.querySelector('.instrument-name')?.textContent || '';
                const midiCode = String(item.dataset.midi).padStart(3, '0');
                const matchesSearch = !query || (isNumericQuery
                    ? midiCode === query.padStart(3, '0')
                    : name.toLocaleLowerCase().includes(query));
                const isOverridden = Object.prototype.hasOwnProperty.call(
                    this.generatorState.presets,
                    `${item.dataset.type}:${item.dataset.midi}`
                );
                const matchesPresetFilter = presetFilter === 'all'
                    || (presetFilter === 'modified' ? isOverridden : !isOverridden);
                const matchesBank = bankFilter === 'all'
                    || this.getAvailableBankNumbers(item.dataset.type, Number(item.dataset.midi))
                        .includes(Number(bankFilter));
                const matches = matchesSearch && matchesPresetFilter && matchesBank;
                item.hidden = !matches;
                if (matches) {
                    familyHasMatch = true;
                    totalMatches++;
                }
            }
        }

        if (hasFilters && totalMatches > 0) {
            const activePanel = panels.find(({type}) => type === this.activeInstrumentList);
            if (activePanel.panel.querySelector('.inst:not([hidden])') === null) {
                const matchingPanel = panels.find(({panel}) => panel.querySelector('.inst:not([hidden])'));
                if (matchingPanel) this.setActiveInstrumentList(matchingPanel.type);
            }
        }
        this.$('instrumentFilterEmpty').hidden = !hasFilters || totalMatches > 0;
    }

    restoreInstrumentSearch() {
        try {
            this.$('instrumentSearch').value = localStorage.getItem('gus-patch-generator-instrument-search-v1') || '';
            const storedFilter = localStorage.getItem(INSTRUMENT_PRESET_FILTER_STORAGE_KEY);
            this.instrumentPresetFilter = ['all', 'modified', 'original'].includes(storedFilter)
                ? storedFilter
                : 'all';
        } catch (error) {
            this.$('instrumentSearch').value = '';
            this.instrumentPresetFilter = 'all';
        }
        this.updateInstrumentPresetFilterButton();
        this.filterInstrumentList();
    }

    persistInstrumentSearch() {
        try {
            localStorage.setItem('gus-patch-generator-instrument-search-v1', this.$('instrumentSearch').value);
        } catch (error) { }
    }

    updateInstrumentPresetFilterButton() {
        const button = this.$('btnInstrumentPresetFilter');
        if (!button) return;
        const states = {
            all: {
                label: 'All',
                description: 'Show all instruments',
            },
            modified: {
                label: 'Modified',
                description: 'Show only instruments with modified presets',
            },
            original: {
                label: 'Original',
                description: 'Show only instruments with original presets',
            },
        };
        const state = states[this.instrumentPresetFilter] || states.all;
        button.textContent = state.label;
        button.title = `${state.description}. Click to cycle filters.`;
        button.setAttribute('aria-label', `Preset filter: ${state.label}. ${state.description}.`);
    }

    cycleInstrumentPresetFilter() {
        const states = ['all', 'modified', 'original'];
        const currentIndex = states.indexOf(this.instrumentPresetFilter);
        this.instrumentPresetFilter = states[(currentIndex + 1) % states.length];
        this.updateInstrumentPresetFilterButton();
        this.filterInstrumentList();
        try {
            localStorage.setItem(INSTRUMENT_PRESET_FILTER_STORAGE_KEY, this.instrumentPresetFilter);
        } catch (error) {
            this.log(`Could not save instrument preset filter: ${error.message}`, 'err');
        }
    }

    _makeItem({ type, midi, name, num }) {
        const d = document.createElement('div');
        d.className = 'inst';
        d.dataset.type = type;
        d.dataset.midi = midi;

        const instrumentName = document.createElement('span');
        instrumentName.className = 'instrument-name';

        const icon = document.createElement('span');
        icon.className = 'instrument-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML = type === 'drum' ? getDrumMidiIcon(midi) : getMidiIcon(midi, 0);

        const label = document.createElement('span');
        label.className = 'instrument-label';
        label.textContent = name;
        instrumentName.append(icon, label);

        const presetStatus = document.createElement('span');
        presetStatus.className = 'instrument-preset-status';

        const number = document.createElement('span');
        number.className = 'num';
        number.textContent = num;
        d.append(instrumentName, presetStatus, number);
        this.updatePresetOverrideMarker(type, midi, d);
        d.onclick = () => this.selectInstrument(type, midi);
        return d;
    }

    updatePresetOverrideMarker(type, midi, item) {
        const instrumentItem = item || this.$('instrumentList')?.querySelector(
            `.inst[data-type="${type}"][data-midi="${midi}"]`
        );
        const marker = instrumentItem?.querySelector('.instrument-preset-status');
        if (!marker) return;

        const isOverridden = this.getAvailableBankNumbers(type, midi).some(bankNumber =>
            Object.prototype.hasOwnProperty.call(
                this.generatorState.presets,
                this.getPresetKey(type, midi, bankNumber)
            )
        );
        const status = isOverridden ? 'Preset overridden or added in this project' : 'Original factory preset';
        marker.textContent = '';
        marker.setAttribute('role', 'img');
        marker.setAttribute('aria-label', status);
        marker.classList.toggle('is-overridden', isOverridden);
        marker.classList.toggle('is-original', !isOverridden);
        marker.title = status;
    }

    updatePresetOverrideMarkers() {
        this.$('instrumentList').querySelectorAll('.inst').forEach(item => {
            this.updatePresetOverrideMarker(item.dataset.type, item.dataset.midi, item);
        });
        this.refreshInstrumentListBankFilter();
        this.filterInstrumentList();
    }

    enhanceNumberInputs() {
        SharedControls.enhanceNumberInputs(document);
    }

    createNumberSpinner(input) {
        return SharedControls.createNumberSpinner(input);
    }

    bindUI() {
        this.$('btnAbout').onclick = () => this.showDialogCentered(this.$('aboutDialog'));
        this.$('btnCloseAbout').onclick = () => this.$('aboutDialog').close();
        this.$('btnDoneAbout').onclick = () => this.$('aboutDialog').close();
        this.$('btnPlayNote').onclick = () => this.playPreview();
        this.$('btnPlayScale').onclick = () => this.playScale();
        this.$('btnGraphicEqualizer').onclick = () => this.openGraphicEqualizer();
        this.$('btnShowZoneChart').onclick = () => this.openZoneChart();
        this.$('btnShowZoneKeyboard').onclick = () => this.openZoneKeyboardDialog();
        this.$('btnApplyZoneChart').onclick = () => this.applyZoneChartDraft();
        this.$('btnResetZoneChart').onclick = () => this.resetZoneChartDraft();
        this.$('btnTestZoneNotes').onclick = () => this.openZoneTestDialog();
        this.$('btnInsertZoneBefore').onclick = () => this.applyZoneChartContextAction('before');
        this.$('btnInsertZoneAfter').onclick = () => this.applyZoneChartContextAction('after');
        this.$('btnRemoveZone').onclick = () => this.applyZoneChartContextAction('remove');
        this.$('zoneChartDialog').addEventListener('close', () => {
            this.closeZoneChartContextMenu();
        });
        document.addEventListener('pointerdown', event => {
            const menu = this.$('zoneChartContextMenu');
            if (!menu.hidden && !menu.contains(event.target)) {
                this.closeZoneChartContextMenu();
            }
        });
        document.addEventListener('keydown', event => {
            const menu = this.$('zoneChartContextMenu');
            if (menu.hidden) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                this.closeZoneChartContextMenu(true);
                return;
            }
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            const items = [...menu.querySelectorAll('button:not(:disabled)')];
            if (!items.length) return;
            event.preventDefault();
            const direction = event.key === 'ArrowDown' ? 1 : -1;
            const current = items.indexOf(document.activeElement);
            const next = (current + direction + items.length) % items.length;
            items[next].focus();
        });
        this.$('btnCloseZoneChart').onclick = () => this.$('zoneChartDialog').close();
        this.$('btnCloseZoneChartX').onclick = () => this.$('zoneChartDialog').close();
        this.$('btnCloseZoneKeyboard').onclick = () => this.$('zoneKeyboardDialog').close();
        this.$('btnCloseZoneKeyboardX').onclick = () => this.$('zoneKeyboardDialog').close();
        this.$('zoneKeyboardDialog').addEventListener('close', () => {
            this.stopZoneKeyboardNotes();
            this.timidityPlayer?.panic();
        });
        this.$('zoneKeyboardDialog').addEventListener('click', event => {
            if (event.target === this.$('zoneKeyboardDialog')) {
                this.$('zoneKeyboardDialog').close();
            }
        });
        const zoneKeyboardScroll = this.$('zoneKeyboardScroll');
        zoneKeyboardScroll.addEventListener('wheel', event => {
            const delta = event.deltaY;
            const maxScroll = zoneKeyboardScroll.scrollWidth - zoneKeyboardScroll.clientWidth;
            const canScroll = delta < 0
                ? zoneKeyboardScroll.scrollLeft > 0
                : zoneKeyboardScroll.scrollLeft < maxScroll;
            if (delta === 0 || maxScroll <= 0 || !canScroll) return;
            event.preventDefault();
            zoneKeyboardScroll.scrollLeft = Math.max(
                0,
                Math.min(maxScroll, zoneKeyboardScroll.scrollLeft + delta)
            );
        }, {passive: false});
        window.addEventListener('blur', () => this.stopZoneKeyboardNotes());
        this.$('btnCloseZoneTest').onclick = () => this.$('zoneTestDialog').close();
        this.$('btnCloseZoneTestX').onclick = () => this.$('zoneTestDialog').close();
        this.$('zoneTestDialog').addEventListener('close', () => {
            this.stopZoneTestNotes();
            this.zoneTestSelection = null;
        });
        this.$('zoneTestDialog').addEventListener('click', event => {
            if (event.target === this.$('zoneTestDialog')) {
                this.$('zoneTestDialog').close();
            }
        });
        this.$('zoneChartDialog').addEventListener('click', event => {
            if (event.target === this.$('zoneChartDialog')) {
                this.$('zoneChartDialog').close();
            }
        });
        this.$('btnCloseGraphicEqualizer').onclick = () => this.$('graphicEqualizerDialog').close();
        this.$('btnCancelGraphicEqualizer').onclick = () => this.$('graphicEqualizerDialog').close();
        this.$('btnTestGraphicEqualizer').onclick = () => this.testGraphicEqualizer();
        this.$('btnFactoryGraphicEqualizer').onclick = () => this.requestFactoryGraphicEqualizerReset();
        this.$('btnResetGraphicEqualizer').onclick = () => this.requestResetGraphicEqualizer();
        this.$('btnCloseResetGraphicEqualizer').onclick = () => this.cancelResetGraphicEqualizer();
        this.$('btnCancelResetGraphicEqualizer').onclick = () => this.cancelResetGraphicEqualizer();
        this.$('btnConfirmResetGraphicEqualizer').onclick = () => this.confirmResetGraphicEqualizer();
        this.$('resetGraphicEqualizerDialog').addEventListener('click', event => {
            if (event.target === this.$('resetGraphicEqualizerDialog')) {
                this.cancelResetGraphicEqualizer();
            }
        });
        this.$('resetGraphicEqualizerDialog').addEventListener('cancel', event => {
            event.preventDefault();
            this.cancelResetGraphicEqualizer();
        });
        this.$('btnApplyGraphicEqualizer').onclick = () => this.applyPresetJson();
        this.$('btnGraphicEqualizerPlayback').onclick = () => {
            if (this.midiMode === 'sequencer') {
                if (this.sequencerPlaying) this.toggleSequencerPause();
                else this.startMidiSequencer();
            } else if (this.midiMode === 'file') {
                this.toggleMidiPlayback();
            }
        };
        this.$('btnGraphicEqualizerStop').onclick = () => {
            if (this.midiMode === 'sequencer') this.stopMidiSequencer();
            else if (this.midiMode === 'file') this.stopMidiPlayback();
        };
        this.$('graphicEqualizerSeek').addEventListener('input', event => {
            this.handleMidiSeekInput(event, this.$('midiSeek'));
        });
        this.$('graphicEqualizerSeek').addEventListener('change', () => this.commitMidiSeek());
        this.$('graphicEqualizerDialog').addEventListener('click', event => {
            if (event.target === this.$('graphicEqualizerDialog')) {
                this.$('graphicEqualizerDialog').close();
            }
        });
        this.$('btnWaveZoomIn').onclick = () => this.setWaveformVerticalZoom(this.waveformVerticalZoom * 2);
        this.$('btnWaveZoomOut').onclick = () => this.setWaveformVerticalZoom(this.waveformVerticalZoom / 2);
        this.$('btnWaveZoomReset').onclick = () => this.setWaveformVerticalZoom(1);
        this.$('btnDownload').onclick = () => this.downloadCurrent();
        this.$('btnZip').onclick = () => this.downloadAllZip();
        this.$('btnSfzZip').onclick = () => this.downloadSfzZip();
        this.$('btnSoundFont').onclick = () => this.downloadSoundFont('sf2');
        this.$('btnSoundFontSf3').onclick = () => this.downloadSoundFont('sf3');
        this.$('btnExportMelodicPresets').onclick = () => this.exportPresetSet('melodic');
        this.$('btnExportDrumPresets').onclick = () => this.exportPresetSet('drum');
        this.$('btnImportMelodicPresets').onclick = () => this.$('melodicPresetFile').click();
        this.$('btnImportDrumPresets').onclick = () => this.$('drumPresetFile').click();
        this.$('melodicPresetFile').addEventListener('change', event => this.importPresetSet('melodic', event));
        this.$('drumPresetFile').addEventListener('change', event => this.importPresetSet('drum', event));
        this.$('btnResetGeneratorState').onclick = () => this.requestResetGeneratorState();
        this.$('projectSelect').addEventListener('change', event => this.switchProject(event.target.value));
        this.$('btnNewProject').onclick = () => this.openNewProjectDialog();
        this.$('btnCancelNewProject').onclick = () => this.$('newProjectDialog').close();
        this.$('btnCloseNewProject').onclick = () => this.$('newProjectDialog').close();
        this.$('btnConfirmNewProject').onclick = () => this.createProjectFromDialog();
        this.$('btnEditProject').onclick = () => this.openEditProjectDialog();
        this.$('btnCancelEditProject').onclick = () => this.$('editProjectDialog').close();
        this.$('btnCloseEditProject').onclick = () => this.$('editProjectDialog').close();
        this.$('btnConfirmEditProject').onclick = () => this.saveProjectFromDialog();
        this.$('btnDeleteProject').onclick = () => this.requestDeleteCurrentProject();
        this.$('btnCancelDeleteProject').onclick = () => this.cancelDestructiveConfirmation();
        this.$('btnCloseDeleteProject').onclick = () => this.cancelDestructiveConfirmation();
        this.$('deleteProjectChallengeAnswer').addEventListener('input', () => this.validateDeleteChallenge());
        this.$('btnConfirmDeleteProject').onclick = () => {
            if (this.pendingResetChallenge) this.confirmResetGeneratorState();
            else this.confirmDeleteProject();
        };
        this.$('instrumentSearch').addEventListener('input', () => {
            this.persistInstrumentSearch();
            this.filterInstrumentList();
        });
        this.$('instrumentListBankFilter').addEventListener('change', event => {
            this.instrumentListBankFilter = event.target.value;
            this.filterInstrumentList();
        });
        this.$('btnClearInstrumentSearch').onclick = () => {
            const searchInput = this.$('instrumentSearch');
            searchInput.value = '';
            this.persistInstrumentSearch();
            this.filterInstrumentList();
            searchInput.focus();
        };
        this.$('btnInstrumentPresetFilter').onclick = () => this.cycleInstrumentPresetFilter();
        this.$('btnApplyPreset').onclick = () => {
            this.cancelAutoApplyPreset();
            this.applyPresetJson();
        };
        this.$('btnAutoApplyPreset').onclick = () => this.toggleAutoApplyPreset();
        this.$('btnResetPreset').onclick = () => this.requestResetPreset();
        this.$('instrumentBankSelect').addEventListener('change', event => {
            if (this.currentType == null || this.currentMidi == null) return;
            this.selectInstrument(this.currentType, this.currentMidi, Number(event.target.value));
        });
        this.$('btnOpenInstrumentBankDialog').onclick = () => {
            this.refreshBankManagementControls();
            this.showDialogCentered(this.$('instrumentBankDialog'));
        };
        this.$('btnCloseInstrumentBankDialog').onclick = () => this.$('instrumentBankDialog').close();
        this.$('btnDoneInstrumentBankDialog').onclick = () => this.$('instrumentBankDialog').close();
        this.$('instrumentBankDialog').addEventListener('click', event => {
            if (event.target === this.$('instrumentBankDialog')) {
                this.$('instrumentBankDialog').close();
            }
        });
        this.$('btnCreateInstrumentBank').onclick = () => this.openCreateInstrumentBankDialog();
        this.$('btnCloseCreateInstrumentBank').onclick = () => this.$('createInstrumentBankDialog').close();
        this.$('btnCancelCreateInstrumentBank').onclick = () => this.$('createInstrumentBankDialog').close();
        this.$('createInstrumentBankDialog').addEventListener('click', event => {
            if (event.target === this.$('createInstrumentBankDialog')) {
                this.$('createInstrumentBankDialog').close();
            }
        });
        this.$('btnConfirmCreateInstrumentBank').onclick = () => this.confirmCreateInstrumentBank();
        this.$('createInstrumentBankName').addEventListener('keydown', event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                this.confirmCreateInstrumentBank();
            }
        });
        this.$('btnAddInstrumentToBank').onclick = () => this.addCurrentInstrumentToBank();
        this.$('btnRemoveInstrumentFromBank').onclick = () => this.removeCurrentInstrumentFromBank();
        this.$('manageInstrumentBankSelect').addEventListener('change', event => {
            this.managedBankNumber = Number(event.target.value);
            this.refreshBankManagementControls();
        });
        this.$('btnRenameInstrumentBank').onclick = () => this.renameManagedBank();
        this.$('btnDeleteEmptyInstrumentBank').onclick = () => this.deleteManagedEmptyBank();
        this.$('btnCancelResetPreset').onclick = () => this.cancelResetPreset();
        this.$('btnCloseResetPreset').onclick = () => this.cancelResetPreset();
        this.$('btnConfirmResetPreset').onclick = () => this.confirmResetPreset();
        this.$('resetPresetDialog').addEventListener('cancel', event => {
            event.preventDefault();
            this.cancelResetPreset();
        });
        this.$('btnCancelRemovePresetArrayItem').onclick = () => this.cancelRemovePresetArrayItem();
        this.$('btnCloseRemovePresetArrayItem').onclick = () => this.cancelRemovePresetArrayItem();
        this.$('btnConfirmRemovePresetArrayItem').onclick = () => this.confirmRemovePresetArrayItem();
        this.$('removePresetArrayItemDialog').addEventListener('cancel', event => {
            event.preventDefault();
            this.cancelRemovePresetArrayItem();
        });
        this.$('presetJson').addEventListener('input', () => this.handlePresetJsonInput());
        this.$('btnCopyPresetJson').onclick = () => this.copyPresetJson();
        this.$('btnPastePresetJson').onclick = () => this.pastePresetJson();
        this.$('btnExportPresetJson').onclick = () => this.exportPresetJson();
        this.$('btnImportPresetJson').onclick = () => this.$('presetJsonFile').click();
        this.$('presetJsonFile').addEventListener('change', event => this.importPresetJson(event));
        this.$('btnChooseMidi').onclick = () => this.$('midiFile').click();
        this.$('btnClearMidi').onclick = () => this.clearMidiFile();
        this.$('midiFile').addEventListener('change', event => this.startMidiFileLoad(event));
        this.$('btnMidiPlay').onclick = () => this.toggleMidiPlayback();
        this.$('btnMidiStop').onclick = () => this.stopMidiPlayback();
        this.$('btnMidiMixer').onclick = () => this.openMidiMixer();
        this.$('btnTogglePatchCache').onclick = () => this.togglePatchCache();
        this.$('btnClearPatchCache').onclick = () => this.clearAllPatchCache();
        this.$('btnMidiMixerPlay').onclick = () => this.toggleMidiPlayback();
        this.$('btnMidiMixerStop').onclick = () => this.stopMidiPlayback();
        this.$('btnCloseMidiMixer').onclick = () => this.$('midiMixerDialog').close();
        this.$('btnResetMidiMixer').onclick = () => this.resetMidiMixerControllers();
        this.$('btnDoneMidiMixer').onclick = () => this.$('midiMixerDialog').close();
        this.$('midiMixerDialog').addEventListener('click', event => {
            if (event.target === this.$('midiMixerDialog')) this.$('midiMixerDialog').close();
        });
        this.$('midiMixerChannelList').addEventListener('input', event => {
            this.handleMidiMixerControllerInput(event);
        });
        this.$('midiMixerChannelList').addEventListener('click', event => {
            const button = event.target.closest('button[data-channel][data-control]');
            if (!button) return;
            this.toggleMidiChannelControl(Number(button.dataset.channel), button.dataset.control);
        });
        this.$('midiMixerSeek').addEventListener('input', event => {
            this.handleMidiSeekInput(event, this.$('midiSeek'));
        });
        this.$('midiMixerSeek').addEventListener('change', () => this.commitMidiSeek());
        this.$('btnMidiRender').onclick = () => this.openMidiRenderDialog();
        this.$('btnCloseMidiRender').onclick = () => this.$('midiRenderDialog').close();
        this.$('btnCancelMidiRender').onclick = () => this.$('midiRenderDialog').close();
        this.$('btnConfirmMidiRender').onclick = () => this.confirmMidiRender();
        this.$('btnSelectAllMidiRenderItems').onclick = () => this.setMidiRenderSelectionChecked(true);
        this.$('btnClearMidiRenderItems').onclick = () => this.setMidiRenderSelectionChecked(false);
        this.$('midiRenderSelectionList').addEventListener('change', () => {
            this.$('midiRenderSelectionError').hidden = true;
        });
        this.$('btnMidiClipping').onclick = () => this.openMidiClippingDialog();
        this.$('btnCloseMidiClipping').onclick = () => this.$('midiClippingDialog').close();
        this.$('btnDoneMidiClipping').onclick = () => this.$('midiClippingDialog').close();
        this.$('btnMidiClippingPlay').onclick = () => this.toggleMidiPlayback();
        this.$('btnMidiClippingStop').onclick = () => this.stopMidiPlayback();
        this.$('btnUpdateMidiClipping').onclick = () => this.updateMidiClippingAnalysis();
        this.$('midiClippingSeek').addEventListener('input', event => {
            this.handleMidiSeekInput(event, this.$('midiSeek'));
        });
        this.$('midiClippingSeek').addEventListener('change', () => this.commitMidiSeek());
        const clippingDialog = this.$('midiClippingDialog');
        const clippingViewport = this.$('midiClippingBarsViewport');
        clippingViewport.addEventListener('wheel', event => {
            if (!clippingDialog.open || event.ctrlKey
                || clippingViewport.scrollWidth <= clippingViewport.clientWidth) return;
            const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
            if (!delta) return;
            event.preventDefault();
            const multiplier = event.deltaMode === 1
                ? 16
                : event.deltaMode === 2 ? clippingViewport.clientHeight : 1;
            clippingViewport.scrollLeft += delta * multiplier;
        }, {passive: false});
        clippingDialog.addEventListener('keydown', event => {
            if (!clippingDialog.open || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                || event.target.matches('input[type="range"]')
                || !['ArrowLeft', 'ArrowRight'].includes(event.key)
                || clippingViewport.scrollWidth <= clippingViewport.clientWidth) return;
            event.preventDefault();
            event.stopPropagation();
            const step = Math.max(80, Math.round(clippingViewport.clientWidth * 0.2));
            clippingViewport.scrollBy({
                left: event.key === 'ArrowRight' ? step : -step,
                behavior: 'smooth',
            });
        });
        this.$('midiClippingDialog').addEventListener('click', event => {
            if (event.target === this.$('midiClippingDialog')) this.$('midiClippingDialog').close();
        });
        this.$('midiRenderDialog').addEventListener('click', event => {
            if (event.target === this.$('midiRenderDialog')) this.$('midiRenderDialog').close();
        });
        this.$('midiVolume').addEventListener('input', () => this.handleMidiVolumeInput());
        this.$('midiChannelList').addEventListener('click', event => {
            const button = event.target.closest('button[data-channel][data-control]');
            if (!button) return;
            this.toggleMidiChannelControl(Number(button.dataset.channel), button.dataset.control);
        });
        this.$('btnMidiFileMode').onclick = () => this.setMidiMode('file');
        this.$('btnMidiSequencerMode').onclick = () => this.setMidiMode('sequencer');
        this.$('btnMidiControllerMode').onclick = () => this.setMidiMode('controller');
        this.$('btnMidiControllerConnect').onclick = () => this.toggleMidiControllerConnection();
        this.$('midiControllerInput').addEventListener('change', () => {
            if (this.midiControllerInput) {
                this.connectMidiControllerInput().catch(error => {
                    this.$('midiStatus').textContent = `MIDI controller connection failed: ${error.message}`;
                    this.log(`MIDI controller connection failed: ${error.message}`, 'err');
                });
            }
        });
        this.$('btnSequencerPlay').onclick = () => {
            if (this.sequencerPlaying) this.toggleSequencerPause();
            else this.startMidiSequencer();
        };
        this.$('btnSequencerStop').onclick = () => this.stopMidiSequencer();
        this.$('sequencerTempo').addEventListener('input', () => {
            this.validateSequencerTempo();
            this.updateGraphicEqualizerTransportControls();
        });
        this.$('sequencerVelocity').addEventListener('input', () => {
            this.$('sequencerVelocityValue').value = this.$('sequencerVelocity').value;
            if (this.sequencerPlaying) this.scheduleSequencerPatternUpdate();
        });
        this.$('midiSeek').addEventListener('input', event => {
            this.handleMidiSeekInput(event, this.$('midiMixerSeek'));
        });
        this.$('midiSeek').addEventListener('change', () => this.commitMidiSeek());

        ['sr', 'root', 'dur', 'wave'].forEach(id => {
            this.$(id).addEventListener('input', event => this.handleGeneratorInput(event));
        });

        this.$('btnPresetFormMode').onclick = () => this.setPresetEditorMode('form');
        this.$('btnPresetJsonMode').onclick = () => this.setPresetEditorMode('json');
        this.updatePatchCacheToggle();
    }

    restoreWaveformVerticalZoom() {
        try {
            const stored = localStorage.getItem(WAVEFORM_VERTICAL_ZOOM_STORAGE_KEY);
            const zoom = Number(stored);
            if (Number.isInteger(zoom) && zoom >= 1 && zoom <= 64 && (zoom & (zoom - 1)) === 0) {
                this.waveformVerticalZoom = zoom;
            }
        } catch (error) {
            this.log(`Could not restore waveform zoom: ${error.message}`, 'err');
        }
        this.updateWaveformZoomControls();
    }

    setWaveformVerticalZoom(zoom) {
        this.waveformVerticalZoom = Math.max(1, Math.min(64, zoom));
        try {
            localStorage.setItem(WAVEFORM_VERTICAL_ZOOM_STORAGE_KEY, String(this.waveformVerticalZoom));
        } catch (error) {
            this.log(`Could not save waveform zoom: ${error.message}`, 'err');
        }
        this.updateWaveformZoomControls();
        this.drawPreview();
    }

    updateWaveformZoomControls() {
        const zoomIn = this.$('btnWaveZoomIn');
        const zoomOut = this.$('btnWaveZoomOut');
        const zoomLevel = this.$('waveformZoomLevel');
        if (!zoomIn || !zoomOut || !zoomLevel) return;
        zoomIn.disabled = this.waveformVerticalZoom >= 64;
        zoomOut.disabled = this.waveformVerticalZoom <= 1;
        zoomLevel.textContent = `${this.waveformVerticalZoom}×`;
    }

    loadGeneratorState() {
            const emptyState = {
                selected: null,
                instruments: {},
                presets: {},
                removedBankInstruments: {},
                bankMetadata: {},
            };
            try {
                const stored = localStorage.getItem('gus-patch-generator-state-v1');
                if (!stored) return emptyState;
                const parsed = JSON.parse(stored);
                return {
                    selected: parsed.selected || null,
                    instruments: parsed.instruments && typeof parsed.instruments === 'object'
                        ? parsed.instruments
                        : {},
                    presets: parsed.presets && typeof parsed.presets === 'object'
                        && !Array.isArray(parsed.presets)
                        ? parsed.presets
                        : {},
                    removedBankInstruments: parsed.removedBankInstruments
                        && typeof parsed.removedBankInstruments === 'object'
                        && !Array.isArray(parsed.removedBankInstruments)
                        ? parsed.removedBankInstruments
                        : {},
                    bankMetadata: parsed.bankMetadata && typeof parsed.bankMetadata === 'object'
                        && !Array.isArray(parsed.bankMetadata)
                        ? parsed.bankMetadata
                        : {},
                };
            } catch (error) {
                return emptyState;
            }
        }

            async initializeProjects() {
                if (!window.indexedDB) throw new Error('IndexedDB is not available in this browser.');
                let createdProjectsStore = false;
                this.projectDb = await new Promise((resolve, reject) => {
                    const request = indexedDB.open('gus-patch-generator-projects', 1);
                    request.onupgradeneeded = () => {
                        if (!request.result.objectStoreNames.contains('projects')) {
                            request.result.createObjectStore('projects', {keyPath: 'id'});
                            createdProjectsStore = true;
                        }
                    };
                    request.onsuccess = () => resolve(request.result);
                    request.onerror = () => reject(request.error);
                });

                this.projects = await this.readProjects();
                if (this.projects.length === 0 && createdProjectsStore) {
                    const project = {
                        id: this.createProjectId(),
                        name: 'Project 1',
                        description: '',
                        yearCreated: null,
                        creatorName: '',
                        presetSetId: this.defaultPresetId,
                        active: true,
                        state: this.loadGeneratorState(),
                    };
                    this.projects = [project];
                    await this.writeProjects(this.projects);
                }

                this.projects = this.projects.map(project => ({
                    ...project,
                    name: project.name || 'Untitled project',
                    description: typeof project.description === 'string' ? project.description : '',
                    yearCreated: Number.isInteger(project.yearCreated) ? project.yearCreated : null,
                    creatorName: typeof project.creatorName === 'string' ? project.creatorName : '',
                    presetSetId: this.normalizePresetSetId(project.presetSetId),
                    state: this.normalizeProjectState(project.state),
                }));
                if (this.projects.length === 0) {
                    this.currentProjectId = null;
                    this.setActivePresetSet(this.defaultPresetId);
                    this.generatorState = this.normalizeProjectState(null);
                    this.renderProjectControls();
                    return;
                }
                const activeProject = this.projects.find(project => project.active) || this.projects[0];
                this.projects.forEach(project => { project.active = project.id === activeProject.id; });
                this.currentProjectId = activeProject.id;
                this.setActivePresetSet(activeProject.presetSetId);
                this.generatorState = this.normalizeProjectState(activeProject.state);
                await this.writeProjects(this.projects);
                this.renderProjectControls();
            }

            createProjectId() {
                return `project-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
            }

            normalizeProjectState(value) {
                const state = value && typeof value === 'object' ? value : {};
                return {
                    selected: state.selected && typeof state.selected === 'object'
                        ? {
                            ...state.selected,
                            bank: Number.isInteger(state.selected.bank) && state.selected.bank >= 0
                                ? state.selected.bank
                                : 0,
                        }
                        : null,
                    instruments: state.instruments && typeof state.instruments === 'object'
                        && !Array.isArray(state.instruments) ? state.instruments : {},
                    presets: state.presets && typeof state.presets === 'object'
                        && !Array.isArray(state.presets) ? state.presets : {},
                    removedBankInstruments: state.removedBankInstruments
                        && typeof state.removedBankInstruments === 'object'
                        && !Array.isArray(state.removedBankInstruments)
                        ? state.removedBankInstruments
                        : {},
                    bankMetadata: state.bankMetadata && typeof state.bankMetadata === 'object'
                        && !Array.isArray(state.bankMetadata)
                        ? state.bankMetadata
                        : {},
                };
            }

            readProjects() {
                return new Promise((resolve, reject) => {
                    const transaction = this.projectDb.transaction('projects', 'readonly');
                    const request = transaction.objectStore('projects').getAll();
                    request.onsuccess = () => resolve(request.result || []);
                    request.onerror = () => reject(request.error);
                });
            }

            writeProjects(projects, deletedId = null) {
                return new Promise((resolve, reject) => {
                    const transaction = this.projectDb.transaction('projects', 'readwrite');
                    const store = transaction.objectStore('projects');
                    if (deletedId) store.delete(deletedId);
                    projects.forEach(project => store.put(project));
                    transaction.oncomplete = () => resolve();
                    transaction.onerror = () => reject(transaction.error || new Error('Could not save projects.'));
                    transaction.onabort = () => reject(transaction.error || new Error('Project update was aborted.'));
                });
            }

            renderProjectControls() {
                const select = this.$('projectSelect');
                const options = this.projects.map(project => {
                    const option = document.createElement('option');
                    option.value = project.id;
                    const presetSet = this.findPresetSet(project.presetSetId);
                    option.textContent = presetSet
                        ? `${project.name} - ${presetSet.name}`
                        : project.name;
                    option.selected = project.id === this.currentProjectId;
                    return option;
                });
                if (!options.length) {
                    const option = document.createElement('option');
                    option.value = '';
                    option.textContent = 'No project selected';
                    option.selected = true;
                    options.push(option);
                }
                select.replaceChildren(...options);
                select.disabled = this.projects.length === 0;
                this.$('btnDeleteProject').disabled = !this.currentProjectId;
                this.$('btnEditProject').disabled = !this.currentProjectId;
                this.$('btnResetGeneratorState').disabled = !this.currentProjectId;
            }

            openEditProjectDialog() {
                const project = this.projects.find(entry => entry.id === this.currentProjectId);
                if (!project) return;
                this.$('editProjectName').value = project.name;
                this.$('editProjectDescription').value = project.description || '';
                this.$('editProjectYear').value = project.yearCreated == null ? '' : String(project.yearCreated);
                this.$('editProjectCreator').value = project.creatorName || '';
                this.populatePresetSetSelect('editProjectPresetSet', project.presetSetId);
                this.$('editProjectError').textContent = '';
                this.showDialogCentered(this.$('editProjectDialog'));
                this.$('editProjectName').focus();
            }

            async saveProjectFromDialog() {
                const project = this.projects.find(entry => entry.id === this.currentProjectId);
                if (!project) return;

                const name = this.$('editProjectName').value.trim();
                const description = this.$('editProjectDescription').value.trim();
                const yearValue = this.$('editProjectYear').value.trim();
                const creatorName = this.$('editProjectCreator').value.trim();
                const presetSetId = this.$('editProjectPresetSet').value;
                const error = this.$('editProjectError');
                if (!name) {
                    error.textContent = 'Enter a project name.';
                    this.$('editProjectName').focus();
                    return;
                }
                const yearCreated = yearValue === '' ? null : Number(yearValue);
                if (yearCreated !== null && (!Number.isInteger(yearCreated) || yearCreated < 1 || yearCreated > 9999)) {
                    error.textContent = 'Enter a year between 1 and 9999.';
                    this.$('editProjectYear').focus();
                    return;
                }
                if (!this.findPresetSet(presetSetId)) {
                    error.textContent = 'Select a valid factory preset reference.';
                    this.$('editProjectPresetSet').focus();
                    return;
                }

                const button = this.$('btnConfirmEditProject');
                button.disabled = true;
                error.textContent = '';
                try {
                    const presetSetChanged = presetSetId !== project.presetSetId;
                    if (presetSetChanged) {
                        this.saveCurrentGeneratorState(false);
                        await this.persistGeneratorState();
                    }
                    const updatedProject = {
                        ...project,
                        name,
                        description,
                        yearCreated,
                        creatorName,
                        presetSetId,
                    };
                    await this.writeProjects([updatedProject]);
                    this.projects = this.projects.map(entry =>
                        entry.id === updatedProject.id ? updatedProject : entry
                    );
                    if (presetSetChanged) {
                        this.setActivePresetSet(presetSetId);
                        const selected = this.generatorState.selected;
                        const type = this.currentType || (selected && selected.type === 'drum' ? 'drum' : 'melodic');
                        let midi = this.currentMidi == null ? Number(selected && selected.midi) : Number(this.currentMidi);
                        if (type === 'drum' && !this.lib.findDrum(midi)) {
                            midi = this.lib.drums[0].note;
                        } else if (type === 'melodic' && !this.lib.melodic[midi]) {
                            midi = 0;
                        }
                        this.currentType = null;
                        this.currentMidi = null;
                        this.selectInstrument(type, midi, selected && selected.bank);
                        this.updatePresetOverrideMarkers();
                        await this.reloadAllLoadedMidiPatches();
                    }
                    this.renderProjectControls();
                    this.$('editProjectDialog').close();
                    this.log(`Project details saved: ${name}.`, 'ok');
                } catch (saveError) {
                    error.textContent = `Could not save project: ${saveError.message}`;
                } finally {
                    button.disabled = false;
                }
            }

            openNewProjectDialog() {
                const currentProject = this.projects.find(project => project.id === this.currentProjectId);
                this.populatePresetSetSelect('newProjectPresetSet',
                    currentProject ? currentProject.presetSetId : this.defaultPresetId);
                this.$('newProjectName').value = '';
                this.$('newProjectError').textContent = '';
                this.showDialogCentered(this.$('newProjectDialog'));
                this.$('newProjectName').focus();
            }

            async createProjectFromDialog() {
                const name = this.$('newProjectName').value.trim();
                const presetSetId = this.$('newProjectPresetSet').value;
                if (!name) {
                    this.$('newProjectError').textContent = 'Enter a project name.';
                    this.$('newProjectName').focus();
                    return;
                }
                if (!this.findPresetSet(presetSetId)) {
                    this.$('newProjectError').textContent = 'Select a valid factory preset reference.';
                    this.$('newProjectPresetSet').focus();
                    return;
                }
                const button = this.$('btnConfirmNewProject');
                button.disabled = true;
                try {
                    this.saveCurrentGeneratorState(false);
                    await this.persistGeneratorState();
                    const project = {
                        id: this.createProjectId(),
                        name,
                        description: '',
                        yearCreated: null,
                        creatorName: '',
                        presetSetId,
                        active: true,
                        state: {
                            selected: null,
                            instruments: {},
                            presets: {},
                            removedBankInstruments: {},
                            bankMetadata: {},
                        },
                    };
                    this.projects.forEach(entry => { entry.active = false; });
                    this.projects.push(project);
                    await this.writeProjects(this.projects);
                    this.currentProjectId = project.id;
                    this.generatorState = project.state;
                    this.setActivePresetSet(presetSetId);
                    this.currentType = null;
                    this.currentMidi = null;
                    this.renderProjectControls();
                    this.$('newProjectDialog').close();
                    this.selectInstrument('melodic', 0);
                    this.updatePresetOverrideMarkers();
                    this.log(`Project created: ${name}.`, 'ok');
                } catch (error) {
                    this.$('newProjectError').textContent = error.message;
                } finally {
                    button.disabled = false;
                }
            }

            async switchProject(projectId) {
                if (projectId === this.currentProjectId) return;
                const nextProject = this.projects.find(project => project.id === projectId);
                if (!nextProject) return;
                try {
                    this.saveCurrentGeneratorState(false);
                    await this.persistGeneratorState();
                    this.projects.forEach(project => { project.active = project.id === projectId; });
                    await this.writeProjects(this.projects);
                    this.currentProjectId = projectId;
                    this.generatorState = this.normalizeProjectState(nextProject.state);
                    this.setActivePresetSet(nextProject.presetSetId);
                    this.updatePresetOverrideMarkers();
                    this.currentType = null;
                    this.currentMidi = null;
                    const selected = this.generatorState.selected;
                    const type = selected && selected.type === 'drum' ? 'drum' : 'melodic';
                    let midi = Number(selected && selected.midi);
                    if (type === 'drum' && !this.lib.findDrum(midi)) {
                        midi = this.lib.drums[0].note;
                    } else if (type === 'melodic' && !this.lib.melodic[midi]) {
                        midi = 0;
                    }
                    this.selectInstrument(type, midi, selected && selected.bank);
                    this.renderProjectControls();
                    await this.reloadAllLoadedMidiPatches();
                    this.log(`Project opened: ${nextProject.name}.`, 'ok');
                } catch (error) {
                    this.log(`Could not switch project: ${error.message}`, 'err');
                    this.renderProjectControls();
                }
            }

            requestDeleteCurrentProject() {
                const project = this.projects.find(entry => entry.id === this.currentProjectId);
                if (!project) return;
                this.pendingResetChallenge = null;
                const first = Math.floor(Math.random() * 10) + 1;
                const second = Math.floor(Math.random() * 10) + 1;
                this.pendingProjectDeletion = {id: project.id, result: first + second};
                this.$('deleteProjectTitle').textContent = 'Delete Project';
                this.$('deleteProjectMessage').textContent = `Delete "${project.name}" and all its saved presets? This cannot be undone.`;
                this.$('deleteProjectChallengePrompt').textContent = `Solve to continue: ${first} + ${second} = ?`;
                this.$('deleteProjectChallengeAnswer').value = '';
                this.$('deleteProjectError').textContent = '';
                this.$('btnConfirmDeleteProject').textContent = 'Delete permanently';
                this.$('btnConfirmDeleteProject').disabled = true;
                this.showDialogCentered(this.$('deleteProjectDialog'));
                this.$('deleteProjectChallengeAnswer').focus();
            }

            requestResetGeneratorState() {
                if (!this.currentProjectId) return;
                const first = Math.floor(Math.random() * 40) + 10;
                const second = Math.floor(Math.random() * 40) + 10;
                this.pendingProjectDeletion = null;
                this.pendingResetChallenge = {result: first + second};
                this.$('deleteProjectTitle').textContent = 'Reset Saved State';
                this.$('deleteProjectMessage').textContent = 'Reset all saved generator settings and custom presets in the active project? This cannot be undone.';
                this.$('deleteProjectChallengePrompt').textContent = `Solve to continue: ${first} + ${second} = ?`;
                this.$('deleteProjectChallengeAnswer').value = '';
                this.$('deleteProjectError').textContent = '';
                this.$('btnConfirmDeleteProject').textContent = 'Reset Saved State';
                this.$('btnConfirmDeleteProject').disabled = true;
                this.showDialogCentered(this.$('deleteProjectDialog'));
                this.$('deleteProjectChallengeAnswer').focus();
            }

            cancelDestructiveConfirmation() {
                this.pendingProjectDeletion = null;
                this.pendingResetChallenge = null;
                this.$('deleteProjectDialog').close();
            }

            validateDeleteChallenge() {
                const answer = Number(this.$('deleteProjectChallengeAnswer').value);
                const challenge = this.pendingResetChallenge || this.pendingProjectDeletion;
                const valid = challenge
                    && this.$('deleteProjectChallengeAnswer').value !== ''
                    && answer === challenge.result;
                this.$('btnConfirmDeleteProject').disabled = !valid;
                this.$('deleteProjectError').textContent = valid || !this.$('deleteProjectChallengeAnswer').value
                    ? '' : 'That answer is not correct.';
            }


            confirmResetGeneratorState() {
                if (this.$('btnConfirmDeleteProject').disabled || !this.pendingResetChallenge) return;
                this.pendingResetChallenge = null;
                this.$('deleteProjectDialog').close();
                this.resetGeneratorState();
            }
            async confirmDeleteProject() {
                if (this.$('btnConfirmDeleteProject').disabled || !this.pendingProjectDeletion) return;
                const deletedId = this.pendingProjectDeletion.id;
                const wasActive = deletedId === this.currentProjectId;
                try {
                    const remaining = this.projects.filter(project => project.id !== deletedId);
                    if (wasActive && remaining.length) remaining[0].active = true;
                    await this.writeProjects(remaining, deletedId);
                    this.projects = remaining;
                    this.pendingProjectDeletion = null;
                    this.$('deleteProjectDialog').close();
                    if (wasActive) {
                        this.audio.stop();
                        if (remaining.length) {
                            this.currentProjectId = remaining[0].id;
                            this.generatorState = this.normalizeProjectState(remaining[0].state);
                            this.setActivePresetSet(remaining[0].presetSetId);
                            this.updatePresetOverrideMarkers();
                            this.currentType = null;
                            this.currentMidi = null;
                            const selected = this.generatorState.selected;
                            const type = selected && selected.type === 'drum' ? 'drum' : 'melodic';
                            const midi = type === 'drum' && this.lib.findDrum(Number(selected && selected.midi))
                                ? Number(selected.midi) : 0;
                            this.selectInstrument(type, midi, selected && selected.bank);
                        } else {
                            this.currentProjectId = null;
                            this.generatorState = this.normalizeProjectState(null);
                            this.setActivePresetSet(this.defaultPresetId);
                            this.currentType = null;
                            this.currentMidi = null;
                            this.selectInstrument('melodic', 0);
                            this.updatePresetOverrideMarkers();
                        }
                        await this.reloadAllLoadedMidiPatches();
                    }
                    this.renderProjectControls();
                    this.log('Project deleted.', 'ok');
                } catch (error) {
                    this.$('deleteProjectError').textContent = `Could not delete project: ${error.message}`;
                }
            }

        persistGeneratorState() {
            try {
            const project = this.projects.find(entry => entry.id === this.currentProjectId);
            if (!project) return Promise.resolve();
            project.state = this.generatorState;
            return this.writeProjects([project]).catch(error => {
                this.log(`Could not save generator settings: ${error.message}`, 'err');
                return false;
            });
            } catch (error) {
            this.log(`Could not save generator settings: ${error.message}`, 'err');
            return Promise.resolve(false);
            }
        }

        getDefaultGeneratorState(type, midi, presetOverride, bankNumber = 0) {
            const preset = presetOverride === undefined
                ? this.getInstrumentPreset(type, midi, bankNumber)
                : presetOverride;
            const root = type === 'drum'
                ? this.lib.drumToFreq(midi)
                : (preset && preset.frequency) || 441;
            const presetDuration = Number(preset && preset.duration);
            const duration = Number.isFinite(presetDuration) && presetDuration > 0
                ? Math.min(3, Math.max(0.05, presetDuration))
                : 0.25;
            return {sampleRate: 22050, root, duration, wave: 'preset'};
        }

        normalizeGeneratorState(type, midi, value, presetOverride, bankNumber = 0) {
            const defaults = this.getDefaultGeneratorState(type, midi, presetOverride, bankNumber);
            const sampleRate = Number(value && value.sampleRate);
            const root = Number(value && value.root);
            const duration = Number(value && value.duration);
            const wave = value && value.wave;
            const hasStoredDuration = value && value.duration != null && Number.isFinite(duration);
            const durationCustomized = value && value.durationCustomized === true
                || (value && value.durationCustomized == null
                    && hasStoredDuration && Math.abs(duration - 0.25) > 1e-9);
            return {
                sampleRate: [11025, 22050, 44100].includes(sampleRate) ? sampleRate : defaults.sampleRate,
                root: Number.isFinite(root) ? Math.min(4000, Math.max(20, root)) : defaults.root,
                duration: durationCustomized && Number.isFinite(duration)
                    ? Math.min(3, Math.max(0.05, duration))
                    : defaults.duration,
                durationCustomized: Boolean(durationCustomized),
                wave: ['preset', ...ProjectPatchGenerator.WAVEFORM_TYPES.map(({value}) => value)]
                    .includes(wave) ? wave : 'preset',
            };
        }

        getInstrumentGeneratorState(type, midi, requestedBankNumber = null) {
            const key = `${type}:${midi}`;
            const bankNumber = requestedBankNumber == null
                ? (type === this.currentType && Number(midi) === Number(this.currentMidi)
                    ? this.currentBank
                    : 0)
                : requestedBankNumber;
            const normalized = this.normalizeGeneratorState(
                type,
                midi,
                this.generatorState.instruments[key],
                undefined,
                bankNumber
            );
            this.generatorState.instruments[key] = normalized;
            return normalized;
        }

        getDrumRenderSampleRate(preset, minimumSampleRate) {
            const presetSampleRate = preset && preset.sampleRate;
            if (presetSampleRate != null
                && (!Number.isInteger(presetSampleRate) || presetSampleRate <= 0)) {
                throw new Error('Invalid sample rate for drum preset.');
            }
            return Math.max(minimumSampleRate, presetSampleRate || minimumSampleRate);
        }

        refreshGeneratorDuration(type, midi) {
            const state = this.getInstrumentGeneratorState(type, midi);
            if (type === this.currentType && Number(midi) === Number(this.currentMidi)) {
                this.$('dur').value = String(state.duration);
            }
        }

        getInstrumentPreset(type, midi, bankNumber = null) {
            if (bankNumber == null) {
                bankNumber = type === this.currentType && Number(midi) === Number(this.currentMidi)
                    ? this.currentBank
                    : 0;
            }
            const bankKey = this.getPresetKey(type, midi, bankNumber);
            if (this.isBankInstrumentRemoved(type, midi, bankNumber)) {
                throw new Error(`Unknown ${type} instrument ${midi} in bank ${bankNumber}.`);
            }
            const override = this.generatorState.presets[bankKey];
            if (override) return override;
            let instrument = this.getFactoryInstrument(type, midi, bankNumber);
            if (!instrument && type === 'melodic' && bankNumber !== 0
                && !this.isBankInstrumentRemoved(type, midi, 0)) {
                instrument = this.getFactoryInstrument(type, midi, 0);
            }
            if (!instrument) throw new Error(`Unknown ${type} instrument ${midi} in bank ${bankNumber}.`);
            return instrument.preset;
        }

        getCurrentPresetKey() {
            if (this.currentType == null || this.currentMidi == null) {
                throw new Error('Select an instrument before editing its preset.');
            }
            return this.getPresetKey(this.currentType, this.currentMidi, this.currentBank);
        }

        refreshInstrumentBankControls() {
            const bankFilterChanged = this.refreshInstrumentListBankFilter();
            if (bankFilterChanged) this.filterInstrumentList();
            const controls = this.$('instrumentBankControls');
            if (!controls) return;
            if (!this.currentProjectId || this.currentType == null || this.currentMidi == null) {
                controls.hidden = true;
                return;
            }

            const availableBanks = this.getAvailableBankNumbers(this.currentType, this.currentMidi);
            if (!availableBanks.length) {
                controls.hidden = true;
                throw new Error(`No preset bank is available for ${this.currentType} ${this.currentMidi}.`);
            }
            if (!availableBanks.includes(this.currentBank)) {
                this.currentBank = availableBanks.includes(0) ? 0 : availableBanks[0];
            }

            const bankSelect = this.$('instrumentBankSelect');
            bankSelect.replaceChildren(...availableBanks.map(bankNumber => {
                const option = document.createElement('option');
                option.value = String(bankNumber);
                option.textContent = `Bank ${bankNumber} — ${this.getProjectBankName(this.currentType, bankNumber)}`;
                return option;
            }));
            bankSelect.value = String(this.currentBank);

            const availableSet = new Set(availableBanks);
            const addTarget = this.$('addInstrumentBankTarget');
            const existingTargets = this.getProjectBankNumbers()
                .filter(bankNumber => bankNumber > 0 && !availableSet.has(bankNumber));
            const options = existingTargets.map(bankNumber => {
                const option = document.createElement('option');
                option.value = String(bankNumber);
                option.textContent = `Bank ${bankNumber} — ${this.getProjectBankName(this.currentType, bankNumber)}`;
                return option;
            });
            addTarget.replaceChildren(...options);
            addTarget.value = existingTargets.length ? String(existingTargets[0]) : '';
            this.$('btnAddInstrumentToBank').disabled = existingTargets.length === 0;
            controls.hidden = false;
            this.$('btnRemoveInstrumentFromBank').disabled = this.currentBank === 0;
            this.refreshBankManagementControls();
        }

        refreshBankManagementControls() {
            const bankNumbers = this.getProjectBankNumbers();
            if (!bankNumbers.includes(this.managedBankNumber)) {
                this.managedBankNumber = bankNumbers.includes(this.currentBank) ? this.currentBank : 0;
            }
            const bankSelect = this.$('manageInstrumentBankSelect');
            bankSelect.replaceChildren(...bankNumbers.map(bankNumber => {
                const option = document.createElement('option');
                option.value = String(bankNumber);
                option.textContent = `Bank ${bankNumber} — ${this.getProjectBankName(this.currentType, bankNumber)}`;
                return option;
            }));
            bankSelect.value = String(this.managedBankNumber);
            this.$('instrumentBankName').value = this.getProjectBankName(
                this.currentType,
                this.managedBankNumber
            );
            this.$('btnDeleteEmptyInstrumentBank').disabled = this.managedBankNumber === 0
                || this.getBankInstrumentCount(this.managedBankNumber) > 0;
        }

        openCreateInstrumentBankDialog() {
            this.$('createInstrumentBankName').value = '';
            this.$('createInstrumentBankError').textContent = '';
            this.showDialogCentered(this.$('createInstrumentBankDialog'));
            this.$('createInstrumentBankName').focus();
        }

        async confirmCreateInstrumentBank() {
            const button = this.$('btnConfirmCreateInstrumentBank');
            button.disabled = true;
            try {
                await this.createEmptyInstrumentBank(this.$('createInstrumentBankName').value);
            } finally {
                button.disabled = false;
            }
        }

        async createEmptyInstrumentBank(name) {
            const bankName = String(name || '').trim();
            if (!bankName) {
                this.$('createInstrumentBankError').textContent = 'Enter a bank name.';
                this.$('createInstrumentBankName').focus();
                return false;
            }

            const bankNumber = this.getNextProjectBankNumber();
            const previousManagedBankNumber = this.managedBankNumber;
            this.generatorState.bankMetadata[String(bankNumber)] = {
                name: bankName,
                description: '',
            };
            this.managedBankNumber = bankNumber;
            try {
                await this.persistGeneratorState();
                this.refreshInstrumentBankControls();
                this.$('createInstrumentBankDialog').close();
                this.setPresetEditorStatus(`Created empty bank "${bankName}" (${bankNumber}).`);
                return true;
            } catch (error) {
                delete this.generatorState.bankMetadata[String(bankNumber)];
                this.managedBankNumber = previousManagedBankNumber;
                this.refreshInstrumentBankControls();
                this.$('createInstrumentBankError').textContent = `Could not create bank: ${error.message}`;
                this.log(`Could not create bank: ${error.message}`, 'err');
                return false;
            }
        }

        async renameManagedBank() {
            const bankNumber = this.managedBankNumber;
            const name = this.$('instrumentBankName').value.trim();
            if (!name) {
                this.setPresetEditorStatus('Enter a bank name.', true);
                return;
            }
            const existing = this.generatorState.bankMetadata[String(bankNumber)] || {};
            this.generatorState.bankMetadata[String(bankNumber)] = {
                ...existing,
                name,
            };
            try {
                await this.persistGeneratorState();
                this.refreshInstrumentBankControls();
                this.setPresetEditorStatus(`Renamed bank ${bankNumber} to "${name}".`);
            } catch (error) {
                this.setPresetEditorStatus(`Could not rename bank: ${error.message}`, true);
                this.log(`Could not rename bank: ${error.message}`, 'err');
            }
        }

        async deleteManagedEmptyBank() {
            const bankNumber = this.managedBankNumber;
            if (bankNumber === 0 || this.getBankInstrumentCount(bankNumber) > 0) {
                this.setPresetEditorStatus('Only an empty bank other than bank 0 can be deleted.', true);
                return;
            }
            const metadata = this.generatorState.bankMetadata[String(bankNumber)];
            const presets = {...this.generatorState.presets};
            const removed = {...this.generatorState.removedBankInstruments};
            delete this.generatorState.bankMetadata[String(bankNumber)];
            for (const key of Object.keys(this.generatorState.presets)) {
                const parts = key.split(':');
                const entryBank = parts.length === 2 ? 0 : Number(parts[1]);
                if (entryBank === bankNumber) delete this.generatorState.presets[key];
            }
            for (const key of Object.keys(this.generatorState.removedBankInstruments)) {
                const parts = key.split(':');
                if (Number(parts[1]) === bankNumber) {
                    delete this.generatorState.removedBankInstruments[key];
                }
            }
            this.managedBankNumber = 0;
            try {
                await this.persistGeneratorState();
                this.refreshInstrumentBankControls();
                this.setPresetEditorStatus(`Deleted empty bank ${bankNumber}.`);
            } catch (error) {
                if (metadata) this.generatorState.bankMetadata[String(bankNumber)] = metadata;
                this.generatorState.presets = presets;
                this.generatorState.removedBankInstruments = removed;
                this.managedBankNumber = bankNumber;
                this.setPresetEditorStatus(`Could not delete bank: ${error.message}`, true);
                this.log(`Could not delete bank: ${error.message}`, 'err');
            }
        }

        async addCurrentInstrumentToBank() {
            if (this.currentType == null || this.currentMidi == null) return;
            const type = this.currentType;
            const midi = Number(this.currentMidi);
            const bankNumber = Number(this.$('addInstrumentBankTarget').value);
            if (!Number.isInteger(bankNumber) || bankNumber <= 0
                || this.getAvailableBankNumbers(type, midi).includes(bankNumber)) {
                this.setPresetEditorStatus('Choose a bank that does not already contain this instrument.', true);
                return;
            }

            try {
                const preset = JSON.parse(JSON.stringify(
                    this.getInstrumentPreset(type, midi, this.currentBank)
                ));
                const key = this.getPresetKey(type, midi, bankNumber);
                this.generatorState.presets[key] = preset;
                delete this.generatorState.removedBankInstruments[
                    this.getRemovedBankInstrumentKey(type, midi, bankNumber)
                ];
                this.selectInstrument(type, midi, bankNumber);
                this.updatePresetOverrideMarkers();
                await this.persistGeneratorState();
                this.$('instrumentBankDialog').close();
                this.log(`Added ${type} ${midi} to bank ${bankNumber}.`, 'ok');
            } catch (error) {
                this.setPresetEditorStatus(`Could not add instrument to bank: ${error.message}`, true);
                this.log(`Could not add instrument to bank: ${error.message}`, 'err');
            }
        }

        async removeCurrentInstrumentFromBank() {
            if (this.currentType == null || this.currentMidi == null || this.currentBank === 0) return;
            const type = this.currentType;
            const midi = Number(this.currentMidi);
            const bankNumber = this.currentBank;
            const key = this.getPresetKey(type, midi, bankNumber);
            if (!Object.prototype.hasOwnProperty.call(this.generatorState.presets, key)
                && !this.getFactoryInstrument(type, midi, bankNumber)) {
                this.setPresetEditorStatus('This instrument is not present in the selected bank.', true);
                return;
            }

            this.saveCurrentGeneratorState(false);
            delete this.generatorState.presets[key];
            this.generatorState.removedBankInstruments[
                this.getRemovedBankInstrumentKey(type, midi, bankNumber)
            ] = true;
            this.currentBank = 0;
            this.selectInstrument(type, midi, 0);
            this.updatePresetOverrideMarkers();
            await this.persistGeneratorState();
            this.$('instrumentBankDialog').close();
            this.log(`Removed ${type} ${midi} from bank ${bankNumber}.`, 'ok');
        }

        setPresetEditorStatus(message, isError = false) {
            const status = this.$('presetJsonStatus');
            status.textContent = message;
            status.classList.toggle('error', isError);
            const bankStatus = this.$('instrumentBankStatus');
            bankStatus.textContent = message;
            bankStatus.classList.toggle('error', isError);
        }

        validatePresetJson() {
            const editor = this.$('presetJson');
            try {
                const preset = JSON.parse(editor.value);
                if (!preset || typeof preset !== 'object' || Array.isArray(preset)) {
                    throw new Error('Preset JSON must be an object.');
                }
                this.getPresetPanValue(preset);
                this.$('btnApplyPreset').disabled = false;
                this.setPresetEditorStatus('Valid JSON. Apply to generate and load the patch.');
                return preset;
            } catch (error) {
                this.$('btnApplyPreset').disabled = true;
                this.setPresetEditorStatus(error.message, true);
                return null;
            }
        }

        handlePresetJsonInput() {
            this.presetApplyGeneration++;
            const preset = this.validatePresetJson();
            if (!this.autoApplyPreset) return preset;
            if (!preset) {
                this.cancelAutoApplyPreset();
                return null;
            }
            this.scheduleAutoApplyPreset();
            return preset;
        }

        async copyPresetJson() {
            try {
                await navigator.clipboard.writeText(this.$('presetJson').value);
                this.setPresetEditorStatus('Preset JSON copied to clipboard.');
            } catch (error) {
                this.setPresetEditorStatus(`Could not copy preset JSON: ${error.message}`, true);
                this.log(`Preset JSON copy failed: ${error.message}`, 'err');
            }
        }

        async pastePresetJson() {
            const editor = this.$('presetJson');
            editor.focus();
            try {
                editor.value = await navigator.clipboard.readText();
                this.handlePresetJsonInput();
            } catch (error) {
                this.setPresetEditorStatus(
                    `Could not paste preset JSON: ${error.message}. Use Ctrl+V in the JSON editor if clipboard access is denied.`,
                    true
                );
                this.log(`Preset JSON paste failed: ${error.message}`, 'err');
            }
        }

        padStart(value, padChar, length) {
            let str = String(value);
            while (str.length < length) str = padChar + str;
            return str;
        }

        exportPresetJson() {
            const filename = this.currentType == null || this.currentMidi == null
                ? 'preset.json'
                : `${this.currentType}-${this.padStart(this.currentMidi, '0', 3)}-preset.json`;
            try {
                FileDownloader.download(
                    new Blob([this.$('presetJson').value], {type: 'application/json'}),
                    filename
                );
                this.setPresetEditorStatus(`Preset JSON exported: ${filename}.`);
            } catch (error) {
                this.setPresetEditorStatus(`Preset JSON export failed: ${error.message}`, true);
                this.log(`Preset JSON export failed: ${error.message}`, 'err');
            }
        }

        async importPresetJson(event) {
            const input = event.target;
            const file = input.files && input.files[0];
            if (!file) return;
            try {
                const editor = this.$('presetJson');
                editor.value = await file.text();
                editor.focus();
                const preset = this.handlePresetJsonInput();
                if (preset) {
                    this.updateGraphicEqualizerButton(preset);
                    if (!this.$('presetFormPanel').hidden) this.buildPresetForm(preset);
                }
            } catch (error) {
                this.setPresetEditorStatus(`Preset JSON import failed: ${error.message}`, true);
                this.log(`Preset JSON import failed: ${error.message}`, 'err');
            } finally {
                input.value = '';
            }
        }

        cancelAutoApplyPreset() {
            clearTimeout(this.autoApplyPresetTimer);
            this.autoApplyPresetTimer = null;
            this.autoApplyPresetGeneration++;
        }

        toggleAutoApplyPreset() {
            this.autoApplyPreset = !this.autoApplyPreset;
            const button = this.$('btnAutoApplyPreset');
            button.setAttribute('aria-pressed', String(this.autoApplyPreset));
            button.textContent = `Auto Apply: ${this.autoApplyPreset ? 'On' : 'Off'}`;

            if (this.autoApplyPreset) {
                if (this.validatePresetJson()) this.scheduleAutoApplyPreset();
            } else {
                this.cancelAutoApplyPreset();
            }
        }

        scheduleAutoApplyPreset() {
            clearTimeout(this.autoApplyPresetTimer);
            const generation = ++this.autoApplyPresetGeneration;
            const jsonText = this.$('presetJson').value;
            const projectId = this.currentProjectId;
            const key = this.currentType == null || this.currentMidi == null
                ? null
                : this.getCurrentPresetKey();
            this.setPresetEditorStatus('Valid JSON. Applying automatically...');

            this.autoApplyPresetTimer = setTimeout(() => {
                this.autoApplyPresetTimer = null;
                this.autoApplyPresetQueue = this.autoApplyPresetQueue.catch(() => {}).then(async () => {
                    const currentKey = this.currentType == null || this.currentMidi == null
                        ? null
                        : this.getCurrentPresetKey();
                    if (!this.autoApplyPreset || generation !== this.autoApplyPresetGeneration
                        || jsonText !== this.$('presetJson').value
                        || projectId !== this.currentProjectId || key !== currentKey) return;
                    await this.applyPresetJson();
                });
            }, 400);
        }

        requestResetPreset() {
            if (this.currentType == null || this.currentMidi == null) return;
            this.cancelAutoApplyPreset();
            this.$('resetPresetMessage').textContent =
                `Restore the factory preset for ${this.$('title').textContent} in bank ${this.currentBank}? Custom changes to this bank entry will be discarded.`;
            this.showDialogCentered(this.$('resetPresetDialog'));
            this.$('btnCancelResetPreset').focus();
        }

        cancelResetPreset() {
            this.$('resetPresetDialog').close();
            if (this.autoApplyPreset && this.validatePresetJson()) this.scheduleAutoApplyPreset();
        }

        confirmResetPreset() {
            this.$('resetPresetDialog').close();
            this.resetCurrentPreset();
        }

        updatePresetEditor() {
                const preset = this.getInstrumentPreset(this.currentType, this.currentMidi, this.currentBank);
            const instrument = this.currentType === 'drum'
                ? this.lib.findDrum(this.currentMidi)
                : this.lib.melodic[this.currentMidi];
            const gmName = this.$('presetGmName');
            if (gmName) gmName.textContent = instrument && instrument.gmName ? instrument.gmName : '—';
            this.refreshInstrumentBankControls();
            this.updatePresetOverrideMarker(this.currentType, this.currentMidi);
            this.filterInstrumentList();
            this.$('presetJson').value = JSON.stringify(preset, null, 2);
            this.updateGraphicEqualizerButton(preset);
            // Rebuild form hanya jika isi preset berbeda dari yang tampil di form.
            if (JSON.stringify(preset) !== JSON.stringify(this._presetModel)) {
                this.buildPresetForm(preset);
            }
            this.validatePresetJson();
        }

        updateGraphicEqualizerButton(preset) {
            this.$('btnGraphicEqualizer').hidden =
                !preset || !Object.prototype.hasOwnProperty.call(preset, 'graphicEqualizer');
        }

        openGraphicEqualizer() {
            let preset;
            try {
                preset = JSON.parse(this.$('presetJson').value);
            } catch (error) {
                this.setPresetEditorStatus(`Graphic equalizer cannot open: ${error.message}`, true);
                return;
            }
            if (!preset || typeof preset !== 'object' || Array.isArray(preset)
                || !Object.prototype.hasOwnProperty.call(preset, 'graphicEqualizer')) {
                return;
            }

            const bands = GUSPatchGenerator.GRAPHIC_EQUALIZER_BANDS;
            const currentGains = Array.isArray(preset.graphicEqualizer)
                ? preset.graphicEqualizer
                : [];
            const gains = bands.map((_band, index) => {
                const gain = Number(currentGains[index]);
                return Number.isFinite(gain)
                    ? Math.round(Math.min(12, Math.max(-12, gain)) * 100) / 100
                    : 0;
            });
            this.graphicEqualizerDraft = preset;
            this.graphicEqualizerDraft.graphicEqualizer = gains;
            this.$('graphicEqualizerTitle').textContent =
                `Graphic Equalizer — ${this.$('title').textContent}`;

            const container = this.$('graphicEqualizerBands');
            container.replaceChildren();
            bands.forEach((band, index) => {
                const control = document.createElement('div');
                control.className = 'graphic-equalizer-band';

                const output = document.createElement('output');
                output.htmlFor = `graphicEqualizerBand${index}`;
                output.value = this.formatGraphicEqualizerGain(gains[index]);

                const input = document.createElement('input');
                input.id = `graphicEqualizerBand${index}`;
                input.type = 'range';
                input.min = '-12';
                input.max = '12';
                input.step = '0.01';
                input.value = String(gains[index]);
                input.setAttribute('aria-orientation', 'vertical');
                input.setAttribute('aria-label', `${band.label} band gain`);
                input.addEventListener('input', () => {
                    const gain = Number(input.value);
                    output.value = this.formatGraphicEqualizerGain(gain);
                    this.graphicEqualizerDraft.graphicEqualizer[index] = gain;
                    this.syncGraphicEqualizerDraft();
                });
                input.addEventListener('contextmenu', event => {
                    event.preventDefault();
                    input.value = '0';
                    input.dispatchEvent(new Event('input', {bubbles: true}));
                });

                const label = document.createElement('label');
                label.htmlFor = input.id;
                label.textContent = band.label;
                const slider = document.createElement('div');
                slider.className = 'graphic-equalizer-slider';
                slider.appendChild(input);
                control.append(output, slider, label);
                container.appendChild(control);
            });

            if (gains.some((gain, index) => gain !== currentGains[index])) {
                this.syncGraphicEqualizerDraft();
            }
            this.updateGraphicEqualizerTransportControls();
            this.showDialogCentered(this.$('graphicEqualizerDialog'));
            container.querySelector('input')?.focus();
        }

        formatGraphicEqualizerGain(gain) {
            const formattedGain = Number(gain.toFixed(2)).toString();
            return `${gain > 0 ? '+' : ''}${formattedGain} dB`;
        }

        requestResetGraphicEqualizer() {
            if (!this.graphicEqualizerDraft) return;
            this.requestGraphicEqualizerResetConfirmation(
                'zero',
                'Reset Graphic Equalizer',
                'Reset all equalizer bands to 0 dB?',
                'Reset to 0 dB'
            );
        }

        requestFactoryGraphicEqualizerReset() {
            if (!this.graphicEqualizerDraft) return;
            this.requestGraphicEqualizerResetConfirmation(
                'factory',
                'Restore Factory Equalizer',
                `Restore factory equalizer values for ${this.$('title').textContent}? Current EQ changes will be replaced.`,
                'Factory Preset'
            );
        }

        requestGraphicEqualizerResetConfirmation(action, title, message, confirmLabel) {
            this.graphicEqualizerResetAction = action;
            this.$('resetGraphicEqualizerTitle').textContent = title;
            this.$('resetGraphicEqualizerMessage').textContent = message;
            this.$('btnConfirmResetGraphicEqualizer').textContent = confirmLabel;
            this.showDialogCentered(this.$('resetGraphicEqualizerDialog'));
            this.$('btnCancelResetGraphicEqualizer').focus();
        }

        cancelResetGraphicEqualizer() {
            this.graphicEqualizerResetAction = null;
            this.$('resetGraphicEqualizerDialog').close();
        }

        confirmResetGraphicEqualizer() {
            const action = this.graphicEqualizerResetAction;
            this.graphicEqualizerResetAction = null;
            this.$('resetGraphicEqualizerDialog').close();
            if (action === 'factory') this.resetGraphicEqualizerToFactory();
            else if (action === 'zero') this.resetGraphicEqualizer();
        }

        syncGraphicEqualizerDraft() {
            const gains = this.graphicEqualizerDraft.graphicEqualizer;
            this.$('presetJson').value = JSON.stringify(this.graphicEqualizerDraft, null, 2);
            if (this._presetModel
                && Object.prototype.hasOwnProperty.call(this._presetModel, 'graphicEqualizer')) {
                this._presetModel.graphicEqualizer = gains.slice();
            }
            this.handlePresetJsonInput();
        }

        resetGraphicEqualizer() {
            if (!this.graphicEqualizerDraft) return;
            const gains = new Array(GUSPatchGenerator.GRAPHIC_EQUALIZER_BANDS.length).fill(0);
            this.setGraphicEqualizerGains(gains);
        }

        resetGraphicEqualizerToFactory() {
            if (!this.graphicEqualizerDraft) return;
            try {
                const midi = Number(this.currentMidi);
                const factoryInstrument = this.getFactoryInstrument(
                    this.currentType,
                    midi,
                    this.currentBank
                ) || this.getFactoryInstrument(this.currentType, midi, 0);
                if (!factoryInstrument) {
                    throw new Error('Factory instrument is unavailable.');
                }
                const factoryPreset = factoryInstrument.preset;
                const factoryGains = Array.isArray(factoryPreset.graphicEqualizer)
                    ? factoryPreset.graphicEqualizer
                    : [];
                const gains = GUSPatchGenerator.GRAPHIC_EQUALIZER_BANDS.map((_band, index) => {
                    const gain = Number(factoryGains[index]);
                    return Number.isFinite(gain)
                        ? Math.round(Math.min(12, Math.max(-12, gain)) * 100) / 100
                        : 0;
                });
                this.setGraphicEqualizerGains(gains);
            } catch (error) {
                this.setPresetEditorStatus(`Factory equalizer cannot be loaded: ${error.message}`, true);
            }
        }

        setGraphicEqualizerGains(gains) {
            this.graphicEqualizerDraft.graphicEqualizer = gains;
            this.$('graphicEqualizerBands').querySelectorAll('input[type="range"]').forEach((input, index) => {
                input.value = String(gains[index]);
                input.closest('.graphic-equalizer-band').querySelector('output').value =
                    this.formatGraphicEqualizerGain(gains[index]);
            });
            this.syncGraphicEqualizerDraft();
        }

        async testGraphicEqualizer() {
            if (!this.graphicEqualizerDraft) return;

            try {
                const type = this.currentType;
                const midi = Number(this.currentMidi);
                const isDrum = type === 'drum';
                const state = this.getInstrumentGeneratorState(type, midi);
                let previewZoneIndex = null;
                let previewRootNote = null;

                if (!isDrum) {
                    const ranges = ProjectPatchGenerator.getPitchRanges(
                        false,
                        midi,
                        this.graphicEqualizerDraft
                    );
                    previewZoneIndex = ranges.findIndex(
                        range => range.pitchFrom <= 60 && range.pitchTo >= 60
                    );
                    if (previewZoneIndex < 0) {
                        throw new Error('No melodic sample zone contains MIDI note 60.');
                    }
                    const range = ranges[previewZoneIndex];
                    previewRootNote = Math.round((range.pitchFrom + range.pitchTo) / 2);
                }

                const patchData = this.buildMidiPatchData(
                    isDrum,
                    midi,
                    this.graphicEqualizerDraft,
                    previewZoneIndex,
                    state
                );
                const preview = patchData.preview;
                if (!preview) throw new Error('The test sample could not be generated.');

                const naturalFrequency = preview.naturalFreq || state.root;
                const rate = isDrum
                    ? 1
                    : ProjectPatchGenerator.midiPitchToFrequency(60) / naturalFrequency;
                if (!Number.isFinite(rate) || rate <= 0) {
                    throw new Error('The test sample has an invalid playback frequency.');
                }

                const pan = this.getPresetPanValue(this.graphicEqualizerDraft) ?? 64;
                const started = await this.audio.play(preview.pcm, preview.SR, rate, pan);
                if (!started) return;
                const label = isDrum
                    ? `drum note ${midi}`
                    : `${this.lib.melodic[midi].name}, MIDI note 60 (zone root ${previewRootNote})`;
                this.log(`Graphic equalizer test: ${label}.`);
            } catch (error) {
                this.setPresetEditorStatus(`Graphic equalizer test failed: ${error.message}`, true);
                this.log(`Graphic equalizer test failed: ${error.message}`, 'err');
            }
        }

        async applyPresetJson() {
            const type = this.currentType;
            const midi = this.currentMidi;
            const bankNumber = this.currentBank;
            const generation = ++this.presetApplyGeneration;
            const parsedPreset = this.validatePresetJson();
            if (!parsedPreset) return false;
            const presetKey = this.getCurrentPresetKey();
            const stateKey = `${type}:${midi}`;
            const projectId = this.currentProjectId;
            const presetText = this.$('presetJson').value;
            const isCurrentApply = () => generation === this.presetApplyGeneration
                && this.currentProjectId === projectId
                && this.currentType === type
                && Number(this.currentMidi) === Number(midi)
                && this.currentBank === bankNumber
                && this.$('presetJson').value === presetText;
            let generatorState;
            let patchData;
            let patchBytes;
            try {
                generatorState = this.normalizeGeneratorState(
                    type,
                    midi,
                    this.generatorState.instruments[stateKey],
                    parsedPreset,
                    bankNumber
                );
                this.setPresetEditorStatus('Generating patch without interrupting playback...');
                patchData = await this.buildMidiPatchDataInChunks(
                    type === 'drum',
                    midi,
                    parsedPreset,
                    generatorState,
                    () => !isCurrentApply(),
                    null,
                    bankNumber
                );
                if (!isCurrentApply()) return false;
                if (!patchData.preview) throw new Error('The preview sample could not be generated.');
                patchBytes = GusPatchEncoder.encode({
                    name: patchData.name,
                    samples: patchData.zones.map(({sample}) => sample),
                });
            } catch (error) {
                if (!isCurrentApply()) return false;
                this.setPresetEditorStatus(`Preset cannot generate a patch: ${error.message}`, true);
                this.log(`Preset apply failed: ${error.message}`, 'err');
                return false;
            }

            if (bankNumber === 0) {
                await this.removePatchCacheEntry(projectId, type, midi);
            }
            this.generatorState.presets[presetKey] = parsedPreset;
            this.generatorState.instruments[stateKey] = generatorState;
            this.refreshGeneratorDuration(type, midi);
            await this.persistGeneratorState();
            this.updatePresetEditor();
            this.drawPreview(patchData.preview);
            if (bankNumber === 0) {
                const cacheKey = this.getPatchCacheKey(projectId, type, midi);
                const generatedKey = cacheKey || `${type}:${midi}`;
                this.prebuiltMidiPatchBuffers.set(generatedKey, patchBytes);
                try {
                    await this.reloadMidiInstrumentIfUsed(type, midi);
                    await this.reloadRealtimeInstrumentIfUsed(type, midi);
                } finally {
                    if (!this.patchCacheEnabled || !cacheKey) {
                        this.prebuiltMidiPatchBuffers.delete(generatedKey);
                    }
                }
                this.queuePatchCacheWrite(cacheKey, generatedKey, patchBytes);
            }
            let panningError = null;
            try {
                this.updatePlayerInstrumentPanning(type, midi, bankNumber, parsedPreset);
            } catch (error) {
                panningError = error;
                this.log(`Player panning update failed: ${error.message}`, 'err');
            }
            this.setPresetEditorStatus(
                panningError
                    ? `Preset applied, but player panning could not be updated: ${panningError.message}`
                    : 'Preset applied and patch regenerated.',
                Boolean(panningError)
            );
            this.log(`Preset applied: ${type} ${midi}, bank ${bankNumber}.`, 'ok');
            return true;
        }

        // ---- Preset form editor ----

        setPresetEditorMode(mode) {
            const isForm = mode === 'form';
            this.$('presetFormPanel').hidden = !isForm;
            this.$('presetJsonPanel').hidden = isForm;
            this.$('btnPresetFormMode').classList.toggle('active', isForm);
            this.$('btnPresetJsonMode').classList.toggle('active', !isForm);
            this.$('btnPresetFormMode').setAttribute('aria-selected', String(isForm));
            this.$('btnPresetJsonMode').setAttribute('aria-selected', String(!isForm));
            if (isForm) {
                // Sinkronkan form dari textarea jika isinya berbeda.
                try {
                    const parsed = JSON.parse(this.$('presetJson').value);
                    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)
                        && JSON.stringify(parsed) !== JSON.stringify(this._presetModel)) {
                        this.buildPresetForm(parsed);
                    }
                } catch (e) { /* biarkan form apa adanya jika JSON tidak valid */ }
            }
        }

        buildPresetForm(preset) {
            const form = this.$('presetForm');
            if (!form) return;
            form.replaceChildren();
            this._presetModel = JSON.parse(JSON.stringify(preset));
            this.renderPresetObjectInto(this._presetModel, form, []);
            if (!Object.prototype.hasOwnProperty.call(this._presetModel, 'pan')) {
                this.renderPresetPanField(this._presetModel, 'pan', form, ['pan']);
            }
            form.scrollTop = 0;
        }

        renderPresetObjectInto(obj, container, path) {
            for (const key of Object.keys(obj)) {
                this.renderPresetField(obj, key, container, path);
            }
        }

        renderPresetField(parentObj, key, container, path) {
            if (key === 'graphicEqualizer') return;
            const value = parentObj[key];
            const fieldPath = [...path, key];

            if (key === 'pan' && path.length === 0) {
                this.renderPresetPanField(parentObj, key, container, fieldPath);
            } else if (key === 'defaultWaveform') {
                this.renderPresetWaveformField(parentObj, key, container, fieldPath);
            } else if (Array.isArray(value)) {
                this.renderPresetArrayField(parentObj, key, container, fieldPath);
            } else if (value !== null && typeof value === 'object') {
                this.renderPresetObjectField(parentObj, key, container, fieldPath);
            } else {
                this.renderPresetScalarField(parentObj, key, container, fieldPath);
            }
        }

        labelForKey(key) {
            return key
                .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
                .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
                .split(' ')
                .map(w => w.charAt(0).toUpperCase() + w.slice(1))
                .join(' ');
        }

        renderPresetWaveformField(parentObj, key, container, path) {
            const row = document.createElement('div');
            row.className = 'preset-field';

            const label = document.createElement('label');
            label.textContent = this.labelForKey(key);
            const control = document.createElement('div');
            control.className = 'preset-waveform-control';
            const input = document.createElement('select');
            input.id = 'presetField_' + path.join('_');
            label.htmlFor = input.id;
            const description = document.createElement('div');
            description.className = 'preset-waveform-description';
            description.id = `${input.id}_description`;
            input.setAttribute('aria-describedby', description.id);

            const waveformOptions = [
                {
                    value: 'null',
                    name: '- Not Specified -',
                    description: "Use the instrument preset's original harmonic profile."
                },
                ...ProjectPatchGenerator.WAVEFORM_TYPES
            ];
            for (const waveform of waveformOptions) {
                const option = document.createElement('option');
                option.value = waveform.value;
                option.textContent = waveform.name;
                input.appendChild(option);
            }
            input.value = parentObj[key] == null ? 'null' : parentObj[key];
            const updateDescription = () => {
                const selectedWaveform = waveformOptions.find(({value}) => value === input.value);
                description.textContent = selectedWaveform ? selectedWaveform.description : '';
            };
            updateDescription();
            input.addEventListener('change', () => {
                parentObj[key] = input.value === 'null' ? null : input.value;
                updateDescription();
                this.onPresetFormChanged();
                this.cancelAutoApplyPreset();
                this.applyPresetJson().catch(error => {
                    this.setPresetEditorStatus(`Preset apply failed: ${error.message}`, true);
                    this.log(`Preset apply failed: ${error.message}`, 'err');
                });
            });

            control.append(input, description);
            row.append(label, control);
            container.appendChild(row);
        }

        renderPresetPanField(parentObj, key, container, path) {
            const row = document.createElement('div');
            row.className = 'preset-field';

            const label = document.createElement('label');
            label.textContent = this.labelForKey(key);
            const input = document.createElement('select');
            input.id = 'presetField_' + path.join('_');
            label.htmlFor = input.id;

            const unspecified = document.createElement('option');
            unspecified.value = '';
            unspecified.textContent = 'Not specified (default 64; omitted from timidity.cfg)';
            input.appendChild(unspecified);
            for (let pan = 0; pan <= 127; pan++) {
                const option = document.createElement('option');
                option.value = String(pan);
                option.textContent = pan === 64 ? '64 (default center)' : String(pan);
                input.appendChild(option);
            }
            if (Number.isInteger(parentObj[key]) && parentObj[key] >= 0 && parentObj[key] <= 127) {
                input.value = String(parentObj[key]);
            }
            input.addEventListener('change', () => {
                if (input.value === '') {
                    if (Object.prototype.hasOwnProperty.call(parentObj, key)) {
                        parentObj[key] = null;
                    }
                } else {
                    parentObj[key] = Number(input.value);
                }
                this.onPresetFormChanged();
            });

            row.append(label, input);
            container.appendChild(row);
        }

        renderPresetScalarField(parentObj, key, container, path) {
            const value = parentObj[key];
            const row = document.createElement('div');
            row.className = 'preset-field';

            const label = document.createElement('label');
            label.textContent = this.labelForKey(key);
            const inputId = 'presetField_' + path.join('_');
            label.htmlFor = inputId;

            let input;
            if (typeof value === 'boolean') {
                input = document.createElement('input');
                input.type = 'checkbox';
                input.checked = value;
                input.addEventListener('change', () => {
                    parentObj[key] = input.checked;
                    this.onPresetFormChanged();
                });
            } else if (typeof value === 'number') {
                input = this.createPresetNumberInput(
                    () => parentObj[key],
                    (n) => { parentObj[key] = n; },
                    path
                );
            } else if (typeof value === 'string') {
                input = document.createElement('input');
                input.type = 'text';
                input.value = value;
                input.addEventListener('input', () => {
                    parentObj[key] = input.value;
                    this.onPresetFormChanged();
                });
            } else {
                return;
            }
            input.id = inputId;
            row.append(label, input.type === 'number' ? this.createNumberSpinner(input) : input);
            container.appendChild(row);
        }

        renderPresetObjectField(parentObj, key, container, path) {
            const value = parentObj[key];
            const fieldset = document.createElement('fieldset');
            fieldset.className = 'preset-fieldset';
            const legend = document.createElement('legend');
            legend.textContent = this.labelForKey(key);
            fieldset.appendChild(legend);
            const hasAmpCharacter = key === 'guitarAmplifier'
                && Object.prototype.hasOwnProperty.call(value, 'character');
            for (const subKey of Object.keys(value)) {
                if (hasAmpCharacter && subKey === 'character') {
                    this.renderAmpCharacterField(value, subKey, fieldset, [...path, subKey]);
                } else {
                    this.renderPresetField(value, subKey, fieldset, [...path, subKey]);
                }
            }
            container.appendChild(fieldset);
        }

        renderAmpCharacterField(parentObj, key, container, path) {
            const initial = parentObj[key];
            const isValid = typeof initial === 'number'
                && Number.isFinite(initial) && initial >= 0 && initial <= 1;
            const value = isValid ? initial : 0.5;
            const row = document.createElement('div');
            row.className = 'preset-field';

            const labelGroup = document.createElement('div');
            labelGroup.className = 'amp-character-label';
            const label = document.createElement('label');
            label.textContent = 'Character';
            const helpText = '0: Warm / smooth · 50: Original amp settings · 100: Bright / aggressive';
            const helpButton = document.createElement('button');
            helpButton.type = 'button';
            helpButton.className = 'amp-character-help-button';
            helpButton.textContent = '?';
            helpButton.title = helpText;
            helpButton.setAttribute('aria-label', `Character help. ${helpText}`);
            labelGroup.append(label, helpButton);

            const control = document.createElement('div');
            control.className = 'amp-character-control';
            const input = document.createElement('input');
            input.id = 'presetField_' + path.join('_');
            input.type = 'range';
            input.min = '0';
            input.max = '1';
            input.step = '0.01';
            input.value = String(value);
            input.setAttribute('aria-label', 'Character, warm to aggressive');
            if (!isValid) input.setAttribute('aria-invalid', 'true');
            label.htmlFor = input.id;

            const output = document.createElement('output');
            output.htmlFor = input.id;
            output.value = isValid ? `${Math.round(value * 100)}%` : 'Invalid';

            input.addEventListener('input', () => {
                parentObj[key] = Number(input.value);
                output.value = `${Math.round(parentObj[key] * 100)}%`;
                input.removeAttribute('aria-invalid');
                this.onPresetFormChanged();
            });

            control.append(input, output);
            row.append(labelGroup, control);
            container.appendChild(row);
        }

        renderPresetArrayField(parentObj, key, container, path) {
            const fieldset = document.createElement('fieldset');
            fieldset.className = 'preset-fieldset';
            const legend = document.createElement('legend');
            legend.textContent = this.labelForKey(key);
            fieldset.appendChild(legend);

            const itemsContainer = document.createElement('div');
            itemsContainer.className = 'preset-array-items';
            fieldset.appendChild(itemsContainer);

            this.renderPresetArrayItems(parentObj, key, itemsContainer, path);

            // Tombol Add hanya muncul jika tipe item bisa dideteksi (array tidak kosong).
            // Untuk array objek kosong kita tidak tahu shape-nya, jadi Add disembunyikan.
            const arr = parentObj[key];
            const canAdd = arr.length > 0;
            if (canAdd) {
                const addBtn = document.createElement('button');
                addBtn.type = 'button';
                addBtn.className = 'preset-array-add';
                addBtn.textContent = '+ Add';
                addBtn.addEventListener('click', () => {
                    const sample = arr[arr.length - 1];
                    arr.push(this.cloneArraySample(sample));
                    this.renderPresetArrayItems(parentObj, key, itemsContainer, path);
                    this.onPresetFormChanged();
                });
                fieldset.appendChild(addBtn);
            }
            container.appendChild(fieldset);
        }

        cloneArraySample(sample) {
            if (sample === null || sample === undefined) return 0;
            if (typeof sample === 'object') return JSON.parse(JSON.stringify(sample));
            return sample;
        }

        requestRemovePresetArrayItem(parentObj, key, index, itemsContainer, path) {
            this.pendingPresetArrayRemoval = {parentObj, key, index, itemsContainer, path};
            const arrayPath = path.join('.');
            this.$('removePresetArrayItemMessage').textContent =
                `Remove item ${index + 1} from "${arrayPath}"?`;
            this.showDialogCentered(this.$('removePresetArrayItemDialog'));
            this.$('btnCancelRemovePresetArrayItem').focus();
        }

        cancelRemovePresetArrayItem() {
            this.pendingPresetArrayRemoval = null;
            const dialog = this.$('removePresetArrayItemDialog');
            if (dialog.open) dialog.close();
        }

        confirmRemovePresetArrayItem() {
            const pending = this.pendingPresetArrayRemoval;
            if (!pending) return;

            pending.parentObj[pending.key].splice(pending.index, 1);
            this.pendingPresetArrayRemoval = null;
            this.$('removePresetArrayItemDialog').close();
            this.renderPresetArrayItems(pending.parentObj, pending.key, pending.itemsContainer, pending.path);
            this.onPresetFormChanged();
        }

        renderPresetArrayItems(parentObj, key, itemsContainer, path) {
            itemsContainer.replaceChildren();
            const arr = parentObj[key];
            arr.forEach((item, index) => {
                const itemWrap = document.createElement('div');
                itemWrap.className = 'preset-array-item';

                const removeBtn = document.createElement('button');
                removeBtn.type = 'button';
                removeBtn.className = 'preset-array-remove';
                removeBtn.setAttribute('aria-label', 'Remove item');
                removeBtn.title = 'Remove item';
                removeBtn.innerHTML = '<svg class="preset-array-remove-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M10 11v6m4-6v6M5 7l1 13h12l1-13M9 7V4h6v3"></path></svg>';
                removeBtn.addEventListener('click', () => {
                    this.requestRemovePresetArrayItem(parentObj, key, index, itemsContainer, path);
                });

                if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
                    const body = document.createElement('div');
                    body.className = 'preset-array-item-body';
                    for (const subKey of Object.keys(item)) {
                        this.renderPresetField(item, subKey, body, [...path, String(index), subKey]);
                    }
                    itemWrap.append(body, removeBtn);
                } else if (typeof item === 'number') {
                    const input = this.createPresetNumberInput(
                        () => arr[index],
                        (n) => { arr[index] = n; }
                    );
                    itemWrap.append(this.createNumberSpinner(input), removeBtn);
                } else if (typeof item === 'boolean') {
                    const input = document.createElement('input');
                    input.type = 'checkbox';
                    input.checked = item;
                    input.addEventListener('change', () => {
                        arr[index] = input.checked;
                        this.onPresetFormChanged();
                    });
                    itemWrap.append(input, removeBtn);
                } else if (typeof item === 'string') {
                    const input = document.createElement('input');
                    input.type = 'text';
                    input.value = item;
                    input.addEventListener('input', () => {
                        arr[index] = input.value;
                        this.onPresetFormChanged();
                    });
                    itemWrap.append(input, removeBtn);
                } else {
                    return;
                }

                itemsContainer.appendChild(itemWrap);
            });
        }

        onPresetFormChanged() {
            // Sinkronkan ke textarea & jalankan alur validasi/auto-apply yang sudah ada.
            this.$('presetJson').value = JSON.stringify(this._presetModel, null, 2);
            this.handlePresetJsonInput();
        }

        // ---- Number input helpers untuk form preset ----

        parsePresetNumber(raw) {
            if (typeof raw !== 'string') return NaN;
            const trimmed = raw.trim();
            if (!trimmed) return NaN;
            // Normalisasi koma desimal (locale id-ID, dll.) → titik
            const normalized = trimmed.replace(',', '.');
            const n = parseFloat(normalized);
            return Number.isFinite(n) ? n : NaN;
        }

        createPresetNumberInput(get, set, path = []) {
            const input = document.createElement('input');
            input.type = 'number';
            input.setAttribute('inputmode', 'decimal');

            const initial = get();
            input.value = String(initial);
            input.step = String(this.computePresetStep(initial));

            const keyPath = path.join('.');
            const guitarAmplifierBounds = {
                'guitarAmplifier.drive': [0.1, 10, 0.05],
                'guitarAmplifier.bias': [-1, 1, 0.01],
                'guitarAmplifier.mix': [0, 1, 0.01],
                'guitarAmplifier.clip': [0, 1, 0.01],
                'guitarAmplifier.preampCutoff': [0, 2000, 10],
                'guitarAmplifier.cabinetCutoff': [100, 20000, 100],
                'guitarAmplifier.bass': [-12, 12, 0.1],
                'guitarAmplifier.middle': [-12, 12, 0.1],
                'guitarAmplifier.midFrequency': [400, 2500, 25],
                'guitarAmplifier.treble': [-12, 12, 0.1],
                'guitarAmplifier.presence': [-12, 12, 0.1]
            };
            const bounds = guitarAmplifierBounds[keyPath];
            if (bounds) {
                input.min = String(bounds[0]);
                input.max = String(bounds[1]);
                input.step = String(bounds[2]);
            }

            const syncStep = value => {
                input.step = String(this.computePresetStep(value));
            };

            input.addEventListener('input', () => {
                const n = this.parsePresetNumber(input.value);
                if (!Number.isFinite(n)) return;   // transien (mis. user mengetik "0.")
                syncStep(n);
                set(n);
                this.onPresetFormChanged();
            });

            input.addEventListener('blur', () => {
                const n = this.parsePresetNumber(input.value);
                if (!Number.isFinite(n)) {
                    input.value = String(get());   // kembalikan ke nilai model terakhir
                } else {
                    syncStep(n);
                }
            });

            return input;
        }

        computePresetStep(value) {
            const abs = Math.abs(value);
            if (!Number.isFinite(abs) || abs === 0) return 0.001;

            // 1) Langkah minimum berdasarkan magnitude — supaya nilai besar
            //    tidak perlu diklik ratusan kali.
            let magnitudeStep;
            if (abs >= 100)          magnitudeStep = 1;
            else if (abs >= 10)      magnitudeStep = 0.1;
            else if (abs >= 1)       magnitudeStep = 0.01;
            else if (abs >= 0.1)     magnitudeStep = 0.001;
            else if (abs >= 0.001)   magnitudeStep = 0.001;
            else if (abs >= 0.0001)  magnitudeStep = 0.0001;
            else if (abs >= 0.00001) magnitudeStep = 0.00001;
            else                     magnitudeStep = 0.000001;

            // 2) Jika nilai punya lebih banyak desimal daripada langkah magnitude,
            //    turunkan step agar nilai tersebut tetap on-grid (tidak di-snap
            //    browser ke grid yang lebih kasar).
            const str = abs.toString();
            let decimals = 0;
            if (str.includes('e-')) {
                decimals = parseInt(str.split('e-')[1], 10) || 0;
            } else if (str.includes('.')) {
                decimals = (str.split('.')[1] || '').length;
            }
            if (decimals > 0 && decimals <= 10) {
                const valueStep = Number('1e-' + decimals);
                if (valueStep < magnitudeStep) return valueStep;
            }

            return magnitudeStep;
        }

        async resetCurrentPreset() {
            this.cancelAutoApplyPreset();
            this.presetApplyGeneration++;
            const type = this.currentType;
            const midi = this.currentMidi;
            const bankNumber = this.currentBank;
            const key = this.getCurrentPresetKey();
            const factoryInstrument = this.getFactoryInstrument(type, midi, bankNumber);
            const factoryPreset = factoryInstrument
                ? factoryInstrument.preset
                : this.getInstrumentPreset(type, midi, 0);
            const playerUsesInstrument = bankNumber === 0
                && this.isInstrumentUsedByPlayer(type, midi);
            if (playerUsesInstrument) {
                try {
                    this.buildMidiPatch(type === 'drum', midi, factoryPreset);
                } catch (error) {
                    this.setPresetEditorStatus(`Factory preset cannot generate a patch: ${error.message}`, true);
                    this.log(`Preset reset failed: ${error.message}`, 'err');
                    return;
                }
            }

            if (bankNumber === 0) {
                await this.removePatchCacheEntry(this.currentProjectId, type, midi);
                delete this.generatorState.presets[key];
            } else if (factoryInstrument) {
                delete this.generatorState.presets[key];
            } else {
                this.generatorState.presets[key] = JSON.parse(JSON.stringify(factoryPreset));
            }
            this.refreshGeneratorDuration(type, midi);
            await this.persistGeneratorState();
            this.updatePresetEditor();
            this.drawPreview();
            if (playerUsesInstrument) {
                await this.reloadMidiInstrumentIfUsed(type, midi);
                await this.reloadRealtimeInstrumentIfUsed(type, midi);
            }
            let panningError = null;
            try {
                this.updatePlayerInstrumentPanning(type, midi, bankNumber, factoryPreset);
            } catch (error) {
                panningError = error;
                this.log(`Player panning update failed while restoring factory preset: ${error.message}`, 'err');
            }
            this.setPresetEditorStatus(
                panningError
                    ? `Factory preset restored, but player panning could not be updated: ${panningError.message}`
                    : 'Factory preset restored.',
                Boolean(panningError)
            );
            this.log(`Factory preset restored: ${type} ${midi}, bank ${bankNumber}.`, 'ok');
        }

        exportPresetSet(type) {
            const isDrum = type === 'drum';
            const instruments = isDrum ? this.lib.drums : this.lib.melodic;
            const presetSet = {
                gain: isDrum ? this.lib.drumMasterGain : this.lib.melodicMasterGain,
                instruments: instruments.map(instrument => {
                    const midi = isDrum ? instrument.note : instrument.program;
                    return {
                        ...instrument,
                        preset: this.getInstrumentPreset(type, midi),
                    };
                }),
            };
            const filename = isDrum ? 'drum-presets.json' : 'melodic-presets.json';

            try {
                FileDownloader.download(
                    new Blob([JSON.stringify(presetSet, null, 2)], {type: 'application/json'}),
                    filename
                );
                this.log(`${isDrum ? 'Drum' : 'Melodic'} presets exported: ${filename}.`, 'ok');
            } catch (error) {
                this.log(`Preset export failed: ${error.message}`, 'err');
            }
        }

        async importPresetSet(type, event) {
            const file = event.target.files && event.target.files[0];
            if (!file) return;
            this.presetApplyGeneration++;
            const isDrum = type === 'drum';
            const instrumentIdKey = isDrum ? 'note' : 'program';
            const button = this.$(isDrum ? 'btnImportDrumPresets' : 'btnImportMelodicPresets');
            button.disabled = true;

            try {
                const archive = JSON.parse(await file.text());
                if (!archive || typeof archive !== 'object' || Array.isArray(archive)
                    || !Array.isArray(archive.instruments)) {
                    throw new Error('The file must contain an instruments array.');
                }

                const imported = new Map();
                let skipped = 0;
                for (const entry of archive.instruments) {
                    const id = entry && Number(entry[instrumentIdKey]);
                    const instrument = isDrum ? this.lib.findDrum(id) : this.lib.melodic[id];
                    const preset = entry && entry.preset;
                    if (!Number.isInteger(id) || !instrument || !preset
                        || typeof preset !== 'object' || Array.isArray(preset)) {
                        skipped++;
                        continue;
                    }
                    imported.set(`${type}:${id}`, preset);
                }
                if (imported.size === 0) {
                    throw new Error(`No valid ${type} presets were found in this file.`);
                }

                const currentKey = this.currentType == null || this.currentMidi == null
                    ? null
                    : `${this.currentType}:${this.currentMidi}`;
                const activePreset = imported.get(currentKey);
                if (activePreset) this.buildMidiPatch(isDrum, Number(this.currentMidi), activePreset);

                await Promise.all([...imported.keys()].map(key =>
                    this.removePatchCacheEntry(this.currentProjectId, type, Number(key.slice(key.indexOf(':') + 1)))
                ));
                this.generatorState.presets = {
                    ...this.generatorState.presets,
                    ...Object.fromEntries(imported),
                };
                this.updatePresetOverrideMarkers();
                if (activePreset) this.refreshGeneratorDuration(type, Number(this.currentMidi));
                await this.persistGeneratorState();

                if (activePreset) {
                    this.updatePresetEditor();
                    this.drawPreview();
                    await this.reloadMidiInstrumentIfUsed(type, Number(this.currentMidi));
                    await this.reloadRealtimeInstrumentIfUsed(type, Number(this.currentMidi));
                }

                const skippedMessage = skipped ? `; skipped ${skipped} invalid or unknown entries` : '';
                this.log(`Imported ${imported.size} ${type} presets into project "${this.projects.find(project => project.id === this.currentProjectId)?.name}"${skippedMessage}.`, 'ok');
            } catch (error) {
                this.log(`Preset import failed: ${error.message}`, 'err');
            } finally {
                event.target.value = '';
                button.disabled = false;
            }
        }

        presetWithWaveform(preset, waveform) {
            const result = {...preset};
            const usePresetWaveform = waveform === 'preset';
            const selectedWaveform = usePresetWaveform
                ? preset.defaultWaveform
                : waveform;
            if (selectedWaveform == null) return result;
            const harmonics = ProjectPatchGenerator.waveformHarmonics(
                selectedWaveform,
                (preset.harmonics || [1]).length
            );
            if (!harmonics) throw new Error(`Unknown waveform: ${selectedWaveform}.`);
            result.harmonics = harmonics;
            delete result.renderMode;
            delete result.frequencyModulation;
            return result;
        }

        saveCurrentGeneratorState(persist = true) {
            if (this.currentType == null || this.currentMidi == null) return;
            const key = `${this.currentType}:${this.currentMidi}`;
            const currentState = this.generatorState.instruments[key];
            this.generatorState.instruments[key] = this.normalizeGeneratorState(this.currentType, this.currentMidi, {
                sampleRate: this.$('sr').value,
                root: this.$('root').value,
                duration: this.$('dur').value,
                durationCustomized: currentState && currentState.durationCustomized,
                wave: this.$('wave').value,
            });
            this.generatorState.selected = {type: this.currentType, midi: this.currentMidi};
            if (persist) this.persistGeneratorState();
        }

        handleGeneratorInput(event) {
            this.presetApplyGeneration++;
            if (event && event.target.id === 'dur' && this.currentType != null && this.currentMidi != null) {
                const key = `${this.currentType}:${this.currentMidi}`;
                const state = this.generatorState.instruments[key] || {};
                state.durationCustomized = true;
                this.generatorState.instruments[key] = state;
            }
            this.saveCurrentGeneratorState();
            this.drawPreview();
            this.removePatchCacheEntry(this.currentProjectId, this.currentType, this.currentMidi)
                .then(() => this.scheduleMidiInstrumentReload());
        }

        scheduleMidiInstrumentReload() {
            if (this.midiPatchReloadTimer) clearTimeout(this.midiPatchReloadTimer);
            this.midiPatchReloadTimer = setTimeout(() => {
                this.midiPatchReloadTimer = null;
                this.reloadMidiInstrumentIfUsed();
            }, 250);
        }

        isInstrumentUsedByPlayer(type, midi) {
            const program = Number(midi);
            if (!Number.isInteger(program)) return false;

            if (this.midiMode === 'controller' && this.midiControllerInput
                && this.timidityPlayer?.realtimeSongPtr) {
                if (type === 'drum') {
                    const noteKey = `9:${program}`;
                    return this.midiControllerBanks[9] === 0
                        && (this.midiControllerActiveNotes.has(noteKey)
                            || this.midiControllerPendingNotes.has(noteKey));
                }
                return this.midiControllerPrograms.some(
                    (selectedProgram, channel) => channel !== 9
                        && this.midiControllerBanks[channel] === 0
                        && selectedProgram === program
                );
            }

            if (this.midiMode === 'file') {
                return Boolean(this.midiData && this.timidityPlayer?.songPtr
                    && this.midiInstrumentList.has(`${type}:${program}`));
            }
            if (this.midiMode === 'sequencer') {
                return Boolean(this.sequencerPlaying && this.timidityPlayer?.songPtr
                    && this.currentType === type && Number(this.currentMidi) === program);
            }
            return false;
        }

        async reloadMidiInstrumentIfUsed(type = this.currentType, midi = this.currentMidi) {
            const player = this.timidityPlayer;
            if (!player || !player.songPtr || type == null || midi == null
                || !this.isInstrumentUsedByPlayer(type, midi)) return;

            const patchFile = this.getMidiPatchFile(type, midi);
            const loadedFile = this.findLoadedMidiPatch(patchFile);
            if (!loadedFile) return;

            await this.reloadMidiPatch(type, midi, loadedFile);
        }

        async reloadRealtimeInstrumentIfUsed(type, midi) {
            const player = this.timidityPlayer;
            if (!player?.realtimeSongPtr || type == null || midi == null
                || this.midiMode !== 'controller' || !this.midiControllerInput
                || !this.isInstrumentUsedByPlayer(type, midi)) return;

            const channels = type === 'drum'
                ? [9]
                : this.midiControllerPrograms.reduce((matching, program, channel) => {
                    if (channel !== 9 && program === Number(midi)) matching.push(channel);
                    return matching;
                }, []);
            if (!channels.length) return;

            const loadedFile = this.findLoadedMidiPatch(this.getMidiPatchFile(type, midi));
            if (loadedFile) player.loadedPatches.delete(loadedFile);

            for (const channel of channels) {
                try {
                    const loaded = await player.setRealtimeInstrument(channel, midi, 0);
                    if (!loaded) throw new Error('The instrument could not be loaded.');
                } catch (error) {
                    const message = `Could not reload realtime instrument ${type} ${midi}: ${error.message}`;
                    this.$('midiStatus').textContent = message;
                    this.log(message, 'err');
                }
            }
        }

        getMidiPatchFile(type, midi) {
            return type === 'drum'
                ? `drums/drum_${String(midi).padStart(2, '0')}_${this.slugify(this.lib.findDrum(midi).name)}.pat`
                : `melodic/${String(midi).padStart(3, '0')}_${this.slugify(this.lib.melodic[midi].name)}.pat`;
        }

        findLoadedMidiPatch(patchFile) {
            return [...(this.timidityPlayer?.loadedPatches.keys() || [])].find(file =>
                file === patchFile || file.endsWith(`/${patchFile}`)
            );
        }

        async reloadMidiPatch(type, midi, loadedFile) {
            const player = this.timidityPlayer;
            const isDrum = type === 'drum';
            player.loadedPatches.delete(loadedFile);
            try {
                const loaded = await player.loadInstrumentForSong(isDrum ? 9 : 0, midi, 0);
                if (!loaded) throw new Error(`Could not reload ${loadedFile}.`);
                this.$('midiStatus').textContent = `Updated MIDI instrument: ${isDrum ? 'Drum ' : ''}${midi}`;
            } catch (error) {
                this.$('midiStatus').textContent = `MIDI instrument update failed: ${error.message}`;
                this.log(`MIDI instrument update failed: ${error.message}`, 'err');
            }
        }

        async reloadAllLoadedMidiPatches() {
            const player = this.timidityPlayer;
            if (!player || !player.songPtr || (!player.isPlaying && !player.isPaused)) return;

            const loadedFiles = [...player.loadedPatches.keys()];
            const patches = [];
            this.lib.melodic.forEach((_instrument, midi) => {
                const patchFile = this.getMidiPatchFile('melodic', midi);
                const loadedFile = loadedFiles.find(file => file === patchFile || file.endsWith(`/${patchFile}`));
                if (loadedFile) patches.push({type: 'melodic', midi, loadedFile});
            });
            this.lib.drums.forEach(({note}) => {
                const patchFile = this.getMidiPatchFile('drum', note);
                const loadedFile = loadedFiles.find(file => file === patchFile || file.endsWith(`/${patchFile}`));
                if (loadedFile) patches.push({type: 'drum', midi: note, loadedFile});
            });

            for (const patch of patches) {
                await this.reloadMidiPatch(patch.type, patch.midi, patch.loadedFile);
            }
        }

        async resetGeneratorState() {
            if (this.midiPatchReloadTimer) clearTimeout(this.midiPatchReloadTimer);
            this.midiPatchReloadTimer = null;
            const cacheClear = this.clearPatchCacheForProject(this.currentProjectId);
            const type = this.currentType || 'melodic';
            const midi = this.currentMidi == null ? 0 : this.currentMidi;
            this.generatorState = {
                selected: null,
                instruments: {},
                presets: {},
                removedBankInstruments: {},
                bankMetadata: {},
            };
            this.updatePresetOverrideMarkers();
            this.currentType = null;
            this.currentMidi = null;
            this.selectInstrument(type, midi);
            this.persistGeneratorState();
            await cacheClear;
            await this.reloadAllLoadedMidiPatches();
            this.log('Saved generator state reset to defaults.', 'ok');
        }

    updateMidiInstrumentProgress(loaded, total) {
        const progress = this.$('midiInstrumentProgress');
        if (!Number.isFinite(loaded) || !Number.isFinite(total) || total <= 0) {
            this.hideMidiInstrumentProgress();
            return;
        }

        if (this.midiInstrumentProgressHideTimer) {
            clearTimeout(this.midiInstrumentProgressHideTimer);
            this.midiInstrumentProgressHideTimer = null;
        }

        const completed = Math.max(0, Math.min(total, loaded));
        progress.max = total;
        progress.value = completed;
        progress.setAttribute('aria-valuetext', `${completed} of ${total} instruments loaded`);
        progress.hidden = false;

        if (completed === total && !this.collectingMidiInstruments) {
            this.scheduleMidiInstrumentProgressHide();
        }
    }

    hideMidiInstrumentProgress() {
        if (this.midiInstrumentProgressHideTimer) {
            clearTimeout(this.midiInstrumentProgressHideTimer);
            this.midiInstrumentProgressHideTimer = null;
        }
        const progress = this.$('midiInstrumentProgress');
        progress.hidden = true;
        progress.value = 0;
        progress.removeAttribute('aria-valuetext');
    }

    scheduleMidiInstrumentProgressHide() {
        if (this.midiInstrumentProgressHideTimer) {
            clearTimeout(this.midiInstrumentProgressHideTimer);
        }
        this.midiInstrumentProgressHideTimer = setTimeout(() => {
            this.midiInstrumentProgressHideTimer = null;
            this.hideMidiInstrumentProgress();
        }, 500);
    }

    showMidiFileLoadProgress() {
        const progress = this.$('midiInstrumentProgress');
        progress.max = 1;
        progress.value = 0;
        progress.setAttribute('aria-valuetext', 'Loading MIDI file');
        progress.hidden = false;
    }

    async ensureTimidityPlayer() {
        if (this.timidityPlayerReady) return this.timidityPlayerReady;
        if (typeof TimidityPlayer !== 'function') {
            throw new Error('TimidityPlayer runtime is unavailable.');
        }

        // Initialize TimidityPlayer with custom loaders for configuration and instruments
        const player = new TimidityPlayer({
            sampleRate: 48000, // Sample rate
            bufferSize: 4096, // Default buffer size for non-realtime playback
            bufferSizeRealtime: 512, // Less latency for realtime instrument playback
            instrumentPanning: true,
            timidityCfgLoader: () => this.buildMidiTimidityConfig(),
            instrumentLoader: async (bank, isDrum, program) => {
                if (this.collectingMidiInstruments) {
                    this.trackMidiInstrument(isDrum, program, bank);
                }
                await new Promise(resolve => setTimeout(resolve, 0));
                return this.getCachedOrBuildMidiPatch(isDrum, program, bank);
            },
            preventClipping: true,
        });

        // Store the player instance for later use
        this.timidityPlayer = player;
        
        // Called when TimidityPlayer create instrument list before load it
        player.onInstrumentList(entries => {
            if (!this.collectingMidiInstruments) return;
            this.midiInstrumentFiles.clear();
            for (const {file, isDrum, program, bank} of entries) {
                this.trackMidiInstrument(isDrum, program, bank, false);
                if (typeof file === 'string' && Number.isInteger(program)) {
                    this.midiInstrumentFiles.set(file, `${isDrum ? 'drum' : 'melodic'}:${program}`);
                }
            }
            this.renderMidiInstrumentList();
        });

        // Called when TimidityPlayer load instrument
        player.onInstrumentLoading((loaded, total) => {
            this.updateMidiInstrumentProgress(loaded, total);
            if (!this.midiRenderInProgress) {
                this.$('midiStatus').textContent = `Loading GM instruments ${loaded}/${total}...`;
            }
        });

        // Called when TimidityPlayer update status of the instrument loading process
        player.onInstrumentStatus((file, status) => {
            if (status === 'loaded') this.markMidiInstrumentLoaded(file);
            if (status === 'failed') this.hideMidiInstrumentProgress();
        });

        // Called when TimidityPlayer load instrument done
        player.onInstrumentLoaded(() => {
            if (this.collectingMidiInstruments || this.midiRenderInProgress) return;
            if (this.midiMode === 'file') {
                if (!this.midiData) {
                    this.$('midiStatus').textContent = 'Select a MIDI file to play with the generated GM bank.';
                    return;
                }
                const playbackStatus = player.isPlaying && !player.isPaused
                    ? 'Playing'
                    : player.isPaused ? 'Paused' : 'Ready';
                this.$('midiStatus').textContent = `${playbackStatus}: ${this.midiFileName}`;
            } else if (this.midiMode === 'sequencer') {
                const sequencerStatus = this.sequencerPlaying
                    ? this.sequencerPaused
                        ? 'Sequencer paused'
                        : 'Sequencer playing'
                    : 'Select an instrument, then start the sequencer.';
                this.$('midiStatus').textContent = this.sequencerPlaying
                    ? `${sequencerStatus}: ${this.currentType} ${this.currentMidi}.`
                    : sequencerStatus;
            } else {
                this.$('midiStatus').textContent = this.midiControllerInput
                    ? `MIDI controller connected: ${this.midiControllerInput.name || 'Input'}`
                    : 'Connect a MIDI controller to play instruments in real time.';
            }
        });

        // Called when TimidityPlayer load midi file done
        player.onMidiLoaded((_midi, duration) => {
            if (this.midiMode === 'sequencer') return;
            this.midiDuration = duration || player.totalDuration || 0;
            this.midiPosition = 0;
            this.midiTick = 0;
            this.setMidiChannels(player.getTempoMap()?.channelsUsed || []);
            this.midiMixerControllerValues.clear();
            const initialMixerValues = this.getMidiMixerChannelValues(0);
            if (initialMixerValues) {
                for (const {channel, volume, expression, pan} of initialMixerValues) {
                    this.setMidiMixerControllerValue(channel, 7, volume);
                    this.setMidiMixerControllerValue(channel, 11, expression);
                    this.setMidiMixerControllerValue(channel, 10, pan);
                }
            }
            this.clearActiveMidiNotes();
            this.updateMidiPlaybackUI();
        });

        // Called when TimidityPlayer receive midi event
        player.onMidiEvent(event => {
            if (event.eventType === player.ME_PROGRAM) {
                this.midiChannelPrograms.set(event.channel, event.a & 0x7f);
                this.renderMidiChannelList();
                this.updateMidiMixerInstrument(event.channel);
            }
            const controller = event.eventType === player.ME_MAINVOLUME
                ? 7
                : event.eventType === player.ME_PAN
                    ? 10
                    : event.eventType === player.ME_EXPRESSION
                        ? 11
                        : null;
            if (controller !== null) {
                this.midiTick = event.tick;
                if (!this.midiSeeking) {
                    this.setMidiMixerControllerValue(event.channel, controller, event.a);
                }
            }
        });

        // Called when TimidityPlayer receive midi note on event
        player.onNoteOn(event => this.handleMidiNoteOn(event));

        // Called when TimidityPlayer receive midi note off event
        player.onNoteOff(event => this.handleMidiNoteOff(event));

        // Called when TimidityPlayer seek to a specific tick
        player.onSeek((tick, seconds) => {
            this.midiTick = tick;
            this.midiPosition = seconds;
            this.clearActiveMidiNotes();
            this.updateMidiMixerProgramsAtTick(tick);
        });

        // Called when TimidityPlayer start playing midi
        player.onPlay(() => this.setLiveWaveformSource(this.setupMidiWaveformMonitor(player)));

        // Called when TimidityPlayer resume playing midi after pause
        player.onResume(() => this.setLiveWaveformSource(this.setupMidiWaveformMonitor(player)));

        // Called periodically while TimidityPlayer is playing midi
        player.onPlaying((tick, seconds) => {
            if (this.midiMode === 'sequencer' || this.midiSeeking) return;
            this.midiTick = tick;
            this.midiPosition = seconds;
            this.updateMidiPlaybackUI();
        });

        // Called when TimidityPlayer pause midi playback
        player.onPause(() => {
            this.midiPosition = player.getTime() / 1000;
            this.midiTick = player.timeToTick(this.midiPosition);
            this.updateMidiPlaybackUI();
            if (this.audio.source) {
                this.restoreLiveWaveformSource();
            } else {
                this.freezeLiveWaveform();
            }
        });

        // Called when TimidityPlayer finish midi playback
        player.onEnded(() => {
            if (this.sequencerPlaying && this.midiMode === 'sequencer') {
                this.clearActiveMidiNotes();
                this.restartMidiSequencer();
                return;
            }
            this.stopMidiPlayback();
            this.$('midiStatus').textContent = `Ready: ${this.midiFileName}`;
        });

        // Called when TimidityPlayer stop midi playback
        player.onStop(() => {
            this.midiTick = 0;
            const mixerButton = this.$('btnMidiMixer');
            if (mixerButton) mixerButton.disabled = true;
            this.clearActiveMidiNotes();
            this.restoreLiveWaveformSource();
            this.updateMidiPlaybackUI();
        });

        // Called when TimidityPlayer render progress update
        player.onRenderProgress(progress => {
            if (this.midiRenderInProgress) {
                if (this.midiClippingAnalysisInProgress) {
                    const percent = Math.max(0, Math.min(100, Number(progress) || 0));
                    this.$('midiClippingStatus').textContent =
                        `Rendering offline PCM for clipping analysis: ${Math.round(percent)}%`;
                    return;
                }
                const range = this.midiRenderProgressRange || {
                    start: 0,
                    span: 95,
                    label: `Rendering ${this.midiRenderOperation || 'WAV'}`,
                };
                const percent = Math.max(0, Math.min(100, Number(progress) || 0));
                this.updateExportProgress(
                    range.start + range.span * percent / 100,
                    `${range.label}: ${Math.round(percent)}%`
                );
            }
        });

        // Called when any error occurs in TimidityPlayer
        player.onError(error => {
            const message = error && error.message ? error.message : String(error);
            this.$('midiStatus').textContent = `MIDI player error: ${message}`;
        });

        // Initialize TimidityPlayer and setup waveform monitor
        this.timidityPlayerReady = player.init().then(initialized => {
            if (!initialized) throw new Error('TimidityPlayer initialization failed.');
            this.setupMidiWaveformMonitor(player);
            return player;
        }).catch(error => {
            this.timidityPlayer = null;
            this.timidityPlayerReady = null;
            throw error;
        });
        return this.timidityPlayerReady;
    }

    setupMidiWaveformMonitor(player) {
        if (player.waveformAnalysers?.left?.context === player.audioContext
            && player.waveformAnalysers?.right?.context === player.audioContext) {
            return player.waveformAnalysers;
        }
        const splitter = player.audioContext.createChannelSplitter(2);
        const merger = player.audioContext.createChannelMerger(2);
        const left = player.audioContext.createAnalyser();
        const right = player.audioContext.createAnalyser();
        for (const analyser of [left, right]) {
            analyser.fftSize = 1024;
            analyser.smoothingTimeConstant = 0.15;
        }
        splitter.connect(left, 0);
        splitter.connect(right, 1);
        left.connect(merger, 0, 0);
        right.connect(merger, 0, 1);
        player.gainNode.disconnect();
        player.gainNode.connect(splitter);
        merger.connect(player.audioContext.destination);
        player.waveformAnalysers = {left, right};
        return player.waveformAnalysers;
    }

    setLiveWaveformSource(analysers) {
        this.liveWaveformAnalysers = analysers || null;
        if (analysers) {
            this.liveWaveformData = {
                amplitude: {
                    left: new Uint8Array(analysers.left.fftSize),
                    right: new Uint8Array(analysers.right.fftSize),
                },
                frequency: {
                    left: new Uint8Array(analysers.left.frequencyBinCount),
                    right: new Uint8Array(analysers.right.frequencyBinCount),
                },
            };
        } else {
            this.liveWaveformData = null;
        }
        this.liveWaveformPaused = false;
        if (this.liveWaveformFrame !== null) cancelAnimationFrame(this.liveWaveformFrame);
        this.liveWaveformFrame = null;
        this.drawLiveWaveform();
    }

    freezeLiveWaveform() {
        if (this.liveWaveformFrame !== null) cancelAnimationFrame(this.liveWaveformFrame);
        this.liveWaveformFrame = null;
        this.liveWaveformPaused = true;
        this.drawLiveWaveform();
    }

    toggleLiveWaveformMode() {
        this.liveWaveformMode = this.liveWaveformMode === 'amplitude' ? 'frequency' : 'amplitude';
        const label = this.liveWaveformMode === 'amplitude' ? 'Amplitude' : 'Frequency';
        const nextMode = this.liveWaveformMode === 'amplitude' ? 'frequency spectrum' : 'amplitude waveform';
        this.$('liveWaveModeLabel').textContent = label;
        this.$('liveWaveCanvas').setAttribute('aria-label', `Live output left and right ${label.toLowerCase()} views. Activate to view left and right ${nextMode}.`);
        this.drawLiveWaveform();
    }

    restoreLiveWaveformSource() {
        const player = this.timidityPlayer;
        if (player?.isPlaying && !player.isPaused && player.waveformAnalysers) {
            this.setLiveWaveformSource(player.waveformAnalysers);
            return;
        }
        if (this.audio.source && this.audio.analysers) {
            this.setLiveWaveformSource(this.audio.analysers);
            return;
        }
        this.setLiveWaveformSource(null);
    }

    drawLiveStereoVuMeter() {
        const canvas = this.$('liveStereoVuMeter');
        if (!canvas) return;
        const context = canvas.getContext('2d');
        if (!context) return;

        const width = canvas.width;
        const height = canvas.height;
        context.clearRect(0, 0, width, height);
        context.fillStyle = '#0a0e14';
        context.fillRect(0, 0, width, height);

        const calculateLevel = values => {
            if (!values || values.length === 0) return 0;
            let peak = 0;
            let sumSquares = 0;
            for (const value of values) {
                const sample = (value - 128) / 128;
                peak = Math.max(peak, Math.abs(sample));
                sumSquares += sample * sample;
            }
            const rms = Math.sqrt(sumSquares / values.length);
            return Math.max(0, Math.min(1, Math.max(rms * 2.2, peak * 0.88)));
        };

        const amplitude = this.liveWaveformData
            ? this.liveWaveformData.amplitude
            : null;
        const leftLevel = calculateLevel(amplitude ? amplitude.left : null);
        const rightLevel = calculateLevel(amplitude ? amplitude.right : null);

        this.liveVuPeakLeft = Math.max(leftLevel, this.liveVuPeakLeft * 0.985);
        this.liveVuPeakRight = Math.max(rightLevel, this.liveVuPeakRight * 0.985);

        const segmentCount = 18;
        const segmentGap = 2;
        const segmentHeight =
            (height - segmentGap * (segmentCount + 1)) / segmentCount;
        const channelWidth = 10;
        const channelLeftX = 5;
        const channelRightX = width - channelWidth - 5;

        const drawChannel = (level, peak, x) => {
            const filled = Math.round(level * segmentCount);
            for (let i = 0; i < segmentCount; i++) {
                const ratio = i / (segmentCount - 1);
                let color = '#22c55e';
                if (ratio >= VU_DANGER_LEVEL) color = '#ef4444';
                else if (ratio >= VU_WARNING_LEVEL) color = '#eab308';
                const y = height - segmentGap -
                    (i + 1) * (segmentHeight + segmentGap) +
                    segmentGap;
                context.fillStyle = i < filled
                    ? color
                    : 'rgba(148, 163, 184, 0.18)';
                context.fillRect(x, y, channelWidth, segmentHeight);
            }
            const peakY = height - Math.max(0, Math.min(1, peak)) * height;
            context.fillStyle = peak >= VU_DANGER_LEVEL
                ? '#ef4444'
                : peak >= VU_WARNING_LEVEL
                    ? '#eab308'
                    : '#f8fafc';
            context.fillRect(x - 1, peakY, channelWidth + 2, 2);
        };

        drawChannel(leftLevel, this.liveVuPeakLeft, channelLeftX);
        drawChannel(rightLevel, this.liveVuPeakRight, channelRightX);
        canvas.setAttribute('aria-valuetext',
            `Left ${Math.round(leftLevel * 100)}%, Right ${Math.round(rightLevel * 100)}%`);
    }

    drawLiveWaveform() {
        if (this.liveWaveformFrame !== null) {
            cancelAnimationFrame(this.liveWaveformFrame);
            this.liveWaveformFrame = null;
        }
        if (document.hidden) return;
        const canvas = this.$('liveWaveCanvas');
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const pixelRatio = window.devicePixelRatio || 1;
        const width = Math.max(1, Math.round(rect.width * pixelRatio));
        const height = Math.max(1, Math.round(rect.height * pixelRatio));
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }

        const context = canvas.getContext('2d');
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

        const analysers = this.liveWaveformAnalysers;
        const data = this.liveWaveformData
            ? this.liveWaveformData[this.liveWaveformMode]
            : null;
        if (analysers && data) {
            if (!this.liveWaveformPaused) {
                analysers.left.getByteTimeDomainData(this.liveWaveformData.amplitude.left);
                analysers.right.getByteTimeDomainData(this.liveWaveformData.amplitude.right);
                analysers.left.getByteFrequencyData(this.liveWaveformData.frequency.left);
                analysers.right.getByteFrequencyData(this.liveWaveformData.frequency.right);
            }
            this.drawLiveStereoVuMeter();
            const laneHeight = rect.height / 2;
            const channels = [
                {label: 'L', data: data.left, color: '#58a6ff'},
                {label: 'R', data: data.right, color: '#3fb950'},
            ];
            context.strokeStyle = '#30363d';
            context.lineWidth = 1;
            context.beginPath();
            context.moveTo(0, laneHeight);
            context.lineTo(rect.width, laneHeight);
            context.stroke();

            for (let channelIndex = 0; channelIndex < channels.length; channelIndex++) {
                const channel = channels[channelIndex];
                const top = channelIndex * laneHeight;
                context.fillStyle = channel.color;
                context.font = '10px sans-serif';
                context.fillText(channel.label, 5, top + 11);

                if (this.liveWaveformMode === 'amplitude') {
                    const center = top + laneHeight / 2;
                    const amplitude = laneHeight * 0.38;
                    context.strokeStyle = channel.color;
                    context.lineWidth = 1.5;
                    context.beginPath();
                    for (let index = 0; index < channel.data.length; index++) {
                        const x = index / (channel.data.length - 1) * rect.width;
                        const sample = (channel.data[index] - 128) / 128;
                        const y = center - sample * amplitude;
                        if (index === 0) context.moveTo(x, y);
                        else context.lineTo(x, y);
                    }
                    context.stroke();
                } else {
                    context.fillStyle = channel.color;
                    const barWidth = rect.width / channel.data.length;
                    const maxHeight = laneHeight - 4;
                    for (let index = 0; index < channel.data.length; index++) {
                        const barHeight = channel.data[index] / 255 * maxHeight;
                        context.fillRect(
                            index * barWidth,
                            top + laneHeight - barHeight,
                            Math.max(1, barWidth - 1),
                            barHeight
                        );
                    }
                }
            }
            if (this.liveWaveformPaused) {
                this.liveWaveformFrame = null;
            } else {
                this.liveWaveformFrame = requestAnimationFrame(() => {
                    this.liveWaveformFrame = null;
                    this.drawLiveWaveform();
                });
            }
        } else {
            this.liveVuPeakLeft = 0;
            this.liveVuPeakRight = 0;
            this.drawLiveStereoVuMeter();
            this.liveWaveformFrame = null;
        }
    }

    clearMidiInstrumentList() {
        this.midiInstrumentList.clear();
        this.midiInstrumentFiles.clear();
        this.midiChannelPrograms.clear();
        this.clearActiveMidiNotes();
        this.renderMidiInstrumentList();
    }

    setMidiChannels(channels) {
        this.midiChannelsUsed = [...new Set(channels)]
            .filter(channel => Number.isInteger(channel) && channel >= 0 && channel < 16)
            .sort((a, b) => a - b);
        for (const channel of this.midiChannelsUsed) {
            if (channel === 9) continue;
            const program = this.timidityPlayer?.getProgram(channel, 0);
            if (Number.isInteger(program) && program >= 0 && program < this.lib.melodic.length) {
                this.midiChannelPrograms.set(channel, program);
            }
        }
        const nextStates = new Map();
        for (const channel of this.midiChannelsUsed) {
            nextStates.set(channel, this.midiChannelStates.get(channel) || {mute: false, solo: false});
        }
        this.midiChannelStates = nextStates;
        this.renderMidiChannelList();
        this.applyMidiChannelMix();
    }

    renderMidiChannelList() {
        const mixer = this.$('midiChannelMixer');
        const list = this.$('midiChannelList');
        list.replaceChildren();
        mixer.hidden = this.midiChannelStates.size === 0;
        const mixerButton = this.$('btnMidiMixer');
        mixerButton.disabled = this.midiChannelsUsed.length === 0 || !this.timidityPlayer?.songPtr;

        for (const channel of this.midiChannelsUsed) {
            const state = this.midiChannelStates.get(channel);
            const item = document.createElement('li');
            item.className = 'midi-channel-row';
            item.dataset.channel = String(channel);
            const name = document.createElement('span');
            name.className = 'midi-channel-name';
            const indicator = document.createElement('span');
            indicator.className = 'midi-note-indicator';
            indicator.classList.toggle('is-playing', this.activeMidiChannelNotes.has(channel));
            indicator.setAttribute('aria-label', this.activeMidiChannelNotes.has(channel)
                ? 'Channel has active notes'
                : 'No active notes');
            const label = document.createElement('span');
            label.className = 'midi-channel-label';
            const instrumentName = channel === 9
                ? 'Drums'
                : this.lib.melodic[this.midiChannelPrograms.get(channel) ?? 0]?.name;
            label.textContent = channel === 9
                ? 'Channel 9 (Drums)'
                : `Channel ${channel} (${instrumentName || 'Unknown instrument'})`;
            name.append(indicator, label);

            const controls = document.createElement('span');
            controls.className = 'midi-channel-controls';
            for (const [control, label] of [['mute', 'M'], ['solo', 'S']]) {
                const button = document.createElement('button');
                const pressed = state[control];
                button.type = 'button';
                button.className = 'channel-toggle';
                button.dataset.channel = String(channel);
                button.dataset.control = control;
                button.setAttribute('aria-pressed', String(pressed));
                button.setAttribute('aria-label', `${control === 'mute' ? 'Mute' : 'Solo'} ${name.textContent}`);
                button.title = `${control === 'mute' ? 'Mute' : 'Solo'} ${name.textContent}`;
                button.textContent = label;
                controls.append(button);
            }
            item.append(name, controls);
            list.appendChild(item);
        }
        this.syncMidiMixerChannelToggles();
    }

    syncMidiMixerChannelToggles() {
        const list = this.$('midiMixerChannelList');
        if (!list) return;

        for (const button of list.querySelectorAll('button[data-channel][data-control]')) {
            const state = this.midiChannelStates.get(Number(button.dataset.channel));
            const control = button.dataset.control;
            if (!state || !['mute', 'solo'].includes(control)) continue;
            button.setAttribute('aria-pressed', String(state[control]));
        }
    }

    getMidiMixerTick() {
        const player = this.timidityPlayer;
        if (!player?.songPtr) return 0;
        if (player.isPlaying && Number.isFinite(this.midiTick)) return this.midiTick;

        const seekValue = Number(this.$('midiSeek').value);
        const progress = Number.isFinite(seekValue)
            ? Math.max(0, Math.min(1000, seekValue)) / 1000
            : 0;
        const seconds = progress * this.midiDuration;
        return player.timeToTick(seconds);
    }

    getMidiMixerInstrumentSelection(channel) {
        if (channel === 9) {
            const drum = [...this.midiInstrumentList.values()]
                .filter(instrument => instrument.type === 'drum')
                .sort((a, b) => a.program - b.program)[0]
                || this.lib.drums[0];
            if (!drum) return null;
            const program = Number.isInteger(drum.program) ? drum.program : drum.note;
            return Number.isInteger(program)
                ? {type: 'drum', program, name: drum.name}
                : null;
        }

        const program = this.midiChannelPrograms.get(channel) ?? 0;
        const instrument = this.lib.melodic[program];
        return instrument ? {type: 'melodic', program, name: instrument.name} : null;
    }

    updateMidiMixerInstrument(channel, button, channelLabel) {
        const channelItem = this.$('midiMixerChannelList')?.querySelector(
            `.midi-mixer-channel[data-channel="${channel}"]`
        );
        const iconButton = button || this.$('midiMixerChannelList')?.querySelector(
            `.midi-mixer-channel[data-channel="${channel}"] .midi-mixer-instrument-button`
        );
        const label = channelLabel || channelItem?.querySelector('.midi-mixer-channel-name');
        if (!iconButton) return;

        const instrument = this.getMidiMixerInstrumentSelection(channel);
        if (!instrument) {
            iconButton.disabled = true;
            iconButton.title = 'No instrument is available for this channel';
            iconButton.setAttribute('aria-label', iconButton.title);
            delete iconButton.dataset.type;
            delete iconButton.dataset.program;
            if (label) {
                label.textContent = `Channel ${channel} · Unknown instrument`;
                label.title = label.textContent;
            }
        } else {
            const code = String(instrument.program).padStart(3, '0');
            const description = instrument.type === 'drum'
                ? `Drum note ${code} — ${instrument.name}`
                : `Program ${code} — ${instrument.name}`;
            iconButton.disabled = false;
            iconButton.dataset.type = instrument.type;
            iconButton.dataset.program = String(instrument.program);
            iconButton.title = description;
            iconButton.setAttribute('aria-label', `Select ${description} in the instrument editor`);
            iconButton.innerHTML = getMidiIcon(instrument.program, channel);
            if (label) {
                label.textContent = `Channel ${channel} · ${instrument.name}`;
                label.title = label.textContent;
            }
        }

        if (label) {
            for (const toggle of channelItem?.querySelectorAll('button[data-control]') || []) {
                const action = toggle.dataset.control === 'mute' ? 'Mute' : 'Solo';
                toggle.setAttribute('aria-label', `${action} ${label.textContent}`);
                toggle.title = `${action} ${label.textContent}`;
            }
        }
        this.updateMidiMixerEqualizerButton(channel);
    }

    updateMidiMixerEqualizerButton(channel, button) {
        const equalizerButton = button || this.$('midiMixerChannelList')?.querySelector(
            `.midi-mixer-channel[data-channel="${channel}"] .midi-mixer-equalizer-button`
        );
        if (!equalizerButton) return;

        const instrument = this.getMidiMixerInstrumentSelection(channel);
        const preset = instrument
            ? this.getInstrumentPreset(instrument.type, instrument.program)
            : null;
        equalizerButton.disabled =
            !preset || !Object.prototype.hasOwnProperty.call(preset, 'graphicEqualizer');
        if (instrument) {
            equalizerButton.setAttribute(
                'aria-label',
                `Open Graphic Equalizer for channel ${channel} (${instrument.name})`
            );
            equalizerButton.title = `Open Graphic Equalizer for channel ${channel} (${instrument.name})`;
        }
    }

    selectMidiMixerInstrument(channel) {
        const instrument = this.getMidiMixerInstrumentSelection(channel);
        if (!instrument) {
            const message = `No instrument is available for MIDI channel ${channel}.`;
            this.$('midiStatus').textContent = message;
            this.log(message, 'err');
            return false;
        }

        this.selectInstrument(instrument.type, instrument.program);
        const selector = `.inst[data-type="${instrument.type}"][data-midi="${instrument.program}"]`;
        document.querySelector(selector)?.scrollIntoView({block: 'nearest'});
        return true;
    }

    openMidiMixer() {
        const player = this.timidityPlayer;
        if (!player?.songPtr || this.midiChannelsUsed.length === 0) return;

        const tick = this.getMidiMixerTick();
        const channelValues = this.getMidiMixerChannelValues(tick, true);
        if (!channelValues) return;
        const list = this.$('midiMixerChannelList');
        list.replaceChildren();

        for (const {channel, volume, expression, pan} of channelValues) {
            const item = document.createElement('li');
            item.className = 'midi-mixer-channel';
            item.dataset.channel = String(channel);

            const channelInfo = document.createElement('div');
            channelInfo.className = 'midi-mixer-channel-info';
            const indicator = document.createElement('span');
            indicator.className = 'midi-note-indicator';
            indicator.classList.toggle('is-playing', this.activeMidiChannelNotes.has(channel));
            indicator.setAttribute('aria-label', this.activeMidiChannelNotes.has(channel)
                ? 'Channel has active notes'
                : 'No active notes');
            const instrumentButton = document.createElement('button');
            instrumentButton.type = 'button';
            instrumentButton.className = 'icon-btn midi-mixer-instrument-button';
            instrumentButton.dataset.channel = String(channel);
            instrumentButton.addEventListener('click', () => this.selectMidiMixerInstrument(channel));
            const equalizerButton = document.createElement('button');
            equalizerButton.type = 'button';
            equalizerButton.className = 'channel-toggle midi-mixer-channel-toggle midi-mixer-equalizer-button';
            const equalizerIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            equalizerIcon.classList.add('midi-mixer-equalizer-icon');
            equalizerIcon.setAttribute('viewBox', '0 0 24 24');
            equalizerIcon.setAttribute('aria-hidden', 'true');
            equalizerIcon.setAttribute('focusable', 'false');
            const equalizerPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            equalizerPath.setAttribute('d', 'M4 21v-7m0-4V3m8 18v-9m0-4V3m8 18v-5m0-4V3M2 14h4m4-6h4m4 8h4');
            equalizerIcon.appendChild(equalizerPath);
            equalizerButton.appendChild(equalizerIcon);
            equalizerButton.setAttribute('aria-label', `Open Graphic Equalizer for channel ${channel}`);
            equalizerButton.title = `Open Graphic Equalizer for channel ${channel}`;
            equalizerButton.addEventListener('click', () => {
                if (this.selectMidiMixerInstrument(channel)) this.openGraphicEqualizer();
            });
            const channelLabel = document.createElement('span');
            channelLabel.className = 'midi-mixer-channel-name';
            channelLabel.textContent = channel === 9 ? 'Channel 9 · Drums' : `Channel ${channel}`;
            channelInfo.append(indicator, instrumentButton, equalizerButton, channelLabel);
            this.updateMidiMixerInstrument(channel, instrumentButton, channelLabel);
            this.updateMidiMixerEqualizerButton(channel, equalizerButton);

            const channelToggles = document.createElement('span');
            channelToggles.className = 'midi-mixer-channel-toggles';
            const channelState = this.midiChannelStates.get(channel);
            for (const [control, label] of [['mute', 'M'], ['solo', 'S']]) {
                const button = document.createElement('button');
                const pressed = channelState[control];
                button.type = 'button';
                button.className = 'channel-toggle midi-mixer-channel-toggle';
                button.dataset.channel = String(channel);
                button.dataset.control = control;
                button.setAttribute('aria-pressed', String(pressed));
                button.setAttribute('aria-label', `${control === 'mute' ? 'Mute' : 'Solo'} ${channelLabel.textContent}`);
                button.title = `${control === 'mute' ? 'Mute' : 'Solo'} ${channelLabel.textContent}`;
                button.textContent = label;
                channelToggles.appendChild(button);
            }
            channelInfo.appendChild(channelToggles);
            item.appendChild(channelInfo);

            for (const {controller, name, value} of [
                {controller: 7, name: 'Volume', value: volume},
                {controller: 11, name: 'Expression', value: expression},
                {controller: 10, name: 'Pan', value: pan},
            ]) {
                const control = document.createElement('div');
                control.className = 'midi-mixer-control';

                const label = document.createElement('label');
                label.classList.add('midi-mixer-control-label');
                label.htmlFor = `midiMixerControl_${controller}_${channel}`;
                label.textContent = name;

                const slider = document.createElement('input');
                slider.id = label.htmlFor;
                slider.type = 'range';
                slider.min = '0';
                slider.max = '127';
                slider.step = '1';
                slider.value = String(value);
                slider.dataset.channel = String(channel);
                slider.dataset.controller = String(controller);
                slider.setAttribute('aria-label', `${channelLabel.textContent} ${name.toLowerCase()}`);

                const output = document.createElement('output');
                output.id = `midiMixerValue_${controller}_${channel}`;
                output.htmlFor = slider.id;
                output.value = String(value);
                output.textContent = String(value);

                control.append(label, slider, output);
                item.appendChild(control);
            }
            list.appendChild(item);
        }

        this.showDialogCentered(this.$('midiMixerDialog'));
    }

    getMidiMixerChannelValues(tick, useSavedValues = false) {
        const player = this.timidityPlayer;
        if (!player?.songPtr) return null;

        const channelValues = this.midiChannelsUsed.map(channel => ({
            channel,
            volume: player.getVolume(channel, tick),
            expression: player.getExpression(channel, tick),
            pan: player.getPan(channel, tick),
        }));
        for (const {channel, volume, expression, pan} of channelValues) {
            for (const [name, value] of [['volume', volume], ['expression', expression], ['pan', pan]]) {
                if (!Number.isInteger(value) || value < 0 || value > 127) {
                    const message = `Could not read ${name} for MIDI channel ${channel} at tick ${tick}.`;
                    this.$('midiStatus').textContent = message;
                    this.log(message, 'err');
                    return null;
                }
            }
        }
        if (useSavedValues) {
            for (const values of channelValues) {
                const savedValues = this.midiMixerControllerValues.get(values.channel);
                if (!savedValues) continue;
                values.volume = savedValues.get(7) ?? values.volume;
                values.expression = savedValues.get(11) ?? values.expression;
                values.pan = savedValues.get(10) ?? values.pan;
            }
        }
        return channelValues;
    }

    updateMidiMixerProgramsAtTick(tick) {
        const player = this.timidityPlayer;
        if (!player?.songPtr) return;

        const channelPrograms = this.midiChannelsUsed.map(channel => ({
            channel,
            program: player.getProgram(channel, tick),
        }));
        const invalid = channelPrograms.find(({program}) =>
            !Number.isInteger(program) || program < 0 || program > 127
        );
        if (invalid) {
            const message = `Could not read instrument program for MIDI channel ${invalid.channel} at tick ${tick}.`;
            this.$('midiStatus').textContent = message;
            this.log(message, 'err');
            return;
        }

        const changedChannels = [];
        for (const {channel, program} of channelPrograms) {
            if (this.midiChannelPrograms.get(channel) !== program) {
                changedChannels.push(channel);
            }
            this.midiChannelPrograms.set(channel, program);
        }
        if (changedChannels.length === 0) return;

        this.renderMidiChannelList();
        for (const channel of changedChannels) {
            this.updateMidiMixerInstrument(channel);
        }
    }

    setMidiMixerControllerValue(channel, controller, value) {
        const numericValue = Number(value);
        if (!Number.isInteger(channel) || channel < 0 || channel > 15
            || ![7, 10, 11].includes(controller)
            || !Number.isFinite(numericValue)) return;

        const clampedValue = Math.max(0, Math.min(127, Math.round(numericValue)));
        let channelValues = this.midiMixerControllerValues.get(channel);
        if (!channelValues) {
            channelValues = new Map();
            this.midiMixerControllerValues.set(channel, channelValues);
        }
        channelValues.set(controller, clampedValue);

        const slider = this.$(`midiMixerControl_${controller}_${channel}`);
        const output = this.$(`midiMixerValue_${controller}_${channel}`);
        if (!slider || !output) return;

        slider.value = String(clampedValue);
        output.value = String(clampedValue);
        output.textContent = String(clampedValue);
    }

    handleMidiMixerControllerInput(event) {
        const slider = event.target.closest('input[type="range"][data-channel][data-controller]');
        if (!slider) return;

        const channel = Number(slider.dataset.channel);
        const controller = Number(slider.dataset.controller);
        const value = Number(slider.value);
        this.setMidiMixerControllerValue(channel, controller, value);
        if (this.timidityPlayer?.songPtr) {
            const eventType = controller === 7
                ? this.timidityPlayer.ME_MAINVOLUME
                : controller === 10
                    ? this.timidityPlayer.ME_PAN
                    : this.timidityPlayer.ME_EXPRESSION;
            this.timidityPlayer.sendEvent(eventType, channel, value);
        }
    }

    resetMidiMixerControllers() {
        this.syncMidiMixerControllersAtTick(this.getMidiMixerTick());
    }

    syncMidiMixerControllersAtTick(tick) {
        const player = this.timidityPlayer;
        if (!player?.songPtr) return;

        const channelValues = this.getMidiMixerChannelValues(tick);
        if (!channelValues) return;

        for (const {channel, volume, expression, pan} of channelValues) {
            this.setMidiMixerControllerValue(channel, 7, volume);
            this.setMidiMixerControllerValue(channel, 11, expression);
            this.setMidiMixerControllerValue(channel, 10, pan);
            player.sendEvent(player.ME_MAINVOLUME, channel, volume);
            player.sendEvent(player.ME_EXPRESSION, channel, expression);
            player.sendEvent(player.ME_PAN, channel, pan);
        }
    }

    handleMidiSeekInput(event, otherSeek) {
        if (!this.midiData || !this.midiDuration) return;
        this.midiSeeking = true;
        this.clearActiveMidiNotes();
        this.midiPosition = Number(event.target.value) / 1000 * this.midiDuration;
        this.midiTick = this.timidityPlayer?.songPtr
            ? this.timidityPlayer.timeToTick(this.midiPosition)
            : 0;
        this.updateMidiMixerValuesAtTick(this.midiTick);
        for (const id of ['midiSeek', 'midiMixerSeek', 'graphicEqualizerSeek', 'midiClippingSeek']) {
            this.$(id).value = event.target.value;
        }
        otherSeek.value = event.target.value;
        this.updateMidiPlaybackUI();
    }

    updateMidiMixerValuesAtTick(tick) {
        this.updateMidiMixerProgramsAtTick(tick);
        const channelValues = this.getMidiMixerChannelValues(tick);
        if (!channelValues) return;

        for (const {channel, volume, expression, pan} of channelValues) {
            this.setMidiMixerControllerValue(channel, 7, volume);
            this.setMidiMixerControllerValue(channel, 11, expression);
            this.setMidiMixerControllerValue(channel, 10, pan);
        }
    }

    commitMidiSeek() {
        this.midiSeeking = false;
        if (this.timidityPlayer?.songPtr) {
            this.timidityPlayer.seek(this.midiPosition);
            this.midiTick = this.timidityPlayer.timeToTick(this.midiPosition);
            this.syncMidiMixerControllersAtTick(this.midiTick);
        }
        this.updateMidiPlaybackUI();
    }

    toggleMidiChannelControl(channel, control) {
        const state = this.midiChannelStates.get(channel);
        if (!state || !['mute', 'solo'].includes(control)) return;
        state[control] = !state[control];
        this.clearActiveMidiNotes();
        this.renderMidiChannelList();
        this.applyMidiChannelMix();
    }

    isMidiChannelAudible(channel) {
        const hasSolo = [...this.midiChannelStates.values()].some(state => state.solo);
        const state = this.midiChannelStates.get(channel);
        return state ? !state.mute && (!hasSolo || state.solo) : !hasSolo;
    }

    applyMidiChannelMix() {
        const player = this.timidityPlayer;
        if (!player || !player.songPtr) return;
        const hasSolo = [...this.midiChannelStates.values()].some(state => state.solo);
        for (const channel of this.midiChannelsUsed) {
            const state = this.midiChannelStates.get(channel);
            player.setChannelMute(channel, state.mute || (hasSolo && !state.solo));
        }
    }

    handleMidiNoteOn({channel, pitch}) {
        if (!this.isMidiChannelAudible(channel)) return;
        const type = channel === 9 ? 'drum' : 'melodic';
        const program = type === 'drum' ? pitch : (this.midiChannelPrograms.get(channel) ?? 0);
        const instrumentKey = `${type}:${program}`;
        const noteKey = `${channel}:${pitch}`;
        const owners = this.activeMidiNoteOwners.get(noteKey) || [];
        owners.push(instrumentKey);
        this.activeMidiNoteOwners.set(noteKey, owners);

        let pitches = this.activeMidiInstrumentNotes.get(instrumentKey);
        if (!pitches) {
            pitches = new Map();
            this.activeMidiInstrumentNotes.set(instrumentKey, pitches);
        }
        pitches.set(pitch, (pitches.get(pitch) || 0) + 1);
        let channelPitches = this.activeMidiChannelNotes.get(channel);
        if (!channelPitches) {
            channelPitches = new Map();
            this.activeMidiChannelNotes.set(channel, channelPitches);
        }
        channelPitches.set(pitch, (channelPitches.get(pitch) || 0) + 1);
        this.updateMidiChannelIndicator(channel);
        this.updateMidiInstrumentIndicator(instrumentKey);
    }

    handleMidiNoteOff({channel, pitch}) {
        const noteKey = `${channel}:${pitch}`;
        const owners = this.activeMidiNoteOwners.get(noteKey);
        if (!owners || owners.length === 0) return;

        const instrumentKey = owners.pop();
        if (owners.length === 0) this.activeMidiNoteOwners.delete(noteKey);

        const pitches = this.activeMidiInstrumentNotes.get(instrumentKey);
        const count = pitches && pitches.get(pitch);
        if (count === 1) pitches.delete(pitch);
        else if (count > 1) pitches.set(pitch, count - 1);
        if (pitches && pitches.size === 0) this.activeMidiInstrumentNotes.delete(instrumentKey);
        const channelPitches = this.activeMidiChannelNotes.get(channel);
        const channelCount = channelPitches && channelPitches.get(pitch);
        if (channelCount === 1) channelPitches.delete(pitch);
        else if (channelCount > 1) channelPitches.set(pitch, channelCount - 1);
        if (channelPitches && channelPitches.size === 0) this.activeMidiChannelNotes.delete(channel);
        this.updateMidiChannelIndicator(channel);
        this.updateMidiInstrumentIndicator(instrumentKey);
    }

    clearActiveMidiNotes() {
        const instrumentKeys = new Set([
            ...this.activeMidiInstrumentNotes.keys(),
            ...this.midiInstrumentList.keys(),
        ]);
        const channels = new Set([
            ...this.activeMidiChannelNotes.keys(),
            ...this.midiChannelsUsed,
        ]);
        this.activeMidiNoteOwners.clear();
        this.activeMidiInstrumentNotes.clear();
        this.activeMidiChannelNotes.clear();
        for (const channel of channels) {
            this.updateMidiChannelIndicator(channel);
        }
        for (const instrumentKey of instrumentKeys) {
            this.updateMidiInstrumentIndicator(instrumentKey);
        }
    }

    updateMidiChannelIndicator(channel) {
        const isActive = this.activeMidiChannelNotes.has(channel);
        for (const listId of ['midiChannelList', 'midiMixerChannelList']) {
            const indicator = this.$(listId)?.querySelector(
                `[data-channel="${channel}"] .midi-note-indicator`
            );
            if (!indicator) continue;
            indicator.classList.toggle('is-playing', isActive);
            indicator.setAttribute('aria-label', isActive
                ? 'Channel has active notes'
                : 'No active notes');
        }
    }

    updateMidiInstrumentIndicator(instrumentKey) {
        const item = this.midiInstrumentElements.get(instrumentKey);
        if (!item) return;

        const pitches = this.activeMidiInstrumentNotes.get(instrumentKey);
        const activePitches = pitches ? [...pitches.keys()].sort((a, b) => a - b) : [];
        const button = item.querySelector('.midi-instrument-link');
        const indicator = item.querySelector('.midi-note-indicator');
        const isActive = activePitches.length > 0;
        button.classList.toggle('is-playing', isActive);
        button.title = isActive ? `Playing pitch: ${activePitches.join(', ')}` : '';
        indicator.setAttribute('aria-label', isActive
            ? `Active pitch ${activePitches.join(', ')}`
            : 'No active notes');
    }

    trackMidiInstrument(isDrum, program, bank, render = true) {
        const type = isDrum ? 'drum' : 'melodic';
        const instrument = isDrum
            ? this.lib.findDrum(program)
            : this.lib.melodic[program];
        if (!instrument) return;
        const key = `${type}:${program}`;
        this.midiInstrumentList.set(key, {
            type,
            program,
            bank,
            name: instrument.name,
            loaded: this.midiInstrumentList.get(key)?.loaded ?? false,
        });
        if (render) this.renderMidiInstrumentList();
    }

    markMidiInstrumentLoaded(file) {
        const key = this.midiInstrumentFiles.get(file);
        const instrument = key && this.midiInstrumentList.get(key);
        if (!instrument || instrument.loaded) return;

        instrument.loaded = true;
        const item = this.midiInstrumentElements.get(key);
        if (!item) return;

        item.classList.remove('is-loading');
        item.classList.add('is-loaded');
        item.setAttribute('aria-busy', 'false');
    }

    renderMidiInstrumentList() {
        this.midiInstrumentElements.clear();
        const lists = {
            melodic: this.$('midiMelodicInstrumentList'),
            drum: this.$('midiDrumInstrumentList'),
        };
        for (const [type, list] of Object.entries(lists)) {
            if (!list) continue;
            list.replaceChildren();
            const instruments = [...this.midiInstrumentList.values()]
                .filter(instrument => instrument.type === type)
                .sort((a, b) => a.program - b.program);
            if (instruments.length === 0) {
                const empty = document.createElement('li');
                empty.className = 'midi-instrument-empty';
                empty.textContent = this.midiInstrumentList.size === 0
                    ? 'No MIDI loaded.'
                    : `No ${type === 'drum' ? 'drum kit' : 'melodic'} instruments used.`;
                list.appendChild(empty);
                continue;
            }

            for (const instrument of instruments) {
                const item = document.createElement('li');
                item.className = 'midi-instrument-item';
                item.classList.toggle('is-loading', !instrument.loaded);
                item.classList.toggle('is-loaded', Boolean(instrument.loaded));
                item.setAttribute('aria-busy', String(!instrument.loaded));
                item.dataset.instrumentKey = `${type}:${instrument.program}`;
                this.midiInstrumentElements.set(`${type}:${instrument.program}`, item);
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'midi-instrument-link';
                const indicator = document.createElement('span');
                indicator.className = 'midi-note-indicator';
                indicator.setAttribute('aria-label', 'No active notes');
                const name = document.createElement('span');
                name.className = 'midi-instrument-name';
                name.textContent = type === 'drum'
                    ? `Drum ${String(instrument.program).padStart(3, '0')} - ${instrument.name}`
                    : `${String(instrument.program).padStart(3, '0')} - ${instrument.name}`;
                button.append(indicator, name);
                button.addEventListener('click', () => {
                    this.selectInstrument(type, instrument.program);
                    const selector = `.inst[data-type="${type}"][data-midi="${instrument.program}"]`;
                    document.querySelector(selector)?.scrollIntoView({block: 'nearest'});
                });
                item.appendChild(button);
                list.appendChild(item);
                this.updateMidiInstrumentIndicator(`${type}:${instrument.program}`);
            }
        }
    }

    buildMidiTimidityConfig() {
        const lines = ['dir /gus-patch', '', 'bank 0'];
        this.lib.melodic.forEach(({name}, program) => {
            const file = `${String(program).padStart(3, '0')}_${this.slugify(name)}.pat`;
            const pan = this.getPresetPanValue(this.getInstrumentPreset('melodic', program, 0));
            lines.push(`${program} melodic/${file}${pan === null ? '' : ` pan=${pan}`}`);
        });
        lines.push('', 'drumset 0');
        this.lib.drums.forEach(({note, name}) => {
            const file = `drum_${String(note).padStart(2, '0')}_${this.slugify(name)}.pat`;
            const pan = this.getPresetPanValue(this.getInstrumentPreset('drum', note, 0));
            lines.push(`${note} drums/${file}${pan === null ? '' : ` pan=${pan}`}`);
        });
        return lines.join('\n');
    }

    getPresetPanValue(preset) {
        if (!preset || !Object.prototype.hasOwnProperty.call(preset, 'pan') || preset.pan === null) {
            return null;
        }
        if (!Number.isInteger(preset.pan) || preset.pan < 0 || preset.pan > 127) {
            throw new Error('Preset pan must be an integer from 0 to 127, or null.');
        }
        return preset.pan;
    }

    updatePlayerInstrumentPanning(type, midi, bankNumber, preset) {
        const player = this.timidityPlayer;
        if (!player) return;
        if (!Number.isInteger(bankNumber) || bankNumber < 0 || bankNumber > 127) {
            throw new RangeError('The player panning API only supports banks from 0 to 127.');
        }

        const isDrum = type === 'drum';
        const pan = this.getPresetPanValue(preset) ?? 64;
        const methodName = isDrum ? 'setDrumPanning' : 'setMelodyPanning';
        if (typeof player[methodName] !== 'function') {
            throw new Error(`TimidityPlayer.${methodName}() is unavailable.`);
        }
        player[methodName](bankNumber, Number(midi), pan);
    }

    buildMidiPatch(
        isDrum,
        program,
        presetOverride = this.getInstrumentPreset(isDrum ? 'drum' : 'melodic', program),
        bankNumber = null
    ) {
        const type = isDrum ? 'drum' : 'melodic';
        const selectedBank = bankNumber == null
            ? type === this.currentType && Number(program) === Number(this.currentMidi)
                ? this.currentBank
                : 0
            : bankNumber;
        const state = this.getInstrumentGeneratorState(type, program, selectedBank);
        const {name, zones} = this.buildMidiPatchData(
            isDrum,
            program,
            presetOverride,
            null,
            state,
            selectedBank
        );
        return GusPatchEncoder.encode({
            name,
            samples: zones.map(({sample}) => sample),
        });
    }

    getMelodicZoneRootFrequency(preset, state, rootNote) {
        const presetRootFrequency = Number(preset && preset.frequency);
        const referenceFrequency = Number.isFinite(presetRootFrequency) && presetRootFrequency > 0
            ? presetRootFrequency
            : 441;
        const tuningRatio = state.root / referenceFrequency;
        return ProjectPatchGenerator.midiPitchToFrequency(rootNote) * tuningRatio;
    }

    generateWasmSampleData({
        isDrum,
        program,
        preset,
        pitchFrom,
        pitchTo,
        rootFrequency,
        sampleRate,
        duration,
        bankNumber = 0,
    }) {
        if (!this.wasmGenerator || !this.wasmGeneratorModule) {
            throw new Error('The WASM patch generator is not initialized.');
        }
        const type = isDrum ? 'drum' : 'melodic';
        const instrument = this.getFactoryInstrument(type, program, bankNumber)
            || (isDrum ? this.lib.findDrum(program) : this.lib.melodic[program]);
        if (!instrument) {
            throw new Error(`Unknown ${type} instrument ${program} in bank ${bankNumber}.`);
        }
        const name = instrument.name;
        const shortName = (instrument.shortName || name).slice(0, 16);
        const description = instrument.description || name;
        const presetCollection = this.getFactoryPresetCollection(type);
        const masterGain = presetCollection && Number.isFinite(presetCollection.gain)
            ? presetCollection.gain
            : isDrum ? this.lib.drumMasterGain : this.lib.melodicMasterGain;
        const output = this.wasmGenerator.generatePatch({
            preset,
            name,
            shortName,
            description,
            masterGain,
            isDrum,
            program,
            pitchFrom,
            pitchTo,
            rootFrequency,
            sampleRate,
            duration,
            usePresetDuration: false,
            sampleRateHzInHeader: true,
        });
        const patch = this.wasmGeneratorModule.decodeGeneratedPatch(output.bytes, {
            description,
            shortName,
        });
        const decodedSample = patch.instruments[0].layers[0].samples[0];
        const generator = this.wasmGeneratorModule.WasmPatchGenerator;
        const bytesPerSample = 2;
        if (!(decodedSample.modes & generator.MODE_16BIT)
            || decodedSample.pcm.length % bytesPerSample !== 0) {
            throw new Error('The WASM generator returned an unsupported sample format.');
        }
        const sampleView = new DataView(
            decodedSample.pcm.buffer,
            decodedSample.pcm.byteOffset,
            decodedSample.pcm.byteLength
        );
        const pcm16 = new Int16Array(decodedSample.pcm.length / bytesPerSample);
        const pcm = new Float32Array(pcm16.length);
        const isUnsigned = Boolean(decodedSample.modes & generator.MODE_UNSIGNED_PCM);
        for (let index = 0; index < pcm16.length; index++) {
            const value = isUnsigned
                ? sampleView.getUint16(index * bytesPerSample, true) - 0x8000
                : sampleView.getInt16(index * bytesPerSample, true);
            pcm16[index] = value;
            pcm[index] = value / 0x8000;
        }
        if (decodedSample.loopStart % bytesPerSample !== 0
            || decodedSample.loopEnd % bytesPerSample !== 0) {
            throw new Error('The WASM generator returned misaligned sample loop points.');
        }
        const loopStart = decodedSample.loopStart / bytesPerSample;
        const loopEnd = decodedSample.loopEnd / bytesPerSample;
        const loop = Boolean(decodedSample.modes & generator.MODE_LOOP);
        const rendered = {
            pcm,
            length: pcm.length,
            loopStart,
            loopEnd,
            loop,
            SR: decodedSample.sampleRate,
            naturalFreq: decodedSample.rootFreq / 1000
                * 2 ** ((isDrum ? 0 : (preset.tuningOffsetCents ?? 0)) / 1200),
        };
        const sample = {
            ...decodedSample,
            name: this.slugify(name).slice(0, 7) || 'PATCH',
            pcm,
            pcm16,
            loopStart,
            loopEnd,
            isLoop: loop,
            sustainLoop: preset.sustainLoop !== false,
            sampleRateHzInHeader: true,
        };
        return {sample, rendered};
    }

    buildMidiPatchData(
        isDrum,
        program,
        presetOverride = this.getInstrumentPreset(isDrum ? 'drum' : 'melodic', program),
        zoneIndex = null,
        stateOverride = null,
        bankNumber = null
    ) {
        const type = isDrum ? 'drum' : 'melodic';
        const selectedBank = bankNumber == null
            ? type === this.currentType && Number(program) === Number(this.currentMidi)
                ? this.currentBank
                : 0
            : bankNumber;
        const state = stateOverride
            || this.getInstrumentGeneratorState(type, program, selectedBank);
        const sampleRate = state.sampleRate;

        if (isDrum) {
            const drum = this.getFactoryInstrument('drum', program, selectedBank)
                || this.lib.findDrum(program);
            if (!drum) throw new Error(`Unknown drum note ${program}.`);
            const {note, name} = drum;
            const [{pitchFrom, pitchTo}] = ProjectPatchGenerator.getPitchRanges(true, note);
            const lowFreq = Math.floor(ProjectPatchGenerator.midiPitchToFrequency(pitchFrom) * 1000);
            const highFreq = Math.ceil(ProjectPatchGenerator.midiPitchToFrequency(pitchTo) * 1000);
            const basePreset = presetOverride;
            const presetDuration = Number(basePreset && basePreset.duration);
            const duration = state.durationCustomized || !Number.isFinite(presetDuration) || presetDuration <= 0
                ? state.duration
                : Math.min(3, Math.max(0.05, presetDuration));
            const preset = {...basePreset, duration};
            const renderSampleRate = this.getDrumRenderSampleRate(preset, sampleRate);
            const generated = this.generateWasmSampleData({
                isDrum: true,
                program: note,
                preset,
                pitchFrom: 0,
                pitchTo: 127,
                rootFrequency: state.root,
                sampleRate: renderSampleRate,
                duration,
                bankNumber: selectedBank,
            });
            return {
                name: this.slugify(name).slice(0, 15) || `drum${note}`,
                zones: [{
                    keyRange: [note, note],
                    rootKey: note,
                    sample: {
                        ...generated.sample,
                        name: this.slugify(name).slice(0, 7) || 'PATCH',
                        rootFreq: Math.round(state.root * 1000),
                        scaleFreq: note,
                        sampleRate: generated.rendered.SR,
                        lowFreq,
                        highFreq,
                        sampleRateHzInHeader: true,
                    },
                }],
                preview: generated.rendered,
            };
        }

        const instrument = this.getFactoryInstrument('melodic', program, selectedBank)
            || this.lib.melodic[program];
        if (!instrument) throw new Error(`Unknown melodic program ${program}.`);
        const {name} = instrument;
        const preset = this.presetWithWaveform(presetOverride, state.wave);
        const sampleName = this.slugify(name).slice(0, 5);
        const ranges = ProjectPatchGenerator.getPitchRanges(false, program, preset);
        const indices = zoneIndex === null
            ? ranges.map((_range, index) => index)
            : [zoneIndex];
        const previewIndex = ranges.findIndex(
            range => range.pitchFrom <= 60 && range.pitchTo >= 60
        );
        let preview = null;
        const zones = indices.map(index => {
            const range = ranges[index];
            const rootNote = Math.round((range.pitchFrom + range.pitchTo) / 2);
            const rootFrequency = this.getMelodicZoneRootFrequency(preset, state, rootNote);
            const zoneSampleRate = ProjectPatchGenerator.getSampleRateForFundamental(
                sampleRate,
                rootFrequency
            );
            const generated = this.generateWasmSampleData({
                isDrum: false,
                program,
                preset,
                pitchFrom: range.pitchFrom,
                pitchTo: range.pitchTo,
                rootFrequency,
                sampleRate: zoneSampleRate,
                duration: state.duration,
                bankNumber: selectedBank,
            });
            const {sample, rendered} = generated;
            if (index === previewIndex) preview = rendered;
            return {
                keyRange: [range.pitchFrom, range.pitchTo],
                rootKey: sample.scaleFreq,
                sample: {
                    ...sample,
                    name: `${sampleName}${String(index + 1).padStart(2, '0')}`,
                    sampleRate: zoneSampleRate,
                    sustainLoop: preset.sustainLoop !== false,
                    lowFreq: Math.floor(ProjectPatchGenerator.midiPitchToFrequency(range.pitchFrom) * 1000),
                    highFreq: Math.ceil(ProjectPatchGenerator.midiPitchToFrequency(range.pitchTo) * 1000),
                    sampleRateHzInHeader: true,
                },
            };
        });
        return {
            name: this.slugify(name).slice(0, 15) || `gm${program}`,
            zones,
            preview,
        };
    }

    async buildMidiPatchDataInChunks(
        isDrum,
        program,
        preset,
        state,
        shouldCancel = () => false,
        onZoneRendered = null,
        bankNumber = null
    ) {
        const type = isDrum ? 'drum' : 'melodic';
        const selectedBank = bankNumber == null
            ? type === this.currentType && Number(program) === Number(this.currentMidi)
                ? this.currentBank
                : 0
            : bankNumber;
        const ranges = isDrum
            ? [null]
            : ProjectPatchGenerator.getPitchRanges(false, program, preset);
        const result = {name: null, zones: [], preview: null};
        for (let index = 0; index < ranges.length; index++) {
            if (shouldCancel()) throw new Error('Preset rendering was cancelled.');
            const zoneData = this.buildMidiPatchData(
                isDrum,
                program,
                preset,
                isDrum ? null : index,
                state,
                selectedBank
            );
            result.name = zoneData.name;
            result.zones.push(...zoneData.zones);
            if (zoneData.preview) result.preview = zoneData.preview;
            if (onZoneRendered) onZoneRendered(zoneData, index, ranges.length);
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        if (shouldCancel()) throw new Error('Preset rendering was cancelled.');
        return result;
    }

    async openMidiFileDb() {
        if (this.midiFileDb) return this.midiFileDb;
        if (this.midiFileDbReady) return this.midiFileDbReady;
        if (!window.indexedDB) throw new Error('IndexedDB is not available in this browser.');

        this.midiFileDbReady = new Promise((resolve, reject) => {
            const request = indexedDB.open(MIDI_FILE_DB_NAME);
            request.onupgradeneeded = () => {
                if (!request.result.objectStoreNames.contains(MIDI_FILE_DB_STORE)) {
                    request.result.createObjectStore(MIDI_FILE_DB_STORE);
                }
            };
            request.onsuccess = () => {
                this.midiFileDb = request.result;
                resolve(this.midiFileDb);
            };
            request.onerror = () => {
                this.midiFileDbReady = null;
                reject(request.error || new Error('Could not open MIDI file storage.'));
            };
        });
        return this.midiFileDbReady;
    }

    async openPatchCacheDb() {
        if (this.patchCacheDb) return this.patchCacheDb;
        if (this.patchCacheDbReady) return this.patchCacheDbReady;
        if (!window.indexedDB) throw new Error('IndexedDB is not available in this browser.');

        this.patchCacheDbReady = new Promise((resolve, reject) => {
            const request = indexedDB.open(PATCH_CACHE_DB_NAME, 1);
            request.onupgradeneeded = () => {
                if (!request.result.objectStoreNames.contains(PATCH_CACHE_DB_STORE)) {
                    request.result.createObjectStore(PATCH_CACHE_DB_STORE);
                }
            };
            request.onsuccess = () => {
                this.patchCacheDb = request.result;
                this.patchCacheDb.onversionchange = () => {
                    this.patchCacheDb.close();
                    this.patchCacheDb = null;
                    this.patchCacheDbReady = null;
                };
                resolve(this.patchCacheDb);
            };
            request.onerror = () => {
                this.patchCacheDbReady = null;
                reject(request.error || new Error('Could not open patch cache storage.'));
            };
        });
        return this.patchCacheDbReady;
    }

    async saveLastMidiFile(file) {
        const db = await this.openMidiFileDb();
        const record = {
            name: file.name,
            type: file.type,
            lastModified: file.lastModified,
            data: await file.arrayBuffer(),
        };
        await new Promise((resolve, reject) => {
            const transaction = db.transaction(MIDI_FILE_DB_STORE, 'readwrite');
            transaction.objectStore(MIDI_FILE_DB_STORE).put(record, LAST_MIDI_FILE_KEY);
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error || new Error('Could not save MIDI file.'));
            transaction.onabort = () => reject(transaction.error || new Error('MIDI file save was aborted.'));
        });
    }

    async restoreLastMidiFile() {
        const clearGeneration = this.midiFileClearGeneration;
        try {
            const db = await this.openMidiFileDb();
            const record = await new Promise((resolve, reject) => {
                const transaction = db.transaction(MIDI_FILE_DB_STORE, 'readonly');
                const request = transaction.objectStore(MIDI_FILE_DB_STORE).get(LAST_MIDI_FILE_KEY);
                request.onsuccess = () => resolve(request.result || null);
                request.onerror = () => reject(request.error || new Error('Could not read saved MIDI file.'));
            });
            if (clearGeneration !== this.midiFileClearGeneration) return;
            if (!record) return;
            if (typeof record.name !== 'string' || !(record.data instanceof ArrayBuffer)) {
                throw new Error('The saved MIDI file data is invalid.');
            }

            const file = new File([record.data], record.name, {
                type: record.type || 'audio/midi',
                lastModified: record.lastModified || Date.now(),
            });
            await this.startMidiFileLoad({target: {files: [file], value: ''}});
        } catch (error) {
            this.$('midiStatus').textContent = `Saved MIDI restore failed: ${error.message}`;
            this.log(`Saved MIDI restore failed: ${error.message}`, 'err');
        }
    }

    startMidiFileLoad(event) {
        if (this.midiFileClearing) {
            if (event.target) event.target.value = '';
            return Promise.resolve();
        }
        const loadPromise = this.loadMidiFile(event);
        this.midiFileLoadPromises.add(loadPromise);
        loadPromise.then(
            () => this.midiFileLoadPromises.delete(loadPromise),
            () => this.midiFileLoadPromises.delete(loadPromise)
        );
        return loadPromise;
    }

    async deleteLastMidiFile() {
        const db = await this.openMidiFileDb();
        await new Promise((resolve, reject) => {
            const transaction = db.transaction(MIDI_FILE_DB_STORE, 'readwrite');
            transaction.objectStore(MIDI_FILE_DB_STORE).delete(LAST_MIDI_FILE_KEY);
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error || new Error('Could not clear the saved MIDI file.'));
            transaction.onabort = () => reject(transaction.error || new Error('MIDI file removal was aborted.'));
        });
    }

    async clearMidiFile() {
        if (this.midiFileClearing || this.midiRenderInProgress) return;
        this.midiFileClearGeneration++;
        this.invalidateMidiClippingAnalysis();
        const button = this.$('btnClearMidi');
        this.midiFileClearing = true;
        button.disabled = true;
        this.$('btnChooseMidi').disabled = true;
        this.$('midiFile').disabled = true;

        try {
            this.stopMidiPlayback();
            await Promise.all(this.midiFileLoadPromises);

            this.stopMidiPlayback();
            if (this.timidityPlayer) {
                this.timidityPlayer.lastMidiData = null;
                this.timidityPlayer.tempoMap = null;
                this.timidityPlayer.midiInfo = {};
                this.timidityPlayer.totalDuration = 0;
            }
            this.midiData = null;
            this.midiFileName = '';
            this.midiDuration = 0;
            this.midiPosition = 0;
            this.midiTick = 0;
            this.midiSeeking = false;
            this.midiChannelsUsed = [];
            this.midiChannelStates.clear();
            this.midiMixerControllerValues.clear();
            this.clearMidiInstrumentList();
            this.renderMidiChannelList();
            this.$('midiFile').value = '';
            this.$('midiFileName').textContent = 'No file selected';
            this.hideMidiInstrumentProgress();
            this.updateMidiPlaybackUI();

            try {
                await this.deleteLastMidiFile();
                this.$('midiStatus').textContent =
                    'Select a MIDI file to play with the generated GM bank.';
                this.log('Loaded and saved MIDI file cleared.', 'ok');
            } catch (error) {
                this.$('midiStatus').textContent =
                    `MIDI cleared for this session, but saved file removal failed: ${error.message}`;
                this.log(`Saved MIDI file removal failed: ${error.message}`, 'err');
            }
        } catch (error) {
            this.$('midiStatus').textContent = `Could not clear MIDI file: ${error.message}`;
            this.log(`MIDI file clear failed: ${error.message}`, 'err');
        } finally {
            this.midiFileClearing = false;
            this.$('btnChooseMidi').disabled = false;
            this.$('midiFile').disabled = false;
            button.disabled = this.midiRenderInProgress;
            this.updateMidiPlaybackUI();
        }
    }

    async loadMidiFile(event) {
        const file = event.target.files && event.target.files[0];
        if (!file) return;

        this.invalidateMidiClippingAnalysis();
        this.clearMidiInstrumentList();
        this.midiChannelsUsed = [];
        this.midiChannelStates.clear();
        this.renderMidiChannelList();
        this.midiFileName = file.name;
        this.$('midiFileName').textContent = file.name;
        const status = this.$('midiStatus');
        status.textContent = 'Initializing TimidityPlayer...';
        this.hideMidiInstrumentProgress();
        this.showMidiFileLoadProgress();
        this.midiData = null;
        this.midiDuration = 0;
        this.midiPosition = 0;
        this.midiTick = 0;
        this.updateMidiPlaybackUI();

        try {
            const player = await this.ensureTimidityPlayer();
            const midiData = new Uint8Array(await file.arrayBuffer());
            const midi = this.parseMidiStemSource(midiData, {allowFormatTwo: true});
            this.setMidiChannels(midi.channelsUsed);
            status.textContent = `Loading ${file.name}...`;
            player.loadedPatches.clear();
            this.collectingMidiInstruments = true;
            let loaded;
            try {
                loaded = await player.load(midiData);
            } finally {
                this.collectingMidiInstruments = false;
            }
            if (!loaded) throw new Error('Could not load this MIDI file.');

            this.midiData = midiData;
            this.midiDuration = player.totalDuration || this.midiDuration;
            this.midiPosition = 0;
            player.setVolume(this.getMidiVolume());
            this.updateMidiPlaybackUI();
            status.textContent = midi.ignoredTrailingBytes
                ? `Ready: ${file.name} (ignored ${midi.ignoredTrailingBytes} trailing bytes after declared tracks)`
                : `Ready: ${file.name}`;
            this.scheduleMidiInstrumentProgressHide();
            try {
                await this.saveLastMidiFile(file);
            } catch (error) {
                this.log(`Could not remember MIDI file for reload: ${error.message}`, 'err');
            }
        } catch (error) {
            this.hideMidiInstrumentProgress();
            this.clearMidiInstrumentList();
            this.midiChannelsUsed = [];
            this.midiChannelStates.clear();
            this.renderMidiChannelList();
            status.textContent = `MIDI load failed: ${error.message}`;
            this.log(`MIDI load failed: ${error.message}`, 'err');
            this.updateMidiPlaybackUI();
        } finally {
            if (event.target) event.target.value = '';
        }
    }

    async setMidiMode(mode) {
        if (!['file', 'sequencer', 'controller'].includes(mode) || mode === this.midiMode) return;
        if (this.midiMode === 'controller') this.disconnectMidiControllerInput();
        if (mode !== 'file'
            && this.timidityPlayer?.songPtr
            && (this.timidityPlayer.isPlaying || this.timidityPlayer.isPaused)) {
            this.stopMidiPlayback();
        }
        if (mode !== 'sequencer' && this.sequencerPlaying) this.stopMidiSequencer();

        this.midiMode = mode;
        const isFileMode = mode === 'file';
        const isSequencerMode = mode === 'sequencer';
        const modes = [
            ['file', 'btnMidiFileMode', 'midiFileMode'],
            ['sequencer', 'btnMidiSequencerMode', 'midiSequencerMode'],
            ['controller', 'btnMidiControllerMode', 'midiControllerMode'],
        ];
        for (const [modeName, buttonId, panelId] of modes) {
            const active = mode === modeName;
            this.$(panelId).hidden = !active;
            this.$(buttonId).classList.toggle('active', active);
            this.$(buttonId).setAttribute('aria-selected', String(active));
        }
        this.$('midiStatus').textContent = isFileMode
            ? (this.midiData ? `Ready: ${this.midiFileName}` : 'Select a MIDI file to play with the generated GM bank.')
            : isSequencerMode
                ? 'Select an instrument, then start the sequencer.'
                : this.midiControllerInput
                    ? `MIDI controller connected: ${this.midiControllerInput.name || 'Input'}`
                    : 'Connect a MIDI controller to play instruments in real time.';
        this.updateMidiPlaybackUI();
    }

    async toggleMidiControllerConnection() {
        if (this.midiControllerInput) {
            this.disconnectMidiControllerInput();
            return;
        }

        if (!navigator.requestMIDIAccess) {
            this.$('midiStatus').textContent = 'Web MIDI is not supported in this browser.';
            return;
        }

        try {
            this.$('midiStatus').textContent = 'Requesting MIDI access...';
            this.midiControllerAccess = this.midiControllerAccess
                || await navigator.requestMIDIAccess();
            this.midiControllerAccess.onstatechange = () => this.refreshMidiControllerInputs();
            this.refreshMidiControllerInputs();
            const inputSelect = this.$('midiControllerInput');
            if (!inputSelect.value && inputSelect.options.length > 1) {
                inputSelect.value = inputSelect.options[1].value;
            }
            if (!inputSelect.value) {
                this.$('midiStatus').textContent = 'No MIDI input devices found. Connect a controller, then try again.';
                return;
            }
            await this.connectMidiControllerInput();
        } catch (error) {
            this.$('midiStatus').textContent = `MIDI controller connection failed: ${error.message}`;
            this.log(`MIDI controller connection failed: ${error.message}`, 'err');
        }
    }

    refreshMidiControllerInputs() {
        const select = this.$('midiControllerInput');
        const selectedId = this.midiControllerInput?.id || select.value;
        const inputs = this.midiControllerAccess
            ? Array.from(this.midiControllerAccess.inputs.values())
            : [];
        select.replaceChildren();
        if (!inputs.length) {
            const option = document.createElement('option');
            option.value = '';
            option.textContent = this.midiControllerAccess
                ? 'No MIDI input devices found'
                : 'Enable MIDI access to list devices';
            select.appendChild(option);
            select.disabled = true;
            if (this.midiControllerInput) {
                this.disconnectMidiControllerInput();
                if (this.midiMode === 'controller') {
                    this.$('midiStatus').textContent = 'MIDI controller disconnected.';
                }
            }
            return;
        }

        for (const input of inputs) {
            const option = document.createElement('option');
            option.value = input.id;
            option.textContent = input.name || `MIDI Input ${input.id}`;
            option.selected = input.id === selectedId;
            select.appendChild(option);
        }
        select.disabled = false;
        if (selectedId && !inputs.some(input => input.id === selectedId)) {
            select.value = inputs[0].id;
        }
        if (this.midiControllerInput
            && !inputs.some(input => input.id === this.midiControllerInput.id)) {
            this.disconnectMidiControllerInput();
            if (this.midiMode === 'controller') {
                this.$('midiStatus').textContent = 'MIDI controller disconnected. Select an available input and connect again.';
            }
        }
    }

    async connectMidiControllerInput() {
        const input = this.midiControllerAccess?.inputs.get(this.$('midiControllerInput').value);
        if (!input) throw new Error('Select an available MIDI input device.');
        if (this.midiControllerInput?.id === input.id) return;
        this.disconnectMidiControllerInput();
        const player = await this.ensureTimidityPlayer();
        if (this.midiMode !== 'controller') return;

        const initialProgram = this.currentType === 'melodic' ? Number(this.currentMidi) : 0;
        this.midiControllerPrograms.fill(initialProgram);
        this.midiControllerBanks.fill(0);
        input.onmidimessage = event => this.handleMidiControllerMessage(event);
        this.midiControllerInput = input;
        this.$('btnMidiControllerConnect').textContent = 'Disconnect';
        this.$('midiStatus').textContent = `MIDI controller connected: ${input.name || 'Input'}.`;
        this.setLiveWaveformSource(player.waveformAnalysers);
    }

    disconnectMidiControllerInput() {
        if (this.midiControllerInput) this.midiControllerInput.onmidimessage = null;
        this.midiControllerInput = null;
        this.midiControllerActiveNotes.clear();
        this.midiControllerPendingNotes.clear();
        this.timidityPlayer?.panic();
        const button = this.$('btnMidiControllerConnect');
        if (button) button.textContent = 'Connect';
        this.restoreLiveWaveformSource();
    }

    syncMidiControllerProgramWithSelection() {
        if (this.midiMode !== 'controller' || !this.midiControllerInput
            || this.currentType !== 'melodic' || this.currentMidi == null) return;

        const program = Number(this.currentMidi);
        this.midiControllerPrograms.fill(program);
        for (let channel = 0; channel < this.midiControllerPrograms.length; channel++) {
            if (channel !== 9) this.timidityPlayer.sendEvent(this.timidityPlayer.ME_PROGRAM, channel, program);
        }
        this.log(`MIDI Controller instrument selection updated: program ${program} (${this.lib.melodic[program].name}) on melodic channels.`);
    }

    handleMidiControllerMessage(event) {
        if (this.midiMode !== 'controller' || !this.timidityPlayer) return;
        const data = event.data;
        if (!data || data.length < 2) return;
        const command = data[0] & 0xf0;
        const channel = data[0] & 0x0f;
        const a = data[1] & 0x7f;
        const b = (data[2] || 0) & 0x7f;
        const player = this.timidityPlayer;
        const eventTime = Number.isFinite(event.timeStamp) ? `${event.timeStamp.toFixed(1)}ms` : 'time unknown';

        if (command === 0x90 && b > 0) {
            const key = `${channel}:${a}`;
            if (this.midiControllerActiveNotes.has(key)) {
                this.log(`MIDI Controller ${eventTime}: repeated Note On ignored (channel ${channel}, note ${a}, velocity ${b}).`);
                return;
            }
            this.midiControllerActiveNotes.add(key);
            if (this.midiControllerPendingNotes.has(key)) {
                this.log(`MIDI Controller ${eventTime}: Note On queued behind pending load (channel ${channel}, note ${a}, velocity ${b}).`);
                return;
            }
            this.midiControllerPendingNotes.add(key);
            const program = this.midiControllerPrograms[channel];
            const bank = this.midiControllerBanks[channel];
            this.log(`MIDI Controller ${eventTime}: calling TimidityPlayer.noteOn(channel ${channel}, program ${program}, note ${a}, velocity ${b}, bank ${bank}).`);
            Promise.resolve(player.noteOn(channel, program, a, b, {bank})).then(() => {
                this.midiControllerPendingNotes.delete(key);
                if (!this.midiControllerActiveNotes.has(key)) {
                    this.log(`MIDI Controller ${eventTime}: calling TimidityPlayer.noteOff(channel ${channel}, note ${a}) after pending Note On completed.`);
                    player.noteOff(channel, a);
                } else {
                    this.log(`MIDI Controller ${eventTime}: TimidityPlayer.noteOn completed; note ${a} remains held.`);
                }
            }).catch(error => {
                this.midiControllerPendingNotes.delete(key);
                this.midiControllerActiveNotes.delete(key);
                this.$('midiStatus').textContent = `MIDI note failed: ${error.message}`;
                this.log(`MIDI Controller ${eventTime}: TimidityPlayer.noteOn failed for channel ${channel}, note ${a}: ${error.message}`, 'err');
                this.log(`MIDI controller note failed: ${error.message}`, 'err');
            });
        } else if (command === 0x80 || (command === 0x90 && b === 0)) {
            const key = `${channel}:${a}`;
            if (!this.midiControllerActiveNotes.delete(key)) {
                this.log(`MIDI Controller ${eventTime}: unmatched Note Off ignored (channel ${channel}, note ${a}).`);
                return;
            }
            if (!this.midiControllerPendingNotes.has(key)) {
                this.log(`MIDI Controller ${eventTime}: calling TimidityPlayer.noteOff(channel ${channel}, note ${a}).`);
                player.noteOff(channel, a);
            } else {
                this.log(`MIDI Controller ${eventTime}: Note Off received while Note On is pending; release will follow load (channel ${channel}, note ${a}).`);
            }
        } else if (command === 0xc0) {
            this.midiControllerPrograms[channel] = a;
            player.sendEvent(player.ME_PROGRAM, channel, a);
        } else if (command === 0xe0) {
            player.sendEvent(player.ME_PITCHWHEEL, channel, a, b);
        } else if (command === 0xb0) {
            if (a === 0) {
                this.midiControllerBanks[channel] = b;
            } else if (a === 7) {
                player.sendEvent(player.ME_MAINVOLUME, channel, b);
            } else if (a === 10) {
                player.sendEvent(player.ME_PAN, channel, b);
            } else if (a === 11) {
                player.sendEvent(player.ME_EXPRESSION, channel, b);
            } else if (a === 64) {
                player.sendEvent(player.ME_SUSTAIN, channel, b);
            } else if (a === 120 || a === 123) {
                const eventType = a === 120 ? player.ME_ALL_SOUNDS_OFF : player.ME_ALL_NOTES_OFF;
                player.sendEvent(eventType, channel, 0);
                for (const key of this.midiControllerActiveNotes) {
                    if (key.startsWith(`${channel}:`)) this.midiControllerActiveNotes.delete(key);
                }
            } else {
                player.sendEvent(player.ME_CONTROL_CHANGE, channel, a, b);
            }
        }
    }

    getMidiVolume() {
        return Math.max(0, Math.min(100, Number(this.$('midiVolume').value) || 0));
    }

    handleMidiVolumeInput() {
        const volume = this.getMidiVolume();
        this.$('midiVolumeValue').value = `${volume}%`;
        this.persistMidiVolumePreference(volume);
        if (this.timidityPlayer?.songPtr) this.timidityPlayer.setVolume(volume);
    }

    validateSequencerTempo() {
        const tempoInput = this.$('sequencerTempo');
        const tempo = Number(tempoInput.value);
        const valid = Number.isFinite(tempo) && tempo >= 40 && tempo <= 240;
        tempoInput.setCustomValidity(valid ? '' : 'Tempo must be between 40 and 240 BPM.');
        tempoInput.disabled = this.sequencerPlaying;
        this.$('btnSequencerPlay').disabled = this.sequencerPlaying
            ? !this.sequencerReady
            : !valid;
        return valid;
    }

    updateSequencerControls() {
        const isPlaying = this.sequencerPlaying && !this.sequencerPaused;
        this.$('sequencerPlayIcon').hidden = isPlaying;
        this.$('sequencerPauseIcon').hidden = !isPlaying;
        this.$('btnSequencerPlay').querySelector('span').textContent =
            !this.sequencerPlaying ? 'Play Sequence' : this.sequencerPaused ? 'Play' : 'Pause';
        this.$('btnSequencerStop').disabled = !this.sequencerPlaying;
        this.validateSequencerTempo();
        this.updateGraphicEqualizerTransportControls();
    }

    async startMidiSequencer() {
        if (this.sequencerPlaying || !this.validateSequencerTempo()) return;
        if (this.currentType == null || this.currentMidi == null) {
            this.$('midiStatus').textContent = 'Select an instrument before starting the sequencer.';
            return;
        }

        try {
            const player = await this.ensureTimidityPlayer();
            if (this.midiMode !== 'sequencer') return;
            this.sequencerPlaying = true;
            this.sequencerPaused = false;
            this.sequencerReady = false;
            this.sequencerMidiData = this.buildSequencerMidiData();
            this.updateSequencerControls();
            const generation = ++this.sequencerGeneration;
            this.$('midiStatus').textContent = `Sequencer playing: ${this.currentType} ${this.currentMidi}.`;
            await this.queueSequencerLoad(generation);
        } catch (error) {
            this.stopMidiSequencer();
            this.$('midiStatus').textContent = `Sequencer failed: ${error.message}`;
            this.log(`Sequencer failed: ${error.message}`, 'err');
        }
    }

    async toggleSequencerPause() {
        const player = this.timidityPlayer;
        if (!this.sequencerPlaying || !player?.songPtr) return;

        const resuming = this.sequencerPaused;
        try {
            if (resuming) {
                await player.resume();
                this.sequencerPaused = false;
                this.$('midiStatus').textContent = `Sequencer playing: ${this.currentType} ${this.currentMidi}.`;
            } else {
                this.sequencerPaused = true;
                player.pause();
                this.$('midiStatus').textContent = `Sequencer paused: ${this.currentType} ${this.currentMidi}.`;
            }
            this.updateSequencerControls();
        } catch (error) {
            if (resuming) this.sequencerPaused = true;
            this.updateSequencerControls();
            this.$('midiStatus').textContent = `Sequencer ${resuming ? 'resume' : 'pause'} failed: ${error.message}`;
            this.log(`Sequencer ${resuming ? 'resume' : 'pause'} failed: ${error.message}`, 'err');
        }
    }

    buildSequencerMidiData() {
        const isDrum = this.currentType === 'drum';
        const channel = isDrum ? 9 : 0;
        const program = isDrum ? 0 : Number(this.currentMidi);
        const pitches = isDrum ? [Number(this.currentMidi)] : [60, 62, 64, 65];
        const tempo = Number(this.$('sequencerTempo').value);
        const velocity = Math.max(1, Math.min(127, Number(this.$('sequencerVelocity').value) || 100));
        const ticksPerBeat = 480;
        const microsecondsPerBeat = Math.round(60000000 / tempo);
        const track = [];
        const writeDelta = delta => {
            const bytes = [delta & 0x7f];
            for (let value = delta >> 7; value > 0; value >>= 7) {
                bytes.unshift((value & 0x7f) | 0x80);
            }
            track.push(...bytes);
        };

        writeDelta(0);
        track.push(0xff, 0x51, 0x03,
            (microsecondsPerBeat >> 16) & 0xff,
            (microsecondsPerBeat >> 8) & 0xff,
            microsecondsPerBeat & 0xff);
        writeDelta(0);
        track.push(0xc0 | channel, program & 0x7f);

        for (let index = 0; index < pitches.length * 128; index++) {
            const pitch = pitches[index % pitches.length];
            writeDelta(0);
            track.push(0x90 | channel, pitch & 0x7f, velocity);
            writeDelta(ticksPerBeat);
            track.push(0x80 | channel, pitch & 0x7f, 0x40);
        }

        writeDelta(0);
        track.push(0xff, 0x2f, 0x00);
        const trackLength = track.length;
        const header = [
            0x4d, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06,
            0x00, 0x00, 0x00, 0x01, (ticksPerBeat >> 8) & 0xff, ticksPerBeat & 0xff,
            0x4d, 0x54, 0x72, 0x6b,
            (trackLength >>> 24) & 0xff, (trackLength >>> 16) & 0xff,
            (trackLength >>> 8) & 0xff, trackLength & 0xff,
        ];
        return new Uint8Array([...header, ...track]);
    }

    async restartMidiSequencer() {
        if (!this.sequencerPlaying || !this.sequencerMidiData) return;
        return this.queueSequencerLoad(this.sequencerGeneration);
    }

    scheduleSequencerPatternUpdate() {
        clearTimeout(this.sequencerUpdateTimer);
        this.sequencerUpdateTimer = setTimeout(() => {
            this.sequencerUpdateTimer = null;
            this.refreshSequencerPattern();
        }, 120);
    }

    refreshSequencerPattern(instrumentChanged = false) {
        if (!this.sequencerPlaying || this.midiMode !== 'sequencer') return;
        if (instrumentChanged) this.timidityPlayer?.panic();
        this.sequencerMidiData = this.buildSequencerMidiData();
        return this.queueSequencerLoad(++this.sequencerGeneration, true, instrumentChanged);
    }

    queueSequencerLoad(generation, preservePlayback = false, applyInstrument = false) {
        this.sequencerLoadPromise = this.sequencerLoadPromise.catch(() => {}).then(async () => {
            if (!this.sequencerPlaying || this.midiMode !== 'sequencer'
                || generation !== this.sequencerGeneration) return;

            const player = this.timidityPlayer;
            const pattern = this.sequencerMidiData;
            let updatedInPlace = false;
            if (preservePlayback && player.songPtr && player.isPlaying && !player.isPaused) {
                updatedInPlace = await player.updateMidiData(pattern);
            }
            if (!updatedInPlace) {
                if (player.songPtr) player.stop();
                const loaded = await player.load(pattern);
                if (!loaded) throw new Error('Could not load the sequencer pattern.');
            }

            if (!this.sequencerPlaying || this.midiMode !== 'sequencer'
                || generation !== this.sequencerGeneration) {
                if (!updatedInPlace && player.songPtr) player.stop();
                return;
            }
            if (applyInstrument && this.currentType === 'melodic') {
                player.sendEvent(player.ME_PROGRAM, 0, Number(this.currentMidi));
            }
            if (!updatedInPlace) player.play(0, {volume: this.getMidiVolume()});
            this.sequencerReady = true;
            this.$('midiStatus').textContent = `Sequencer playing: ${this.currentType} ${this.currentMidi}.`;
            this.updateSequencerControls();
        }).catch(error => {
            if (generation !== this.sequencerGeneration) return;
            this.stopMidiSequencer();
            this.$('midiStatus').textContent = `Sequencer failed: ${error.message}`;
            this.log(`Sequencer failed: ${error.message}`, 'err');
        });
        return this.sequencerLoadPromise;
    }

    stopMidiSequencer() {
        this.sequencerPlaying = false;
        this.sequencerPaused = false;
        this.sequencerReady = false;
        this.sequencerGeneration++;
        clearTimeout(this.sequencerUpdateTimer);
        this.sequencerUpdateTimer = null;
        this.sequencerMidiData = null;
        if (this.timidityPlayer?.songPtr) this.timidityPlayer.stop();
        this.updateSequencerControls();
        if (this.midiMode === 'sequencer') this.$('midiStatus').textContent = 'Sequencer stopped.';
    }

    async toggleMidiPlayback() {
        if (this.midiMode !== 'file' || !this.midiData) return;
        try {
            const player = await this.ensureTimidityPlayer();
            if (player.isPlaying && !player.isPaused) {
                player.pause();
                return;
            }
            if (player.isPaused) {
                await player.resume();
                this.updateMidiPlaybackUI();
                return;
            }
            if (!player.songPtr) {
                const loaded = await player.load(this.midiData);
                if (!loaded) throw new Error('Could not reload the MIDI file.');
            }
            player.play(this.midiPosition, {volume: this.getMidiVolume()});
            this.updateMidiPlaybackUI();
        } catch (error) {
            this.$('midiStatus').textContent = `MIDI playback failed: ${error.message}`;
            this.log(`MIDI playback failed: ${error.message}`, 'err');
        }
    }

    stopMidiPlayback() {
        if (this.timidityPlayer && this.timidityPlayer.songPtr) {
            this.timidityPlayer.stop();
        }
        this.midiPosition = 0;
        this.midiTick = 0;
        this.midiSeeking = false;
        this.updateMidiPlaybackUI();
    }

    invalidateMidiClippingAnalysis() {
        this.midiClippingGeneration++;
        this.midiClippingAnalysis = null;
        const dialog = this.$('midiClippingDialog');
        if (dialog.open) dialog.close();
        this.$('midiClippingBars').replaceChildren();
        this.$('midiClippingStatus').textContent = 'Load a MIDI file to analyze clipping.';
    }

    openMidiClippingDialog() {
        if (this.midiMode !== 'file' || !this.midiData || this.midiRenderInProgress) return;
        this.showDialogCentered(this.$('midiClippingDialog'));
        if (this.midiClippingAnalysis?.midiData === this.midiData) {
            this.renderMidiClippingAnalysis();
        } else {
            this.updateMidiClippingAnalysis();
        }
    }

    getMidiMeasureRanges(player, duration) {
        const measureMap = player.getTempoMap()?.measureMap;
        if (!Array.isArray(measureMap) || measureMap.length === 0 || !Number.isFinite(duration) || duration <= 0) {
            throw new Error('Could not determine MIDI measure boundaries.');
        }

        const lastTick = player.timeToTick(duration);
        const lastMeasure = player.tickToMeasure(lastTick);
        if (!Number.isFinite(lastMeasure) || lastMeasure < 1) {
            throw new Error('Could not determine the final MIDI measure.');
        }

        const boundaries = [0];
        for (let index = 0; index < measureMap.length; index++) {
            const segment = measureMap[index];
            const segmentMeasure = Number(segment.measure);
            const ticksPerMeasure = Number(segment.num) * Number(segment.ticksPerBeat);
            if (!Number.isFinite(segmentMeasure) || !Number.isFinite(ticksPerMeasure) || ticksPerMeasure <= 0) {
                throw new Error('The MIDI measure map contains invalid time-signature data.');
            }
            const nextSegment = measureMap[index + 1];
            for (let offset = 1; ; offset++) {
                const measure = segmentMeasure + offset;
                if (measure >= lastMeasure - 1e-8
                    || (nextSegment && measure > Number(nextSegment.measure) + 1e-8)) break;
                const tick = Number(segment.tick) + offset * ticksPerMeasure;
                const time = player.tickToTime(tick);
                if (!Number.isFinite(time) || time <= boundaries[boundaries.length - 1] + 1e-8) {
                    throw new Error(`Could not map MIDI measure ${measure} to a valid time.`);
                }
                if (time < duration - 1e-8) boundaries.push(time);
            }
        }
        boundaries.push(duration);

        return boundaries.slice(0, -1).map((startSeconds, index) => ({
            number: index + 1,
            startSeconds,
            endSeconds: boundaries[index + 1],
        }));
    }

    async analyzeMidiClippingWav(wavBlob, bars, duration) {
        if (!(wavBlob instanceof Blob)) throw new Error('TimidityPlayer returned no WAV data.');
        const buffer = await wavBlob.arrayBuffer();
        const view = new DataView(buffer);
        const readTag = offset => String.fromCharCode(
            view.getUint8(offset),
            view.getUint8(offset + 1),
            view.getUint8(offset + 2),
            view.getUint8(offset + 3)
        );
        if (buffer.byteLength < 12 || readTag(0) !== 'RIFF' || readTag(8) !== 'WAVE') {
            throw new Error('The offline render is not a valid RIFF/WAVE file.');
        }

        let format = null;
        let dataOffset = -1;
        let dataSize = 0;
        for (let offset = 12; offset + 8 <= view.byteLength;) {
            const chunkId = readTag(offset);
            const chunkSize = view.getUint32(offset + 4, true);
            const chunkDataOffset = offset + 8;
            if (chunkSize > view.byteLength - chunkDataOffset) {
                throw new Error(`The WAV ${chunkId} chunk is truncated.`);
            }
            if (chunkId === 'fmt ') {
                if (chunkSize < 16) throw new Error('The WAV format chunk is incomplete.');
                format = {
                    audioFormat: view.getUint16(chunkDataOffset, true),
                    channels: view.getUint16(chunkDataOffset + 2, true),
                    sampleRate: view.getUint32(chunkDataOffset + 4, true),
                    bitsPerSample: view.getUint16(chunkDataOffset + 14, true),
                };
            } else if (chunkId === 'data' && dataOffset < 0) {
                dataOffset = chunkDataOffset;
                dataSize = chunkSize;
            }
            offset = chunkDataOffset + chunkSize + (chunkSize & 1);
        }

        if (!format || dataOffset < 0) throw new Error('The WAV is missing its format or audio data.');
        if (format.audioFormat !== 1 || format.bitsPerSample !== 16
            || format.channels < 1 || format.sampleRate < 1) {
            throw new Error('Clipping analysis requires signed 16-bit PCM audio.');
        }

        const bytesPerFrame = format.channels * 2;
        const renderedFrames = Math.floor(dataSize / bytesPerFrame);
        const framesToAnalyze = Math.min(renderedFrames, Math.ceil(duration * format.sampleRate));
        const analyzedBars = bars.map(bar => ({...bar, peak: 0}));
        let barIndex = 0;

        for (let frame = 0; frame < framesToAnalyze && barIndex < analyzedBars.length; frame++) {
            const time = frame / format.sampleRate;
            while (barIndex < analyzedBars.length - 1 && time >= analyzedBars[barIndex].endSeconds) {
                barIndex++;
            }
            let framePeak = 0;
            const frameOffset = dataOffset + frame * bytesPerFrame;
            for (let channel = 0; channel < format.channels; channel++) {
                const sample = view.getInt16(frameOffset + channel * 2, true);
                framePeak = Math.max(framePeak, Math.abs(sample) / 32768);
            }
            analyzedBars[barIndex].peak = Math.max(analyzedBars[barIndex].peak, framePeak);
        }

        return {
            sampleRate: format.sampleRate,
            bars: analyzedBars.map(bar => ({
                ...bar,
                severity: bar.peak >= MIDI_CLIPPING_DANGER_LEVEL
                    ? 'clipping'
                    : bar.peak >= MIDI_CLIPPING_WARNING_LEVEL
                        ? 'near'
                        : 'safe',
            })),
        };
    }

    renderMidiClippingAnalysis() {
        const analysis = this.midiClippingAnalysis;
        const status = this.$('midiClippingStatus');
        const barsElement = this.$('midiClippingBars');
        barsElement.replaceChildren();
        if (!analysis || analysis.midiData !== this.midiData) {
            status.textContent = 'No clipping analysis is available for this MIDI file.';
            return;
        }

        const counts = {safe: 0, warning: 0, danger: 0};
        for (const bar of analysis.bars) {
            const level = bar.severity === 'clipping'
                ? 'danger'
                : bar.severity === 'near'
                    ? 'warning'
                    : 'safe';
            counts[level]++;
            const peakLevel = Math.max(0, Math.min(1, bar.peak));
            const peakPercent = (peakLevel * 100).toFixed(1);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `midi-clipping-bar ${bar.severity}`;
            button.style.setProperty('--midi-clipping-level', `${peakLevel * 100}%`);
            const levelFill = document.createElement('span');
            levelFill.className = 'midi-clipping-level-fill';
            levelFill.setAttribute('aria-hidden', 'true');
            const levelLabel = document.createElement('span');
            levelLabel.className = 'midi-clipping-level';
            levelLabel.textContent = `${peakPercent}%`;
            const measureLabel = document.createElement('span');
            measureLabel.className = 'midi-clipping-measure';
            measureLabel.textContent = String(bar.number);
            button.append(levelFill, levelLabel, measureLabel);
            button.dataset.startSeconds = String(bar.startSeconds);
            button.dataset.endSeconds = String(bar.endSeconds);
            button.title = `Measure ${bar.number}: ${peakPercent}% peak; seek to ${this.formatMidiTime(bar.startSeconds)}`;
            button.setAttribute(
                'aria-label',
                `Measure ${bar.number}, ${level}, ${peakPercent} percent peak. Seek to measure start.`
            );
            button.onclick = () => this.seekToMidiClippingBar(bar.startSeconds);
            barsElement.appendChild(button);
        }

        status.textContent =
            `Analysis complete at ${analysis.sampleRate.toLocaleString()} Hz. `
            + `${counts.safe} safe, ${counts.warning} warning, ${counts.danger} danger.`;
        this.updateMidiClippingPlayhead();
    }

    updateMidiClippingPlayhead() {
        if (!this.$('midiClippingDialog').open) return;
        const bars = this.$('midiClippingBars').querySelectorAll('.midi-clipping-bar');
        const position = Math.max(0, Math.min(this.midiDuration, this.midiPosition || 0));
        bars.forEach((bar, index) => {
            const start = Number(bar.dataset.startSeconds);
            const end = Number(bar.dataset.endSeconds);
            const isCurrent = position >= start
                && (position < end || (index === bars.length - 1 && position <= end));
            bar.classList.toggle('is-current-position', isCurrent);
            if (isCurrent) bar.setAttribute('aria-current', 'time');
            else bar.removeAttribute('aria-current');
        });
    }

    async seekToMidiClippingBar(startSeconds) {
        if (!this.midiData || this.midiMode !== 'file') return;
        const sourceMidi = this.midiData;
        try {
            const player = await this.ensureTimidityPlayer();
            if (this.midiData !== sourceMidi) return;
            if (!player.songPtr) {
                const loaded = await player.load(sourceMidi);
                if (!loaded) throw new Error('Could not reload the MIDI before seeking.');
            }
            if (this.midiData !== sourceMidi) return;
            this.midiPosition = Math.max(0, Math.min(this.midiDuration, startSeconds));
            this.clearActiveMidiNotes();
            this.commitMidiSeek();
            this.$('midiClippingDialog').close();
        } catch (error) {
            this.$('midiClippingStatus').textContent = `Could not seek to measure: ${error.message}`;
            this.log(`MIDI clipping map seek failed: ${error.message}`, 'err');
        }
    }

    async updateMidiClippingAnalysis() {
        if (this.midiMode !== 'file' || !this.midiData || this.midiRenderInProgress) return;
        const sourceMidi = this.midiData;
        const generation = this.midiClippingGeneration;
        let player = null;
        let resumePlayback = false;
        this.midiRenderInProgress = true;
        this.midiClippingAnalysisInProgress = true;
        this.$('btnUpdateMidiClipping').disabled = true;
        this.$('midiClippingStatus').textContent =
            `Preparing offline PCM render at ${MIDI_CLIPPING_SAMPLE_RATE.toLocaleString()} Hz...`;
        this.updateMidiPlaybackUI();

        try {
            player = await this.ensureTimidityPlayer();
            if (!player.lastMidiData) {
                const loaded = await player.load(sourceMidi);
                if (!loaded) throw new Error('Could not reload the MIDI for clipping analysis.');
            }
            const duration = Number(this.midiDuration)
                || Number(player.totalDuration)
                || Number(player.getTempoMap()?.totalSeconds)
                || 0;
            if (!Number.isFinite(duration) || duration <= 0) {
                throw new Error('MIDI duration is unavailable; clipping analysis cannot run.');
            }
            if (!this.midiDuration) {
                this.midiDuration = duration;
                this.updateMidiPlaybackUI();
            }
            resumePlayback = player.isPlaying && !player.isPaused;
            const bars = this.getMidiMeasureRanges(player, duration);
            const wav = await player.renderOffline({sampleRate: MIDI_CLIPPING_SAMPLE_RATE});
            const result = await this.analyzeMidiClippingWav(wav, bars, duration);
            if (generation !== this.midiClippingGeneration || this.midiData !== sourceMidi) return;

            this.midiClippingAnalysis = {
                midiData: sourceMidi,
                sampleRate: result.sampleRate,
                bars: result.bars,
            };
            this.renderMidiClippingAnalysis();
        } catch (error) {
            if (generation === this.midiClippingGeneration && this.midiData === sourceMidi) {
                this.$('midiClippingStatus').textContent = `Clipping analysis failed: ${error.message}`;
                this.log(`MIDI clipping analysis failed: ${error.message}`, 'err');
            }
        } finally {
            if (resumePlayback && player?.isPaused) {
                try {
                    await player.resume();
                } catch (error) {
                    if (generation === this.midiClippingGeneration) {
                        this.$('midiClippingStatus').textContent +=
                            ` Playback could not resume: ${error.message}`;
                    }
                    this.log(`MIDI playback resume failed after clipping analysis: ${error.message}`, 'err');
                }
            }
            this.midiClippingAnalysisInProgress = false;
            this.midiRenderInProgress = false;
            this.midiRenderOperation = '';
            this.midiRenderProgressRange = null;
            this.$('btnUpdateMidiClipping').disabled = !this.midiData;
            this.updateMidiPlaybackUI();
        }
    }

    openMidiRenderDialog() {
        if (this.midiMode !== 'file' || !this.midiData || this.midiRenderInProgress) return;
        const selection = this.$('midiRenderSelection');
        const list = this.$('midiRenderSelectionList');
        list.replaceChildren();
        this.midiRenderSelectionFormat = null;
        this.midiRenderSelectionItems = [];
        this.$('midiRenderSelectionError').hidden = true;
        selection.hidden = true;

        try {
            const midi = this.parseMidiStemSource(this.midiData, {allowFormatTwo: true});
            const channelPrograms = new Map();
            const trackChannelPrograms = new Map();
            for (const track of midi.tracks) {
                for (const event of track.events) {
                    if (event.command === 0xc && event.channel !== null) {
                        channelPrograms.set(event.channel, event.data[0]);
                        trackChannelPrograms.set(`${track.index}:${event.channel}`, event.data[0]);
                    }
                }
            }
            this.midiRenderSelectionFormat = midi.format;
            if (midi.format === 0) {
                this.midiRenderSelectionItems = midi.channelsUsed.map(channel => {
                    const instrumentName = this.getMidiRenderInstrumentName(
                        channel,
                        channelPrograms.get(channel) ?? 0
                    );
                    return {
                        index: channel,
                        checked: this.isMidiChannelAudible(channel),
                        label: `Channel ${channel}: ${instrumentName}`,
                    };
                });
                this.$('midiRenderSelectionTitle').textContent = 'Channels to render';
                this.$('midiRenderSelectionHelp').textContent =
                    'Choose MIDI channels to include. Channel names help identify each part.';
            } else if (midi.format === 1) {
                this.midiRenderSelectionItems = this.getMidiTrackChannelPairs(midi)
                    .map(({trackIndex, channel, trackName}) => {
                        const program = trackChannelPrograms.get(`${trackIndex}:${channel}`)
                            ?? channelPrograms.get(channel)
                            ?? 0;
                        const instrumentName = this.getMidiRenderInstrumentName(channel, program);
                        const trackLabel = `Track ${String(trackIndex + 1).padStart(2, '0')}${trackName ? `: ${trackName}` : ''}`;
                        const channelLabel = `Channel ${channel}: ${instrumentName}`;
                        return {
                            index: `${trackIndex}:${channel}`,
                            checked: this.isMidiChannelAudible(channel),
                            label: `${trackLabel} / ${channelLabel}`,
                        };
                    });
                this.$('midiRenderSelectionTitle').textContent = 'Track/channel pairs to render';
                this.$('midiRenderSelectionHelp').textContent =
                    'Each option isolates one channel within one track. Tempo and other track metadata are preserved.';
            }

            if (this.midiRenderSelectionItems.length > 0) {
                for (const item of this.midiRenderSelectionItems) {
                    const label = document.createElement('label');
                    label.className = 'midi-render-selection-item';
                    const checkbox = document.createElement('input');
                    checkbox.type = 'checkbox';
                    checkbox.checked = item.checked;
                    checkbox.dataset.renderIndex = String(item.index);
                    const text = document.createElement('span');
                    text.textContent = item.label;
                    label.append(checkbox, text);
                    list.append(label);
                }
                selection.hidden = false;
            }
        } catch (error) {
            const message = `Could not read MIDI render selections: ${error.message}`;
            this.$('midiStatus').textContent = message;
            this.log(message, 'err');
            return;
        }

        this.showDialogCentered(this.$('midiRenderDialog'));
    }

    getMidiRenderInstrumentName(channel, program) {
        if (channel === 9) return 'Drums';
        return this.lib.melodic[program]?.name
            || this.lib.melodic[0]?.name
            || 'Acoustic Grand Piano';
    }

    setMidiRenderSelectionChecked(checked) {
        this.$('midiRenderSelectionList')
            .querySelectorAll('input[type="checkbox"][data-render-index]')
            .forEach(input => {
                input.checked = checked;
            });
        this.$('midiRenderSelectionError').hidden = true;
    }

    getMidiRenderSelection() {
        if (this.midiRenderSelectionFormat !== 0 && this.midiRenderSelectionFormat !== 1) {
            return null;
        }
        if (this.midiRenderSelectionItems.length === 0) return null;
        const values = [...this.$('midiRenderSelectionList')
            .querySelectorAll('input[type="checkbox"][data-render-index]:checked')]
            .map(input => input.dataset.renderIndex);
        const selection = this.midiRenderSelectionFormat === 0
            ? {format: 0, indices: values.map(Number)}
            : {
                format: 1,
                trackChannels: values.map(value => {
                    const match = /^(\d+):(\d+)$/.exec(value);
                    if (!match) throw new Error('The selected MIDI track/channel pair is invalid.');
                    return {trackIndex: Number(match[1]), channel: Number(match[2])};
                }),
            };
        const selectionCount = this.midiRenderSelectionFormat === 0
            ? selection.indices.length
            : selection.trackChannels.length;
        if (selectionCount === 0) {
            this.$('midiRenderSelectionError').hidden = false;
            return selection;
        }
        return selection;
    }

    getMidiTrackChannelPairs(midi) {
        return midi.tracks.flatMap(track => {
            const trackName = typeof track.name === 'string' ? track.name.trim() : '';
            const displayName = /^(?:midi\s*)?(?:channel|ch\.?)\s*\d+$/i.test(trackName)
                ? ''
                : trackName;
            const channels = new Set(track.events
                .filter(event => event.command === 0x9 && event.data[1] > 0)
                .map(event => event.channel));
            return [...channels]
                .sort((a, b) => a - b)
                .map(channel => ({
                    trackIndex: track.index,
                    channel,
                    trackName: displayName,
                }));
        });
    }

    buildSelectedMidiRenderData(midi, selection) {
        if (!selection) return null;
        if (selection.format !== midi.format) {
            throw new Error('The MIDI format changed after opening render options.');
        }
        if (midi.format === 0) {
            const selectedChannels = new Set(selection.indices);
            if (!selection.indices.length
                || selectedChannels.size !== selection.indices.length
                || selection.indices.some(channel => !midi.channelsUsed.includes(channel))) {
                throw new Error('The selected MIDI channels are invalid.');
            }
            if (selectedChannels.size === midi.channelsUsed.length) return null;
            return this.buildMidiStemData(midi, {channels: selection.indices});
        }

        const availablePairs = this.getMidiTrackChannelPairs(midi)
            .map(({trackIndex, channel}) => `${trackIndex}:${channel}`);
        const selectedPairs = new Set(selection.trackChannels
            .map(({trackIndex, channel}) => `${trackIndex}:${channel}`));
        if (!selection.trackChannels.length
            || selectedPairs.size !== selection.trackChannels.length
            || selection.trackChannels.some(({trackIndex, channel}) =>
                !availablePairs.includes(`${trackIndex}:${channel}`))) {
            throw new Error('The selected MIDI track/channel pairs are invalid.');
        }
        if (selectedPairs.size === availablePairs.length) return null;
        return this.buildMidiStemData(midi, {trackChannels: selection.trackChannels});
    }

    confirmMidiRender() {
        const type = this.$('midiRenderType').value;
        const sampleRate = Number(this.$('midiRenderSampleRate').value);
        const trim = this.$('midiRenderTrim').checked;
        const selection = this.getMidiRenderSelection();
        const status = this.$('midiStatus');
        const selectionCount = !selection ? null : selection.format === 0
            ? selection.indices.length
            : selection.trackChannels.length;
        if (selection && selectionCount === 0) {
            const message = 'Select at least one MIDI channel or track/channel pair to render.';
            status.textContent = message;
            this.log(message, 'err');
            return;
        }
        if (!['mixed', 'mono', 'stereo'].includes(type)) {
            const message = `Unsupported MIDI render type: ${type}.`;
            status.textContent = message;
            this.log(message, 'err');
            return;
        }
        if (![44100, 48000, 96000].includes(sampleRate)) {
            const message = `Unsupported MIDI render sample rate: ${sampleRate}.`;
            status.textContent = message;
            this.log(message, 'err');
            return;
        }

        this.$('midiRenderDialog').close();
        if (type === 'mixed') {
            this.renderMidiToWav(sampleRate, trim, selection);
        } else {
            this.renderMidiStemsToFlac(type, sampleRate, trim, selection);
        }
    }

    async renderMidiToWav(
        sampleRate = this.timidityPlayer?.sampleRate || 48000,
        trim = false,
        selection = null
    ) {
        if (this.midiMode !== 'file' || !this.midiData || this.midiRenderInProgress) return;
        this.midiRenderInProgress = true;
        this.midiRenderOperation = `WAV ${sampleRate} Hz${trim ? ' with trim' : ''}`;
        this.midiRenderProgressRange = {
            start: 0,
            span: 95,
            label: `Rendering WAV at ${sampleRate} Hz${trim ? ' with trim' : ''}`,
        };
        this.beginExportProgress(`Preparing WAV render at ${sampleRate} Hz${trim ? ' with trim' : ''}...`);
        this.updateMidiPlaybackUI();

        try {
            await this.yieldForExportPaint();
            const player = await this.ensureTimidityPlayer();
            if (!player.lastMidiData) {
                const loaded = await player.load(this.midiData);
                if (!loaded) throw new Error('Could not reload the MIDI for rendering.');
            }

            const resumePlayback = player.isPlaying && !player.isPaused;
            this.updateExportProgress(
                0,
                `Rendering WAV at ${sampleRate} Hz${trim ? ' with trim' : ''}...`
            );
            const midi = this.parseMidiStemSource(this.midiData, {allowFormatTwo: true});
            const originalMidiData = player.lastMidiData;
            const selectedMidiData = this.buildSelectedMidiRenderData(midi, selection);
            if (selectedMidiData) player.lastMidiData = selectedMidiData;
            let wav;
            try {
                wav = await player.renderOffline({sampleRate, trim});
            } finally {
                player.lastMidiData = originalMidiData;
            }
            if (!(wav instanceof Blob)) throw new Error('TimidityPlayer returned no WAV data.');

            const baseName = this.midiFileName.replace(/\.(mid|midi)$/i, '') || 'midi-render';
            this.updateExportProgress(95, 'Preparing WAV download...');
            FileDownloader.download(wav, `${baseName}.wav`);
            this.updateExportProgress(100, `WAV downloaded: ${baseName}.wav`);

            if (resumePlayback) await player.resume();
        } catch (error) {
            this.updateExportProgress(this.exportProgressValue, `WAV render failed: ${error.message}`);
            this.log(`WAV render failed: ${error.message}`, 'err');
        } finally {
            this.midiRenderInProgress = false;
            this.midiRenderOperation = '';
            this.midiRenderProgressRange = null;
            this.finishExportProgress();
            this.updateMidiPlaybackUI();
        }
    }

    async waitForFlacEncoder() {
        const flac = window.Flac;
        if (!flac) throw new Error('FLAC encoder library is unavailable.');
        if (flac.isReady()) return flac;

        await new Promise((resolve, reject) => {
            let timeout;
            const onReady = () => {
                clearTimeout(timeout);
                flac.off('ready', onReady);
                resolve();
            };
            timeout = setTimeout(() => {
                flac.off('ready', onReady);
                reject(new Error('FLAC encoder initialization timed out.'));
            }, 30000);
            flac.on('ready', onReady);
            if (flac.isReady()) onReady();
        });
        return flac;
    }

    async encodeWavToFlac(wavBlob, onProgress = null) {
        const flac = await this.waitForFlacEncoder();
        const buffer = await wavBlob.arrayBuffer();
        const view = new DataView(buffer);
        const readTag = offset => String.fromCharCode(
            view.getUint8(offset), view.getUint8(offset + 1),
            view.getUint8(offset + 2), view.getUint8(offset + 3)
        );
        if (buffer.byteLength < 12 || readTag(0) !== 'RIFF' || readTag(8) !== 'WAVE') {
            throw new Error('Offline renderer returned an invalid WAV file.');
        }

        let format = null;
        let dataOffset = -1;
        let dataLength = 0;
        for (let offset = 12; offset + 8 <= buffer.byteLength;) {
            const tag = readTag(offset);
            const chunkLength = view.getUint32(offset + 4, true);
            const chunkStart = offset + 8;
            if (chunkStart + chunkLength > buffer.byteLength) {
                throw new Error('Offline renderer returned a truncated WAV file.');
            }
            if (tag === 'fmt ') {
                if (chunkLength < 16) throw new Error('WAV format chunk is invalid.');
                format = {
                    encoding: view.getUint16(chunkStart, true),
                    channels: view.getUint16(chunkStart + 2, true),
                    sampleRate: view.getUint32(chunkStart + 4, true),
                    bitsPerSample: view.getUint16(chunkStart + 14, true),
                };
            } else if (tag === 'data') {
                dataOffset = chunkStart;
                dataLength = chunkLength;
            }
            offset = chunkStart + chunkLength + (chunkLength & 1);
        }

        if (!format || dataOffset < 0 || format.encoding !== 1 || format.bitsPerSample !== 16
            || format.channels < 1 || format.channels > 8 || format.sampleRate < 1
            || dataLength === 0 || dataLength % (format.channels * 2) !== 0) {
            throw new Error('WAV must contain non-empty interleaved 16-bit PCM audio.');
        }

        const totalFrames = dataLength / (format.channels * 2);
        const encoder = flac.create_libflac_encoder(
            format.sampleRate, format.channels, 16, 5, totalFrames, 0
        );
        if (!encoder) throw new Error('Could not create the FLAC encoder.');

        const chunks = [];
        let initialized = false;
        try {
            const initStatus = flac.init_encoder_stream(
                encoder,
                chunk => chunks.push(chunk.slice()),
                null,
                false,
                0
            );
            if (initStatus !== 0) throw new Error(`Could not initialize FLAC encoder (status ${initStatus}).`);
            initialized = true;

            const framesPerBlock = 32768;
            for (let frameOffset = 0; frameOffset < totalFrames; frameOffset += framesPerBlock) {
                const frameCount = Math.min(framesPerBlock, totalFrames - frameOffset);
                const pcm = new Int32Array(frameCount * format.channels);
                for (let sample = 0; sample < pcm.length; sample++) {
                    const byteOffset = dataOffset + (frameOffset * format.channels + sample) * 2;
                    pcm[sample] = view.getInt16(byteOffset, true);
                }
                if (!flac.FLAC__stream_encoder_process_interleaved(encoder, pcm, frameCount)) {
                    throw new Error('FLAC encoder failed while processing PCM samples.');
                }
                if (onProgress) {
                    onProgress((frameOffset + frameCount) / totalFrames * 100);
                    await new Promise(resolve => setTimeout(resolve, 0));
                }
            }

            if (!flac.FLAC__stream_encoder_finish(encoder)) {
                throw new Error('FLAC encoder could not finalize the output.');
            }
            initialized = false;
        } finally {
            if (initialized) flac.FLAC__stream_encoder_finish(encoder);
            flac.FLAC__stream_encoder_delete(encoder);
        }

        return new Blob(chunks, {type: 'audio/flac'});
    }

    parseMidiStemSource(midiData, {allowFormatTwo = false} = {}) {
        const data = midiData instanceof Uint8Array ? midiData : new Uint8Array(midiData);
        const readTag = offset => String.fromCharCode(
            data[offset], data[offset + 1], data[offset + 2], data[offset + 3]
        );
        const readUint32 = offset => (
            data[offset] * 0x1000000
            + (data[offset + 1] << 16)
            + (data[offset + 2] << 8)
            + data[offset + 3]
        );
        if (data.length < 14 || readTag(0) !== 'MThd') {
            throw new Error('Cannot render stems from an invalid MIDI file.');
        }

        const headerLength = readUint32(4);
        const headerEnd = 8 + headerLength;
        if (headerLength < 6 || headerEnd > data.length) throw new Error('MIDI header is truncated.');
        const header = new DataView(data.buffer, data.byteOffset, data.byteLength);
        const format = header.getUint16(8, false);
        const expectedTracks = header.getUint16(10, false);
        if (format !== 0 && format !== 1 && !allowFormatTwo) {
            throw new Error('Only MIDI Type 0 and Type 1 files can be rendered as stems.');
        }

        const encodeVlq = value => {
            if (!Number.isSafeInteger(value) || value < 0 || value > 0x0fffffff) {
                throw new Error('MIDI event delta exceeds the supported range.');
            }
            let encoded = value & 0x7f;
            while ((value >>= 7) > 0) encoded = (encoded << 8) | ((value & 0x7f) | 0x80);
            const bytes = [];
            while (true) {
                bytes.push(encoded & 0xff);
                if (encoded & 0x80) encoded >>>= 8;
                else break;
            }
            return bytes;
        };
        const tracks = [];
        const chunks = [{data: data.subarray(0, headerEnd)}];
        const channelsUsed = new Set();
        const channelsWithNotes = new Set();
        let offset = headerEnd;
        let ignoredTrailingBytes = 0;

        while (offset < data.length) {
            if (offset + 8 > data.length) {
                if (tracks.length === expectedTracks) {
                    ignoredTrailingBytes = data.length - offset;
                    break;
                }
                throw new Error('MIDI track header is truncated.');
            }
            const tag = readTag(offset);
            const trackLength = readUint32(offset + 4);
            const trackStart = offset + 8;
            const trackEnd = trackStart + trackLength;
            if (trackEnd > data.length) {
                if (tracks.length === expectedTracks && tag !== 'MTrk') {
                    ignoredTrailingBytes = data.length - offset;
                    break;
                }
                throw new Error('MIDI track data is truncated.');
            }
            if (tag !== 'MTrk') {
                chunks.push({data: data.subarray(offset, trackEnd)});
                offset = trackEnd;
                continue;
            }
            if (tracks.length === expectedTracks) {
                throw new Error('MIDI track count does not match its header.');
            }

            const track = {
                tag: data.subarray(offset, offset + 4),
                index: tracks.length,
                events: [],
                hasNotes: false,
                name: '',
            };
            let cursor = trackStart;
            let runningStatus = 0;
            const readVlq = () => {
                let value = 0;
                let count = 0;
                let byte;
                do {
                    if (cursor >= trackEnd || count++ === 4) {
                        throw new Error('MIDI track contains an invalid variable-length value.');
                    }
                    byte = data[cursor++];
                    value = value * 128 + (byte & 0x7f);
                } while (byte & 0x80);
                return value;
            };

            while (cursor < trackEnd) {
                const delta = readVlq();
                if (cursor >= trackEnd) throw new Error('MIDI track ends inside an event.');
                let status = data[cursor];
                if (status >= 0x80) {
                    cursor++;
                    if (status >= 0x80 && status <= 0xef) runningStatus = status;
                } else {
                    if (!runningStatus) throw new Error('MIDI track has invalid running status.');
                    status = runningStatus;
                }

                if (status === 0xff) {
                    if (cursor >= trackEnd) throw new Error('MIDI meta event is truncated.');
                    const type = data[cursor++];
                    const length = readVlq();
                    if (cursor + length > trackEnd) throw new Error('MIDI meta event data is truncated.');
                    const payload = data.subarray(cursor, cursor + length);
                    if (type === 0x03 && !track.name) track.name = new TextDecoder().decode(payload);
                    track.events.push({
                        delta,
                        channel: null,
                        bytes: [0xff, type, ...encodeVlq(length), payload],
                    });
                    cursor += length;
                } else if (status === 0xf0 || status === 0xf7) {
                    runningStatus = 0;
                    const length = readVlq();
                    if (cursor + length > trackEnd) throw new Error('MIDI system-exclusive data is truncated.');
                    track.events.push({
                        delta,
                        channel: null,
                        bytes: [status, ...encodeVlq(length), data.subarray(cursor, cursor + length)],
                    });
                    cursor += length;
                } else if (status >= 0x80 && status <= 0xef) {
                    const command = status >> 4;
                    const channel = status & 0x0f;
                    channelsUsed.add(channel);
                    const dataLength = command === 0xc || command === 0xd ? 1 : 2;
                    if (cursor + dataLength > trackEnd) throw new Error('MIDI channel event is truncated.');
                    const payload = data.subarray(cursor, cursor + dataLength);
                    track.events.push({delta, channel, command, data: payload, bytes: [status, payload]});
                    if (command === 0x9 && payload[1] > 0) {
                        channelsWithNotes.add(channel);
                        track.hasNotes = true;
                    }
                    cursor += dataLength;
                } else {
                    const dataLength = status === 0xf1 || status === 0xf3
                        ? 1
                        : status === 0xf2 ? 2 : 0;
                    if (status < 0xf8) runningStatus = 0;
                    if (cursor + dataLength > trackEnd) throw new Error('MIDI system event is truncated.');
                    track.events.push({
                        delta,
                        channel: null,
                        bytes: [status, data.subarray(cursor, cursor + dataLength)],
                    });
                    cursor += dataLength;
                }
            }
            tracks.push(track);
            chunks.push({track});
            offset = trackEnd;
        }

        if (tracks.length !== expectedTracks) throw new Error('MIDI track count does not match its header.');
        return {
            format,
            tracks,
            chunks,
            channelsUsed: [...channelsUsed].sort((a, b) => a - b),
            channelsWithNotes: [...channelsWithNotes].sort((a, b) => a - b),
            ignoredTrailingBytes,
            encodeVlq,
        };
    }

    buildMidiStemData(source, {
        channel = null,
        channels = null,
        tracks = null,
        trackChannels = null,
        removePanEvents = false,
    } = {}) {
        const selectedChannels = channels === null ? null : new Set(channels);
        const selectedTracks = tracks === null ? null : new Set(tracks);
        const selectedTrackChannels = trackChannels === null
            ? null
            : new Set(trackChannels.map(({trackIndex, channel: selectedChannel}) =>
                `${trackIndex}:${selectedChannel}`));
        const chunks = source.chunks.map(chunk => {
            if (!chunk.track) return chunk.data;
            const body = [];
            let pendingDelta = 0;
            for (const event of chunk.track.events) {
                pendingDelta += event.delta;
                const keepTrack = selectedTrackChannels !== null
                    || selectedTracks === null
                    || !chunk.track.hasNotes
                    || selectedTracks.has(chunk.track.index);
                const keepChannel = event.channel === null
                    || ((channel === null || event.channel === channel)
                        && (selectedChannels === null || selectedChannels.has(event.channel))
                        && (selectedTrackChannels === null
                            || selectedTrackChannels.has(`${chunk.track.index}:${event.channel}`)));
                const isPan = event.command === 0xb && event.data[0] === 10;
                if (!keepTrack || !keepChannel || (removePanEvents && isPan)) continue;
                body.push(...source.encodeVlq(pendingDelta));
                for (const part of event.bytes) {
                    if (typeof part === 'number') body.push(part);
                    else for (const byte of part) body.push(byte);
                }
                pendingDelta = 0;
            }

            const trackBytes = new Uint8Array(8 + body.length);
            trackBytes.set(chunk.track.tag, 0);
            new DataView(trackBytes.buffer).setUint32(4, body.length, false);
            trackBytes.set(body, 8);
            return trackBytes;
        });
        const outputLength = chunks.reduce((length, chunk) => length + chunk.length, 0);
        const output = new Uint8Array(outputLength);
        let offset = 0;
        for (const chunk of chunks) {
            output.set(chunk, offset);
            offset += chunk.length;
        }
        return output;
    }

    async renderMidiStemsToFlac(
        stemLayout,
        sampleRate = this.timidityPlayer?.sampleRate || 48000,
        trim = false,
        selection = null
    ) {
        if (this.midiMode !== 'file' || !this.midiData || this.midiRenderInProgress) return;
        if (stemLayout !== 'mono' && stemLayout !== 'stereo') {
            throw new Error(`Unsupported stem output layout: ${stemLayout}.`);
        }
        this.midiRenderInProgress = true;
        this.midiRenderOperation = `FLAC stems ${sampleRate} Hz${trim ? ' with trim' : ''}`;
        this.midiRenderProgressRange = null;
        this.beginExportProgress(
            `Preparing ${stemLayout} FLAC stems at ${sampleRate} Hz${trim ? ' with trim' : ''}...`
        );
        this.updateMidiPlaybackUI();
        let player = null;
        let resumePlayback = false;

        try {
            await this.yieldForExportPaint();
            if (typeof JSZip === 'undefined') throw new Error('JSZip is unavailable.');
            await this.waitForFlacEncoder();
            player = await this.ensureTimidityPlayer();
            if (!player.lastMidiData) {
                const loaded = await player.load(this.midiData);
                if (!loaded) throw new Error('Could not reload the MIDI for stem rendering.');
            }

            const midi = this.parseMidiStemSource(this.midiData);
            const isMono = stemLayout === 'mono';
            const allStems = midi.format === 1
                ? this.getMidiTrackChannelPairs(midi)
                    .map(pair => ({...pair, type: 'track-channel'}))
                : midi.channelsWithNotes
                    .map(channel => ({type: 'channel', index: channel}));
            if (selection && selection.format !== midi.format) {
                throw new Error('The MIDI format changed after opening render options.');
            }
            const selectedChannels = selection && midi.format === 0
                ? new Set(selection.indices)
                : null;
            const selectedTrackChannels = selection && midi.format === 1
                ? new Set(selection.trackChannels.map(({trackIndex, channel}) => `${trackIndex}:${channel}`))
                : null;
            const stems = !selection
                ? allStems
                : midi.format === 0
                    ? allStems.filter(stem => selectedChannels.has(stem.index))
                    : allStems.filter(stem =>
                        selectedTrackChannels.has(`${stem.trackIndex}:${stem.channel}`));
            if (stems.length === 0) throw new Error('No MIDI tracks or channels with notes were found.');

            resumePlayback = player.isPlaying && !player.isPaused;
            const zip = new JSZip();
            const baseName = this.midiFileName.replace(/\.(mid|midi)$/i, '') || 'midi-render';
            const safeBaseName = baseName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'midi-render';
            const renderOptions = {sampleRate, isMono, trim};

            for (let i = 0; i < stems.length; i++) {
                const stem = stems[i];
                this.midiRenderOperation = `FLAC stem ${i + 1}/${stems.length}`;
                const stemName = stem.type === 'track-channel'
                    ? `Track_${String(stem.trackIndex + 1).padStart(2, '0')}${stem.trackName ? `_${stem.trackName}` : ''}_Channel_${String(stem.channel).padStart(2, '0')}`
                        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim()
                    : `Channel_${String(stem.index).padStart(2, '0')}`;
                const stemStart = i / stems.length * 82;
                const stemSpan = 82 / stems.length;
                const renderLabel = `Rendering ${stemLayout} stem ${i + 1}/${stems.length}${trim ? ' with trim' : ''}: ${stemName}`;
                this.midiRenderProgressRange = {
                    start: stemStart,
                    span: stemSpan * 0.8,
                    label: renderLabel,
                };
                this.updateExportProgress(stemStart, `${renderLabel}...`);
                const originalMidiData = player.lastMidiData;
                const originalForceMonoPan = player.c && player.c.forceMonoPan;
                player.lastMidiData = stem.type === 'channel'
                    ? this.buildMidiStemData(midi, {
                        channel: stem.index,
                        removePanEvents: isMono,
                    })
                    : this.buildMidiStemData(midi, {
                        trackChannels: [stem],
                        removePanEvents: isMono,
                    });
                if (isMono && player.c) player.c.forceMonoPan = () => {};
                let wav;
                try {
                    wav = await player.renderOffline(renderOptions);
                } finally {
                    player.lastMidiData = originalMidiData;
                    if (isMono && player.c) player.c.forceMonoPan = originalForceMonoPan;
                }
                if (!(wav instanceof Blob)) throw new Error(`Could not render ${stemName}.`);
                const encodeStart = stemStart + stemSpan * 0.8;
                const encodeSpan = stemSpan * 0.2;
                this.updateExportProgress(
                    encodeStart,
                    `Encoding ${stemLayout} stem ${i + 1}/${stems.length}: ${stemName}...`
                );
                const flac = await this.encodeWavToFlac(
                    wav,
                    percent => this.updateExportProgress(
                        encodeStart + encodeSpan * percent / 100,
                        `Encoding ${stemLayout} stem ${i + 1}/${stems.length}: ${stemName} — ${Math.round(percent)}%`
                    )
                );
                zip.file(`${stemName}.flac`, flac);
                this.updateExportProgress(
                    stemStart + stemSpan,
                    `${stemLayout} stem ${i + 1}/${stems.length} ready: ${stemName}`
                );
            }

            this.midiRenderProgressRange = null;
            this.updateExportProgress(82, `Packaging ${stemLayout} FLAC stems...`);
            const archive = await zip.generateAsync(
                {type: 'blob', compression: 'STORE'},
                metadata => this.updateExportProgress(
                    82 + metadata.percent * 0.17,
                    `Packaging ${stemLayout} FLAC stems — ${Math.round(metadata.percent)}%`
                )
            );
            const filename = `${safeBaseName}_${stemLayout}_stems.zip`;
            FileDownloader.download(archive, filename);
            this.updateExportProgress(100, `FLAC stems downloaded: ${filename}`);
        } catch (error) {
            this.updateExportProgress(
                this.exportProgressValue,
                `FLAC stem render failed: ${error.message}`
            );
            this.log(`FLAC stem render failed: ${error.message}`, 'err');
        } finally {
            if (resumePlayback && player && player.isPaused) {
                try {
                    await player.resume();
                } catch (error) {
                    this.updateExportProgress(
                        this.exportProgressValue,
                        `FLAC stems rendered, but MIDI playback could not resume: ${error.message}`
                    );
                    this.log(`MIDI playback resume failed after FLAC stem render: ${error.message}`, 'err');
                }
            }
            this.midiRenderInProgress = false;
            this.midiRenderOperation = '';
            this.midiRenderProgressRange = null;
            this.finishExportProgress();
            this.updateMidiPlaybackUI();
        }
    }

    updateMidiPlaybackUI() {
        const playButton = this.$('btnMidiPlay');
        const seek = this.$('midiSeek');
        const mixerPlayButton = this.$('btnMidiMixerPlay');
        const mixerSeek = this.$('midiMixerSeek');
        const clippingPlayButton = this.$('btnMidiClippingPlay');
        const clippingSeek = this.$('midiClippingSeek');
        const isPlaying = Boolean(this.timidityPlayer?.isPlaying && !this.timidityPlayer.isPaused);
        const renderInProgress = this.midiRenderInProgress;
        playButton.disabled = renderInProgress || this.midiMode !== 'file' || !this.midiData;
        this.$('midiPlayIcon').hidden = isPlaying;
        this.$('midiPauseIcon').hidden = !isPlaying;
        this.$('midiPlayLabel').textContent = isPlaying ? 'Pause' : 'Play';
        mixerPlayButton.disabled = playButton.disabled;
        this.$('midiMixerPlayIcon').hidden = this.$('midiPlayIcon').hidden;
        this.$('midiMixerPauseIcon').hidden = this.$('midiPauseIcon').hidden;
        this.$('midiMixerPlayLabel').textContent = this.$('midiPlayLabel').textContent;
        clippingPlayButton.disabled = playButton.disabled;
        this.$('midiClippingPlayIcon').hidden = this.$('midiPlayIcon').hidden;
        this.$('midiClippingPauseIcon').hidden = this.$('midiPauseIcon').hidden;
        this.$('midiClippingPlayLabel').textContent = this.$('midiPlayLabel').textContent;
        this.$('btnMidiStop').disabled = renderInProgress || this.midiMode !== 'file' || !this.midiData;
        this.$('btnMidiMixerStop').disabled = this.$('btnMidiStop').disabled;
        this.$('btnMidiClippingStop').disabled = this.$('btnMidiStop').disabled;
        this.$('btnMidiRender').disabled = this.midiMode !== 'file' || !this.midiData || renderInProgress;
        this.$('btnMidiClipping').disabled =
            this.midiMode !== 'file' || !this.midiData || renderInProgress;
        this.$('btnUpdateMidiClipping').disabled = !this.midiData || renderInProgress;
        this.$('btnClearMidi').disabled = renderInProgress || this.midiFileClearing;
        this.$('btnChooseMidi').disabled = renderInProgress || this.midiFileClearing;
        this.$('midiFile').disabled = renderInProgress || this.midiFileClearing;
        seek.disabled = renderInProgress || this.midiMode !== 'file' || !this.midiData || !this.midiDuration;
        mixerSeek.disabled = seek.disabled;
        clippingSeek.disabled = seek.disabled;

        const position = Math.max(0, Math.min(this.midiDuration, this.midiPosition || 0));
        if (!this.midiSeeking) {
            const seekValue = this.midiDuration
                ? String(Math.round(position / this.midiDuration * 1000))
                : '0';
            seek.value = seekValue;
            mixerSeek.value = seekValue;
            clippingSeek.value = seekValue;
        }
        this.$('midiTimeCurrent').textContent = this.formatMidiTime(position);
        this.$('midiTimeTotal').textContent = this.formatMidiTime(this.midiDuration);
        this.$('midiMixerTimeCurrent').textContent = this.formatMidiTime(position);
        this.$('midiMixerTimeTotal').textContent = this.formatMidiTime(this.midiDuration);
        this.$('midiClippingTimeCurrent').textContent = this.formatMidiTime(position);
        this.$('midiClippingTimeTotal').textContent = this.formatMidiTime(this.midiDuration);
        this.updateMidiClippingPlayhead();
        this.updateGraphicEqualizerTransportControls();
    }

    updateGraphicEqualizerTransportControls() {
        const isMidiFileMode = this.midiMode === 'file';
        const hasMidiFile = isMidiFileMode && Boolean(this.midiData);
        const hasMidiFilePlayback = hasMidiFile && this.midiDuration > 0;
        const isSequencerMode = this.midiMode === 'sequencer';
        const transport = this.$('graphicEqualizerTransport');
        const seekControl = this.$('graphicEqualizerSeekControl');
        const midiPlayback = this.$('graphicEqualizerMidiPlayback');
        const seek = this.$('graphicEqualizerSeek');
        const playbackButton = this.$('btnGraphicEqualizerPlayback');
        const stopButton = this.$('btnGraphicEqualizerStop');
        const isMidiFilePlaying = Boolean(
            this.timidityPlayer?.isPlaying && !this.timidityPlayer.isPaused
        );
        const isSequencerPlaying = this.sequencerPlaying && !this.sequencerPaused;
        const showPlayback = isMidiFileMode || isSequencerMode;

        seekControl.hidden = !hasMidiFilePlayback;
        midiPlayback.hidden = !showPlayback;
        stopButton.hidden = !showPlayback;
        transport.hidden = !showPlayback;
        seek.disabled = !hasMidiFilePlayback;
        stopButton.disabled = isSequencerMode ? !this.sequencerPlaying : !hasMidiFile;
        if (!this.midiSeeking) {
            seek.value = this.midiDuration
                ? String(Math.round(this.midiPosition / this.midiDuration * 1000))
                : '0';
        }
        this.$('graphicEqualizerTimeCurrent').textContent = this.formatMidiTime(this.midiPosition);
        this.$('graphicEqualizerTimeTotal').textContent = this.formatMidiTime(this.midiDuration);

        const isPlaybackActive = isSequencerMode ? isSequencerPlaying : isMidiFilePlaying;
        this.$('graphicEqualizerPlaybackLabel').textContent = isSequencerMode
            ? !this.sequencerPlaying ? 'Play' : this.sequencerPaused ? 'Play' : 'Pause'
            : isMidiFilePlaying ? 'Pause' : 'Play';
        this.$('graphicEqualizerPlayIcon').hidden = isPlaybackActive;
        this.$('graphicEqualizerPauseIcon').hidden = !isPlaybackActive;
        playbackButton.setAttribute(
            'aria-pressed',
            String(isPlaybackActive)
        );
        const tempo = Number(this.$('sequencerTempo').value);
        playbackButton.disabled = isSequencerMode
            ? !this.sequencerPlaying && (!Number.isFinite(tempo) || tempo < 40 || tempo > 240)
            : !hasMidiFile;
    }

    formatMidiTime(seconds) {
        const value = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
        const minutes = Math.floor(value / 60);
        const remainder = Math.floor(value % 60);
        return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
    }

    bindKeyboard() {
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                this.dialogOpenOrder = this.dialogOpenOrder.filter(dialog => dialog.open);
                const topDialog = this.dialogOpenOrder[this.dialogOpenOrder.length - 1];
                if (topDialog) {
                    e.preventDefault();
                    topDialog.querySelector('.dialog-close')?.click();
                    return;
                }
            }

            if (e.key === 'F2') {
                e.preventDefault();
                const search = this.$('instrumentSearch');
                search.focus();
                search.select();
                return;
            }

            const tag = e.target.tagName;
            if (tag === 'INPUT' || tag === 'SELECT') return;

            if (e.code === 'Space') {
                e.preventDefault();
                this.playPreview();
            } else if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
                e.preventDefault();
                const dir = e.code === 'ArrowDown' ? 1 : -1;
                const listId = this.activeInstrumentList === 'drum'
                    ? 'drumInstrumentList'
                    : 'melodicInstrumentList';
                const all = this.$(listId).querySelectorAll('.inst');
                const cur = Array.from(all).findIndex(el =>
                    el.dataset.type === this.currentType && +el.dataset.midi === this.currentMidi);
                const next = Math.max(0, Math.min(all.length - 1, cur + dir));
                const el = all[next];
                this.selectInstrument(el.dataset.type, +el.dataset.midi);
                el.scrollIntoView({ block: 'nearest' });
            }
        });
    }

    // ---- Seleksi instrumen ----
    selectInstrument(type, midi, bankNumber = null) {
        const availableBanks = this.getAvailableBankNumbers(type, midi);
        const requestedBank = bankNumber == null ? this.currentBank : Number(bankNumber);
        const selectedBank = availableBanks.includes(requestedBank)
            ? requestedBank
            : availableBanks.includes(0) ? 0 : availableBanks[0];
        const selectionChanged = type !== this.currentType
            || Number(midi) !== Number(this.currentMidi)
            || selectedBank !== this.currentBank;
        if (selectionChanged) this.presetApplyGeneration++;
        this.saveCurrentGeneratorState();
        this.setActiveInstrumentList(type);
        this.currentType = type;
        this.currentMidi = midi;
        this.currentBank = selectedBank;
        if (selectionChanged) this.syncMidiControllerProgramWithSelection();
        const generatorState = this.getInstrumentGeneratorState(type, midi);
        this.generatorState.selected = {type, midi, bank: selectedBank};
        this.persistGeneratorState();

        document.querySelectorAll('.inst').forEach(el => {
            el.classList.toggle('active',
                el.dataset.type === type && +el.dataset.midi === midi);
        });

        if (type === 'melodic') {
            const {family, name, preset: p} = this.lib.melodic[midi];
            this.$('title').textContent = `${String(midi).padStart(3, '0')} — ${name}`;
            this.$('familyLabel').textContent = `Family: ${family}`;
            this.$('wave').disabled = false;
        } else {
            const {note, name} = this.lib.findDrum(midi);
            this.$('title').textContent = `Drum ${String(note).padStart(3, '0')} — ${name}`;
            this.$('familyLabel').textContent = 'Family: Drum Kit (GM channel index 9)';
            this.$('wave').disabled = true;
        }
        this.$('sr').value = String(generatorState.sampleRate);
        this.$('root').value = String(generatorState.root);
        this.$('dur').value = String(generatorState.duration);
        this.$('wave').value = generatorState.wave;
        this.updatePresetEditor();
        this.drawPreview();
        if (selectionChanged && this.sequencerPlaying && this.midiMode === 'sequencer') {
            this.refreshSequencerPattern(true);
        }
    }

    // ---- Render → PCM ----
    getCurrentPCM() {
        const settings = this.getInstrumentGeneratorState(this.currentType, this.currentMidi);
        const SR = settings.sampleRate;
        const freq = settings.root;
        const dur = settings.duration;

        if (this.currentType === 'drum') {
            const basePreset = this.getInstrumentPreset('drum', this.currentMidi);
            const p = {...basePreset, duration: dur};
            const renderSampleRate = this.getDrumRenderSampleRate(p, SR);
            return this.generateWasmSampleData({
                isDrum: true,
                program: this.currentMidi,
                preset: p,
                pitchFrom: 0,
                pitchTo: 127,
                rootFrequency: freq,
                sampleRate: renderSampleRate,
                duration: dur,
                bankNumber: this.currentBank,
            }).rendered;
        }

        const basePreset = this.getInstrumentPreset('melodic', this.currentMidi);
        const p2 = this.presetWithWaveform(basePreset, settings.wave);
        const ranges = ProjectPatchGenerator.getPitchRanges(false, this.currentMidi, p2);
        const previewRange = ranges.find(range => range.pitchFrom <= 60 && range.pitchTo >= 60)
            || ranges.reduce((closest, range) => {
                const distance = range.pitchFrom > 60
                    ? range.pitchFrom - 60
                    : 60 - range.pitchTo;
                const closestDistance = closest.pitchFrom > 60
                    ? closest.pitchFrom - 60
                    : 60 - closest.pitchTo;
                return distance < closestDistance ? range : closest;
            }, ranges[0]);
        const rootNote = Math.round((previewRange.pitchFrom + previewRange.pitchTo) / 2);
        return this.generateWasmSampleData({
            isDrum: false,
            program: this.currentMidi,
            preset: p2,
            pitchFrom: previewRange.pitchFrom,
            pitchTo: previewRange.pitchTo,
            rootFrequency: freq * Math.pow(2, (rootNote - 60) / 12),
            sampleRate: SR,
            duration: dur,
            bankNumber: this.currentBank,
        }).rendered;
    }

    // ---- Gambar waveform ----
    drawPreview(rendered = this.getCurrentPCM()) {
        const r = rendered;
        if (!r) return;
        const c = this.$('waveCanvas');
        const rect = c.getBoundingClientRect();
        const pixelRatio = window.devicePixelRatio || 1;
        const width = Math.max(1, Math.round(rect.width * pixelRatio));
        const height = Math.max(1, Math.round(rect.height * pixelRatio));
        if (c.width !== width || c.height !== height) {
            c.width = width;
            c.height = height;
        }
        const ctx = c.getContext('2d');
        const W = c.width, H = c.height;
        ctx.clearRect(0, 0, W, H);

        ctx.strokeStyle = '#21262d';
        ctx.lineWidth = 1;
        for (let i = 1; i < 8; i++) {
            ctx.beginPath(); ctx.moveTo(i * W / 8, 0); ctx.lineTo(i * W / 8, H); ctx.stroke();
        }
        ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();

        ctx.strokeStyle = '#58a6ff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        const N = Math.min(r.pcm.length, W);
        for (let i = 0; i < N; i++) {
            const idx = Math.floor(i * r.pcm.length / N);
            const y = H / 2 - r.pcm[idx] * (H / 2 - 4) * this.waveformVerticalZoom;
            i === 0 ? ctx.moveTo(i, y) : ctx.lineTo(i, y);
        }
        ctx.stroke();

        this.$('statLen').textContent = r.length;
        this.$('statLoop').textContent = r.loop ? `${r.loopStart} → ${r.loopEnd}` : 'no';
        this.updateZoneCount();
        this.$('statBytes').textContent = (129 + 63 + 47 + 96 + r.length * 2).toLocaleString();
        this.updatePatSize();
    }

    updateZoneCount() {
        const output = this.$('statZones');
        if (!output) return;
        try {
            output.textContent = String(this.getInstrumentZoneRanges().length);
        } catch (error) {
            output.textContent = 'Unavailable';
            output.title = error.message;
            this.log(`Zone count failed: ${error.message}`, 'err');
        }
    }

    getInstrumentZoneRanges() {
        const type = this.currentType;
        const program = this.currentMidi;
        if (type === 'drum') {
            return ProjectPatchGenerator.getPitchRanges(true, program);
        }
        const bankNumber = this.currentBank;
        const preset = this.presetWithWaveform(
            this.getInstrumentPreset(type, program, bankNumber),
            this.getInstrumentGeneratorState(type, program, bankNumber).wave
        );
        return ProjectPatchGenerator.getPitchRanges(false, program, preset);
    }

    openZoneChart() {
        const container = this.$('zoneChartContainer');
        const description = this.$('zoneChartDescription');
        const help = this.$('zoneChartHelp');
        if (!container || !description) return;

        let ranges;
        try {
            ranges = this.getInstrumentZoneRanges();
        } catch (error) {
            this.log(`Could not read instrument zones: ${error.message}`, 'err');
            ranges = [];
        }

        const instrumentName = this.currentType === 'drum'
            ? this.lib.findDrum(this.currentMidi)?.name
            : this.lib.melodic[this.currentMidi]?.name;
        description.textContent = instrumentName
            ? `${instrumentName}: ${ranges.length} MIDI zones`
            : `${ranges.length} MIDI zones`;

        if (this.currentType === 'drum') {
            this.zoneChartDraft = null;
            this.zoneChartOriginal = null;
            this.$('btnShowZoneKeyboard').hidden = true;
            if (help) help.hidden = true;
            container.replaceChildren();
            description.textContent = `${instrumentName || 'Drum'}: 1 MIDI zone (drum mapping is fixed)`;
            this.showDialogCentered(this.$('zoneChartDialog'));
            this.$('btnApplyZoneChart').disabled = true;
            this.$('btnResetZoneChart').disabled = true;
            return;
        }

        if (help) help.hidden = false;
        this.$('btnShowZoneKeyboard').hidden = false;
        this.$('btnApplyZoneChart').disabled = false;
        this.$('btnResetZoneChart').disabled = false;
        this.zoneChartOriginal = ranges.map(range => ({
            start: range.pitchFrom,
            end: range.pitchTo,
            isNew: false,
        }));
        this.zoneChartDraft = this.zoneChartOriginal.map(range => ({...range}));
        this.renderZoneChart();
        this.updateZoneCount();
        this.showDialogCentered(this.$('zoneChartDialog'));
    }

    openZoneKeyboardDialog() {
        if (!this.zoneChartDraft || this.zoneChartDraft.length === 0) return;
        const instrumentName = this.lib.melodic[this.currentMidi]?.name;
        this.$('zoneKeyboardInstrument').textContent =
            instrumentName || `Instrument ${this.currentMidi}`;
        this.renderZoneKeyboardMap();
        this.showDialogCentered(this.$('zoneKeyboardDialog'));
    }

    renderZoneKeyboardMap() {
        const zones = this.zoneChartDraft;
        const content = this.$('zoneKeyboardContent');
        const ruler = this.$('zoneKeyboardRuler');
        const zoneMap = this.$('zoneKeyboardZones');
        const keyboard = this.$('zoneKeyboard');
        if (!zones || !content || !ruler || !zoneMap || !keyboard) return;

        const whitePitchClasses = new Set([0, 2, 4, 5, 7, 9, 11]);
        const whiteKeyWidth = 24;
        const blackKeyWidth = 14;
        const pitchCenters = new Array(128);
        let whiteKeyIndex = 0;

        ruler.replaceChildren();
        zoneMap.replaceChildren();
        keyboard.replaceChildren();

        for (let pitch = 0; pitch < 128; pitch++) {
            const pitchClass = pitch % 12;
            let key;
            if (whitePitchClasses.has(pitchClass)) {
                key = document.createElement('button');
                key.type = 'button';
                key.className = 'zone-piano-key white';
                key.style.left = `${whiteKeyIndex * whiteKeyWidth}px`;
                key.style.width = `${whiteKeyWidth}px`;
                key.title = `MIDI ${pitch} · ${this.getMidiNoteName(pitch)}`;
                key.setAttribute('aria-label', `Play ${this.getMidiNoteName(pitch)}, MIDI ${pitch}`);
                key.setAttribute('aria-pressed', 'false');
                if (pitchClass === 0) {
                    const noteLabel = document.createElement('span');
                    noteLabel.className = 'zone-piano-key-note';
                    noteLabel.textContent = this.getMidiNoteName(pitch);
                    key.appendChild(noteLabel);
                }
                keyboard.appendChild(key);
                pitchCenters[pitch] = whiteKeyIndex * whiteKeyWidth + whiteKeyWidth / 2;
                whiteKeyIndex++;
            } else {
                key = document.createElement('button');
                key.type = 'button';
                key.className = 'zone-piano-key black';
                key.style.left = `${whiteKeyIndex * whiteKeyWidth - blackKeyWidth / 2}px`;
                key.style.width = `${blackKeyWidth}px`;
                key.title = `MIDI ${pitch} · ${this.getMidiNoteName(pitch)}`;
                key.setAttribute('aria-label', `Play ${this.getMidiNoteName(pitch)}, MIDI ${pitch}`);
                key.setAttribute('aria-pressed', 'false');
                keyboard.appendChild(key);
                pitchCenters[pitch] = whiteKeyIndex * whiteKeyWidth;
            }

            key.addEventListener('pointerdown', event => {
                if (event.button !== 0) return;
                event.preventDefault();
                key.focus({preventScroll: true});
                key.setPointerCapture(event.pointerId);
                this.startZoneKeyboardNote(pitch, key);
            });
            const releaseNote = () => this.releaseZoneKeyboardNote(pitch);
            key.addEventListener('pointerup', releaseNote);
            key.addEventListener('pointercancel', releaseNote);
            key.addEventListener('lostpointercapture', releaseNote);
            key.addEventListener('click', event => {
                if (event.detail !== 0) return;
                this.startZoneKeyboardNote(pitch, key);
                window.setTimeout(releaseNote, 250);
            });
        }

        const keyboardWidth = whiteKeyIndex * whiteKeyWidth;
        content.style.width = `${keyboardWidth}px`;

        for (let pitch = 0; pitch <= 120; pitch += 12) {
            const tick = document.createElement('span');
            tick.className = 'zone-keyboard-ruler-tick';
            tick.style.left = `${pitchCenters[pitch]}px`;
            tick.textContent = String(pitch);
            ruler.appendChild(tick);
        }
        const finalTick = document.createElement('span');
        finalTick.className = 'zone-keyboard-ruler-tick';
        finalTick.style.left = `${keyboardWidth}px`;
        finalTick.textContent = '127';
        ruler.appendChild(finalTick);

        zones.forEach((zone, index) => {
            const band = document.createElement('div');
            band.className = 'zone-keyboard-zone';
            if (zone.isNew) band.classList.add('is-new');
            const left = zone.start === 0
                ? 0
                : (pitchCenters[zone.start - 1] + pitchCenters[zone.start]) / 2;
            const right = zone.end === 127
                ? keyboardWidth
                : (pitchCenters[zone.end] + pitchCenters[zone.end + 1]) / 2;
            band.style.left = `${left}px`;
            band.style.width = `${right - left}px`;
            band.textContent = `${zone.start}-${zone.end}`;
            band.title =
                `Zone ${index + 1}: MIDI ${zone.start}-${zone.end} ` +
                `(${this.getMidiNoteName(zone.start)}-${this.getMidiNoteName(zone.end)})`;
            zoneMap.appendChild(band);
        });

        zoneMap.setAttribute('aria-label', zones.map((zone, index) =>
            `Zone ${index + 1}, MIDI ${zone.start} to ${zone.end}, ` +
            `${this.getMidiNoteName(zone.start)} to ${this.getMidiNoteName(zone.end)}`
        ).join('; '));
    }

    startZoneKeyboardNote(pitch, button) {
        if (this.zoneKeyboardNotes.has(pitch)) return;

        const program = Number(this.currentMidi);
        const bank = Number(this.currentBank);
        if (!Number.isInteger(program) || !Number.isInteger(bank)) {
            const message = `Could not play ${this.getMidiNoteName(pitch)}: no instrument is selected.`;
            this.$('zoneKeyboardStatus').textContent = message;
            this.log(message, 'err');
            return;
        }

        const note = {
            player: null,
            noteOnPending: false,
            held: true,
            cancelled: false,
            timer: null,
            button,
            program,
            bank,
            state: 'loading',
        };
        this.zoneKeyboardNotes.set(pitch, note);
        button.classList.add('is-playing');
        button.setAttribute('aria-pressed', 'true');
        this.updateZoneKeyboardStatus();
        this.startZoneKeyboardNotePlayback(pitch, note);
    }

    async startZoneKeyboardNotePlayback(pitch, note) {
        try {
            const player = await this.ensureTimidityPlayer();
            if (note.cancelled || this.zoneKeyboardNotes.get(pitch) !== note) return;

            note.player = player;
            note.noteOnPending = true;
            await player.noteOn(0, note.program, pitch, 100, {bank: note.bank});
            note.noteOnPending = false;
            note.state = 'playing';

            if (note.cancelled || this.zoneKeyboardNotes.get(pitch) !== note) {
                this.finishZoneKeyboardNote(pitch, note);
                return;
            }
            if (!note.held) {
                note.timer = window.setTimeout(
                    () => this.finishZoneKeyboardNote(pitch, note),
                    180
                );
            }
            this.updateZoneKeyboardStatus();
        } catch (error) {
            note.noteOnPending = false;
            if (note.player) {
                try {
                    note.player.noteOff(0, pitch);
                } catch (releaseError) {
                    this.log(
                        `Piano key note release failed for MIDI ${pitch}: ${releaseError.message}`,
                        'err'
                    );
                }
            }
            if (this.zoneKeyboardNotes.get(pitch) === note) {
                this.zoneKeyboardNotes.delete(pitch);
                note.button.classList.remove('is-playing');
                note.button.setAttribute('aria-pressed', 'false');
                this.$('zoneKeyboardStatus').textContent =
                    `Could not play ${this.getMidiNoteName(pitch)}: ${error.message}`;
            }
            this.log(`Piano key note failed for MIDI ${pitch}: ${error.message}`, 'err');
        }
    }

    releaseZoneKeyboardNote(pitch) {
        const note = this.zoneKeyboardNotes.get(pitch);
        if (!note || !note.held) return;

        note.held = false;
        note.button.classList.remove('is-playing');
        note.button.setAttribute('aria-pressed', 'false');
        if (note.noteOnPending || !note.player) {
            this.updateZoneKeyboardStatus();
            return;
        }
        this.finishZoneKeyboardNote(pitch, note);
    }

    finishZoneKeyboardNote(pitch, note) {
        if (note.timer !== null) {
            window.clearTimeout(note.timer);
            note.timer = null;
        }
        let releaseError = null;
        if (note.player) {
            try {
                note.player.noteOff(0, pitch);
            } catch (error) {
                releaseError = error;
            }
        }
        if (this.zoneKeyboardNotes.get(pitch) === note) {
            this.zoneKeyboardNotes.delete(pitch);
        }
        note.button.classList.remove('is-playing');
        note.button.setAttribute('aria-pressed', 'false');
        if (releaseError) {
            const message =
                `Could not release ${this.getMidiNoteName(pitch)}: ${releaseError.message}`;
            this.$('zoneKeyboardStatus').textContent = message;
            this.log(`Piano key note release failed for MIDI ${pitch}: ${releaseError.message}`, 'err');
        } else {
            this.updateZoneKeyboardStatus();
        }
    }

    updateZoneKeyboardStatus() {
        const status = this.$('zoneKeyboardStatus');
        if (!status) return;
        status.textContent = [...this.zoneKeyboardNotes.entries()].map(([pitch, note]) =>
            `${note.state === 'loading' ? 'Loading' : 'Playing'} ${this.getMidiNoteName(pitch)}`
        ).join('; ');
    }

    stopZoneKeyboardNotes() {
        for (const [pitch, note] of this.zoneKeyboardNotes) {
            note.cancelled = true;
            note.held = false;
            if (note.timer !== null) window.clearTimeout(note.timer);
            if (note.player && !note.noteOnPending) {
                this.finishZoneKeyboardNote(pitch, note);
            } else {
                note.button.classList.remove('is-playing');
                note.button.setAttribute('aria-pressed', 'false');
            }
        }
        this.zoneKeyboardNotes.clear();
        const status = this.$('zoneKeyboardStatus');
        if (status) status.textContent = '';
    }

    renderZoneChart() {
        const container = this.$('zoneChartContainer');
        const description = this.$('zoneChartDescription');
        const zones = this.zoneChartDraft;
        if (!container || !description || !zones) return;

        container.replaceChildren();

        const ruler = document.createElement('div');
        ruler.className = 'zone-chart-ruler';
        const rulerLabel = document.createElement('div');
        rulerLabel.className = 'zone-chart-label';
        rulerLabel.textContent = 'MIDI Note';
        const rulerTrack = document.createElement('div');
        rulerTrack.className = 'zone-chart-ruler-track';
        for (let note = 0; note <= 127; note += 16) {
            const tick = document.createElement('span');
            tick.className = 'zone-chart-tick';
            tick.style.left = `${(note / 128) * 100}%`;
            tick.textContent = String(note);
            if (note === 0) tick.style.transform = 'translateX(0)';
            if (note > 112) tick.style.transform = 'translateX(-100%)';
            rulerTrack.appendChild(tick);
        }
        ruler.append(rulerLabel, rulerTrack);
        container.appendChild(ruler);

        zones.forEach((zone, index) => {
            const row = document.createElement('div');
            row.className = 'zone-chart-row';

            const label = document.createElement('div');
            label.className = 'zone-chart-label';
            label.textContent = `Zone ${index + 1}`;

            const track = document.createElement('div');
            track.className = 'zone-chart-track';

            const bar = document.createElement('div');
            bar.className = 'zone-chart-bar';
            bar.classList.add('is-editable');
            const left = (zone.start / 128) * 100;
            const width = ((zone.end - zone.start + 1) / 128) * 100;
            bar.style.left = `${left}%`;
            bar.style.width = `${width}%`;
            bar.title = `Drag or resize MIDI ${zone.start}–${zone.end}`;
            bar.textContent = `${zone.start}–${zone.end}`;
            bar.tabIndex = 0;
            bar.setAttribute('role', 'button');
            bar.setAttribute('aria-haspopup', 'menu');
            bar.setAttribute('aria-expanded', 'false');
            bar.setAttribute('aria-label',
                `Zone ${index + 1}, MIDI ${zone.start} to ${zone.end}. Open zone actions with Shift+F10.`
            );
            bar.addEventListener('contextmenu', event => {
                event.preventDefault();
                this.openZoneChartContextMenu(index, event.clientX, event.clientY);
            });
            bar.addEventListener('keydown', event => {
                if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
                    event.preventDefault();
                    const rect = bar.getBoundingClientRect();
                    this.openZoneChartContextMenu(index, rect.left, rect.bottom);
                }
            });
            this.bindZoneChartBar(bar, track, index);
            track.appendChild(bar);

            row.append(label, track);
            container.appendChild(row);
        });

        const instrumentName = this.lib.melodic[this.currentMidi]?.name;
        description.textContent = instrumentName
            ? `${instrumentName}: ${zones.length} MIDI zones`
            : `${zones.length} MIDI zones`;
        this.renderZoneKeyboardMap();
    }

    openZoneChartContextMenu(index, x, y) {
        if (!this.zoneChartDraft || !this.zoneChartDraft[index]) return;

        const zone = this.zoneChartDraft[index];
        const menu = this.$('zoneChartContextMenu');
        this.zoneChartContextIndex = index;
        this.$('zoneChartContainer')
            .querySelectorAll('.zone-chart-bar')[index]
            ?.setAttribute('aria-expanded', 'true');
        this.$('btnTestZoneNotes').disabled = Boolean(zone.isNew);
        this.$('btnTestZoneNotes').title = zone.isNew
            ? 'Apply the zone map before testing this new zone.'
            : '';
        this.$('btnInsertZoneBefore').disabled = zone.end - zone.start < 1;
        this.$('btnInsertZoneAfter').disabled = zone.end - zone.start < 1;
        this.$('btnRemoveZone').disabled = this.zoneChartDraft.length <= 1;
        menu.hidden = false;

        requestAnimationFrame(() => {
            const dialog = this.$('zoneChartDialog');
            const dialogRect = dialog.getBoundingClientRect();
            const originX = dialogRect.left + dialog.clientLeft;
            const originY = dialogRect.top + dialog.clientTop;
            const maxLeft = dialog.clientWidth - menu.offsetWidth - 8;
            const maxTop = dialog.clientHeight - menu.offsetHeight - 8;
            menu.style.left = `${Math.max(8, Math.min(x - originX, maxLeft))}px`;
            menu.style.top = `${Math.max(8, Math.min(y - originY, maxTop))}px`;
            menu.querySelector('button:not(:disabled)')?.focus();
        });
    }

    closeZoneChartContextMenu(restoreFocus = false) {
        const menu = this.$('zoneChartContextMenu');
        if (menu.hidden) return;
        menu.hidden = true;
        menu.style.left = '';
        menu.style.top = '';

        if (Number.isInteger(this.zoneChartContextIndex)) {
            const bar = this.$('zoneChartContainer')
                .querySelectorAll('.zone-chart-bar')[this.zoneChartContextIndex];
            bar?.setAttribute('aria-expanded', 'false');
            if (restoreFocus) bar?.focus();
        }
        this.zoneChartContextIndex = null;
    }

    applyZoneChartContextAction(action) {
        const index = this.zoneChartContextIndex;
        this.closeZoneChartContextMenu();
        if (!Number.isInteger(index)) return;
        if (action === 'remove') {
            this.removeZoneChartZone(index);
        } else {
            this.insertZoneChartZone(index, action);
        }
        const nextIndex = action === 'after'
            ? index + 1
            : Math.min(index, this.zoneChartDraft.length - 1);
        this.$('zoneChartContainer')
            .querySelectorAll('.zone-chart-bar')[nextIndex]
            ?.focus();
    }

    insertZoneChartZone(index, position) {
        const zone = this.zoneChartDraft && this.zoneChartDraft[index];
        if (!zone) return;

        const width = zone.end - zone.start + 1;
        if (width < 2) return;

        const leftWidth = position === 'before'
            ? Math.ceil(width / 2)
            : Math.floor(width / 2);
        const split = zone.start + leftWidth - 1;
        this.zoneChartDraft.splice(index, 1,
            position === 'before'
                ? {start: zone.start, end: split, isNew: true}
                : {...zone, end: split},
            position === 'before'
                ? {...zone, start: split + 1}
                : {start: split + 1, end: zone.end, isNew: true}
        );

        this.renderZoneChart();
    }

    openZoneTestDialog() {
        const index = this.zoneChartContextIndex;
        const zone = this.zoneChartDraft && this.zoneChartDraft[index];
        if (!zone || zone.isNew) return;

        const program = Number(this.currentMidi);
        const bank = Number(this.currentBank);
        const instrument = this.lib.melodic[program];
        if (!instrument || !Number.isInteger(bank)) return;

        this.zoneTestSelection = {program, bank};
        this.closeZoneChartContextMenu();

        const dialog = this.$('zoneTestDialog');
        const description = this.$('zoneTestDescription');
        const notes = this.$('zoneTestNotes');
        const status = this.$('zoneTestStatus');
        description.textContent =
            `${instrument.name} - Bank ${bank}, Zone ${index + 1} (MIDI ${zone.start}-${zone.end})`;
        status.textContent = '';
        notes.replaceChildren();

        for (let pitch = zone.start; pitch <= zone.end; pitch += 1) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'zone-test-note';
            button.textContent = this.getMidiNoteName(pitch);
            button.setAttribute('aria-label', `Play ${button.textContent}, MIDI ${pitch}`);
            button.addEventListener('click', () => this.playZoneTestNote(pitch, button));
            notes.appendChild(button);
        }

        this.showDialogCentered(dialog);
    }

    getMidiNoteName(pitch) {
        const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
        return `${noteNames[pitch % 12]}${Math.floor(pitch / 12) - 1}`;
    }

    async playZoneTestNote(pitch, button) {
        const selection = this.zoneTestSelection;
        if (!selection || button.disabled) return;

        const channel = 0;
        const note = {player: null, timer: null, button};
        this.zoneTestNotes.set(pitch, note);
        button.disabled = true;
        this.$('zoneTestStatus').textContent = `Loading ${this.getMidiNoteName(pitch)}...`;

        try {
            const player = await this.ensureTimidityPlayer();
            note.player = player;
            if (this.zoneTestNotes.get(pitch) !== note) return;

            await player.noteOn(channel, selection.program, pitch, 100, {bank: selection.bank});
            if (this.zoneTestNotes.get(pitch) !== note) {
                player.noteOff(channel, pitch);
                return;
            }

            this.$('zoneTestStatus').textContent = `Playing ${this.getMidiNoteName(pitch)}.`;
            note.timer = window.setTimeout(() => {
                if (this.zoneTestNotes.get(pitch) !== note) return;
                this.zoneTestNotes.delete(pitch);
                try {
                    player.noteOff(channel, pitch);
                    this.$('zoneTestStatus').textContent = '';
                } catch (error) {
                    this.$('zoneTestStatus').textContent =
                        `Could not release ${this.getMidiNoteName(pitch)}: ${error.message}`;
                    this.log(`Zone note release failed for MIDI ${pitch}: ${error.message}`, 'err');
                }
                button.disabled = false;
            }, 500);
        } catch (error) {
            if (this.zoneTestNotes.get(pitch) === note) {
                this.zoneTestNotes.delete(pitch);
                button.disabled = false;
                this.$('zoneTestStatus').textContent =
                    `Could not play ${this.getMidiNoteName(pitch)}: ${error.message}`;
            }
            this.log(`Zone note test failed for MIDI ${pitch}: ${error.message}`, 'err');
        }
    }

    stopZoneTestNotes() {
        for (const [pitch, note] of this.zoneTestNotes) {
            if (note.timer !== null) window.clearTimeout(note.timer);
            if (note.player) {
                try {
                    note.player.noteOff(0, pitch);
                } catch (error) {
                    this.log(`Zone note release failed for MIDI ${pitch}: ${error.message}`, 'err');
                }
            }
            note.button.disabled = false;
        }
        this.zoneTestNotes.clear();
    }

    removeZoneChartZone(index) {
        if (!this.zoneChartDraft || this.zoneChartDraft.length <= 1
            || index < 0 || index >= this.zoneChartDraft.length) return;

        const [removed] = this.zoneChartDraft.splice(index, 1);
        if (index > 0) {
            this.zoneChartDraft[index - 1].end = removed.end;
        } else {
            this.zoneChartDraft[0].start = removed.start;
        }
        this.renderZoneChart();
    }

    bindZoneChartBar(bar, track, index) {
        bar.addEventListener('pointerdown', event => {
            if (event.button !== 0) return;
            event.preventDefault();

            const trackRect = track.getBoundingClientRect();
            const barRect = bar.getBoundingClientRect();
            const handleSize = 7;
            const mode = event.clientX - barRect.left <= handleSize
                ? 'left'
                : barRect.right - event.clientX <= handleSize
                    ? 'right'
                    : 'move';

            bar.setPointerCapture?.(event.pointerId);
            bar.classList.add('is-dragging');

            const originalZone = {...this.zoneChartDraft[index]};
            const dragOffset = Math.round(
                ((event.clientX - barRect.left) / trackRect.width) * 128
            );

            const getNote = clientX => Math.max(0, Math.min(127,
                Math.round(((clientX - trackRect.left) / trackRect.width) * 128)
            ));

            const onMove = moveEvent => {
                const note = getNote(moveEvent.clientX);

                if (mode === 'left') {
                    const minimum = index === 0 ? 0 : this.zoneChartDraft[index - 1].start + 1;
                    const maximum = originalZone.end - 1;
                    const start = Math.max(minimum, Math.min(maximum, note));
                    this.zoneChartDraft[index].start = start;
                    if (index > 0) this.zoneChartDraft[index - 1].end = start - 1;
                } else if (mode === 'right') {
                    const minimum = originalZone.start + 1;
                    const maximum = index === this.zoneChartDraft.length - 1
                        ? 127
                        : this.zoneChartDraft[index + 1].end - 1;
                    const end = Math.max(minimum, Math.min(maximum, note));
                    this.zoneChartDraft[index].end = end;
                    if (index < this.zoneChartDraft.length - 1) {
                        this.zoneChartDraft[index + 1].start = end + 1;
                    }
                } else {
                    const width = originalZone.end - originalZone.start + 1;
                    const minimum = index === 0
                        ? 0
                        : this.zoneChartDraft[index - 1].start + 1;
                    const maximum = index === this.zoneChartDraft.length - 1
                        ? 128 - width
                        : Math.min(128 - width, this.zoneChartDraft[index + 1].end - width);
                    const start = Math.max(minimum, Math.min(maximum, note - dragOffset));
                    const end = start + width - 1;
                    this.zoneChartDraft[index].start = start;
                    this.zoneChartDraft[index].end = end;
                    if (index > 0) this.zoneChartDraft[index - 1].end = start - 1;
                    if (index < this.zoneChartDraft.length - 1) {
                        this.zoneChartDraft[index + 1].start = end + 1;
                    }
                }

                this.renderZoneChart();
            };

            const onEnd = endEvent => {
                bar.classList.remove('is-dragging');
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onEnd);
                bar.releasePointerCapture?.(endEvent.pointerId);
            };

            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onEnd, {once: true});
        });
    }

    resetZoneChartDraft() {
        if (!this.zoneChartOriginal) return;
        this.zoneChartDraft = this.zoneChartOriginal.map(range => ({...range}));
        this.renderZoneChart();
    }

    applyZoneChartDraft() {
        if (!this.zoneChartDraft || this.zoneChartDraft.length === 0) return;

        const first = this.zoneChartDraft[0];
        const last = this.zoneChartDraft[this.zoneChartDraft.length - 1];
        if (first.start !== 0 || last.end !== 127) {
            this.setPresetEditorStatus('Zone ranges must cover MIDI pitches 0 through 127.', true);
            return;
        }

        const zones = [];
        let previousEnd = -1;
        for (const zone of this.zoneChartDraft) {
            if (!Number.isInteger(zone.start) || !Number.isInteger(zone.end)
                || zone.start <= previousEnd || zone.end < zone.start
                || zone.end > 127) {
                this.setPresetEditorStatus('Zone ranges must be ordered and have at least 1 pitch.', true);
                return;
            }
            zones.push(zone.end - zone.start + 1);
            previousEnd = zone.end;
        }
        if (zones.reduce((total, width) => total + width, 0) !== 128) {
            this.setPresetEditorStatus('Zone widths must total exactly 128 pitches.', true);
            return;
        }

        try {
            const preset = JSON.parse(this.$('presetJson').value);
            preset.zones = zones;
            this.$('presetJson').value = JSON.stringify(preset, null, 2);
        } catch (error) {
            this.setPresetEditorStatus(`Could not update preset zones: ${error.message}`, true);
            return;
        }

        this.applyPresetJson().then(applied => {
            if (applied) {
                let start = 0;
                this.zoneChartOriginal = zones.map(width => {
                    const range = {start, end: start + width - 1, isNew: false};
                    start = range.end + 1;
                    return range;
                });
                this.zoneChartDraft = this.zoneChartOriginal.map(range => ({...range}));
                this.renderZoneChart();
                this.updateZoneCount();
                this.setPresetEditorStatus('Zone ranges applied to the preset.');
            }
        }).catch(error => {
            this.setPresetEditorStatus(`Zone ranges apply failed: ${error.message}`, true);
        });
    }

    updatePatSize() {
        const output = this.$('statPatSize');
        try {
            const type = this.currentType;
            const program = this.currentMidi;
            const state = this.getInstrumentGeneratorState(type, program);
            let sampleLengths;

            if (type === 'drum') {
                const basePreset = this.getInstrumentPreset(type, program);
                const presetDuration = Number(basePreset && basePreset.duration);
                const duration = state.durationCustomized
                    || !Number.isFinite(presetDuration)
                    || presetDuration <= 0
                    ? state.duration
                    : Math.min(3, Math.max(0.05, presetDuration));
                const preset = {...basePreset, duration};
                const renderSampleRate = this.getDrumRenderSampleRate(preset, state.sampleRate);
                sampleLengths = [Math.round(renderSampleRate * (preset.duration || 0.5))];
            } else if (type === 'melodic') {
                const preset = this.presetWithWaveform(
                    this.getInstrumentPreset(type, program),
                    state.wave
                );
                const ranges = ProjectPatchGenerator.getPitchRanges(false, program, preset);
                sampleLengths = ranges.map(range => {
                    const rootNote = Math.round((range.pitchFrom + range.pitchTo) / 2);
                    const freq = this.getMelodicZoneRootFrequency(preset, state, rootNote);
                    return MelodicRenderer.estimateLength(preset, {
                        sampleRate: state.sampleRate,
                        freq,
                        duration: state.duration,
                    });
                });
            } else {
                throw new Error(`Unknown instrument type: ${type}.`);
            }

            const patBytes = 129 + 63 + 47 + sampleLengths.reduce(
                (total, length) => total + 96 + length * 2,
                0
            );
            output.textContent = patBytes >= 1024 * 1024
                ? `${(patBytes / (1024 * 1024)).toFixed(2)} MB`
                : `${(patBytes / 1024).toFixed(2)} KB`;
            output.title = 'Estimated without generating PCM samples.';
        } catch (error) {
            output.textContent = 'Unavailable';
            output.title = error.message;
            this.log(`PAT size estimation failed: ${error.message}`, 'err');
        }
    }

    // ---- Playback ----
    async playPreview(freqRatio = 1) {
        const r = this.getCurrentPCM();
        if (!r) return;
        const rate = this.currentType === 'drum' ? 1.0 : freqRatio;
        try {
            const pan = this.getPresetPanValue(
                this.getInstrumentPreset(this.currentType, this.currentMidi)
            ) ?? 64;
            const started = await this.audio.play(r.pcm, r.SR, rate, pan);
            if (!started) return;
        } catch (error) {
            this.log(`Preview playback failed: ${error.message}`, 'err');
            return;
        }
        const label = this.currentType === 'drum'
            ? 'Drum ' + this.currentMidi
            : this.lib.melodic[this.currentMidi].name;
        this.log(`Preview: ${label} @ ${rate.toFixed(2)}x`);
    }

    playScale() {
        if (this.currentType === 'drum') {
            const notes = [36, 38, 42, 38, 36, 38, 46, 49];
            notes.forEach((n, i) => setTimeout(() => {
                this.selectInstrument('drum', n);
                this.playPreview();
            }, i * 220));
            return;
        }
        const notes = [0, 2, 4, 5, 7, 9, 11, 12];
        notes.forEach((semi, i) => {
            setTimeout(() => this.playPreview(Math.pow(2, semi / 12)), i * 180);
        });
    }

    // ---- Build patch ----
    buildPatchForCurrent() {
        this.saveCurrentGeneratorState();
        if (this.currentType === 'drum') {
            const drum = this.lib.findDrum(this.currentMidi);
            if (!drum) throw new Error(`Unknown drum note ${this.currentMidi}.`);
            return {
                buf: this.buildMidiPatch(true, this.currentMidi),
                fname: `drum_${String(drum.note).padStart(2, '0')}_${this.slugify(drum.name)}.pat`,
            };
        }

        const instrument = this.lib.melodic[this.currentMidi];
        if (!instrument) throw new Error(`Unknown melodic program ${this.currentMidi}.`);
        return {
            buf: this.buildMidiPatch(false, this.currentMidi),
            fname: `${String(this.currentMidi).padStart(3, '0')}_${this.slugify(instrument.name)}.pat`,
        };
    }

    downloadCurrent() {
        const { buf, fname } = this.buildPatchForCurrent();
        FileDownloader.downloadBytes(buf, fname);
        this.log(`✓ ${fname} — ${buf.byteLength.toLocaleString()} bytes`, 'ok');
    }

    exportZoneCount(bankGroups = this.getExportBankGroups()) {
        return this.getExportZoneCount(bankGroups);
    }

    updateExportProgress(percent, label) {
        const value = Math.max(0, Math.min(100, Math.round(percent)));
        this.exportProgressValue = value;
        const progressBar = this.$('progressBar');
        const progressTrack = this.$('progressTrack');
        progressBar.style.width = `${value}%`;
        progressTrack.setAttribute('aria-valuenow', String(value));
        progressTrack.setAttribute('aria-valuetext', `${value}% — ${label}`);
        this.$('exportProgressLabel').textContent = label;
        this.$('midiStatus').textContent = label;
    }

    beginExportProgress(label) {
        this.$('progressWrap').classList.add('show');
        this.updateExportProgress(0, label);
        requestAnimationFrame(() => {
            const main = document.querySelector('main');
            if (main && main.scrollHeight > main.clientHeight) {
                main.scrollTo({top: main.scrollHeight, behavior: 'smooth'});
                return;
            }
            this.$('progressWrap').scrollIntoView({behavior: 'smooth', block: 'end'});
        });
    }

    async yieldForExportPaint() {
        await new Promise(resolve => setTimeout(resolve, 32));
    }

    groupSoundFontPresetZones(encoded, presets, sourceInstruments, sampleCount) {
        const presetHeaders = [];
        const presetBags = [];
        const presetGenerators = [];
        const instrumentHeaders = [];
        const instrumentBags = [];
        const instrumentGenerators = [];
        let totalZones = 0;

        if (!Array.isArray(presets) || !Array.isArray(sourceInstruments)) {
            throw new Error('SoundFont preset zone data is unavailable.');
        }
        for (const preset of presets) {
            if (!Array.isArray(preset.zones) || preset.zones.length === 0) {
                throw new Error('A SoundFont preset has no sample zones.');
            }
            totalZones += preset.zones.length;
            for (const zone of preset.zones) {
                const instrument = sourceInstruments[zone.instrumentIndex];
                if (!instrument || !Number.isInteger(instrument.sampleIndex)
                    || instrument.sampleIndex < 0 || instrument.sampleIndex >= sampleCount
                    || !Number.isInteger(instrument.rootKey)
                    || instrument.rootKey < 0 || instrument.rootKey > 127) {
                    throw new Error('A SoundFont sample zone has invalid instrument data.');
                }
                if (zone.keyRange && (
                    !Array.isArray(zone.keyRange)
                    || zone.keyRange.length !== 2
                    || !Number.isInteger(zone.keyRange[0])
                    || !Number.isInteger(zone.keyRange[1])
                    || zone.keyRange[0] < 0
                    || zone.keyRange[1] > 127
                    || zone.keyRange[0] > zone.keyRange[1]
                )) {
                    throw new Error('A SoundFont sample zone has an invalid key range.');
                }
            }
        }
        if (presets.length > 0xFFFF || totalZones > 0xFFFF) {
            throw new RangeError('The SoundFont contains too many preset or sample zones.');
        }

        presets.forEach((preset, presetIndex) => {
            presetHeaders.push(SF2Exporter.presetHeader(preset, presetBags.length));
            presetBags.push(SF2Exporter.bag(presetGenerators.length));
            presetGenerators.push(SF2Exporter.generator(41, presetIndex));

            instrumentHeaders.push(SF2Exporter.instrumentHeader(preset.name, instrumentBags.length));
            for (const zone of preset.zones) {
                const instrument = sourceInstruments[zone.instrumentIndex];
                instrumentBags.push(SF2Exporter.bag(instrumentGenerators.length));
                const pan = SF2Exporter.panGeneratorAmount(zone.pan);
                if (pan !== null) {
                    instrumentGenerators.push(SF2Exporter.generator(17, pan));
                }
                if (zone.keyRange) {
                    const [low, high] = zone.keyRange;
                    instrumentGenerators.push(SF2Exporter.generator(43, low | (high << 8)));
                }
                instrumentGenerators.push(SF2Exporter.generator(54, instrument.loop ? 1 : 0));
                instrumentGenerators.push(SF2Exporter.generator(58, instrument.rootKey));
                instrumentGenerators.push(SF2Exporter.generator(53, instrument.sampleIndex));
            }
        });

        presetBags.push(SF2Exporter.bag(presetGenerators.length));
        presetHeaders.push(SF2Exporter.presetHeader(
            {name: 'EOP', program: 0, bank: 0},
            presetBags.length - 1
        ));
        instrumentBags.push(SF2Exporter.bag(instrumentGenerators.length));
        instrumentHeaders.push(SF2Exporter.instrumentHeader('EOI', instrumentBags.length - 1));

        if (presetGenerators.length > 0xFFFF || instrumentGenerators.length > 0xFFFF) {
            throw new RangeError('The SoundFont contains too many zone generators.');
        }

        const bytes = new Uint8Array(encoded);
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const readFourCC = offset => String.fromCharCode(
            bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]
        );
        if (readFourCC(0) !== 'RIFF' || readFourCC(8) !== 'sfbk'
            || view.getUint32(4, true) !== bytes.length - 8) {
            throw new Error('The SoundFont encoder returned an invalid RIFF file.');
        }

        let pdtaOffset = -1;
        let pdtaLength = 0;
        for (let offset = 12; offset + 8 <= bytes.length;) {
            const chunkId = readFourCC(offset);
            const chunkSize = view.getUint32(offset + 4, true);
            const dataOffset = offset + 8;
            const chunkEnd = dataOffset + chunkSize + (chunkSize & 1);
            if (chunkEnd > bytes.length) {
                throw new Error('The SoundFont encoder returned an invalid chunk size.');
            }
            if (chunkId === 'LIST' && readFourCC(dataOffset) === 'pdta') {
                pdtaOffset = offset;
                pdtaLength = chunkEnd - offset;
                break;
            }
            offset = chunkEnd;
        }
        if (pdtaOffset < 0 || pdtaOffset + pdtaLength !== bytes.length) {
            throw new Error('The SoundFont preset tables are unavailable.');
        }

        let sampleHeaders = null;
        const pdtaContentEnd = pdtaOffset + 8 + view.getUint32(pdtaOffset + 4, true);
        for (let offset = pdtaOffset + 12; offset + 8 <= pdtaContentEnd;) {
            const chunkSize = view.getUint32(offset + 4, true);
            const chunkEnd = offset + 8 + chunkSize + (chunkSize & 1);
            if (chunkEnd > pdtaContentEnd) {
                throw new Error('The SoundFont encoder returned an invalid preset table.');
            }
            if (readFourCC(offset) === 'shdr') {
                sampleHeaders = bytes.slice(offset, chunkEnd);
                break;
            }
            offset = chunkEnd;
        }
        if (!sampleHeaders) {
            throw new Error('The SoundFont sample headers are unavailable.');
        }

        const pdta = SF2Exporter.list('pdta', [
            SF2Exporter.chunk('phdr', SF2Exporter.join(presetHeaders)),
            SF2Exporter.chunk('pbag', SF2Exporter.join(presetBags)),
            SF2Exporter.chunk('pmod', new Uint8Array(10)),
            SF2Exporter.chunk('pgen', SF2Exporter.join(presetGenerators)),
            SF2Exporter.chunk('inst', SF2Exporter.join(instrumentHeaders)),
            SF2Exporter.chunk('ibag', SF2Exporter.join(instrumentBags)),
            SF2Exporter.chunk('imod', new Uint8Array(10)),
            SF2Exporter.chunk('igen', SF2Exporter.join(instrumentGenerators)),
            sampleHeaders,
        ]);
        if (pdta.length > pdtaLength) {
            throw new RangeError('The grouped SoundFont preset tables exceed their available space.');
        }

        bytes.set(pdta, pdtaOffset);
        const outputLength = pdtaOffset + pdta.length;
        new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
            .setUint32(4, outputLength - 8, true);
        return bytes.subarray(0, outputLength);
    }

    finishExportProgress() {
        this.$('progressWrap').classList.remove('show');
        this.$('progressBar').style.width = '0%';
        this.$('progressTrack').setAttribute('aria-valuenow', '0');
        this.$('progressTrack').removeAttribute('aria-valuetext');
        this.$('exportProgressLabel').textContent = '';
        this.exportProgressValue = 0;
    }

    async downloadSoundFont(format = 'sf2') {
        this.saveCurrentGeneratorState();
        const isSf3 = format === 'sf3';
        const sf2Button = this.$('btnSoundFont');
        const sf3Button = this.$('btnSoundFontSf3');
        const samples = [];
        const instruments = [];
        const presets = [];
        let bankGroups = [];
        let totalZones = 0;
        let completedZones = 0;
        sf2Button.disabled = true;
        sf3Button.disabled = true;
        this.beginExportProgress(`Preparing ${format.toUpperCase()} export...`);

        try {
            if (format !== 'sf2' && format !== 'sf3') {
                throw new Error(`Unsupported SoundFont format: ${format}`);
            }
            if (typeof SF2Exporter === 'undefined') {
                throw new Error('The SF2/SF3 exporter is unavailable.');
            }
            bankGroups = this.getExportBankGroups();
            if (!bankGroups.length) throw new Error('No instruments are available to export.');
            if (bankGroups.some(bank =>
                bank.melodic.length && bank.bankNumber > 16383
            )) {
                throw new Error('A project bank number is too large for a SoundFont bank.');
            }
            const drumBanks = bankGroups.filter(bank => bank.drum.length);
            if (drumBanks.length > 128) {
                throw new Error('A SoundFont can contain at most 128 drum kits.');
            }
            const drumKitIds = new Map(drumBanks.map((bank, index) => [bank.bankNumber, index]));
            totalZones = this.exportZoneCount(bankGroups);
            if (totalZones === 0) throw new Error('No instrument zones are available to export.');
            await this.yieldForExportPaint();
            for (const bank of bankGroups) {
                for (const instrument of bank.melodic) {
                    const program = Number(instrument.program);
                    const presetZones = [];
                    const state = this.getInstrumentGeneratorState('melodic', program, bank.bankNumber);
                    const preset = this.getInstrumentPreset('melodic', program, bank.bankNumber);
                    const presetPan = this.getPresetPanValue(preset);
                    await this.buildMidiPatchDataInChunks(
                        false,
                        program,
                        preset,
                        state,
                        () => false,
                        (zoneData, zoneIndex, zoneCount) => {
                            for (const zone of zoneData.zones) {
                                const {sample, keyRange, rootKey} = zone;
                                const sampleIndex = samples.length;
                                samples.push({
                                    name: sample.name,
                                    pcm: sample.pcm16 || SF2Exporter.toInt16(sample.pcm),
                                    sampleRate: sample.sampleRate,
                                    rootKey,
                                    loop: sample.isLoop,
                                    loopStart: sample.loopStart,
                                    loopEnd: sample.loopEnd,
                                });
                                const instrumentIndex = instruments.length;
                                instruments.push({
                                    name: `${instrument.name} ${zoneIndex + 1}`,
                                    sampleIndex,
                                    rootKey,
                                    loop: sample.isLoop,
                                });
                                presetZones.push({instrumentIndex, keyRange, pan: presetPan});
                            }
                            completedZones++;
                            this.updateExportProgress(
                                completedZones / totalZones * 70,
                                `Rendering bank ${bank.bankNumber} melodic ${String(program + 1).padStart(3, '0')} — ${instrument.name}, zone ${zoneIndex + 1}/${zoneCount}`
                            );
                        },
                        bank.bankNumber
                    );
                    presets.push({
                        name: instrument.name,
                        program,
                        bank: bank.bankNumber,
                        zones: presetZones,
                    });
                }

                if (!bank.drum.length) continue;
                const drumZones = [];
                for (const drum of bank.drum) {
                    const note = Number(drum.note);
                    const drumState = this.getInstrumentGeneratorState('drum', note, bank.bankNumber);
                    const drumPreset = this.getInstrumentPreset('drum', note, bank.bankNumber);
                    const drumPan = this.getPresetPanValue(drumPreset);
                    await this.buildMidiPatchDataInChunks(
                        true,
                        note,
                        drumPreset,
                        drumState,
                        () => false,
                        zoneData => {
                            for (const zone of zoneData.zones) {
                                const {sample, keyRange, rootKey} = zone;
                                const sampleIndex = samples.length;
                                samples.push({
                                    name: sample.name,
                                    pcm: sample.pcm16 || SF2Exporter.toInt16(sample.pcm),
                                    sampleRate: sample.sampleRate,
                                    rootKey,
                                    loop: sample.isLoop,
                                    loopStart: sample.loopStart,
                                    loopEnd: sample.loopEnd,
                                });
                                const instrumentIndex = instruments.length;
                                instruments.push({
                                    name: drum.name,
                                    sampleIndex,
                                    rootKey,
                                    loop: sample.isLoop,
                                });
                                drumZones.push({instrumentIndex, keyRange, pan: drumPan});
                            }
                            completedZones++;
                            this.updateExportProgress(
                                completedZones / totalZones * 70,
                                `Rendering bank ${bank.bankNumber} drum ${String(note).padStart(3, '0')} — ${drum.name}`
                            );
                        },
                        bank.bankNumber
                    );
                }
                presets.push({
                    name: bank.bankNumber === 0 ? 'GM Drums' : this.getProjectBankName('drum', bank.bankNumber),
                    program: drumKitIds.get(bank.bankNumber),
                    bank: 128,
                    zones: drumZones,
                });
            }

            const projectName = this.projects.find(project => project.id === this.currentProjectId)?.name || 'GUS Project';
            this.updateExportProgress(70, 'Packing SoundFont sample data...');
            await this.yieldForExportPaint();
            const encodedSoundFont = await SF2Exporter.encodeAsync(
                {name: projectName, samples, instruments, presets},
                percent => this.updateExportProgress(
                    70 + percent * (isSf3 ? 0.15 : 0.29),
                    `Packing SoundFont data — ${Math.round(percent)}%`
                )
            );
            const sf2 = this.groupSoundFontPresetZones(
                encodedSoundFont,
                presets,
                instruments,
                samples.length
            );
            let soundFont = sf2;
            if (isSf3) {
                this.updateExportProgress(85, 'Compressing SoundFont samples to SF3...');
                await this.yieldForExportPaint();
                soundFont = await SF2Exporter.encodeSF3Async(sf2, {
                    quality: 0.5,
                    onProgress: progress => this.updateExportProgress(
                        85 + progress.percent * 0.14,
                        `Compressing SoundFont samples to SF3 — ${progress.percent}%`
                    )
                });
            }
            const filename = `${this.getProjectZipFilename().replace(/\.zip$/i, '')}.${format}`;
            FileDownloader.download(new Blob([soundFont], {type: 'application/octet-stream'}), filename);
            this.updateExportProgress(100, `${format.toUpperCase()} downloaded: ${filename}`);
            this.log(`${format.toUpperCase()} exported: ${filename} (${(soundFont.byteLength / 1024 / 1024).toFixed(1)} MB).`, 'ok');
            await this.yieldForExportPaint();
        } catch (error) {
            this.updateExportProgress(this.exportProgressValue, `${format.toUpperCase()} export failed: ${error.message}`);
            this.log(`${format.toUpperCase()} export failed: ${error.message}`, 'err');
        } finally {
            this.finishExportProgress();
            sf2Button.disabled = false;
            sf3Button.disabled = false;
        }
    }

    encodeSfzWav(sample) {
        const pcm = sample && sample.pcm;
        const sampleRate = Number(sample && sample.sampleRate);
        if (!pcm || !Number.isInteger(pcm.length) || pcm.length === 0) {
            throw new Error('SFZ export encountered an empty sample.');
        }
        if (!Number.isInteger(sampleRate) || sampleRate < 1 || sampleRate > 192000) {
            throw new Error('SFZ export encountered an invalid sample rate.');
        }

        const dataBytes = pcm.length * 2;
        if (!Number.isSafeInteger(dataBytes) || dataBytes + 36 > 0xFFFFFFFF) {
            throw new Error('SFZ sample is too large for a WAV file.');
        }
        const buffer = new ArrayBuffer(44 + dataBytes);
        const view = new DataView(buffer);
        const writeTag = (offset, tag) => {
            for (let index = 0; index < tag.length; index++) {
                view.setUint8(offset + index, tag.charCodeAt(index));
            }
        };
        writeTag(0, 'RIFF');
        view.setUint32(4, buffer.byteLength - 8, true);
        writeTag(8, 'WAVE');
        writeTag(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * 2, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        writeTag(36, 'data');
        view.setUint32(40, dataBytes, true);
        for (let index = 0; index < pcm.length; index++) {
            const value = Number(pcm[index]);
            if (!Number.isFinite(value)) {
                throw new Error('SFZ sample contains a non-finite PCM value.');
            }
            view.setInt16(
                44 + index * 2,
                Math.round(Math.max(-1, Math.min(1, value)) * 32767),
                true
            );
        }
        return buffer;
    }

    async downloadSfzZip() {
        if (typeof JSZip === 'undefined') {
            this.log('JSZip is unavailable.', 'err');
            return;
        }
        this.saveCurrentGeneratorState();
        const button = this.$('btnSfzZip');
        const zip = new JSZip();
        let bankGroups = [];
        const manifest = [];
        let totalZones = 0;
        let completedZones = 0;
        button.disabled = true;
        this.beginExportProgress('Preparing SFZ ZIP export...');

        try {
            bankGroups = this.getExportBankGroups();
            if (!bankGroups.length) throw new Error('No instruments are available to export.');
            totalZones = this.exportZoneCount(bankGroups);
            if (totalZones === 0) throw new Error('No instrument zones are available to export.');
            await this.yieldForExportPaint();

            for (const bank of bankGroups) {
                for (const type of ['melodic', 'drum']) {
                    const isDrum = type === 'drum';
                    const instruments = isDrum ? bank.drum : bank.melodic;
                    for (const instrument of instruments) {
                        const midi = Number(isDrum ? instrument.note : instrument.program);
                        const state = this.getInstrumentGeneratorState(type, midi, bank.bankNumber);
                        const preset = this.getInstrumentPreset(type, midi, bank.bankNumber);
                        const patchData = await this.buildMidiPatchDataInChunks(
                            isDrum,
                            midi,
                            preset,
                            state,
                            () => false,
                            (_zoneData, zoneIndex, zoneCount) => {
                                completedZones++;
                                this.updateExportProgress(
                                    completedZones / totalZones * 75,
                                    `Rendering bank ${bank.bankNumber} ${type} ${String(midi).padStart(3, '0')} — ${instrument.name}, zone ${zoneIndex + 1}/${zoneCount}`
                                );
                            },
                            bank.bankNumber
                        );
                        if (!patchData.zones.length) {
                            throw new Error(`Instrument "${instrument.name}" produced no sample zones.`);
                        }

                        const stem = `${String(bank.bankNumber).padStart(3, '0')}_${type}_${String(midi).padStart(3, '0')}_${this.slugify(instrument.name) || 'instrument'}`;
                        const regions = [];
                        const pan = this.getPresetPanValue(preset);
                        const sfzPan = pan === null
                            ? null
                            : Math.round((pan - 64) * (pan < 64 ? 100 / 64 : 100 / 63));
                        for (let zoneIndex = 0; zoneIndex < patchData.zones.length; zoneIndex++) {
                            const zone = patchData.zones[zoneIndex];
                            const sample = zone.sample;
                            const samplePath = `samples/${stem}/sample_${String(zoneIndex + 1).padStart(3, '0')}.wav`;
                            zip.file(samplePath, this.encodeSfzWav(sample));

                            if (!Array.isArray(zone.keyRange) || zone.keyRange.length !== 2
                                || !zone.keyRange.every(key => Number.isInteger(key) && key >= 0 && key <= 127)
                                || zone.keyRange[0] > zone.keyRange[1]
                                || !Number.isInteger(zone.rootKey) || zone.rootKey < 0 || zone.rootKey > 127) {
                                throw new Error(`Instrument "${instrument.name}" has an invalid key zone.`);
                            }
                            const [lowKey, highKey] = zone.keyRange;
                            const opcodes = [
                                `sample=../${samplePath}`,
                                `lokey=${lowKey}`,
                                `hikey=${highKey}`,
                                `pitch_keycenter=${zone.rootKey}`
                            ];
                            if (sfzPan !== null && sfzPan !== 0) opcodes.push(`pan=${sfzPan}`);
                            if (isDrum) opcodes.push(`key=${midi}`);
                            if (sample.isLoop && sample.loopEnd > sample.loopStart) {
                                opcodes.push(
                                    'loop_mode=loop_continuous',
                                    `loop_start=${Math.floor(sample.loopStart)}`,
                                    `loop_end=${Math.floor(sample.loopEnd)}`
                                );
                            }
                            regions.push(`<region> ${opcodes.join(' ')}`);
                        }

                        const description = String(instrument.name || 'Instrument')
                            .replace(/[\r\n"]/g, ' ')
                            .replace(/\s+/g, ' ')
                            .trim()
                            .slice(0, 120) || 'Instrument';
                        const sfzPath = `sfz/${stem}.sfz`;
                        zip.file(sfzPath, [
                            '<control>',
                            `description="${description}"`,
                            '',
                            ...regions,
                            ''
                        ].join('\n'));
                        manifest.push({
                            sfz: sfzPath,
                            name: instrument.name,
                            bank: bank.bankNumber,
                            type: isDrum ? 'drum' : 'melodic',
                            instrument: midi,
                            sampleCount: patchData.zones.length
                        });
                    }
                }
            }

            zip.file('manifest.json', JSON.stringify({
                project: this.projects.find(project => project.id === this.currentProjectId)?.name || 'GUS Project',
                instruments: manifest
            }, null, 2));
            zip.file('README.txt', [
                'GUS Patch Generator — SFZ ZIP Export',
                '======================================',
                '',
                'Each SFZ file describes one generated instrument or drum.',
                'Extract the archive without changing its folder structure, then load',
                'an SFZ file in an SFZ-compatible player.',
                'Sample paths are relative to each SFZ file.',
                '',
                `SFZ files: ${manifest.length}`,
                `WAV samples: ${manifest.reduce((total, item) => total + item.sampleCount, 0)}`,
                ''
            ].join('\n'));

            this.updateExportProgress(85, 'Compressing SFZ ZIP archive...');
            const blob = await zip.generateAsync(
                {type: 'blob', compression: 'DEFLATE', compressionOptions: {level: 9}},
                metadata => this.updateExportProgress(
                    85 + metadata.percent * 0.14,
                    `Compressing SFZ ZIP archive — ${Math.round(metadata.percent)}%`
                )
            );
            const filename = `${this.getProjectZipFilename().replace(/\.zip$/i, '')}_sfz.zip`;
            FileDownloader.download(blob, filename);
            this.updateExportProgress(100, `SFZ ZIP downloaded: ${filename}`);
            this.log(`SFZ ZIP exported: ${filename} (${(blob.size / 1024 / 1024).toFixed(1)} MB).`, 'ok');
            await this.yieldForExportPaint();
        } catch (error) {
            this.updateExportProgress(this.exportProgressValue, `SFZ ZIP export failed: ${error.message}`);
            this.log(`SFZ ZIP export failed: ${error.message}`, 'err');
        } finally {
            this.finishExportProgress();
            button.disabled = false;
        }
    }

    async downloadAllZip() {
        if (typeof JSZip === 'undefined') {
            this.log('JSZip is unavailable.', 'err');
            return;
        }
        this.saveCurrentGeneratorState();
        const button = this.$('btnZip');
        const zip = new JSZip();
        const sampleRates = new Set();
        let bankGroups = [];
        let totalZones = 0;
        let completedZones = 0;
        button.disabled = true;
        this.beginExportProgress('Preparing ZIP export...');

        try {
            bankGroups = this.getExportBankGroups();
            if (!bankGroups.length) throw new Error('No instruments are available to export.');
            totalZones = this.exportZoneCount(bankGroups);
            if (totalZones === 0) throw new Error('No instrument zones are available to export.');
            await this.yieldForExportPaint();
            const exportedPatches = [];
            const usedPaths = new Set();
            for (const bank of bankGroups) {
                for (const type of ['melodic', 'drum']) {
                    const isDrum = type === 'drum';
                    const instruments = isDrum ? bank.drum : bank.melodic;
                    const folderType = isDrum ? 'drum' : 'tone';
                    this.log(`Building ${instruments.length} ${folderType} patches in bank ${bank.bankNumber}...`, 'info');
                    for (const instrument of instruments) {
                        const midi = Number(isDrum ? instrument.note : instrument.program);
                        const name = instrument.name;
                        const state = this.getInstrumentGeneratorState(type, midi, bank.bankNumber);
                        const preset = this.getInstrumentPreset(type, midi, bank.bankNumber);
                        sampleRates.add(state.sampleRate);
                        const patchData = await this.buildMidiPatchDataInChunks(
                            isDrum,
                            midi,
                            preset,
                            state,
                            () => false,
                            (_zoneData, zoneIndex, zoneCount) => {
                                completedZones++;
                                this.updateExportProgress(
                                    completedZones / totalZones * 85,
                                    `Building bank ${bank.bankNumber} ${folderType} ${String(midi).padStart(3, '0')} — ${name}, zone ${zoneIndex + 1}/${zoneCount}`
                                );
                            },
                            bank.bankNumber
                        );
                        const buffer = GusPatchEncoder.encode({
                            name: patchData.name,
                            samples: patchData.zones.map(({sample}) => sample),
                        });
                        const filename = `${String(midi).padStart(3, '0')}_${this.slugify(name) || 'instrument'}.pat`;
                        const folderPath = `${bank.bankNumber}/${folderType}/`;
                        let uniqueFilename = filename;
                        let suffix = 1;
                        while (usedPaths.has(folderPath + uniqueFilename)) {
                            uniqueFilename = filename.replace(/\.pat$/i, `_${suffix++}.pat`);
                        }
                        usedPaths.add(folderPath + uniqueFilename);
                        zip.folder(String(bank.bankNumber)).folder(folderType).file(uniqueFilename, buffer);
                        const exportedPatch = {
                            bank: bank.bankNumber,
                            bankName: this.getProjectBankName(type, bank.bankNumber),
                            type: folderType,
                            instrument: midi,
                            name,
                            filePath: folderPath + uniqueFilename,
                        };
                        const pan = this.getPresetPanValue(preset);
                        if (pan !== null) exportedPatch.pan = pan;
                        exportedPatches.push(exportedPatch);
                    }
                }
            }

            this.log('Creating timidity.cfg, manifest, and README...', 'info');
            const sampleRateLabel = sampleRates.size === 1
                ? `${sampleRates.values().next().value} Hz`
                : 'Varies by instrument state';
            zip.file('manifest.json', JSON.stringify(exportedPatches, null, 2));
            zip.file('timidity.cfg', this._buildTimidityCfg(bankGroups, exportedPatches, sampleRateLabel));
            zip.file('README.txt', this._buildReadme(sampleRateLabel, bankGroups, exportedPatches.length));

            this.log('Compressing ZIP archive...', 'info');
            const blob = await zip.generateAsync(
                {type: 'blob', compression: 'DEFLATE', compressionOptions: {level: 9}},
                metadata => this.updateExportProgress(
                    85 + metadata.percent * 0.14,
                    `Compressing ZIP archive — ${Math.round(metadata.percent)}%`
                )
            );
            const filename = this.getProjectZipFilename();
            FileDownloader.download(blob, filename);
            this.updateExportProgress(100, `ZIP downloaded: ${filename}`);
            this.log(`✓ Complete: ${(blob.size / 1024).toFixed(1)} KB`, 'ok');
            await this.yieldForExportPaint();
        } catch (error) {
            this.updateExportProgress(this.exportProgressValue, `ZIP export failed: ${error.message}`);
            this.log(`ZIP export failed: ${error.message}`, 'err');
        } finally {
            this.finishExportProgress();
            button.disabled = false;
        }
    }

    _buildTimidityCfg(bankGroups, exportedPatches, sampleRateLabel) {
        const lines = [];
        lines.push('# ================================================');
        lines.push('# TiMidity++ Configuration File');
        lines.push('# Generated by GUS Patch Generator');
        lines.push('# All samples in the included PAT files are generated algorithmically.');
        lines.push('# They are not recordings or samples taken from third parties.');
        lines.push('# Visit https://composer.planetbiru.com');
        lines.push('#');
        lines.push('# The "dir" path below is relative to the location');
        lines.push('# of this timidity.cfg file. Patches are stored as');
        lines.push('# <bank>/<tone|drum>/<instrument>.pat.');
        lines.push('dir .');
        lines.push('# ================================================');
        lines.push('');

        for (const bank of bankGroups) {
            const melodic = exportedPatches.filter(
                patch => patch.bank === bank.bankNumber && patch.type === 'tone'
            );
            if (melodic.length) {
                lines.push(`# ---- Bank ${bank.bankNumber} melodic ----`);
                lines.push(`bank ${bank.bankNumber}`);
                for (const patch of melodic) {
                    lines.push(`${patch.instrument} ${patch.filePath}${patch.pan == null ? '' : ` pan=${patch.pan}`}`);
                }
                lines.push('');
            }

            const drums = exportedPatches.filter(
                patch => patch.bank === bank.bankNumber && patch.type === 'drum'
            );
            if (drums.length) {
                lines.push(`# ---- Drumset ${bank.bankNumber} ----`);
                lines.push(`drumset ${bank.bankNumber}`);
                for (const patch of drums) {
                    lines.push(`${patch.instrument} ${patch.filePath}${patch.pan == null ? '' : ` pan=${patch.pan}`}`);
                }
                lines.push('');
            }
        }

        return lines.join('\n');
    }


    _buildReadme(sampleRateLabel, bankGroups, patchCount) {
        const bankContents = bankGroups.flatMap(bank => [
            `  ${bank.bankNumber}/`,
            ...(bank.melodic.length ? [`    tone/  ${bank.melodic.length} melodic patches`] : []),
            ...(bank.drum.length ? [`    drum/  ${bank.drum.length} drum patches`] : []),
        ]);
        return [
            'GUS Patch Generator — Output Package',
            '=====================================',
            '',
            `Sample rate : ${sampleRateLabel}`,
            'Format      : Gravis Ultrasound Patch (.pat, 16-bit signed PCM, little-endian)',
            `PAT files   : ${patchCount}`,
            '',
            'Package contents:',
            '  timidity.cfg   TiMidity++ configuration',
            '  manifest.json  Bank, type, instrument, and file-path details',
            '  README.txt     This file',
            '  <bank>/        Bank-specific patch folders:',
            ...bankContents,
            '',
            '─── Usage with TiMidity++ ─────────────────',
            '  1. Extract the entire ZIP into one folder.',
            '  2. cd into that folder.',
            '  3. Run:',
            '        timidity -c timidity.cfg song.mid',
            '',
            '  Render to WAV:',
            '        timidity -c timidity.cfg -Ow -o out.wav song.mid',
            '',
            '  Render to OGG:',
            '        timidity -c timidity.cfg -Ov -o out.ogg song.mid',
            '',
            '─── Usage with WildMIDI ───────────────────',
            '  Select a bank folder, then copy its tone/ or drum/ files',
            '  into the corresponding WildMIDI folders as required.',
            '',
            '─── Usage with DOSBox ─────────────────────',
            '  Set the ULTRASND environment variable to the patch folder:',
            '    ULTRASND=240,1,1,3,3',
            '  Copy the selected bank’s tone/ and drum/ files into the',
            '  matching ULTRASND melodic and drum-set directories.',
            '',
            '─── Technical notes ───────────────────────',
            '  - All patches are generated purely from JavaScript oscillators.',
            '  - Melodic: each preset defines whether its sample uses sustain looping.',
            '    Loops are used for sustained instruments (organs, synth bass, bowed',
            '    strings, ensembles, brass, reeds, pipes, leads, pads, bagpipe, fiddle,',
            '    shanai, guitar harmonics, and overdriven/distortion guitars).',
            '    Other struck, plucked, and one-shot presets use non-looped samples.',
            '  - Looped samples include MENV and a default envelope (attack ~10ms,',
            '    release ~148ms) so note-off releases notes correctly.',
            '  - Drum   : one-shot, no loop.',
            '  - Vibrato and performance envelopes are handled by the GUS synth',
            '    during playback, not baked into the sample (avoids',
            '    "telephone ring" artifacts in loops).',
            '',
        ].join('\n');
    }

}
