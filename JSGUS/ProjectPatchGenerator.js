/**
 * Generates instrument sample data and patch files from presets.
 */
const LOW_REGISTER_LAYER_START = 130.81278265;
const LOW_REGISTER_LAYER_END = 261.6255653;

class ProjectPatchGenerator {
  static MODE_16BIT         = 0x01;
  static MODE_UNSIGNED_PCM  = 0x02;
  static MODE_LOOP          = 0x04;
  static MODE_SUSTAIN       = 0x20;
  static MODE_ENVELOPE      = 0x40;
  static MELODIC_PITCH_RANGES_HIGH = Object.freeze([
    {pitchFrom:0, pitchTo:15},
    {pitchFrom:16, pitchTo:21},
    {pitchFrom:22, pitchTo:27},
    {pitchFrom:28, pitchTo:33},
    {pitchFrom:34, pitchTo:39},
    {pitchFrom:40, pitchTo:45},
    {pitchFrom:46, pitchTo:50},
    {pitchFrom:51, pitchTo:55},
    {pitchFrom:56, pitchTo:60},
    {pitchFrom:61, pitchTo:65},
    {pitchFrom:66, pitchTo:70},
    {pitchFrom:71, pitchTo:75},
    {pitchFrom:76, pitchTo:80},
    {pitchFrom:81, pitchTo:85},
    {pitchFrom:86, pitchTo:91},
    {pitchFrom:92, pitchTo:97},
    {pitchFrom:98, pitchTo:103},
    {pitchFrom:104, pitchTo:111},
    {pitchFrom:112, pitchTo:127}
  ].map(range => Object.freeze(range)));
  static MELODIC_PITCH_RANGES_BASS = Object.freeze([
    {pitchFrom:0, pitchTo:5},
    {pitchFrom:6, pitchTo:10},
    {pitchFrom:11, pitchTo:15},
    {pitchFrom:16, pitchTo:20},
    {pitchFrom:21, pitchTo:25},
    {pitchFrom:26, pitchTo:30},
    {pitchFrom:31, pitchTo:35},
    {pitchFrom:36, pitchTo:40},
    {pitchFrom:41, pitchTo:45},
    {pitchFrom:46, pitchTo:50},
    {pitchFrom:51, pitchTo:55},
    {pitchFrom:56, pitchTo:60},
    {pitchFrom:61, pitchTo:66},
    {pitchFrom:67, pitchTo:72},
    {pitchFrom:73, pitchTo:95},
    {pitchFrom:96, pitchTo:127}
  ].map(range => Object.freeze(range)));
  static DRUM_PITCH_RANGES = Object.freeze([
    Object.freeze({pitchFrom:1, pitchTo:127})
  ]);

  static MELODIC_PITCH_RANGES_MEDIUM = Object.freeze([
    {pitchFrom:0, pitchTo:11},
    {pitchFrom:12, pitchTo:23},
    {pitchFrom:24, pitchTo:35},
    {pitchFrom:36, pitchTo:47},
    {pitchFrom:48, pitchTo:59},
    {pitchFrom:60, pitchTo:71},
    {pitchFrom:72, pitchTo:83},
    {pitchFrom:84, pitchTo:95},
    {pitchFrom:96, pitchTo:107},
    {pitchFrom:108, pitchTo:127}
  ].map(range => Object.freeze(range)));

  static MELODIC_PITCH_RANGES_LOW = Object.freeze([
    {pitchFrom:0, pitchTo:19},
    {pitchFrom:20, pitchTo:39},
    {pitchFrom:40, pitchTo:59},
    {pitchFrom:60, pitchTo:79},
    {pitchFrom:80, pitchTo:99},
    {pitchFrom:100, pitchTo:127}
  ].map(range => Object.freeze(range)));

  static MELODIC_PRECISION_PROGRAMS_HIGH = Object.freeze([
    // Acoustic, percussive, bowed, brass, and woodwind instruments.
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    24, 25, 26, 27, 28, 29, 30, 31,
    40, 41, 42, 43, 44, 45, 46, 47,
    56, 57, 58, 59, 60, 61, 62, 63,
    64, 65, 66, 67, 68, 69, 70, 71,
    72, 73, 74, 75, 76, 77, 78, 79
  ]);

  static MELODIC_PRECISION_PROGRAMS_BASS = Object.freeze([
    32, 33, 34, 35, 36, 37, 38, 39
  ]);

  static MELODIC_PRECISION_PROGRAMS_MEDIUM = Object.freeze([
    16, 17, 18, 19, 20, 21, 22, 23,
    48, 49, 50, 51, 52, 53, 54, 55,
    80, 81, 82, 83, 84, 85, 86, 87
  ]);

  static MELODIC_PRECISION_PROGRAMS_LOW = Object.freeze([
    88, 89, 90, 91, 92, 93, 94, 95,
    96, 97, 98, 99, 100, 101, 102, 103,
    104, 105, 106, 107, 108, 109, 110, 111,
    112, 113, 114, 115, 116, 117, 118, 119,
    120, 121, 122, 123, 124, 125, 126, 127
  ]);

  static WAVEFORM_TYPES = Object.freeze([
    Object.freeze({value: 'sine',     name: 'Sine',     description: 'Pure tone with no upper harmonics.'}),
    Object.freeze({value: 'triangle', name: 'Triangle', description: 'Soft, mellow tone with gently fading odd harmonics.'}),
    Object.freeze({value: 'square',   name: 'Square',   description: 'Hollow tone with strong odd harmonics.'}),
    Object.freeze({value: 'saw',      name: 'Saw',      description: 'Bright, buzzy tone with a full harmonic series.'}),
    Object.freeze({value: 'pulse',    name: 'Pulse',    description: 'Nasal, focused tone with a narrow pulse character.'}),
    Object.freeze({value: 'organ',    name: 'Organ',    description: 'Rich, steady tone shaped like organ drawbars.'}),
    Object.freeze({value: 'flute',    name: 'Flute',    description: 'Smooth, airy tone with very few high harmonics.'}),
    Object.freeze({value: 'clarinet', name: 'Clarinet', description: 'Woody tone led by odd harmonics.'}),
    Object.freeze({value: 'reed',     name: 'Reed',     description: 'Bright, reedy tone with strong upper harmonics.'}),
    Object.freeze({value: 'string',   name: 'String',   description: 'Full, sustained tone with a gradual harmonic roll-off.'}),
    Object.freeze({value: 'bell',     name: 'Bell',     description: 'Bright, metallic tone with uneven partial strengths.'}),
    Object.freeze({value: 'pluck',    name: 'Pluck',    description: 'Rounded attack with harmonics that taper like a plucked string.'}),
    Object.freeze({value: 'hammer',   name: 'Hammer',   description: 'Sharp, percussive tone with a quickly softening spectrum.'}),
    Object.freeze({value: 'bow',      name: 'Bow',      description: 'Dense, sustained tone with a strong bowed-string character.'}),
    Object.freeze({value: 'breath',   name: 'Breath',   description: 'Fundamental-led tone with a light breathy edge.'})
  ]);

  /**
   * Creates a patch generator.
   * @param {Object} [options] Render settings and optional melodic/drum preset collections.
   * @returns {ProjectPatchGenerator} The initialized generator.
   */
  constructor(options = {}) {
    const {
      sampleRate = 22050,
      duration = 0.25,
      melodicPresets,
      drumPresets
    } = options;
    this.sampleRate = sampleRate;
    this.duration = duration;
    this.usePresetDuration = !Object.prototype.hasOwnProperty.call(options, 'duration');
    this.library = new InstrumentLibrary(melodicPresets, drumPresets);
  }

  /**
   * Lists available melodic programs or drum instruments.
   * @param {boolean} isDrum Whether to list drums instead of melodic instruments.
   * @returns {Array<{id: number, name: string}>} The available instruments.
   */
  getPrograms(isDrum) {
    if (isDrum) {
      return this.library.drums.map(({note, name}) => ({id: note, name}));
    }
    return this.library.melodic.map(({name}, id) => ({id, name}));
  }

  static getPitchRanges(isDrum, program, preset = null) {
    if (isDrum) return this.DRUM_PITCH_RANGES;
    let zones = preset ? preset.zones : undefined;
    if (zones === undefined && typeof GUS_MELODIC_PRESETS !== 'undefined'
        && Array.isArray(GUS_MELODIC_PRESETS.instruments)) {
      const instrument = GUS_MELODIC_PRESETS.instruments.find(
        entry => entry.program === Number(program)
      );
      zones = instrument && instrument.preset && instrument.preset.zones;
    }
    if (zones !== undefined) {
      if (!Array.isArray(zones) || zones.length === 0) {
        throw new Error('Preset zones must be a non-empty array.');
      }
      const normalizedZones = [];
      let total = 0;
      for (const zoneWidth of zones) {
        const width = Number(zoneWidth);
        if (!Number.isFinite(width) || width <= 0) continue;
        const adjustedWidth = Math.min(width, 128 - total);
        normalizedZones.push(adjustedWidth);
        total += adjustedWidth;
        if (total >= 128) break;
      }
      if (total < 128) {
        if (normalizedZones.length === 0) {
          normalizedZones.push(128);
        } else {
          normalizedZones[normalizedZones.length - 1] += 128 - total;
        }
      }
      let pitchFrom = 0;
      return Object.freeze(normalizedZones.map(width => {
        const range = Object.freeze({pitchFrom, pitchTo: pitchFrom + width - 1});
        pitchFrom += width;
        return range;
      }));
    }
    if (this.MELODIC_PRECISION_PROGRAMS_BASS.includes(program)) {
      return this.MELODIC_PITCH_RANGES_BASS;
    }
    if (this.MELODIC_PRECISION_PROGRAMS_LOW.includes(program)) {
      return this.MELODIC_PITCH_RANGES_LOW;
    }
    if (this.MELODIC_PRECISION_PROGRAMS_MEDIUM.includes(program)) {
      return this.MELODIC_PITCH_RANGES_MEDIUM;
    }
    if (this.MELODIC_PRECISION_PROGRAMS_HIGH.includes(program)) {
      return this.MELODIC_PITCH_RANGES_HIGH;
    }
    return this.MELODIC_PITCH_RANGES_MEDIUM;
  }

  /**
   * Renders an instrument and builds its patch data.
   * @param {Object} options Instrument, waveform, and pitch-range settings.
   * @returns {Object} The generated patch and instrument metadata.
   */
  generate({isDrum, program, waveform, pitchFrom = 0, pitchTo = 127, rootFrequency}) {
    const id = Number(program);
    if (!Number.isInteger(id)) {
        throw new Error("Instrument program must be an integer.");
    }
    if (rootFrequency !== undefined
        && (typeof rootFrequency !== 'number' || !Number.isFinite(rootFrequency) || rootFrequency <= 0)) {
        throw new Error("Root frequency must be a positive finite number.");
    }

    ({ pitchFrom, pitchTo } = ProjectPatchGenerator.normalizePitchRange(pitchFrom, pitchTo));

    let name;
    let rendered;
    let rootFreq;
    let appliedWaveform = null;
    let preset = null;
    let renderSampleRate = this.sampleRate;
    let shortName;
    let description;

    if (isDrum) {
        const drum = this.library.findDrum(id);
        if (!drum) throw new Error(`Unknown drum instrument: ${id}.`);
        const {note, name: drumName, shortName: drumShortName, description: drumDescription, preset: drumPreset} = drum;
        name = drumName;
        shortName = drumShortName;
        description = drumDescription;
        preset = drumPreset;
        if (preset.sampleRate != null
            && (!Number.isInteger(preset.sampleRate) || preset.sampleRate <= 0)) {
            throw new Error(`Invalid sample rate for drum instrument: ${name}.`);
        }
        renderSampleRate = Math.max(this.sampleRate, preset.sampleRate || this.sampleRate);
        rendered = new DrumRenderer(preset, renderSampleRate).render();
        rootFreq = rootFrequency === undefined ? this.library.drumToFreq(note) : rootFrequency;
    } else {
        const instrument = this.library.melodic[id];
        if (!instrument) throw new Error(`Unknown melodic instrument: ${id}.`);
        let {
            name: instrumentName,
            shortName: instrumentShortName,
            description: instrumentDescription,
            preset: melodicPreset
        } = instrument;
        shortName = instrumentShortName;
        description = instrumentDescription;
        preset = melodicPreset;

        const selectedWaveform = waveform === undefined || waveform === 'preset'
            ? (preset.defaultWaveform ?? null)
            : waveform;
        if (selectedWaveform != null) {
            let harm;
            if (Array.isArray(selectedWaveform)) {
                harm = selectedWaveform.slice();
                appliedWaveform = 'custom';
            } else {
                const harmLen = (preset.harmonics || [1]).length;
                harm = ProjectPatchGenerator.waveformHarmonics(selectedWaveform, harmLen);
                appliedWaveform = selectedWaveform;
            }
            if (!harm) {
                throw new Error(
                    `Unknown waveform: ${selectedWaveform}. ` +
                    `Use one of: ${ProjectPatchGenerator.WAVEFORM_TYPES.map(({value}) => value).join(', ')}, ` +
                    `or an array of harmonic amplitudes.`
                );
            }
            preset = { ...preset, harmonics: harm };
            delete preset.renderMode;
            instrumentName = `${instrumentName} (${appliedWaveform})`;
        }
        // ---------------------------------------------------

        name = instrumentName;
        const isFullPitchRange = pitchFrom === 0 && pitchTo === 127;
        const rootNote = Math.round((pitchFrom + pitchTo) / 2);
        rootFreq = rootFrequency !== undefined
            ? rootFrequency
            : isFullPitchRange
                ? (preset.frequency || 441)
                : ProjectPatchGenerator.midiPitchToFrequency(rootNote);
        if (preset.loop && rootFreq > renderSampleRate / 5) {
            renderSampleRate = Math.ceil(rootFreq * 5);
        }
        renderSampleRate = ProjectPatchGenerator.getSampleRateForFundamental(
            renderSampleRate,
            rootFreq
        );
        rendered = new MelodicRenderer(preset, {
        sampleRate: renderSampleRate,
        frequency: rootFreq,
        duration: preset.renderMode === 'drum' && this.usePresetDuration
            ? preset.duration
            : this.duration
        }).render();
    }

    const tremDef = preset && preset.tremolo;
    let gusTremoloSweep = 0;
    let gusTremoloRate  = 0;
    let gusTremoloDepth = 0;
    if (tremDef != null) {
        if (typeof tremDef !== 'object' || Array.isArray(tremDef)
            || [tremDef.sweep, tremDef.rate, tremDef.depth]
                .some(value => value != null && !Number.isFinite(value))) {
            throw new Error(`Invalid tremolo settings for instrument: ${name}.`);
        }
        // Preset rate is in hertz, depth is normalized, and sweep is a GUS byte.
        const rateHz = Math.max(0, Math.min(25, tremDef.rate || 0));
        const depthRatio = Math.max(0, Math.min(1, tremDef.depth || 0));
        gusTremoloSweep = Math.round(Math.max(0, Math.min(255, tremDef.sweep || 0)));
        gusTremoloRate = Math.round(rateHz * 255 / 25);
        gusTremoloDepth = Math.round(depthRatio * 255);
    }

    const vibDef = preset && preset.vibrato;
    let gusVibratoSweep = 0;
    let gusVibratoRate  = 0;
    let gusVibratoDepth = 0;

    if (rendered.loop && vibDef && (vibDef.rate > 0)) {
        const rateHz     = Math.max(0, Math.min(25,  vibDef.rate  || 5));
        const depthRatio = Math.max(0, Math.min(0.02, vibDef.depth || 0.005));
        gusVibratoRate  = Math.round(rateHz     * 255 / 25);
        gusVibratoDepth = Math.round(depthRatio * 500);
        gusVibratoSweep = Math.max(0, Math.min(255, vibDef.sweep || 0));
    }

    if (preset && preset.gain != null
        && (typeof preset.gain !== 'number' || !Number.isFinite(preset.gain) || preset.gain < 0)) {
        throw new Error(`Invalid output gain for instrument: ${name}.`);
    }
    const instrumentGain = preset && typeof preset.gain === 'number' ? preset.gain : 1.0;
    const masterGain = isDrum
        ? this.library.drumMasterGain
        : this.library.melodicMasterGain;
    const outputGain = preset && preset.mute === true ? 0 : masterGain * instrumentGain;

    const pcm = new Uint8Array(rendered.pcm.length * 2);
    for (let i = 0; i < rendered.pcm.length; i++) {
        let v = Math.round(Math.max(-1, Math.min(1, rendered.pcm[i] * outputGain)) * 32768);
        if (v >  32767) v =  32767;
        if (v < -32768) v = -32768;
        if (v < 0) v += 65536;
        pcm[i * 2]     =  v       & 0xff;
        pcm[i * 2 + 1] = (v >> 8) & 0xff;
    }

    const sampleName = this.slugify(name).slice(0, 7) || "PATCH";
    const lowFreq = isDrum || (pitchFrom === 0 && pitchTo === 127)
        ? Math.round(8.1757989156 * 1000)
        : Math.floor(ProjectPatchGenerator.midiPitchToFrequency(pitchFrom) * 1000);
    const highFreq = isDrum || (pitchFrom === 0 && pitchTo === 127)
        ? Math.round(12543.853951 * 1000)
        : Math.ceil(ProjectPatchGenerator.midiPitchToFrequency(pitchTo) * 1000);
    const tuningOffsetCents = isDrum ? 0 : (preset.tuningOffsetCents ?? 0);
    if (typeof tuningOffsetCents !== 'number'
        || !Number.isFinite(tuningOffsetCents)
        || Math.abs(tuningOffsetCents) > 100) {
        throw new Error(`Invalid tuning offset for instrument: ${name}.`);
    }
    const tuningRatio = 2 ** (tuningOffsetCents / 1200);
    const sampleRootFreq = Math.round((rendered.naturalFreq || rootFreq) * 1000 / tuningRatio);
    const scaleFreq = isDrum
        ? id
        : pitchFrom === 0 && pitchTo === 127
            ? ProjectPatchGenerator.frequencyToMidiPitch(sampleRootFreq)
            : Math.round((pitchFrom + pitchTo) / 2);

    const patchEnvelope = preset && preset.patchEnvelope;
    const useEnvelope = rendered.loop || !isDrum;

    let modes = ProjectPatchGenerator.MODE_16BIT;
    if (rendered.loop) {
        modes |= ProjectPatchGenerator.MODE_LOOP;
        if (!preset || preset.sustainLoop !== false) {
            modes |= ProjectPatchGenerator.MODE_SUSTAIN;
        }
    }
    if (useEnvelope) {
        modes |= ProjectPatchGenerator.MODE_ENVELOPE;
    }

    const sample = {
        name: sampleName,
        fractions: 0,
        dataSize: pcm.length,
        loopStart: rendered.loop ? rendered.loopStart * 2 : 0,
        loopEnd:   rendered.loop ? rendered.loopEnd   * 2 : 0,
        sampleRate: renderSampleRate,
        lowFreq,
        highFreq,
        rootFreq: sampleRootFreq,
        tune: 0,
        balance: 7,
        envRates: useEnvelope
            ? (patchEnvelope ? patchEnvelope.rates.slice() : [9, 0, 0, 69, 0, 0])
            : [0, 0, 0, 0, 0, 0],
        envOffsets: useEnvelope
            ? (patchEnvelope ? patchEnvelope.offsets.slice() : [255, 255, 255, 0, 0, 0])
            : [255, 255, 255, 0, 0, 0],
        tremoloSweep: gusTremoloSweep,
        tremoloRate: gusTremoloRate,
        tremoloDepth: gusTremoloDepth,
        vibratoSweep: gusVibratoSweep, vibratoRate: gusVibratoRate, vibratoDepth: gusVibratoDepth,
        modes,
        scaleFreq,
        scaleFactor: 1024,
        reserved: new Uint8Array(36),
        pcm,
        _float: null
    };

    const patch = {
        header: {
        magic: "GF1PATCH110",
        gravisId: "ID#000002",
        description,
        voices: 14,
        channels: 0,
        waveForms: 1,
        masterVolume: 120,
        dataSize: 0,
        reserved: new Uint8Array(36)
        },
        instruments: [{
            instrument: 0,
            name: shortName,
            size: 0,
            reserved: new Uint8Array(40),
            layers: [{
                duplicate: 0,
                layer: 0,
                layerSize: 0,
                reserved: new Uint8Array(40),
                samples: [sample]
            }]
        }]
    };

    return { patch, name, program: id, isDrum, waveform: appliedWaveform, pitchFrom, pitchTo };
  }

  /**
   * Replaces non-alphanumeric characters with underscores.
   * @param {*} value Value to convert.
   * @returns {string} The normalized string.
   */
  slugify(value) {
    return String(value).replace(/[^A-Za-z0-9]/g, "_");
  }

  /**
   * Converts a MIDI pitch to frequency.
   * @param {number} pitch MIDI note number.
   * @returns {number} Frequency in hertz.
   */
  static midiPitchToFrequency(pitch) {
    return 440 * Math.pow(2, (pitch - 69) / 12);
  }

  /**
   * Validates and normalizes a MIDI pitch range.
   * @param {number} [pitchFrom=0] Lowest MIDI note.
   * @param {number} [pitchTo=127] Highest MIDI note.
   * @returns {{pitchFrom: number, pitchTo: number}} The normalized range.
   */
  static normalizePitchRange(pitchFrom = 0, pitchTo = 127) {
    const from = Number(pitchFrom);
    const to = Number(pitchTo);
    if (!Number.isInteger(from) || from < 0 || from > 127
        || !Number.isInteger(to) || to < 0 || to > 127
        || from > to) {
      throw new Error("Pitch range must be MIDI notes from 0 to 127, with pitchFrom no greater than pitchTo.");
    }
    return { pitchFrom: from, pitchTo: to };
  }

  /**
   * Converts a frequency in millihertz to the nearest MIDI pitch.
   * @param {number} milliHz Frequency in millihertz.
   * @returns {number|null} MIDI note number, or null for an invalid frequency.
   */
  static frequencyToMidiPitch(milliHz) {
    const frequency = Number(milliHz) / 1000;
    if (!(frequency > 0) || !Number.isFinite(frequency)) return null;
    return Math.max(0, Math.min(127, Math.round(69 + 12 * Math.log2(frequency / 440))));
  }

  static getSampleRateForFundamental(sampleRate, frequency) {
    const minimumSampleRate = Math.floor(frequency / 0.49) + 1;
    const selectedSampleRate = Math.max(sampleRate, minimumSampleRate);
    if (!Number.isFinite(sampleRate) || sampleRate <= 0
        || !Number.isFinite(frequency) || frequency <= 0
        || selectedSampleRate > 0xFFFF) {
      throw new RangeError('The sample root frequency exceeds the GUS patch sample-rate limit.');
    }
    return Math.ceil(selectedSampleRate);
  }

  /**
   * Builds harmonic amplitudes for a named waveform.
   * @param {string} type Supported waveform name.
   * @param {number} n Number of harmonics.
   * @returns {number[]|null} Harmonic amplitudes, or null for unsupported input.
   */
  static waveformHarmonics(type, n) {
    if (!Number.isInteger(n) || n < 1) return null;
    const out = new Array(n).fill(0);
    switch (type) {
      case 'sine':
        out[0] = 1;
        break;
      case 'triangle':
        for (let k = 0; k < n; k++) {
          const order = k + 1;
          if (order % 2 === 1) {
            const sign = ((order - 1) / 2) % 2 === 0 ? 1 : -1;
            out[k] = sign / (order * order);          // +1, -1/9, +1/25, ...
          }
        }
        break;
      case 'square':
        for (let k = 0; k < n; k++) {
          const order = k + 1;
          if (order % 2 === 1) out[k] = 1 / order;    // 1, 0, 1/3, 0, 1/5, ...
        }
        break;
      case 'saw':
        for (let k = 0; k < n; k++) out[k] = 1 / (k + 1); // 1, 1/2, 1/3, ...
        break;
      case 'pulse':
        for (let k = 0; k < n; k++) {
          const order = k + 1;
          out[k] = Math.sin(Math.PI * order / 4) / (order * Math.sin(Math.PI / 4));
        }
        break;
      case 'organ': {
        const drawbars = [1, 0.08, 0.72, 0.02, 0.52, 0.06, 0.38, 0.02, 0.3, 0.04, 0.22, 0.02, 0.16, 0.02, 0.12, 0.08];
        for (let k = 0; k < n; k++) out[k] = drawbars[k] ?? 0.04 / (k + 1);
        break;
      }
      case 'flute':
        for (let k = 0; k < n; k++) out[k] = 1 / Math.pow(k + 1, 2.4);
        break;
      case 'clarinet':
        for (let k = 0; k < n; k++) {
          const order = k + 1;
          out[k] = order % 2 === 1 ? 1 / order : 0.025 / order;
        }
        break;
      case 'reed':
        for (let k = 0; k < n; k++) out[k] = 1 / Math.pow(k + 1, 0.8);
        break;
      case 'string':
        for (let k = 0; k < n; k++) out[k] = 1 / Math.pow(k + 1, 1.15);
        break;
      case 'bell': {
        const partials = [1, 0.08, 0.72, 0.06, 0.46, 0.035, 0.28, 0.025, 0.19, 0.015, 0.12, 0.01, 0.08, 0.008, 0.05, 0.005];
        for (let k = 0; k < n; k++) out[k] = partials[k] ?? 0;
        break;
      }
      case 'pluck':
        for (let k = 0; k < n; k++) out[k] = 1 / Math.pow(k + 1, 1.35);
        break;
      case 'hammer':
        for (let k = 0; k < n; k++) {
          const order = k + 1;
          out[k] = Math.exp(-order / (n * 0.45)) / Math.sqrt(order);
        }
        break;
      case 'bow':
        for (let k = 0; k < n; k++) {
          const order = k + 1;
          out[k] = (order % 2 === 1 ? 1 : 0.72) / Math.pow(order, 1.05);
        }
        break;
      case 'breath':
        for (let k = 0; k < n; k++) {
          const order = k + 1;
          out[k] = order === 1 ? 1 : 0.16 / Math.pow(order, 1.5);
        }
        break;
      default:
        return null;
    }
    return out;
  }
}


/**
 * Provides audio synthesis and processing helpers for patch generation.
 */
class GUSPatchGenerator {
    static TAU = Math.PI * 2;
    static GRAPHIC_EQUALIZER_BANDS = Object.freeze([
        Object.freeze({label: '31 Hz', frequency: 31}),
        Object.freeze({label: '63 Hz', frequency: 63}),
        Object.freeze({label: '125 Hz', frequency: 125}),
        Object.freeze({label: '250 Hz', frequency: 250}),
        Object.freeze({label: '500 Hz', frequency: 500}),
        Object.freeze({label: '1 kHz', frequency: 1000}),
        Object.freeze({label: '2 kHz', frequency: 2000}),
        Object.freeze({label: '4 kHz', frequency: 4000}),
        Object.freeze({label: '8 kHz', frequency: 8000}),
        Object.freeze({label: '16 kHz', frequency: 16000}),
    ]);

    /**
     * Evaluates a sine wave at a phase expressed in cycles.
     * @param {number} p Phase in cycles.
     * @returns {number} Sine amplitude.
     */
    static sin(p) { return Math.sin(Math.PI * 2 * p); }

    /**
     * Sums sine partials at the specified phase.
     * @param {number} phase Phase in cycles.
     * @param {number[]} amps Amplitude of each harmonic.
     * @returns {number} Combined sample amplitude.
     */
    static partials(phase, amps) {
        let s = 0;
        for (let k = 0; k < amps.length; k++) s += amps[k] * Math.sin(Math.PI * 2 * phase * (k + 1));
        return s;
    }

    /**
     * Scales a buffer so its peak reaches the target amplitude.
     * @param {Float32Array} buffer Audio samples to normalize; modified in place.
     * @param {number} [target=0.9] Desired peak amplitude.
     * @returns {void}
     */
    static normalize(buffer, target = 0.9) {
        let peak = 0;
        for (let i = 0; i < buffer.length; i++) {
            const a = Math.abs(buffer[i]);
            if (a > peak) peak = a;
        }
        if (peak > 0) {
            const k = target / peak;
            for (let i = 0; i < buffer.length; i++) buffer[i] *= k;
        }
    }

    /**
     * Applies a fade-in to the beginning of a buffer.
     * @param {Float32Array} buffer Audio samples to process; modified in place.
     * @param {number} fadeLen Fade length in samples.
     * @returns {void}
     */
    static fadeIn(buffer, fadeLen) {
        const L = buffer.length;
        fadeLen = Math.min(fadeLen, L);
        for (let i = 0; i < fadeLen; i++) buffer[i] *= i / fadeLen;
    }

    /**
     * Applies a fade-out to the end of a buffer.
     * @param {Float32Array} buffer Audio samples to process; modified in place.
     * @param {number} fadeLen Fade length in samples.
     * @returns {void}
     */
    static fadeOut(buffer, fadeLen) {
        const L = buffer.length;
        fadeLen = Math.min(fadeLen, L);
        for (let i = 0; i < fadeLen; i++) buffer[L - 1 - i] *= i / fadeLen;
    }

    /**
     * Applies a high-pass filter to a buffer.
     * @param {Float32Array} buffer Audio samples to filter; modified in place.
     * @param {number} cutoff Cutoff frequency in hertz.
     * @param {number} SR Sample rate in hertz.
     * @returns {void}
     */
    static highpass(buffer, cutoff, SR) {
        const rc = 1 / (2 * Math.PI * cutoff);
        const dt = 1 / SR;
        const a = rc / (rc + dt);
        let pi = 0, po = 0;
        for (let i = 0; i < buffer.length; i++) {
            const x = buffer[i];
            const y = a * (po + x - pi);
            pi = x; po = y;
            buffer[i] = y;
        }
    }

    /**
     * Applies a low-pass filter to a buffer.
     * @param {Float32Array} buffer Audio samples to filter; modified in place.
     * @param {number} cutoff Cutoff frequency in hertz.
     * @param {number} SR Sample rate in hertz.
     * @returns {void}
     */
    static lowpass(buffer, cutoff, SR) {
        const rc = 1 / (2 * Math.PI * cutoff);
        const dt = 1 / SR;
        const a = dt / (rc + dt);
        let prev = 0;
        for (let i = 0; i < buffer.length; i++) {
            prev += a * (buffer[i] - prev);
            buffer[i] = prev;
        }
    }

    /* ─────────────── NEW: realism helpers ─────────────── */

    /**
     * Generates pink noise.
     * @param {number} len Number of samples to generate.
     * @returns {Float32Array} The generated noise samples.
     */
    static pinkNoise(len) {
        const out = new Float32Array(len);
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < len; i++) {
            const w = Math.random() * 2 - 1;
            b0 = 0.99886 * b0 + w * 0.0555179;
            b1 = 0.99332 * b1 + w * 0.0750759;
            b2 = 0.96900 * b2 + w * 0.1538520;
            b3 = 0.86650 * b3 + w * 0.3104856;
            b4 = 0.55000 * b4 + w * 0.5329522;
            b5 = -0.7616 * b5 - w * 0.0168980;
            out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
            b6 = w * 0.115926;
        }
        return out;
    }

    /**
     * Generates brown noise.
     * @param {number} len Number of samples to generate.
     * @returns {Float32Array} The generated noise samples.
     */
    static brownNoise(len) {
        const out = new Float32Array(len);
        let last = 0;
        for (let i = 0; i < len; i++) {
            const w = Math.random() * 2 - 1;
            last = (last + 0.02 * w) / 1.02;
            out[i] = last * 3.5;
        }
        return out;
    }

    /**
     * Applies an RBJ peaking filter to a buffer.
     * @param {Float32Array} buf Audio samples to filter; modified in place.
     * @param {number} freq Center frequency in hertz.
     * @param {number} q Filter quality factor.
     * @param {number} gainDb Filter gain in decibels.
     * @param {number} SR Sample rate in hertz.
     * @returns {void}
     */
    static peakFilter(buf, freq, q, gainDb, SR) {
        if (!freq || freq >= SR * 0.49) return;
        const w0 = 2 * Math.PI * freq / SR;
        const cosW = Math.cos(w0);
        const alpha = Math.sin(w0) / (2 * Math.max(0.1, q || 1));
        const A = Math.pow(10, (gainDb == null ? 6 : gainDb) / 40);
        const a0 = 1 + alpha / A;
        const b0 = (1 + alpha * A) / a0;
        const b1 = (-2 * cosW) / a0;
        const b2 = (1 - alpha * A) / a0;
        const a1 = (-2 * cosW) / a0;
        const a2 = (1 - alpha / A) / a0;
        let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
        for (let i = 0; i < buf.length; i++) {
            const x = buf[i];
            const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
            x2 = x1; x1 = x; y2 = y1; y1 = y;
            buf[i] = y;
        }
    }

    /**
     * Applies the preset's ten-band graphic equalizer to a buffer.
     * @param {Float32Array} buf Audio samples to filter; modified in place.
     * @param {number[]} gains Band gains in decibels.
     * @param {number} SR Sample rate in hertz.
     * @returns {void}
     */
    static applyGraphicEqualizer(buf, gains, SR) {
        const bands = this.GRAPHIC_EQUALIZER_BANDS;
        if (!Array.isArray(gains) || gains.length !== bands.length
            || gains.some(gain => !Number.isFinite(gain) || gain < -12 || gain > 12)) {
            throw new Error('Graphic equalizer must contain 10 gains between -12 and +12 dB.');
        }
        if (gains.every(gain => gain === 0)) return;
        for (let index = 0; index < bands.length; index++) {
            if (gains[index] !== 0) {
                this.peakFilter(buf, bands[index].frequency, 1.4, gains[index], SR);
            }
        }
    }

    /**
     * Applies a series of peaking filters to shape formants.
     * @param {Float32Array} buf Audio samples to filter; modified in place.
     * @param {Array<{frequency: number, qualityFactor: number, gain: number}>} formants Filter settings.
     * @param {number} SR Sample rate in hertz.
     * @returns {void}
     */
    static applyFormants(buf, formants, SR) {
        if (!formants) return;
        for (const f of formants) this.peakFilter(buf, f.frequency, f.qualityFactor, f.gain, SR);
    }

    /**
     * Applies an exponential low-pass sweep across a buffer.
     * @param {Float32Array} buf Audio samples to filter; modified in place.
     * @param {number} startHz Initial cutoff frequency in hertz.
     * @param {number} endHz Final cutoff frequency in hertz.
     * @param {number} SR Sample rate in hertz.
     * @returns {void}
     */
    static brightnessSweep(buf, startHz, endHz, SR) {
        const N = buf.length;
        if (!N || !startHz || !endHz) return;
        let y = 0;
        for (let i = 0; i < N; i++) {
            const pos = i / (N - 1);
            const hz = Math.max(20, Math.min(SR * 0.49,
                startHz * Math.pow(endHz / startHz, pos)));
            const dt = 1 / SR;
            const rc = 1 / (2 * Math.PI * hz);
            const a = dt / (rc + dt);
            y += a * (buf[i] - y);
            buf[i] = y;
        }
    }

    /**
     * Applies soft saturation to a buffer.
     * @param {Float32Array} buf Audio samples to process; modified in place.
     * @param {number} [drive=2] Saturation drive amount.
     * @returns {void}
     */
    static softClip(buf, drive = 2) {
        if (!drive || drive <= 0) return;
        const k = Math.tanh(drive);
        if (k < 1e-9) return;
        for (let i = 0; i < buf.length; i++) buf[i] = Math.tanh(buf[i] * drive) / k;
    }

    /**
     * Applies preamp, distortion, and cabinet filtering to a buffer.
     * @param {Float32Array} buf Audio samples to process; modified in place.
     * @param {Object} config Amplifier effect settings.
     * @param {number} SR Sample rate in hertz.
     * @returns {void}
     */
    static guitarAmplifier(buf, config, SR) {
        if (config.enabled === false) return;
        const character = config.character === undefined ? 0.5 : config.character;
        if (!Number.isFinite(character) || character < 0 || character > 1) {
            throw new RangeError('Guitar amplifier character must be a number from 0 to 1.');
        }
        const presence = config.presence === undefined ? 0 : config.presence;
        if (!Number.isFinite(presence) || presence < -12 || presence > 12) {
            throw new RangeError('Guitar amplifier presence must be a finite number from -12 to 12 dB.');
        }
        const bass = config.bass === undefined ? 0 : config.bass;
        const middle = config.middle === undefined ? 0 : config.middle;
        const treble = config.treble === undefined ? 0 : config.treble;
        for (const [name, gain] of Object.entries({ bass, middle, treble })) {
            if (!Number.isFinite(gain) || gain < -12 || gain > 12) {
                throw new RangeError(`Guitar amplifier ${name} must be a finite number from -12 to 12 dB.`);
            }
        }
        const midFrequency = config.midFrequency === undefined ? 850 : config.midFrequency;
        if (!Number.isFinite(midFrequency) || midFrequency < 400 || midFrequency > 2500) {
            throw new RangeError('Guitar amplifier midFrequency must be a finite number from 400 to 2500 Hz.');
        }
        const characterRange = (character - 0.5) * 2;
        const preampCutoff = (config.preampCutoff || 0) * Math.pow(2, characterRange * 0.55);
        if (preampCutoff > 0) this.highpass(buf, preampCutoff, SR);

        const drive = Math.max(0.1, config.drive || 1) * Math.pow(2, characterRange * 1.5);
        const bias = config.bias || 0;
        const mix = Math.max(0, Math.min(1, (config.mix == null ? 1 : config.mix) + characterRange * 0.15));
        const clip = Math.max(0, Math.min(1, (config.clip || 0) + characterRange * 0.22));
        const biasOffset = Math.tanh(bias * drive);
        const clippedBias = Math.max(-1, Math.min(1, bias * drive));
        for (let i = 0; i < buf.length; i++) {
            const dry = buf[i];
            const driven = (dry + bias) * drive;
            const saturated = Math.tanh(driven) - biasOffset;
            const hardClipped = Math.max(-1, Math.min(1, driven)) - clippedBias;
            const distorted = saturated * (1 - clip) + hardClipped * clip;
            buf[i] = dry * (1 - mix) + distorted * mix;
        }

        const cabinetCutoff = (config.cabinetCutoff || 0) * Math.pow(2, characterRange * 0.75);
        if (cabinetCutoff > 0) this.lowpass(buf, cabinetCutoff, SR);
        if (bass !== 0) this.peakFilter(buf, 120, 0.7, bass, SR);
        if (middle !== 0) this.peakFilter(buf, midFrequency, 0.8, middle, SR);
        if (treble !== 0) this.peakFilter(buf, 6000, 0.7, treble, SR);
        if (presence !== 0) this.peakFilter(buf, 3500, 0.8, presence, SR);
    }

    /**
     * Generates noise filtered around a center frequency.
     * @param {number} len Number of samples to generate.
     * @param {number} centerFreq Band-pass center frequency in hertz.
     * @param {number} q Filter quality factor.
     * @param {number} SR Sample rate in hertz.
     * @param {string} [type='white'] Noise color: white, pink, or brown.
     * @returns {Float32Array} The generated filtered noise samples.
     */
    static bandpassNoise(len, centerFreq, q, SR, type = 'white') {
        let buf;
        if (type === 'pink') buf = this.pinkNoise(len);
        else if (type === 'brown') buf = this.brownNoise(len);
        else {
            buf = new Float32Array(len);
            for (let i = 0; i < len; i++) buf[i] = Math.random() * 2 - 1;
        }
        centerFreq = Math.max(1, Math.min(centerFreq, SR * 0.49));
        const w0 = 2 * Math.PI * centerFreq / SR;
        const cosW = Math.cos(w0);
        const alpha = Math.sin(w0) / (2 * Math.max(0.1, q || 1));
        const a0 = 1 + alpha;
        const b0 = alpha / a0;
        const b2 = -alpha / a0;
        const a1 = -2 * cosW / a0;
        const a2 = (1 - alpha) / a0;
        let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
        for (let i = 0; i < len; i++) {
            const x = buf[i];
            const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
            x2 = x1; x1 = x; y2 = y1; y1 = y;
            buf[i] = y;
        }
        return buf;
    }
}

/**
 * Encodes PCM sample data into a Gravis Ultrasound patch file.
 */
class GusPatchEncoder {
    /**
     * Encodes PCM sample data and patch metadata into a GUS patch file.
     * @param {Object} options Patch name, PCM data, sample rate, loop, and envelope settings.
     * @returns {ArrayBuffer} The encoded patch file data.
     */
    static encode(options) {
        const {
            name, pcm, loopStart, loopEnd, isLoop, rootFreq, sampleRate,
            sustainLoop = isLoop, envRates, envOffsets,
            lowFreq = rootFreq, highFreq = rootFreq,
            sampleRateHzInHeader = false,
            tremoloSweep = 0, tremoloRate = 0, tremoloDepth = 0
        } = options;
        const sourceSamples = options.samples || [{
            name,
            pcm,
            loopStart,
            loopEnd,
            isLoop,
            rootFreq,
            sampleRate,
            sustainLoop,
            envRates,
            envOffsets,
            lowFreq,
            highFreq,
            sampleRateHzInHeader,
            tremoloSweep,
            tremoloRate,
            tremoloDepth,
        }];
        if (sourceSamples.length === 0 || sourceSamples.length > 255) {
            throw new Error('A GUS patch must contain between 1 and 255 samples per layer.');
        }
        const samples = sourceSamples.map(sample => ({
            ...sample,
            sampleRate: sample.sampleRate || sampleRate || 22050,
            tremoloSweep: sample.tremoloSweep ?? 0,
            tremoloRate: sample.tremoloRate ?? 0,
            tremoloDepth: sample.tremoloDepth ?? 0,
        }));
        if (samples.some(sample =>
            !sample.pcm || !Number.isFinite(sample.rootFreq)
            || !Number.isFinite(sample.lowFreq) || !Number.isFinite(sample.highFreq)
        )) {
            throw new Error('Each GUS patch sample must include PCM and valid frequency values.');
        }
        if (samples.some(sample =>
            [sample.tremoloSweep, sample.tremoloRate, sample.tremoloDepth]
                .some(value => !Number.isInteger(value) || value < 0 || value > 255)
        )) {
            throw new Error('Tremolo sample parameters must be integer values from 0 to 255.');
        }

        const bps = 2;
        const layerSize = 47 + samples.reduce(
            (size, sample) => size + 96 + sample.pcm.length * bps,
            0
        );
        const instSize = 63 + layerSize;
        const dataSize = instSize;
        const buf = new ArrayBuffer(129 + dataSize);
        const view = new DataView(buf);
        const bytes = new Uint8Array(buf);
        let off = 0;

        const str  = (s, n) => { for (let i = 0; i < n; i++) bytes[off++] = i < s.length ? s.charCodeAt(i) & 0x7f : 0; };
        const u8   = v => { bytes[off++] = v & 0xff; };
        const u16  = v => { view.setUint16(off, v, true); off += 2; };
        const u32  = v => { view.setUint32(off, v, true); off += 4; };
        const zeros = n => { for (let i = 0; i < n; i++) bytes[off++] = 0; };

        // ---------- Main Header (129 byte) ----------
        str('GF1PATCH110', 12);
        str('ID#000002', 10);
        str('Generated by Planetbiru Instrument Creator', 60);
        u8(1);            // instruments
        u8(1);            // voices
        u8(1);            // channels
        u16(samples.length);
        u16(100);         // master volume (16-bit!)
        u32(dataSize);
        zeros(36);

        // ---------- Instrument Header (63 byte) ----------
        u16(0);
        str(name, 16);
        u32(instSize);
        u8(1);
        zeros(40);

        // ---------- Layer Header (47 byte) ----------
        u8(0); u8(0);
        u32(layerSize);
        u8(samples.length);
        zeros(40);

        for (const sample of samples) {
            const SR = sample.sampleRate;
            const periodNs = Math.round(1e9 / SR);
            const pcmBytes = sample.pcm.length * bps;
            const sampleName = sample.name || name;
            str(sampleName.slice(0, 7), 7);
            u8(0);
            u32(pcmBytes);
            u32(sample.isLoop ? sample.loopStart * bps : 0);
            u32(sample.isLoop ? sample.loopEnd * bps : 0);
            u16((sample.sampleRateHzInHeader ?? sampleRateHzInHeader) ? SR : periodNs);
            u32(sample.lowFreq);
            u32(sample.highFreq);
            u32(sample.rootFreq);
            u16(0);
            u8(7);

            if (sample.isLoop) {
                const rates = sample.envRates || [9, 0, 0, 69, 0, 0];
                const offsets = sample.envOffsets || [255, 255, 255, 0, 0, 0];
                for (let i = 0; i < 6; i++) u8(rates[i] || 0);
                for (let i = 0; i < 6; i++) u8(offsets[i] || 0);
            } else {
                u8(0); u8(0); u8(0); u8(0); u8(0); u8(0);
                u8(255); u8(255); u8(255); u8(0); u8(0); u8(0);
            }
            u8(sample.tremoloSweep);
            u8(sample.tremoloRate);
            u8(sample.tremoloDepth);
            u8(0); u8(0); u8(0);
            u8(0x01 | (sample.isLoop
                ? 0x04 | 0x40 | ((sample.sustainLoop ?? sample.isLoop) ? 0x20 : 0x00)
                : 0x00));
            u16(sample.scaleFreq ?? 60);
            u16(1024);
            zeros(36);

            for (let i = 0; i < sample.pcm.length; i++) {
                let v = Math.round(Math.max(-1, Math.min(1, sample.pcm[i])) * 32768);
                if (v > 32767) v = 32767;
                if (v < -32768) v = -32768;
                if (v < 0) v += 65536;
                bytes[off++] = v & 0xff;
                bytes[off++] = (v >> 8) & 0xff;
            }
        }

        return buf;
    }
}

/**
 * Renders a melodic instrument preset into PCM samples.
 */
class MelodicRenderer {
    /**
     * Creates a renderer for a melodic preset.
     * @param {Object} preset Instrument synthesis settings.
     * @param {Object} [override] Optional rendering overrides.
     * @returns {MelodicRenderer} The initialized renderer.
     */
    constructor(preset, override = {}) {
        this.p = preset;
        this.o = override;
        this.SR = override.sampleRate || preset.sampleRate || 22050;
        this.isLoop = preset.loop && !override.forceNoLoop;
    }

    static lowRegisterLayerGain(preset) {
        const gain = preset.lowRegisterLayer;
        if (gain == null) return 0;
        if (typeof gain !== 'number' || !Number.isFinite(gain) || gain < 0 || gain > 1) {
            throw new RangeError('Low-register layer gain must be a number from 0 to 1.');
        }
        return gain;
    }

    static lowRegisterLayerWeight(frequency) {
        if (frequency <= LOW_REGISTER_LAYER_START) return 1;
        if (frequency >= LOW_REGISTER_LAYER_END) return 0;
        const position = Math.log2(frequency / LOW_REGISTER_LAYER_START);
        const fade = position * position * (3 - 2 * position);
        return 1 - fade;
    }

    static lowRegisterHarmonics(preset, fallback, weight) {
        const harmonics = preset.lowRegisterHarmonics;
        if (harmonics == null) return fallback;
        if (!Array.isArray(harmonics) || harmonics.length === 0
            || harmonics.some(amplitude =>
                typeof amplitude !== 'number' || !Number.isFinite(amplitude) || amplitude < 0
            )) {
            throw new TypeError('Low-register harmonics must be a non-empty array of non-negative numbers.');
        }
            if (weight >= 1) return harmonics;
            const length = Math.max(fallback.length, harmonics.length);
            return Array.from({length}, (_, index) =>
                (fallback[index] ?? 0) * (1 - weight) + (harmonics[index] ?? 0) * weight
            );
    }

    static lowRegisterDecay(preset, fallback, weight) {
        const decay = preset.lowRegisterDecay;
        if (decay == null) return fallback;
        if (typeof decay !== 'number' || !Number.isFinite(decay) || decay < 0) {
            throw new RangeError('Low-register decay must be a finite non-negative number.');
        }
        return fallback * (1 - weight) + decay * weight;
    }

    static estimateLength(preset, override = {}) {
        const sampleRate = override.sampleRate || preset.sampleRate || 22050;
        if (preset.renderMode === 'drum') {
            const duration = override.duration ?? preset.duration;
            const length = Math.round(sampleRate * (duration || 0.5));
            if (preset.loop !== true) return length;

            const loopStart = Math.max(0, Math.min(
                length - 1,
                Math.round((preset.loopStartSeconds || 0) * sampleRate)
            ));
            const loopEnd = Math.max(loopStart + 1, Math.min(
                length,
                Math.round((preset.loopEndSeconds || duration) * sampleRate)
            ));
            const crossfadeLength = Math.min(
                Math.round((preset.loopCrossfadeSeconds || 0) * sampleRate),
                Math.floor((loopEnd - loopStart) / 4)
            );
            return crossfadeLength > 1 ? length - crossfadeLength : length;
        }

        if (preset.loop && !override.forceNoLoop) {
            const targetFreq = override.frequency || preset.frequency || 441;
            const cycleSamples = preset.cycleSamples
                || Math.max(2, Math.round(sampleRate / targetFreq));
            const naturalFreq = sampleRate / cycleSamples;
            const env = preset.envelope || {release: 0.3};
            const hasExplicitLoopTiming = preset.loopStartSeconds != null
                || preset.loopEndSeconds != null;
            if (hasExplicitLoopTiming
                && (!Number.isFinite(preset.loopStartSeconds) || preset.loopStartSeconds < 0
                    || !Number.isFinite(preset.loopEndSeconds)
                    || preset.loopEndSeconds <= preset.loopStartSeconds)) {
                throw new Error('Loop start and end times must be valid, increasing seconds values.');
            }
            let loopStartCycles = hasExplicitLoopTiming
                ? Math.round(preset.loopStartSeconds * naturalFreq)
                : (preset.loopSkip || 3);
            let cycles = hasExplicitLoopTiming
                ? Math.max(loopStartCycles + 1, Math.round(preset.loopEndSeconds * naturalFreq))
                : (preset.cycles || 12);
            if (MelodicRenderer.lowRegisterLayerGain(preset) > 0
                && MelodicRenderer.lowRegisterLayerWeight(naturalFreq) > 0) {
                loopStartCycles -= loopStartCycles % 2;
                cycles += cycles % 2;
                cycles = Math.max(loopStartCycles + 2, cycles);
            }
            const releaseSeconds = Number.isFinite(env.release) && env.release > 0 ? env.release : 0.3;
            const tailCycles = preset.tailCycles
                || Math.max(4, Math.ceil(targetFreq * releaseSeconds));
            return cycleSamples * (cycles + tailCycles);
        }

        return preset.length
            ? Math.round(preset.length * sampleRate / 22050)
            : Math.round(sampleRate * (override.duration || 0.25));
    }

    /**
     * Renders the preset into PCM samples.
     * @returns {{pcm: Float32Array, length: number, loopStart: number, loopEnd: number, loop: boolean, SR: number, naturalFreq?: number}} Rendered audio and loop metadata.
     */
    render() {
        const { p, o, SR, isLoop } = this;

        if (p.renderMode === 'drum') {
            const referenceFreq = Number.isFinite(p.frequency) && p.frequency > 0
                ? p.frequency
                : p.tones && p.tones[0] && p.tones[0].endFrequency;
            const renderFreq = Number.isFinite(o.frequency) && o.frequency > 0
                ? o.frequency
                : referenceFreq;
            if (!Number.isFinite(referenceFreq) || referenceFreq <= 0
                || !Number.isFinite(renderFreq) || renderFreq <= 0) {
                throw new Error('One-shot melodic presets require a positive reference frequency.');
            }
            const frequencyScale = p.pitchInvariant ? 1 : renderFreq / referenceFreq;
            const preset = {
                ...p,
                duration: o.duration ?? p.duration,
                tones: (p.tones || []).map(tone => ({
                    ...tone,
                    startFrequency: tone.startFrequency * frequencyScale,
                    endFrequency: tone.endFrequency * frequencyScale,
                    ...(Number.isFinite(tone.peakFrequency)
                        ? { peakFrequency: tone.peakFrequency * frequencyScale }
                        : {}),
                })),
            };
            if (p.noise && p.noise.bandpass) {
                preset.noise = {
                    ...p.noise,
                    bandpass: {
                        ...p.noise.bandpass,
                        center: p.noise.bandpass.center * frequencyScale,
                    },
                };
            }
            if (Number.isFinite(preset.highpass)) preset.highpass *= frequencyScale;
            if (Number.isFinite(preset.lowpass)) preset.lowpass *= frequencyScale;
            const rendered = new DrumRenderer(preset, SR).render();
            const loop = p.loop === true;
            let pcm = rendered.pcm;
            let loopStart = 0;
            let loopEnd = rendered.length;
            if (loop) {
                loopStart = Math.max(0, Math.min(
                    rendered.length - 1,
                    Math.round((p.loopStartSeconds || 0) * SR)
                ));
                loopEnd = Math.max(loopStart + 1, Math.min(
                    rendered.length,
                    Math.round((p.loopEndSeconds || p.duration) * SR)
                ));
                const crossfadeLength = Math.min(
                    Math.round((p.loopCrossfadeSeconds || 0) * SR),
                    Math.floor((loopEnd - loopStart) / 4)
                );
                if (crossfadeLength > 1) {
                    // Overlap the loop tail into its head to keep the sustain seam smooth.
                    const loopPcm = new Float32Array(loopEnd - loopStart - crossfadeLength);
                    for (let i = 0; i < crossfadeLength; i++) {
                        const mix = i / (crossfadeLength - 1);
                        const tail = rendered.pcm[loopEnd - crossfadeLength + i];
                        const head = rendered.pcm[loopStart + i];
                        loopPcm[i] = tail * (1 - mix) + head * mix;
                    }
                    loopPcm.set(
                        rendered.pcm.subarray(loopStart + crossfadeLength, loopEnd - crossfadeLength),
                        crossfadeLength
                    );
                    pcm = new Float32Array(
                        loopStart + loopPcm.length + rendered.length - loopEnd
                    );
                    pcm.set(rendered.pcm.subarray(0, loopStart));
                    pcm.set(loopPcm, loopStart);
                    pcm.set(rendered.pcm.subarray(loopEnd), loopStart + loopPcm.length);
                    loopEnd = loopStart + loopPcm.length;
                }
            }
            return {
                ...rendered,
                pcm,
                length: pcm.length,
                loop,
                loopStart: loop ? loopStart : rendered.loopStart,
                loopEnd: loop ? loopEnd : rendered.loopEnd,
                naturalFreq: renderFreq,
            };
        }

        let length, baseFreq, loopStart = 0, loopEnd = 0, cs = 50;
        let naturalFreq;
        const env = p.envelope || {
            attack: 0.005,
            decay: 0.5,
            sustain: 0,
            release: 0.3,
        };

        if (isLoop) {
            const targetFreq = o.frequency || p.frequency || 441;
            cs = p.cycleSamples || Math.max(2, Math.round(SR / targetFreq));
            naturalFreq = SR / cs;
            const hasExplicitLoopTiming = p.loopStartSeconds != null || p.loopEndSeconds != null;
            if (hasExplicitLoopTiming
                && (!Number.isFinite(p.loopStartSeconds) || p.loopStartSeconds < 0
                    || !Number.isFinite(p.loopEndSeconds)
                    || p.loopEndSeconds <= p.loopStartSeconds)) {
                throw new Error('Loop start and end times must be valid, increasing seconds values.');
            }
            let loopStartCycles = hasExplicitLoopTiming
                ? Math.round(p.loopStartSeconds * naturalFreq)
                : (p.loopSkip || 3);
            let cycles = hasExplicitLoopTiming
                ? Math.max(loopStartCycles + 1, Math.round(p.loopEndSeconds * naturalFreq))
                : (p.cycles || 12);
            if (MelodicRenderer.lowRegisterLayerGain(p) > 0
                && MelodicRenderer.lowRegisterLayerWeight(naturalFreq) > 0) {
                loopStartCycles -= loopStartCycles % 2;
                cycles += cycles % 2;
                cycles = Math.max(loopStartCycles + 2, cycles);
            }
            const releaseSeconds = Number.isFinite(env.release) && env.release > 0 ? env.release : 0.3;
            const tailCycles = p.tailCycles || Math.max(4, Math.ceil(targetFreq * releaseSeconds));
            loopStart = loopStartCycles * cs;
            loopEnd = cs * cycles;
            // Loop sample size is defined by cycles/tailCycles; p.length only applies to one-shots.
            length = loopEnd + cs * tailCycles;
            baseFreq = naturalFreq;
        } else {
            length = p.length
                ? Math.round(p.length * SR / 22050)
                : Math.round(SR * (o.duration || 0.25));
            baseFreq    = o.frequency || p.frequency || 441;
            naturalFreq = baseFreq;
        }

        const vib       = isLoop ? null : (p.vibrato || null);
        const detunes   = isLoop ? [0]  : (p.detune || [0]);
        const noiseAmt  = p.noise || 0;
        const fm        = p.frequencyModulation && (!isLoop || Number.isInteger(p.frequencyModulation.ratio)) ? p.frequencyModulation : null;
        const lowRegisterLayerWeight = MelodicRenderer.lowRegisterLayerWeight(naturalFreq);
        const envelopeDecay = MelodicRenderer.lowRegisterDecay(
            p, Number.isFinite(env.decay) ? env.decay : 0.5, lowRegisterLayerWeight
        );
        const lowRegisterLayerGain = MelodicRenderer.lowRegisterLayerGain(p) * lowRegisterLayerWeight;
        const lowRegisterLayerActive = lowRegisterLayerGain > 0;
        const baseHarm = p.harmonics || [1];
        const harm = lowRegisterLayerWeight > 0
            ? MelodicRenderer.lowRegisterHarmonics(p, baseHarm, lowRegisterLayerWeight)
            : baseHarm;
        const inharmB   = isLoop ? 0    : (p.inharmonicity || 0);
        const atk       = isLoop ? (p.loopAttackNoise || null) : (p.attackNoise || null);
        const pluck     = isLoop ? null : (p.pluckTransient || null);
        const trem      = isLoop ? (p.tremolo || null) : null;
        const pluckPosition = Number.isFinite(p.pluckPosition)
            ? Math.max(0.01, Math.min(0.49, p.pluckPosition))
            : null;
        const scoop     = isLoop ? null : (p.pitchScoop || null);
        const scoopTime  = scoop ? (scoop.time  || 0.03) : 0;
        const scoopDepth = scoop ? (scoop.depth || 0.05) : 0;
        const vibOnset   = p.vibratoOnset != null ? p.vibratoOnset : (isLoop ? 0 : 0.12);
        const pDecay    = p.partialDecay || null;

        const nP = harm.length;
        const voices = detunes.map(c => {
            const phases = new Float32Array(nP);
            if (Array.isArray(p.phases)) {
                for (let k = 0; k < nP; k++) {
                    const v = p.phases[k];
                    phases[k] = (typeof v === 'number') ? (v - Math.floor(v)) : 0;
                }
            }
            return {
                phases,
                lowRegisterLayerPhases: lowRegisterLayerActive ? new Float32Array(nP) : null,
                modPhase: 0,
                ratio: Math.pow(2, c / 1200),
            };
        });
        const out = new Float32Array(length);
        const noiseLoopLength = isLoop && p.loopNoise === true
            ? Math.max(2, loopEnd - loopStart)
            : cs;
        const noiseBuf    = (isLoop && noiseAmt > 0 && !p.noiseOnly) ? this._buildLoopNoise(noiseLoopLength) : null;
        const lowNoiseAmt = isLoop && p.noiseOnly ? (p.lowNoise || 0) : 0;
        const lowNoiseBuf = lowNoiseAmt > 0 ? this._buildLoopNoise(cs, 'brown') : null;
        const fadeSamples = isLoop && p.loopFadeIn !== false ? cs : 0;
        const loopAttackSamples = isLoop && p.loopFadeIn !== false && p.loopAttack
            ? Math.min(loopStart, Math.max(1, Math.round(SR * p.loopAttack)))
            : 0;

        for (let i = 0; i < length; i++) {
            const t = i / SR;

            let sc = 0;
            if (scoopTime > 0 && t < scoopTime * 4) sc = scoopDepth * Math.exp(-t / scoopTime);

            let vDepth = 0;
            if (vib) {
                const onset = Math.min(1, t / Math.max(0.001, vibOnset));
                vDepth = vib.depth * onset * Math.sin(Math.PI * 2 * vib.rate * t);
            }

            let sample = 0;

            for (const v of voices) {
                const f0 = baseFreq * v.ratio * (1 + vDepth) * (1 + sc);

                if (fm) {
                    v.modPhase += f0 * fm.ratio / SR;
                    v.modPhase -= Math.floor(v.modPhase);
                    const mod = Math.sin(Math.PI * 2 * v.modPhase) * fm.index;
                    v.phases[0] += f0 / SR;
                    v.phases[0] -= Math.floor(v.phases[0]);
                    sample += Math.sin(Math.PI * 2 * v.phases[0] + mod);
                } else {
                    for (let k = 0; k < nP; k++) {
                        const a = harm[k];
                        if (a === 0) continue;
                        const order = k + 1;
                        const stretch = inharmB > 0
                            ? order * Math.sqrt(1 + inharmB * order * order)
                            : order;
                        const partialFrequency = f0 * stretch;
                        v.phases[k] += partialFrequency / SR;
                        v.phases[k] -= Math.floor(v.phases[k]);
                        if (p.antiAlias && partialFrequency >= SR * 0.49) continue;
                        let pAmp = a;
                        if (pluckPosition !== null) {
                            const fundamentalExcitation = Math.max(0.01, Math.abs(Math.sin(Math.PI * pluckPosition)));
                            pAmp *= Math.abs(Math.sin(Math.PI * order * pluckPosition)) / fundamentalExcitation;
                        }
                        if (pDecay) pAmp *= Math.exp(-t / (pDecay[k] || 1));
                        sample += pAmp * Math.sin(Math.PI * 2 * v.phases[k]);
                        if (lowRegisterLayerActive) {
                            const layerFrequency = f0 * 0.5 * (k + 1);
                            v.lowRegisterLayerPhases[k] += layerFrequency / SR;
                            v.lowRegisterLayerPhases[k] -= Math.floor(v.lowRegisterLayerPhases[k]);
                            if (!p.antiAlias || layerFrequency < SR * 0.49) {
                                sample += lowRegisterLayerGain * a
                                    * Math.sin(Math.PI * 2 * v.lowRegisterLayerPhases[k]);
                            }
                        }
                    }
                }
            }
            sample /= voices.length;

            if (noiseAmt > 0) {
                const n = noiseBuf ? noiseBuf[i % noiseLoopLength] : (Math.random() * 2 - 1);
                sample = sample * (1 - noiseAmt) + n * noiseAmt;
            }
            if (lowNoiseBuf) {
                const low = lowNoiseBuf[i % cs];
                sample = sample * (1 - lowNoiseAmt) + low * lowNoiseAmt;
            }

            let tremolo = 1;
            if (trem) {
                const rate = Math.max(0.1, Math.min(25, trem.rate || 12));
                const depth = Math.max(0, Math.min(1, trem.depth || 0.75));
                const chop = 0.5 + 0.5 * Math.sin(Math.PI * 2 * rate * t);
                tremolo = 1 - depth + depth * chop;
            }

            out[i] = sample * tremolo * this._envelope(
                t, length, env, isLoop, i, fadeSamples, loopAttackSamples, envelopeDecay
            );
        }

        // The loop transient is limited to the initial segment, outside the periodic loop.
        if (atk) {
            const dur = Math.max(1, Math.round(SR * (atk.duration || 0.015)));
            const L   = Math.min(length, dur, isLoop ? loopStart : length);
            const burst = GUSPatchGenerator.pinkNoise(L);
            const amp = atk.amplitude || 0.1;
            for (let i = 0; i < L; i++) {
                const e = Math.exp(-i / (SR * (atk.duration || 0.015) * 0.3));
                out[i] += burst[i] * amp * e;
            }
        }

        if (pluck && !isLoop) {
            const dur = Math.max(1, Math.round(SR * (pluck.duration || 0.012)));
            const L = Math.min(length, dur);
            const burst = GUSPatchGenerator.bandpassNoise(
                L,
                pluck.frequency || 2500,
                pluck.qualityFactor || 1,
                SR,
                pluck.type || 'pink'
            );
            const amp = pluck.amplitude || 0.03;
            for (let i = 0; i < L; i++) {
                const t = i / SR;
                const envelope = Math.exp(-t / (pluck.decay || dur / SR * 0.45));
                out[i] += burst[i] * amp * envelope;
            }
        }

        if (!isLoop && p.attackBoost) {
            const boost = p.attackBoost;
            const dur = Math.max(0.001, Math.min(0.5,
                Number.isFinite(boost.duration) ? boost.duration : 0.05));
            const gain = Math.max(1, Number.isFinite(boost.gain) ? boost.gain : 1);
            const samples = Math.min(length, Math.round(SR * dur));
            for (let i = 0; i < samples; i++) {
                const t = i / SR;
                const envelope = Math.exp(-t / Math.max(dur / 3, 0.001));
                out[i] *= 1 + (gain - 1) * envelope;
            }
        }

        // With perfect periodicity, wrapping loopEnd to loopStart is naturally
        // continuous (out[loopEnd-1] ≈ out[loopStart-1] because loopLength is an
        // integer multiple of `cs`). Crossfading instead mixes signals with
        // different phases or amplitudes when residual modulation remains,
        // causing uneven amplitude modulation.

        // Fade the tail; it starts at the same phase as loopStart, so the
        // loopEnd-to-tail transition remains smooth when the note is released.
        if (isLoop && length > loopEnd) {
            const tailLength = length - loopEnd;
            for (let i = 0; i < tailLength; i++) {
                const g = 0.5 * (1 + Math.cos(Math.PI * ((i + 1) / tailLength)));
                out[loopEnd + i] *= g;
            }
        }

        // Formants + brightness sweep + saturation
        if (p.brightness) {
            if (isLoop && p.brightness.loopCutoff) {
                GUSPatchGenerator.lowpass(out, p.brightness.loopCutoff, SR);
            } else if (!isLoop) {
                GUSPatchGenerator.brightnessSweep(out,
                    p.brightness.start || 8000,
                    p.brightness.end || 1200,
                    SR);
            }
        }
        if (p.guitarAmplifier) GUSPatchGenerator.guitarAmplifier(out, p.guitarAmplifier, SR);
        if (p.formants) GUSPatchGenerator.applyFormants(out, p.formants, SR);
        if (p.drive)    GUSPatchGenerator.softClip(out, p.drive);
        if (p.graphicEqualizer != null) {
            GUSPatchGenerator.applyGraphicEqualizer(out, p.graphicEqualizer, SR);
        }

        // Fade-in 2 ms (non-loop)
        if (!isLoop) {
            const fi = Math.min(Math.round(SR * 0.002), length);
            for (let i = 0; i < fi; i++) out[i] *= i / fi;
        }

        if (p.highpass) GUSPatchGenerator.highpass(out, p.highpass, SR);
        GUSPatchGenerator.normalize(out, 0.9);
        return { pcm: out, length, loopStart, loopEnd, loop: isLoop, SR, naturalFreq };
    }

    _envelope(t, length, env, isLoop, i, fadeSamples, loopAttackSamples, decay = env.decay) {
        if (isLoop) {
            if (loopAttackSamples > 0) {
                return i < loopAttackSamples
                    ? 0.5 * (1 - Math.cos(Math.PI * i / loopAttackSamples))
                    : 1.0;
            }
            return i < fadeSamples ? (i / fadeSamples) : 1.0;
        }

        // Exponential attack and decay sound more natural than linear curves.
        let e;
        if (t < env.attack) {
            const tau = Math.max(env.attack / 3, 0.001);
            e = 1 - Math.exp(-t / tau);
        } else if (t < env.attack + decay) {
            const dt = t - env.attack;
            const tau = Math.max(decay / 3, 0.001);
            e = env.sustain + (1 - env.sustain) * Math.exp(-dt / tau);
        } else {
            e = env.sustain;
        }
        if (env.release > 0) {
            const relStart = length / this.SR - env.release;
            if (t > relStart) e *= Math.exp(-3 * ((t - relStart) / env.release));
        }
        return e;
    }

    _buildLoopNoise(cs, type = 'pink') {
        const buf = type === 'brown'
            ? GUSPatchGenerator.brownNoise(cs)
            : GUSPatchGenerator.pinkNoise(cs);
        let np = 0;
        for (let i = 0; i < cs; i++) np = Math.max(np, Math.abs(buf[i]));
        if (np > 0) for (let i = 0; i < cs; i++) buf[i] /= np;
        return buf;
    }
}

/**
 * Renders a drum preset into PCM samples.
 */
class DrumRenderer {
    /**
     * Creates a renderer for a drum preset.
     * @param {Object} preset Drum synthesis settings.
     * @param {number} [sampleRate=22050] Sample rate in hertz.
     * @returns {DrumRenderer} The initialized renderer.
     */
    constructor(preset, sampleRate = 22050) {
        this.p = preset;
        this.SR = sampleRate;
        this.length = Math.round(sampleRate * (preset.duration || 0.5));
    }

    /**
     * Renders the drum preset into PCM samples.
     * @returns {{pcm: Float32Array, length: number, loop: boolean, loopStart: number, loopEnd: number, SR: number}} Rendered audio and sample metadata.
     */
    render() {
        const { p, SR, length } = this;
        const envelope = p.envelope;
        if (envelope != null && (typeof envelope !== 'object' || Array.isArray(envelope))) {
            throw new Error('Drum envelope must be an object.');
        }
        const attackSeconds = envelope && envelope.attack !== undefined ? envelope.attack : 0;
        if (typeof attackSeconds !== 'number'
            || !Number.isFinite(attackSeconds)
            || attackSeconds < 0) {
            throw new Error('Drum envelope attack must be a finite non-negative number.');
        }
        const onsetDelaySeconds = p.onsetDelay === undefined ? 0 : p.onsetDelay;
        if (typeof onsetDelaySeconds !== 'number'
            || !Number.isFinite(onsetDelaySeconds)
            || onsetDelaySeconds < 0) {
            throw new Error('Drum onset delay must be a finite non-negative number.');
        }
        const onsetDelaySamples = Math.round(SR * onsetDelaySeconds);
        const renderedLength = length + onsetDelaySamples;
        if (!Number.isSafeInteger(renderedLength) || renderedLength > 20000000) {
            throw new Error('Rendered sample length is invalid or too large.');
        }
        const out = new Float32Array(length);
        const tones     = (p.tones    || []).map(t => ({ ...t, phase: 0, modPhase: 0 }));
        const membrane  = p.membrane  ? this._setupMembrane(p.membrane, SR) : null;
        const metallic  = p.metallic  ? this._setupMetallic(p.metallic)     : null;
        const impacts = Array.isArray(p.impacts)
            ? p.impacts
            : p.impact
                ? [p.impact]
                : [];
        const impactBuffers = impacts.map(cfg => ({
            cfg,
            buffer: this._buildNoise(cfg, length, SR),
        }));
        const noiseBuf  = p.noise     ? this._buildNoise(p.noise, length, SR) : null;
        const noiseLayers = (p.noiseLayers || []).map(cfg => ({
            cfg,
            buffer: this._buildNoise(cfg, length, SR)
        }));
        const noiseBurstsBuf = p.noiseBursts
            ? this._buildNoiseBursts(p.noiseBursts, length, SR)
            : null;

        for (let i = 0; i < length; i++) {
            const t = i / SR;
            let sample = 0;
            sample += this._tones(t, tones);
            if (noiseBurstsBuf) sample += noiseBurstsBuf[i];
            if (membrane) sample += this._membrane(t, membrane);
            if (metallic) sample += this._metallic(t, metallic);
            for (const impact of impactBuffers) {
                sample += this._impact(t, impact.buffer, impact.cfg);
            }
            if (noiseBuf) sample += this._noise(t, noiseBuf, p.noise);
            for (const layer of noiseLayers) {
                sample += this._noise(t, layer.buffer, layer.cfg);
            }
            sample += this._click(t);
            sample = this._bursts(t, sample);
            if (attackSeconds > 0 && t < attackSeconds) {
                sample *= 1 - Math.exp(-t / Math.max(attackSeconds / 3, 0.001));
            }
            out[i] = sample;
        }

        if (p.highpass) GUSPatchGenerator.highpass(out, p.highpass, SR);
        if (p.lowpass)  GUSPatchGenerator.lowpass(out, p.lowpass, SR);
        if (p.graphicEqualizer != null) {
            GUSPatchGenerator.applyGraphicEqualizer(out, p.graphicEqualizer, SR);
        }
        GUSPatchGenerator.fadeIn(out, Math.min(64, Math.floor(length * 0.01)));
        const fadeOutSamples = Number.isFinite(p.fadeOut) && p.fadeOut > 0
            ? Math.round(SR * p.fadeOut)
            : Math.min(96, Math.floor(length * 0.05));
        GUSPatchGenerator.fadeOut(out, Math.min(length, fadeOutSamples));
        GUSPatchGenerator.normalize(out, 0.9);
        if (onsetDelaySamples === 0) {
            return { pcm: out, length, loop: false, loopStart: 0, loopEnd: 0, SR };
        }
        const pcm = new Float32Array(renderedLength);
        pcm.set(out, onsetDelaySamples);
        return { pcm, length: renderedLength, loop: false, loopStart: 0, loopEnd: 0, SR };
    }

    _tones(t, tones) {
        let s = 0;
        for (const tn of tones) {
            const delay = Number.isFinite(tn.delay) ? Math.max(0, tn.delay) : 0;
            const elapsed = t - delay;
            if (elapsed < 0) continue;
            let f;
            if (Number.isFinite(tn.peakFrequency)) {
                const riseTime = Math.max(0.001, tn.riseTime || 0.1);
                const fallTime = Math.max(0.001, tn.fallTime || 0.03);
                if (elapsed < riseTime) {
                    const progress = elapsed / riseTime;
                    const eased = progress * progress * (3 - 2 * progress);
                    f = tn.startFrequency + (tn.peakFrequency - tn.startFrequency) * eased;
                } else {
                    const progress = Math.min(1, (elapsed - riseTime) / fallTime);
                    f = tn.peakFrequency + (tn.endFrequency - tn.peakFrequency) * progress * progress;
                }
            } else {
                f = tn.endFrequency + (tn.startFrequency - tn.endFrequency) * Math.exp(-elapsed / (tn.pitchDecay || 0.02));
            }
            tn.phase += f / this.SR;
            if (tn.phase >= 1) tn.phase -= Math.floor(tn.phase);
            let val;
            if (tn.frequencyModulation) {
                const mf = f * tn.frequencyModulation.ratio;
                tn.modPhase += mf / this.SR;
                if (tn.modPhase >= 1) tn.modPhase -= Math.floor(tn.modPhase);
                const mod = Math.sin(Math.PI * 2 * tn.modPhase) * tn.frequencyModulation.index;
                val = Math.sin(Math.PI * 2 * tn.phase + mod);
            } else {
                val = Math.sin(Math.PI * 2 * tn.phase);
            }
            s += val * (tn.amplitude || 1) * Math.exp(-elapsed / (tn.decay || 0.3));
        }
        return s;
    }

    _setupMembrane(cfg, SR) {
        const baseFreq = cfg.frequency || 200;
        const ratios = [1.0, 1.593, 2.136, 2.295, 2.653, 2.917, 3.156];
        const amps   = [1.0, 0.55, 0.30, 0.20, 0.13, 0.08, 0.05];
        const decays = [1.0, 0.75, 0.55, 0.45, 0.35, 0.28, 0.22];
        const baseDecay = cfg.decay || 0.4;
        const list = cfg.modes || ratios.map((r, i) => ({
            ratio: r, amplitude: amps[i] || 0.1, decay: decays[i] || 0.3
        }));
        return list.map(m => ({
            startFrequency: baseFreq * m.ratio * (m.startRatio || 1.2),
            endFrequency: baseFreq * m.ratio,
            pitchDecay: cfg.pitchDecay || 0.05,
            amplitude: m.amplitude,
            decay: baseDecay * m.decay,
            phase: 0,
        }));
    }

    _membrane(t, modes) {
        let s = 0;
        for (const m of modes) {
            const f = m.endFrequency + (m.startFrequency - m.endFrequency) * Math.exp(-t / (m.pitchDecay || 0.05));
            m.phase += f / this.SR;
            if (m.phase >= 1) m.phase -= Math.floor(m.phase);
            s += Math.sin(Math.PI * 2 * m.phase) * m.amplitude * Math.exp(-t / m.decay);
        }
        return s;
    }

    _setupMetallic(cfg) {
        const base = cfg.baseFreq || 400;
        const ratios = cfg.partials || [1, 1.34, 1.71, 2.04, 2.42, 2.83, 3.17, 3.62, 4.15, 4.68];
        const decay = cfg.decay || 0.3;
        const amp   = cfg.amplitude   || 0.5;
        const modes = cfg.modes || ratios.map((ratio, index) => ({
            ratio,
            amplitude: amp / (1 + index * 0.35),
            decay: decay / (1 + index * 0.25),
        }));
        return modes.map(mode => ({
            frequency: base * mode.ratio,
            phase: cfg.randomPhase ? Math.random() : 0,
            amplitude: mode.amplitude,
            decay: mode.decay,
        }));
    }

    _metallic(t, partials) {
        let s = 0;
        for (const pt of partials) {
            pt.phase += pt.frequency / this.SR;
            if (pt.phase >= 1) pt.phase -= Math.floor(pt.phase);
            s += Math.sin(Math.PI * 2 * pt.phase) * pt.amplitude * Math.exp(-t / pt.decay);
        }
        return s;
    }

    _buildNoise(cfg, length, SR) {
        const type = cfg.type || 'white';
        if (cfg.bandpass) {
            return GUSPatchGenerator.bandpassNoise(
                length,
                cfg.bandpass.center,
                cfg.bandpass.qualityFactor || 1,
                SR,
                type
            );
        }
        let buf;
        if (type === 'pink') buf = GUSPatchGenerator.pinkNoise(length);
        else if (type === 'brown') buf = GUSPatchGenerator.brownNoise(length);
        else {
            buf = new Float32Array(length);
            for (let i = 0; i < length; i++) buf[i] = Math.random() * 2 - 1;
        }
        return buf;
    }

    _noise(t, noiseBuf, cfg) {
        if (!cfg || !cfg.amplitude) return 0;
        const idx = Math.min(noiseBuf.length - 1, Math.floor(t * this.SR));
        const attackProgress = Number.isFinite(cfg.attack) && cfg.attack > 0
            ? Math.min(1, t / cfg.attack)
            : 1;
        const attack = attackProgress * attackProgress * (3 - 2 * attackProgress);
        return noiseBuf[idx] * cfg.amplitude * attack * Math.exp(-t / (cfg.decay || 0.1));
    }

    _buildNoiseBursts(cfg, length, SR) {
        const out = new Float32Array(length);
        const bands = cfg.bands || [
            {center: 900, qualityFactor: 0.7, amplitude: 0.31},
            {center: 1800, qualityFactor: 0.75, amplitude: 0.69},
            {center: 3400, qualityFactor: 0.8, amplitude: 0.60},
            {center: 6500, qualityFactor: 0.7, amplitude: 0.24},
        ];
        const bankLength = Math.max(256, Math.round(SR * 0.08));
        const noiseBanks = bands.map(band => {
            const noise = GUSPatchGenerator.bandpassNoise(
                bankLength,
                band.center,
                band.qualityFactor,
                SR
            );
            let energy = 0;
            for (let i = 0; i < noise.length; i++) energy += noise[i] * noise[i];
            const rms = Math.sqrt(energy / noise.length);
            if (rms > 0) {
                for (let i = 0; i < noise.length; i++) noise[i] /= rms;
            }
            return {noise, amplitude: band.amplitude};
        });

        const density = Math.max(1, cfg.density || 155);
        const addClap = (start, intensity) => {
            const fastDecay = 0.004 + Math.random() * 0.009;
            const roomDecay = 0.018 + Math.random() * 0.045;
            const eventLength = Math.round(SR * (0.008 + Math.random() * 0.045));
            const attackLength = Math.max(1, Math.round(SR * (0.0004 + Math.random() * 0.0012)));
            const sources = noiseBanks.map(({noise, amplitude}) => ({
                noise,
                amplitude,
                offset: Math.floor(Math.random() * noise.length),
            }));

            for (let j = 0; j < eventLength && start + j < length; j++) {
                const attack = Math.min(1, j / attackLength);
                const t = j / SR;
                const envelope = attack * (
                    0.72 * Math.exp(-t / fastDecay)
                    + 0.28 * Math.exp(-t / roomDecay)
                );
                let sample = 0;
                for (const source of sources) {
                    sample += source.noise[(source.offset + j) % source.noise.length]
                        * source.amplitude;
                }
                out[start + j] += sample * envelope * intensity;
            }
        };

        let time = Math.random() * 0.012;
        while (time < length / SR) {
            const start = Math.round(time * SR);
            const intensity = 0.35 + Math.random() * 0.9;
            addClap(start, intensity);
            if (Math.random() < 0.24) {
                addClap(
                    start + Math.round(SR * (0.006 + Math.random() * 0.018)),
                    intensity * (0.18 + Math.random() * 0.3)
                );
            }
            time += -Math.log(Math.max(1e-6, Math.random())) / density;
        }

        GUSPatchGenerator.normalize(out, cfg.peak || 0.95);
        return out;
    }

    _impact(t, noiseBuf, cfg) {
        const elapsed = t - (cfg.delay || 0);
        if (elapsed < 0 || elapsed >= (cfg.duration || 0.06)) return 0;
        const idx = Math.min(noiseBuf.length - 1, Math.floor(elapsed * this.SR));
        return noiseBuf[idx] * (cfg.amplitude || 1) * Math.exp(-elapsed / (cfg.decay || 0.015));
    }

    _click(t) {
        const c = this.p.click;
        if (!c || t >= c.duration) return 0;
        return (Math.random() * 2 - 1) * c.amplitude * (1 - t / c.duration);
    }

    _bursts(t, sample) {
        if (!this.p.bursts) return sample;
        let burst = 0;
        for (const bt of this.p.bursts) {
            if (t >= bt && t < bt + 0.012) burst = Math.max(burst, 1 - (t - bt) / 0.012);
        }
        return burst > 0 ? sample * 0.2 + (Math.random() * 2 - 1) * burst * 0.95 : sample;
    }
}

/**
 * Provides lookup access to melodic instrument and drum presets.
 */
class InstrumentLibrary {
    /**
     * Loads the melodic and drum preset collections.
     * @returns {InstrumentLibrary} The initialized library.
     */
    constructor(melodicPresets, drumPresets) {
        const melodicData = melodicPresets === undefined
            ? (typeof GUS_MELODIC_PRESETS === 'undefined' ? null : GUS_MELODIC_PRESETS)
            : melodicPresets;
        const drumData = drumPresets === undefined
            ? (typeof GUS_DRUM_PRESETS === 'undefined' ? null : GUS_DRUM_PRESETS)
            : drumPresets;
        this.melodic = this._buildMelodic(melodicData);
        this.drums = this._buildDrums(drumData);
    }

    static resolvePresetBank(presetSet, bankNumber = 0) {
        if (!presetSet || typeof presetSet !== 'object' || Array.isArray(presetSet)
            || Array.isArray(presetSet.instruments)
            || !Array.isArray(presetSet.banks)) {
            return presetSet;
        }
        const bankNumbers = new Set();
        for (const bank of presetSet.banks) {
            if (!bank
                || typeof bank !== 'object'
                || Array.isArray(bank)
                || !Number.isInteger(bank.bank)
                || bank.bank < 0
                || bankNumbers.has(bank.bank)
                || typeof bank.name !== 'string'
                || !bank.name.trim()
                || typeof bank.description !== 'string'
                || !bank.description.trim()
                || !Array.isArray(bank.instruments)) {
                throw new Error('Preset bank data is unavailable or invalid.');
            }
            bankNumbers.add(bank.bank);
        }
        const bank = presetSet.banks.find(entry => entry.bank === bankNumber);
        if (!bank) {
            throw new Error(`Preset bank ${bankNumber} is unavailable.`);
        }
        return {...presetSet, instruments: bank.instruments};
    }

    /**
     * Finds a melodic instrument by MIDI program number.
     * @param {number} midi MIDI program number.
     * @returns {Object|undefined} The matching instrument, if present.
     */
    findMelodic(midi) { return this.melodic[midi]; }

    /**
     * Finds a drum instrument by MIDI note number.
     * @param {number} note MIDI note number.
     * @returns {Object|undefined} The matching drum, if present.
     */
    findDrum(note) { return this.drums.find(d => d.note === note); }

    /**
     * Converts a MIDI note number to frequency.
     * @param {number} note MIDI note number.
     * @returns {number} Frequency in hertz.
     */
    drumToFreq(note) {
        return Math.round(440 * Math.pow(2, (note - 69) / 12));
    }

    _buildMelodic(presetSet) {
        presetSet = InstrumentLibrary.resolvePresetBank(presetSet);
        if (!presetSet
            || typeof presetSet !== 'object'
            || Array.isArray(presetSet)
            || typeof presetSet.gain !== 'number'
            || !Number.isFinite(presetSet.gain)
            || presetSet.gain < 0
            || !Array.isArray(presetSet.instruments)
            || presetSet.instruments.some(instrument =>
                !instrument
                || typeof instrument !== 'object'
                || Array.isArray(instrument)
                || !Number.isInteger(instrument.program)
                || instrument.program < 0
                || instrument.program > 127
                || typeof instrument.family !== 'string'
                || typeof instrument.name !== 'string'
                || typeof instrument.shortName !== 'string'
                || instrument.shortName.length > 16
                || typeof instrument.description !== 'string'
                || !instrument.description.trim()
                || !instrument.preset
                || typeof instrument.preset !== 'object'
                || Array.isArray(instrument.preset)
            )) {
            throw new Error("Melodic preset data is unavailable or invalid.");
        }
        this.melodicMasterGain = presetSet.gain;
        const programs = new Array(128);
        for (const instrument of presetSet.instruments) {
            if (programs[instrument.program]) {
                throw new Error(`Duplicate melodic preset program: ${instrument.program}.`);
            }
            programs[instrument.program] = {
                ...instrument,
                description: Array.from(instrument.description).slice(0, 60).join("")
            };
        }
        if (programs.some(instrument => !instrument)) {
            throw new Error("Melodic preset data must define every program from 0 to 127.");
        }
        return programs.map(instrument => this.withDefaultGraphicEqualizer(instrument));
    }

    withDefaultGraphicEqualizer(instrument) {
        return {
            ...instrument,
            preset: {
                graphicEqualizer: new Array(GUSPatchGenerator.GRAPHIC_EQUALIZER_BANDS.length).fill(0),
                ...instrument.preset,
            },
        };
    }

    _buildDrums(presetSet) {
        presetSet = InstrumentLibrary.resolvePresetBank(presetSet);
        if (!presetSet
            || typeof presetSet !== 'object'
            || Array.isArray(presetSet)
            || typeof presetSet.gain !== 'number'
            || !Number.isFinite(presetSet.gain)
            || presetSet.gain < 0
            || !Array.isArray(presetSet.instruments)
            || presetSet.instruments.some(instrument =>
                !instrument
                || typeof instrument !== 'object'
                || Array.isArray(instrument)
                || !Number.isInteger(instrument.note)
                || instrument.note < 0
                || instrument.note > 127
                || typeof instrument.name !== 'string'
                || typeof instrument.shortName !== 'string'
                || instrument.shortName.length > 16
                || typeof instrument.description !== 'string'
                || !instrument.description.trim()
                || !instrument.preset
                || typeof instrument.preset !== 'object'
                || Array.isArray(instrument.preset)
            )) {
            throw new Error("Drum preset data is unavailable or invalid.");
        }
        this.drumMasterGain = presetSet.gain;
        const notes = new Set();
        for (const instrument of presetSet.instruments) {
            if (notes.has(instrument.note)) {
                throw new Error(`Duplicate drum preset note: ${instrument.note}.`);
            }
            notes.add(instrument.note);
        }
        return presetSet.instruments.map(instrument => this.withDefaultGraphicEqualizer({
            ...instrument,
            description: Array.from(instrument.description).slice(0, 60).join("")
        }));
    }
}
