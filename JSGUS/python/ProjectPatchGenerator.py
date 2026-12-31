"""Standard-library Python port of the JSGUS patch generator.

PCM returned by :meth:`ProjectPatchGenerator.generate` is signed 16-bit
little-endian ``bytes`` (rather than a browser ``ArrayBuffer``). For example::

    patch_data = ProjectPatchGenerator().generate(
        {"isDrum": False, "program": 0}
    )["patch"]
    pat_file = GusPatchEncoder.encode(
        {"name": "Piano", "samples": [patch_data["instruments"][0]["layers"][0]["samples"][0]]}
    )
"""

from __future__ import annotations

import json
import math
import random
import struct
from pathlib import Path


_EQ_BANDS = (31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000)
_LOW_REGISTER_LAYER_START = 130.81278265
_LOW_REGISTER_LAYER_END = 261.6255653


def _number(value, label, *, positive=False, nonnegative=False):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{label} must be a finite number.")
    if positive and value <= 0:
        raise ValueError(f"{label} must be positive.")
    if nonnegative and value < 0:
        raise ValueError(f"{label} must be non-negative.")
    return value


def _low_register_layer_gain(preset):
    if "lowRegisterLayer" not in preset or preset["lowRegisterLayer"] is None:
        return 0.0
    gain = _number(preset["lowRegisterLayer"], "Low-register layer gain", nonnegative=True)
    if gain > 1:
        raise ValueError("Low-register layer gain must be a number from 0 to 1.")
    return gain


def _low_register_layer_weight(frequency):
    if frequency <= _LOW_REGISTER_LAYER_START:
        return 1.0
    if frequency >= _LOW_REGISTER_LAYER_END:
        return 0.0
    position = math.log2(frequency / _LOW_REGISTER_LAYER_START)
    fade = position * position * (3 - 2 * position)
    return 1 - fade


def _low_register_harmonics(preset, fallback, weight):
    if "lowRegisterHarmonics" not in preset or preset["lowRegisterHarmonics"] is None:
        return fallback
    harmonics = preset["lowRegisterHarmonics"]
    if not isinstance(harmonics, list) or not harmonics:
        raise ValueError("Low-register harmonics must be a non-empty array of non-negative numbers.")
    harmonics = [_number(value, "Low-register harmonic", nonnegative=True) for value in harmonics]
    if weight >= 1:
        return harmonics
    return [
        (fallback[index] if index < len(fallback) else 0) * (1 - weight)
        + (harmonics[index] if index < len(harmonics) else 0) * weight
        for index in range(max(len(fallback), len(harmonics)))
    ]


def _low_register_decay(preset, fallback, weight):
    if "lowRegisterDecay" not in preset or preset["lowRegisterDecay"] is None:
        return fallback
    decay = _number(
        preset["lowRegisterDecay"],
        "Low-register decay",
        nonnegative=True,
    )
    return fallback * (1 - weight) + decay * weight


def _pcm16(samples):
    out = bytearray()
    for value in samples:
        value = max(-1.0, min(1.0, float(value)))
        integer = max(-32768, min(32767, int(math.floor(value * 32768 + 0.5))))
        out.extend(struct.pack("<h", integer))
    return bytes(out)


class ProjectPatchGenerator:
    MODE_16BIT = 0x01
    MODE_UNSIGNED_PCM = 0x02
    MODE_LOOP = 0x04
    MODE_SUSTAIN = 0x20
    MODE_ENVELOPE = 0x40
    WAVEFORM_TYPES = (
        "sine", "triangle", "square", "saw", "pulse", "organ", "flute",
        "clarinet", "reed", "string", "bell", "pluck", "hammer", "bow", "breath",
    )
    MELODIC_PRECISION_PROGRAMS_HIGH = frozenset(
        list(range(16)) + list(range(24, 32)) + list(range(40, 48))
        + list(range(56, 80))
    )
    MELODIC_PRECISION_PROGRAMS_BASS = frozenset(range(32, 40))
    MELODIC_PRECISION_PROGRAMS_MEDIUM = frozenset(
        list(range(16, 24)) + list(range(48, 56)) + list(range(80, 88))
    )
    MELODIC_PRECISION_PROGRAMS_LOW = frozenset(range(88, 128))

    def __init__(self, options=None):
        options = {} if options is None else options
        if not isinstance(options, dict):
            raise TypeError("Generator options must be a dictionary.")
        self.sampleRate = _number(options.get("sampleRate", 22050), "Sample rate", positive=True)
        if int(self.sampleRate) != self.sampleRate:
            raise ValueError("Sample rate must be a positive integer.")
        self.sampleRate = int(self.sampleRate)
        self.duration = _number(options.get("duration", 0.25), "Duration", positive=True)
        self.usePresetDuration = "duration" not in options
        preset_id = options.get("presetSetId", options.get("presetId", "gm"))
        bank = options.get("bank", 0)
        if isinstance(bank, bool) or not isinstance(bank, int) or bank < 0:
            raise ValueError("Preset bank must be a non-negative integer.")
        loaded = self.loadProjectPresets(preset_id, bank) if (
            "melodicPresets" not in options or "drumPresets" not in options
        ) else {}
        self.library = InstrumentLibrary(
            options.get("melodicPresets", loaded.get("melodic")),
            options.get("drumPresets", loaded.get("drum")),
        )

    @staticmethod
    def loadProjectPresets(presetId="gm", bank=0, root=None):
        if not isinstance(presetId, str) or not presetId:
            raise ValueError("Preset set ID must be a non-empty string.")
        if isinstance(bank, bool) or not isinstance(bank, int) or bank < 0:
            raise ValueError("Preset bank must be a non-negative integer.")
        base = Path(root) if root is not None else Path(__file__).resolve().parent / "presets"
        try:
            catalog = json.loads((base / "preset.json").read_text(encoding="utf-8"))
            entry = next(item for item in catalog["presets"] if item["presetId"] == presetId)
            melodic = json.loads((base / entry["melodic"]).read_text(encoding="utf-8"))
            drum = json.loads((base / entry["drum"]).read_text(encoding="utf-8"))
        except (OSError, ValueError, KeyError, TypeError, StopIteration) as exc:
            raise ValueError(f"Unable to load preset set {presetId!r}: {exc}") from exc
        return {
            "melodic": InstrumentLibrary.resolvePresetBank(melodic, bank),
            "drum": InstrumentLibrary.resolvePresetBank(drum, bank),
        }

    def getPrograms(self, isDrum=False):
        return ([{"id": d["note"], "name": d["name"]} for d in self.library.drums]
                if isDrum else
                [{"id": i, "name": p["name"]} for i, p in enumerate(self.library.melodic)])

    @staticmethod
    def getPitchRanges(isDrum, program, preset=None):
        if isDrum:
            return [{"pitchFrom": 1, "pitchTo": 127}]
        zones = preset.get("zones") if isinstance(preset, dict) else None
        if zones is not None:
            if not isinstance(zones, list) or not zones:
                raise ValueError("Preset zones must be a non-empty array.")
            widths, total = [], 0
            for item in zones:
                try:
                    width = float(item)
                except (TypeError, ValueError):
                    continue
                if not math.isfinite(width) or width <= 0:
                    continue
                width = min(width, 128 - total)
                widths.append(width)
                total += width
                if total >= 128:
                    break
            if total < 128:
                if widths:
                    widths[-1] += 128 - total
                else:
                    widths = [128]
            start, result = 0, []
            for width in widths:
                end = start + int(width) - 1
                result.append({"pitchFrom": start, "pitchTo": end})
                start = end + 1
            return result
        try:
            program = int(program)
        except (TypeError, ValueError):
            program = -1
        if program in ProjectPatchGenerator.MELODIC_PRECISION_PROGRAMS_BASS:
            boundaries = [(0, 5), (6, 10), (11, 15), (16, 20), (21, 25), (26, 30),
                          (31, 35), (36, 40), (41, 45), (46, 50), (51, 55), (56, 60),
                          (61, 66), (67, 72), (73, 95), (96, 127)]
        elif program in ProjectPatchGenerator.MELODIC_PRECISION_PROGRAMS_LOW:
            boundaries = [(0, 19), (20, 39), (40, 59), (60, 79), (80, 99), (100, 127)]
        elif program in ProjectPatchGenerator.MELODIC_PRECISION_PROGRAMS_HIGH:
            boundaries = [(0, 15), (16, 21), (22, 27), (28, 33), (34, 39), (40, 45),
                          (46, 50), (51, 55), (56, 60), (61, 65), (66, 70), (71, 75),
                          (76, 80), (81, 85), (86, 91), (92, 97), (98, 103),
                          (104, 111), (112, 127)]
        else:
            boundaries = [(0, 11), (12, 23), (24, 35), (36, 47), (48, 59), (60, 71),
                          (72, 83), (84, 95), (96, 107), (108, 127)]
        return [{"pitchFrom": a, "pitchTo": b} for a, b in boundaries]

    @staticmethod
    def midiPitchToFrequency(pitch):
        _number(pitch, "MIDI pitch")
        return 440 * 2 ** ((pitch - 69) / 12)

    @staticmethod
    def normalizePitchRange(pitchFrom=0, pitchTo=127):
        try:
            a, b = int(pitchFrom), int(pitchTo)
            if float(pitchFrom) != a or float(pitchTo) != b:
                raise ValueError
        except (TypeError, ValueError, OverflowError):
            raise ValueError("Pitch range must be MIDI notes from 0 to 127, with pitchFrom no greater than pitchTo.")
        if not 0 <= a <= 127 or not 0 <= b <= 127 or a > b:
            raise ValueError("Pitch range must be MIDI notes from 0 to 127, with pitchFrom no greater than pitchTo.")
        return {"pitchFrom": a, "pitchTo": b}

    @staticmethod
    def frequencyToMidiPitch(milliHz):
        try:
            frequency = float(milliHz) / 1000
            if not math.isfinite(frequency) or frequency <= 0:
                return None
            return max(0, min(127, math.floor(69 + 12 * math.log2(frequency / 440) + 0.5)))
        except (TypeError, ValueError, OverflowError):
            return None

    @staticmethod
    def getSampleRateForFundamental(sampleRate, frequency):
        rate = _number(sampleRate, "Sample rate", positive=True)
        root = _number(frequency, "Root frequency", positive=True)
        selected_rate = max(rate, math.floor(root / 0.49) + 1)
        if selected_rate > 0xFFFF:
            raise ValueError("The sample root frequency exceeds the GUS patch sample-rate limit.")
        return math.ceil(selected_rate)

    @staticmethod
    def waveformHarmonics(kind, n):
        if not isinstance(n, int) or isinstance(n, bool) or n < 1:
            return None
        out = [0.0] * n
        for k in range(n):
            order = k + 1
            if kind == "sine":
                out[k] = 1.0 if k == 0 else 0
            elif kind == "triangle":
                if order % 2:
                    out[k] = (1 if ((order - 1) // 2) % 2 == 0 else -1) / order**2
            elif kind == "square":
                out[k] = 1 / order if order % 2 else 0
            elif kind == "saw":
                out[k] = 1 / order
            elif kind == "pulse":
                out[k] = math.sin(math.pi * order / 4) / (order * math.sin(math.pi / 4))
            elif kind == "organ":
                bars = [1, .08, .72, .02, .52, .06, .38, .02, .3, .04, .22, .02, .16, .02, .12, .08]
                out[k] = bars[k] if k < len(bars) else .04 / order
            elif kind == "flute":
                out[k] = 1 / order**2.4
            elif kind == "clarinet":
                out[k] = 1 / order if order % 2 else .025 / order
            elif kind == "reed":
                out[k] = 1 / order**.8
            elif kind == "string":
                out[k] = 1 / order**1.15
            elif kind == "bell":
                vals = [1, .08, .72, .06, .46, .035, .28, .025, .19, .015, .12, .01, .08, .008, .05, .005]
                out[k] = vals[k] if k < len(vals) else 0
            elif kind == "pluck":
                out[k] = 1 / order**1.35
            elif kind == "hammer":
                out[k] = math.exp(-order / (n * .45)) / math.sqrt(order)
            elif kind == "bow":
                out[k] = (1 if order % 2 else .72) / order**1.05
            elif kind == "breath":
                out[k] = 1 if order == 1 else .16 / order**1.5
            else:
                return None
        return out

    def slugify(self, value):
        return "".join(c if c.isascii() and c.isalnum() else "_" for c in str(value))

    def generate(self, options):
        if not isinstance(options, dict):
            raise TypeError("Generate options must be a dictionary.")
        if "isDrum" not in options or "program" not in options:
            raise ValueError("Generate options require isDrum and program.")
        is_drum = options["isDrum"]
        if not isinstance(is_drum, bool):
            raise ValueError("isDrum must be a boolean.")
        program = options["program"]
        if isinstance(program, bool) or not isinstance(program, (int, float)) or int(program) != program:
            raise ValueError("Instrument program must be an integer.")
        program = int(program)
        root_frequency = options.get("rootFrequency")
        if root_frequency is not None:
            _number(root_frequency, "Root frequency", positive=True)
        pitch = self.normalizePitchRange(options.get("pitchFrom", 0), options.get("pitchTo", 127))
        lo, hi = pitch["pitchFrom"], pitch["pitchTo"]
        applied_waveform, render_rate = None, self.sampleRate
        if is_drum:
            instrument = self.library.findDrum(program)
            if instrument is None:
                raise ValueError(f"Unknown drum instrument: {program}.")
            preset = instrument["preset"]
            if "sampleRate" in preset:
                rate = preset["sampleRate"]
                if isinstance(rate, bool) or not isinstance(rate, int) or rate <= 0:
                    raise ValueError(f"Invalid sample rate for drum instrument: {instrument['name']}.")
                render_rate = max(render_rate, rate)
            rendered = DrumRenderer(preset, render_rate).render()
            root_freq = root_frequency or self.library.drumToFreq(program)
            name, short_name, description = instrument["name"], instrument["shortName"], instrument["description"]
        else:
            if not 0 <= program < 128:
                instrument = None
            else:
                instrument = self.library.melodic[program]
            if instrument is None:
                raise ValueError(f"Unknown melodic instrument: {program}.")
            preset = dict(instrument["preset"])
            waveform = options.get("waveform", "preset")
            selected = preset.get("defaultWaveform") if waveform in (None, "preset") else waveform
            instrument_name = instrument["name"]
            if selected is not None:
                if isinstance(selected, list):
                    harmonics = selected[:]
                    applied_waveform = "custom"
                else:
                    harmonics = self.waveformHarmonics(selected, len(preset.get("harmonics", [1])))
                    applied_waveform = selected
                if harmonics is None:
                    raise ValueError(f"Unknown waveform: {selected}. Use a supported waveform name or harmonic array.")
                preset["harmonics"] = harmonics
                preset.pop("renderMode", None)
                instrument_name = f"{instrument_name} ({applied_waveform})"
            full = lo == 0 and hi == 127
            root_freq = root_frequency or (
                preset.get("frequency", 441) if full else self.midiPitchToFrequency(round((lo + hi) / 2))
            )
            if preset.get("loop") and root_freq > render_rate / 5:
                render_rate = math.ceil(root_freq * 5)
            render_rate = self.getSampleRateForFundamental(render_rate, root_freq)
            duration = (preset.get("duration") if preset.get("renderMode") == "drum"
                        and self.usePresetDuration else self.duration)
            rendered = MelodicRenderer(preset, {
                "sampleRate": render_rate, "frequency": root_freq, "duration": duration,
            }).render()
            name, short_name, description = instrument_name, instrument["shortName"], instrument["description"]

        preset_gain = preset.get("gain", 1.0)
        _number(preset_gain, "Instrument gain", nonnegative=True)
        gain = 0 if preset.get("mute") is True else (
            self.library.drumMasterGain if is_drum else self.library.melodicMasterGain
        ) * preset_gain
        pcm_bytes = _pcm16(value * gain for value in rendered["pcm"])
        low_freq = 8176 if is_drum or (lo == 0 and hi == 127) else math.floor(self.midiPitchToFrequency(lo) * 1000)
        high_freq = 12543854 if is_drum or (lo == 0 and hi == 127) else math.ceil(self.midiPitchToFrequency(hi) * 1000)
        patch_env = preset.get("patchEnvelope")
        use_env = rendered["loop"] or not is_drum
        tuning_offset_cents = 0 if is_drum else _number(
            preset.get("tuningOffsetCents", 0), "Tuning offset"
        )
        if abs(tuning_offset_cents) > 100:
            raise ValueError("Tuning offset must be between -100 and 100 cents.")
        tuning_ratio = 2 ** (tuning_offset_cents / 1200)
        modes = self.MODE_16BIT
        if rendered["loop"]:
            modes |= self.MODE_LOOP
            if preset.get("sustainLoop", True) is not False:
                modes |= self.MODE_SUSTAIN
        if use_env:
            modes |= self.MODE_ENVELOPE
        sample_root_freq = round((rendered.get("naturalFreq") or root_freq) * 1000 / tuning_ratio)
        scale_freq = program if is_drum else (
            self.frequencyToMidiPitch(sample_root_freq)
            if lo == 0 and hi == 127
            else round((lo + hi) / 2)
        )
        sample = {
            "name": (self.slugify(name)[:7] or "PATCH"), "fractions": 0,
            "dataSize": len(pcm_bytes),
            "loopStart": rendered["loopStart"] * 2 if rendered["loop"] else 0,
            "loopEnd": rendered["loopEnd"] * 2 if rendered["loop"] else 0,
            "sampleRate": render_rate,
            "sampleRateHzInHeader": round(1e9 / render_rate) > 65535,
            "lowFreq": low_freq, "highFreq": high_freq,
            "rootFreq": sample_root_freq,
            "tune": 0, "balance": 7,
            "envRates": list(patch_env.get("rates", [9, 0, 0, 69, 0, 0])) if use_env and patch_env else ([9, 0, 0, 69, 0, 0] if use_env else [0] * 6),
            "envOffsets": list(patch_env.get("offsets", [255, 255, 255, 0, 0, 0])) if use_env and patch_env else ([255, 255, 255, 0, 0, 0] if use_env else [255, 255, 255, 0, 0, 0]),
            "tremoloSweep": 0, "tremoloRate": 0, "tremoloDepth": 0,
            "vibratoSweep": 0, "vibratoRate": 0, "vibratoDepth": 0,
            "modes": modes, "isLoop": bool(rendered["loop"]),
            "sustainLoop": preset.get("sustainLoop", True) is not False,
            "scaleFreq": scale_freq, "scaleFactor": 1024,
            "reserved": bytes(36), "pcm": pcm_bytes, "_float": None,
        }
        trem = preset.get("tremolo")
        if trem is not None:
            if not isinstance(trem, dict):
                raise ValueError(f"Invalid tremolo settings for instrument: {name}.")
            rate = max(0, min(25, _number(trem.get("rate", 0), "Tremolo rate")))
            depth = max(0, min(1, _number(trem.get("depth", 0), "Tremolo depth")))
            sweep = max(0, min(255, round(_number(trem.get("sweep", 0), "Tremolo sweep"))))
            sample.update(tremoloSweep=sweep, tremoloRate=round(rate * 255 / 25), tremoloDepth=round(depth * 255))
        vib = preset.get("vibrato")
        if rendered["loop"] and isinstance(vib, dict) and vib.get("rate", 0) > 0:
            sample.update(vibratoSweep=max(0, min(255, round(vib.get("sweep", 0)))),
                          vibratoRate=round(max(0, min(25, vib["rate"])) * 255 / 25),
                          vibratoDepth=round(max(0, min(.02, vib.get("depth", .005))) * 500))
        patch = {
            "header": {"magic": "GF1PATCH110", "gravisId": "ID#000002", "description": description,
                       "voices": 14, "channels": 0, "waveForms": 1, "masterVolume": 120,
                       "dataSize": 0, "reserved": bytes(36)},
            "instruments": [{"instrument": 0, "name": short_name, "size": 0, "reserved": bytes(40),
                             "layers": [{"duplicate": 0, "layer": 0, "layerSize": 0,
                                         "reserved": bytes(40), "samples": [sample]}]}],
        }
        return {"patch": patch, "name": name, "program": program, "isDrum": is_drum,
                "waveform": applied_waveform, "pitchFrom": lo, "pitchTo": hi}


class GUSPatchGenerator:
    TAU = math.tau
    GRAPHIC_EQUALIZER_BANDS = tuple({"label": f"{f} Hz", "frequency": f} for f in _EQ_BANDS)

    @staticmethod
    def sin(p): return math.sin(math.tau * p)

    @staticmethod
    def randomFloatForRender(): return random.random()

    @staticmethod
    def partials(phase, amps):
        return sum(a * math.sin(math.tau * phase * (i + 1)) for i, a in enumerate(amps))

    @staticmethod
    def normalize(buffer, target=.9):
        peak = max((abs(x) for x in buffer), default=0)
        if peak:
            for i in range(len(buffer)): buffer[i] *= target / peak

    @staticmethod
    def fadeIn(buffer, fadeLen):
        for i in range(min(max(0, int(fadeLen)), len(buffer))): buffer[i] *= i / fadeLen

    @staticmethod
    def fadeOut(buffer, fadeLen):
        fadeLen = min(max(0, int(fadeLen)), len(buffer))
        for i in range(fadeLen): buffer[len(buffer) - 1 - i] *= i / fadeLen

    @staticmethod
    def highpass(buffer, cutoff, SR):
        if cutoff <= 0 or SR <= 0: raise ValueError("Filter cutoff and sample rate must be positive.")
        a = (1 / (2 * math.pi * cutoff)) / (1 / (2 * math.pi * cutoff) + 1 / SR)
        pi = po = 0
        for i, x in enumerate(buffer):
            y = a * (po + x - pi); pi, po = x, y; buffer[i] = y

    @staticmethod
    def lowpass(buffer, cutoff, SR):
        if cutoff <= 0 or SR <= 0: raise ValueError("Filter cutoff and sample rate must be positive.")
        a = (1 / SR) / (1 / (2 * math.pi * cutoff) + 1 / SR)
        prev = 0
        for i, x in enumerate(buffer):
            prev += a * (x - prev); buffer[i] = prev

    @staticmethod
    def pinkNoise(length):
        out, states = [0.0] * length, [0.0] * 7
        for i in range(length):
            w = random.random() * 2 - 1
            coefs = (.99886, .99332, .969, .8665, .55, -.7616)
            scales = (.0555179, .0750759, .153852, .3104856, .5329522, -.016898)
            for j in range(6): states[j] = coefs[j] * states[j] + scales[j] * w
            out[i] = (sum(states[:6]) + states[6] + w * .5362) * .11
            states[6] = w * .115926
        return out

    @staticmethod
    def brownNoise(length):
        out, last = [], 0.0
        for _ in range(length):
            last = (last + .02 * (random.random() * 2 - 1)) / 1.02
            out.append(last * 3.5)
        return out

    @staticmethod
    def peakFilter(buf, freq, q, gainDb, SR):
        if not freq or freq >= SR * .49: return
        w = math.tau * freq / SR; alpha = math.sin(w) / (2 * max(.1, q or 1))
        A = 10 ** (gainDb / 40); a0 = 1 + alpha / A
        b0, b1, b2 = (1 + alpha * A) / a0, -2 * math.cos(w) / a0, (1 - alpha * A) / a0
        a1, a2 = -2 * math.cos(w) / a0, (1 - alpha / A) / a0
        x1 = x2 = y1 = y2 = 0
        for i, x in enumerate(buf):
            y = b0*x + b1*x1 + b2*x2 - a1*y1 - a2*y2
            x2, x1, y2, y1 = x1, x, y1, y; buf[i] = y

    @classmethod
    def applyGraphicEqualizer(cls, buf, gains, SR):
        if not isinstance(gains, list) or len(gains) != 10 or any(
            not isinstance(g, (int, float)) or not math.isfinite(g) or not -12 <= g <= 12 for g in gains
        ):
            raise ValueError("Graphic equalizer must contain 10 gains between -12 and +12 dB.")
        if not any(gains): return
        for f, gain in zip(_EQ_BANDS, gains):
            if gain: cls.peakFilter(buf, f, 1.4, gain, SR)

    @classmethod
    def applyFormants(cls, buf, formants, SR):
        if formants:
            for f in formants: cls.peakFilter(buf, f["frequency"], f["qualityFactor"], f["gain"], SR)

    @classmethod
    def brightnessSweep(cls, buf, startHz, endHz, SR):
        if not buf or not startHz or not endHz: return
        y = 0
        for i, x in enumerate(buf):
            pos = i / (len(buf) - 1) if len(buf) > 1 else 0
            hz = max(20, min(SR * .49, startHz * (endHz / startHz) ** pos))
            a = (1 / SR) / (1 / (2 * math.pi * hz) + 1 / SR)
            y += a * (x - y); buf[i] = y

    @staticmethod
    def softClip(buf, drive=2):
        if drive and drive > 0:
            k = math.tanh(drive)
            for i in range(len(buf)): buf[i] = math.tanh(buf[i] * drive) / k

    @classmethod
    def guitarAmplifier(cls, buf, config, SR):
        if config.get("enabled") is False: return
        character = config.get("character", .5)
        if (
            isinstance(character, bool) or not isinstance(character, (int, float))
            or not math.isfinite(character) or not 0 <= character <= 1
        ):
            raise ValueError("Guitar amplifier character must be a number from 0 to 1.")
        presence = config.get("presence", 0)
        if (
            isinstance(presence, bool) or not isinstance(presence, (int, float))
            or not math.isfinite(presence) or not -12 <= presence <= 12
        ):
            raise ValueError("Guitar amplifier presence must be a finite number from -12 to 12 dB.")
        tone_gains = {}
        for name in ("bass", "middle", "treble"):
            gain = config.get(name, 0)
            if (
                isinstance(gain, bool) or not isinstance(gain, (int, float))
                or not math.isfinite(gain) or not -12 <= gain <= 12
            ):
                raise ValueError(f"Guitar amplifier {name} must be a finite number from -12 to 12 dB.")
            tone_gains[name] = gain
        mid_frequency = config.get("midFrequency", 850)
        if (
            isinstance(mid_frequency, bool) or not isinstance(mid_frequency, (int, float))
            or not math.isfinite(mid_frequency) or not 400 <= mid_frequency <= 2500
        ):
            raise ValueError("Guitar amplifier midFrequency must be a finite number from 400 to 2500 Hz.")
        character_range = (character - .5) * 2
        cutoff = config.get("preampCutoff", 0) * 2 ** (character_range * .55)
        if cutoff > 0: cls.highpass(buf, cutoff, SR)
        drive = max(.1, config.get("drive", 1)) * 2 ** (character_range * 1.5); bias = config.get("bias", 0)
        mix = max(0, min(1, config.get("mix", 1) + character_range * .15))
        clip = max(0, min(1, config.get("clip", 0) + character_range * .22))
        bias_offset, clipped_bias = math.tanh(bias * drive), max(-1, min(1, bias * drive))
        for i, dry in enumerate(buf):
            driven = (dry + bias) * drive
            distorted = (math.tanh(driven) - bias_offset) * (1 - clip) + (max(-1, min(1, driven)) - clipped_bias) * clip
            buf[i] = dry * (1 - mix) + distorted * mix
        cabinet_cutoff = config.get("cabinetCutoff", 0) * 2 ** (character_range * .75)
        if cabinet_cutoff > 0: cls.lowpass(buf, cabinet_cutoff, SR)
        if tone_gains["bass"] != 0: cls.peakFilter(buf, 120, .7, tone_gains["bass"], SR)
        if tone_gains["middle"] != 0: cls.peakFilter(buf, mid_frequency, .8, tone_gains["middle"], SR)
        if tone_gains["treble"] != 0: cls.peakFilter(buf, 6000, .7, tone_gains["treble"], SR)
        if presence != 0: cls.peakFilter(buf, 3500, .8, presence, SR)

    @classmethod
    def bandpassNoise(cls, length, centerFreq, q, SR, kind="white"):
        buf = cls.pinkNoise(length) if kind == "pink" else cls.brownNoise(length) if kind == "brown" else [
            random.random() * 2 - 1 for _ in range(length)
        ]
        centerFreq = max(1, min(centerFreq, SR * .49))
        w = math.tau * centerFreq / SR; alpha = math.sin(w) / (2 * max(.1, q or 1))
        a0 = 1 + alpha; b0, b2 = alpha / a0, -alpha / a0
        a1, a2 = -2 * math.cos(w) / a0, (1 - alpha) / a0
        x1 = x2 = y1 = y2 = 0
        for i, x in enumerate(buf):
            y = b0*x + b2*x2 - a1*y1 - a2*y2
            x2, x1, y2, y1 = x1, x, y1, y; buf[i] = y
        return buf


class GusPatchEncoder:
    @staticmethod
    def encode(options):
        if not isinstance(options, dict):
            raise TypeError("Patch encoder options must be a dictionary.")
        # Also accept the structured ``patch`` object returned by generate().
        if "instruments" in options and "samples" not in options:
            instruments = options["instruments"]
            try: samples = instruments[0]["layers"][0]["samples"]
            except (IndexError, KeyError, TypeError) as exc: raise ValueError("Malformed patch structure.") from exc
            options = {"name": instruments[0].get("name", "PATCH"), "samples": samples}
        name = str(options.get("name", "PATCH"))
        source = options.get("samples")
        if source is None: source = [options]
        if not isinstance(source, (list, tuple)) or not 1 <= len(source) <= 255:
            raise ValueError("A GUS patch must contain between 1 and 255 samples per layer.")
        samples = []
        for item in source:
            if not isinstance(item, dict): raise ValueError("Each patch sample must be a dictionary.")
            pcm = item.get("pcm")
            if isinstance(pcm, (bytes, bytearray, memoryview)):
                raw = bytes(pcm)
                if len(raw) % 2: raise ValueError("16-bit PCM byte data must have an even length.")
                floats = [v / 32768 for (v,) in struct.iter_unpack("<h", raw)]
            else:
                try: floats = [float(v) for v in pcm]
                except (TypeError, ValueError): raise ValueError("Each patch sample must include PCM data.")
            if not floats: raise ValueError("Patch PCM data must not be empty.")
            root = item.get("rootFreq", options.get("rootFreq"))
            low = item.get("lowFreq", options.get("lowFreq", root))
            high = item.get("highFreq", options.get("highFreq", root))
            for value, label in ((root, "root frequency"), (low, "low frequency"), (high, "high frequency")):
                _number(value, label, positive=True)
            sr = item.get("sampleRate", options.get("sampleRate", 22050))
            if isinstance(sr, bool) or not isinstance(sr, (int, float)) or not math.isfinite(sr) or sr <= 0:
                raise ValueError("Sample rate must be positive and finite.")
            scale_freq = item.get("scaleFreq", options.get("scaleFreq", 60))
            if isinstance(scale_freq, bool) or not isinstance(scale_freq, int) or not 0 <= scale_freq <= 127:
                raise ValueError("Scale frequency must be an integer MIDI pitch from 0 to 127.")
            period = round(1e9 / sr)
            rate_field = round(sr) if item.get("sampleRateHzInHeader", options.get("sampleRateHzInHeader", False)) else period
            if not 0 <= rate_field <= 65535:
                raise ValueError(
                    "Sample rate does not fit the 16-bit GUS header field; "
                    "use sampleRateHzInHeader=True for low-rate PCM."
                )
            tremolo = [item.get(k, options.get(k, 0)) for k in ("tremoloSweep", "tremoloRate", "tremoloDepth")]
            if any(isinstance(v, bool) or not isinstance(v, int) or not 0 <= v <= 255 for v in tremolo):
                raise ValueError("Tremolo sample parameters must be integer values from 0 to 255.")
            loop = bool(item.get("isLoop", item.get("loop", item.get("modes", 0) & 0x04)))
            ls, le = item.get("loopStart", 0), item.get("loopEnd", 0)
            # Samples in the generated patch dictionary already store byte offsets.
            if loop and isinstance(pcm, (bytes, bytearray, memoryview)) and "dataSize" in item:
                ls, le = ls // 2, le // 2
            if loop and (isinstance(ls, bool) or isinstance(le, bool) or not isinstance(ls, int)
                         or not isinstance(le, int) or ls < 0 or le <= ls or le > len(floats)):
                raise ValueError("Loop points must be increasing sample indices within the PCM data.")
            samples.append({**item, "pcmFloat": floats, "root": root, "low": low, "high": high,
                            "sr": sr, "rateField": rate_field, "loopFlag": loop,
                            "ls": ls, "le": le, "trem": tremolo, "scaleFreq": scale_freq})

        layer_size = 47 + sum(96 + len(s["pcmFloat"]) * 2 for s in samples)
        inst_size, data_size = 63 + layer_size, 63 + layer_size
        out = bytearray()
        def fixed(text, n):
            raw = str(text).encode("ascii", "replace")[:n]
            out.extend(raw + bytes(n-len(raw)))
        def u8(v): out.extend(struct.pack("<B", int(v) & 255))
        def u16(v): out.extend(struct.pack("<H", int(v) & 65535))
        def u32(v): out.extend(struct.pack("<I", int(v) & 0xFFFFFFFF))
        fixed("GF1PATCH110", 12); fixed("ID#000002", 10); fixed("Generated by Python ProjectPatchGenerator", 60)
        u8(1); u8(1); u8(1); u16(len(samples)); u16(100); u32(data_size); out.extend(bytes(36))
        u16(0); fixed(name, 16); u32(inst_size); u8(1); out.extend(bytes(40))
        u8(0); u8(0); u32(layer_size); u8(len(samples)); out.extend(bytes(40))
        for s in samples:
            pcm = s["pcmFloat"]; fixed(s.get("name", name)[:7], 7); u8(0)
            u32(len(pcm) * 2); u32(s["ls"] * 2 if s["loopFlag"] else 0); u32(s["le"] * 2 if s["loopFlag"] else 0)
            sr = s["sr"]
            u16(s["rateField"])
            u32(round(s["low"])); u32(round(s["high"])); u32(round(s["root"])); u16(0); u8(7)
            rates = s.get("envRates", options.get("envRates", [9, 0, 0, 69, 0, 0]))
            offsets = s.get("envOffsets", options.get("envOffsets", [255, 255, 255, 0, 0, 0]))
            u8s = rates if s["loopFlag"] else [0] * 6
            u8o = offsets if s["loopFlag"] else [255, 255, 255, 0, 0, 0]
            if len(u8s) != 6 or len(u8o) != 6: raise ValueError("Patch envelopes must contain six rates and offsets.")
            for v in u8s + u8o: u8(v)
            for v in s["trem"]: u8(v)
            u8(0); u8(0); u8(0)
            mode = 1 | (0x04 | 0x40 | (0x20 if s.get("sustainLoop", s["loopFlag"]) else 0) if s["loopFlag"] else 0)
            u8(mode); u16(s["scaleFreq"]); u16(1024); out.extend(bytes(36))
            out.extend(_pcm16(pcm))
        if len(out) != 129 + data_size:
            raise RuntimeError("Internal GUS patch size calculation failed.")
        return bytes(out)


class MelodicRenderer:
    def __init__(self, preset, override=None):
        if not isinstance(preset, dict): raise TypeError("Melodic preset must be a dictionary.")
        self.p, self.o = preset, override or {}
        self.SR = int(self.o.get("sampleRate", preset.get("sampleRate", 22050)))
        if self.SR <= 0: raise ValueError("Sample rate must be positive.")
        self.isLoop = bool(preset.get("loop")) and not self.o.get("forceNoLoop")

    @staticmethod
    def estimateLength(preset, override=None):
        o = override or {}; sr = int(o.get("sampleRate", preset.get("sampleRate", 22050)))
        if preset.get("renderMode") == "drum":
            duration = o.get("duration", preset.get("duration", .5))
            length = round(sr * (duration or .5))
            if preset.get("loop") is not True: return length
            start = max(0, min(length-1, round(preset.get("loopStartSeconds", 0) * sr)))
            end = max(start+1, min(length, round(preset.get("loopEndSeconds", duration) * sr)))
            cross = min(round(preset.get("loopCrossfadeSeconds", 0) * sr), (end-start)//4)
            return length-cross if cross > 1 else length
        if preset.get("loop") and not o.get("forceNoLoop"):
            target = o.get("frequency", preset.get("frequency", 441)); cs = preset.get("cycleSamples") or max(2, round(sr/target))
            natural = sr/cs; env = preset.get("envelope", {"release": .3})
            explicit = "loopStartSeconds" in preset or "loopEndSeconds" in preset
            if explicit and (not isinstance(preset.get("loopStartSeconds"), (int,float))
                             or not isinstance(preset.get("loopEndSeconds"), (int,float))
                             or preset["loopStartSeconds"] < 0 or preset["loopEndSeconds"] <= preset["loopStartSeconds"]):
                raise ValueError("Loop start and end times must be valid, increasing seconds values.")
            start = round(preset["loopStartSeconds"]*natural) if explicit else preset.get("loopSkip",3)
            cycles = max(start+1, round(preset["loopEndSeconds"]*natural)) if explicit else preset.get("cycles",12)
            if _low_register_layer_gain(preset) > 0 and _low_register_layer_weight(natural) > 0:
                start -= start % 2
                cycles += cycles % 2
                cycles = max(start + 2, cycles)
            tail = preset.get("tailCycles") or max(4, math.ceil(target * (env.get("release") or .3)))
            return cs*(cycles+tail)
        return round(preset["length"]*sr/22050) if preset.get("length") else round(sr*(o.get("duration") or .25))

    def render(self):
        p, o, sr, loop = self.p, self.o, self.SR, self.isLoop
        if p.get("renderMode") == "drum":
            reference = p.get("frequency")
            if not isinstance(reference, (int,float)) or reference <= 0:
                tones = p.get("tones") or []
                reference = tones[0].get("endFrequency") if tones else None
            freq = o.get("frequency", reference)
            if not isinstance(freq, (int,float)) or freq <= 0: raise ValueError("One-shot melodic presets require a positive reference frequency.")
            scale = 1 if p.get("pitchInvariant") else freq/reference
            preset = dict(p); preset["duration"] = o.get("duration", p.get("duration"))
            preset["tones"] = [{**t, "startFrequency":t["startFrequency"]*scale, "endFrequency":t["endFrequency"]*scale,
                                **({"peakFrequency":t["peakFrequency"]*scale} if isinstance(t.get("peakFrequency"), (int,float)) else {})}
                               for t in p.get("tones", [])]
            if isinstance(preset.get("noise"), dict) and isinstance(preset["noise"].get("bandpass"), dict):
                preset["noise"] = {**preset["noise"], "bandpass": {
                    **preset["noise"]["bandpass"],
                    "center": preset["noise"]["bandpass"]["center"] * scale,
                }}
            for key in ("highpass", "lowpass"):
                if isinstance(preset.get(key), (int, float)):
                    preset[key] *= scale
            rendered = DrumRenderer(preset, sr).render()
            loop = p.get("loop") is True
            pcm = rendered["pcm"]
            loop_start = 0
            loop_end = rendered["length"]
            if loop:
                loop_start = max(0, min(rendered["length"] - 1, round(p.get("loopStartSeconds", 0) * sr)))
                loop_end = max(loop_start + 1, min(
                    rendered["length"],
                    round(p.get("loopEndSeconds", p.get("duration", .5)) * sr),
                ))
                cross = min(round(p.get("loopCrossfadeSeconds", 0) * sr), (loop_end - loop_start) // 4)
                if cross > 1:
                    loop_pcm = [0.0] * (loop_end - loop_start - cross)
                    for i in range(cross):
                        mix = i / (cross - 1)
                        tail = pcm[loop_end - cross + i]
                        head = pcm[loop_start + i]
                        loop_pcm[i] = tail * (1 - mix) + head * mix
                    for i in range(loop_start + cross, loop_end - cross):
                        loop_pcm[i - loop_start] = pcm[i]
                    pcm = (
                        pcm[:loop_start]
                        + loop_pcm
                        + pcm[loop_end:rendered["length"]]
                    )
                    loop_end = loop_start + len(loop_pcm)
            return {
                **rendered,
                "pcm": pcm,
                "length": len(pcm),
                "loop": loop,
                "loopStart": loop_start if loop else rendered["loopStart"],
                "loopEnd": loop_end if loop else rendered["loopEnd"],
                "naturalFreq": freq,
            }
        env = p.get("envelope", {"attack":.005,"decay":.5,"sustain":0,"release":.3})
        if loop:
            target = o.get("frequency") or p.get("frequency") or 441
            cs = p.get("cycleSamples") or max(2, round(sr/target)); natural = sr/cs
            explicit = "loopStartSeconds" in p or "loopEndSeconds" in p
            if explicit and (p.get("loopStartSeconds") is None or p.get("loopEndSeconds") is None
                             or p["loopStartSeconds"] < 0 or p["loopEndSeconds"] <= p["loopStartSeconds"]):
                raise ValueError("Loop start and end times must be valid, increasing seconds values.")
            start_cycles = round(p["loopStartSeconds"]*natural) if explicit else p.get("loopSkip",3)
            cycles = max(start_cycles+1, round(p["loopEndSeconds"]*natural)) if explicit else p.get("cycles",12)
            if _low_register_layer_gain(p) > 0 and _low_register_layer_weight(natural) > 0:
                start_cycles -= start_cycles % 2
                cycles += cycles % 2
                cycles = max(start_cycles + 2, cycles)
            tail_cycles = p.get("tailCycles") or max(4, math.ceil(target*(env.get("release") or .3)))
            loop_start, loop_end, length, base = start_cycles*cs, cs*cycles, cs*(cycles+tail_cycles), natural
        else:
            length = round(p["length"]*sr/22050) if p.get("length") else round(sr*(o.get("duration") or .25))
            base = o.get("frequency") or p.get("frequency") or 441; natural = base; cs=50; loop_start=loop_end=0
        if length <= 0 or length > 20_000_000: raise ValueError("Rendered sample length is invalid or too large.")
        vib = None if loop else p.get("vibrato"); detunes = [0] if loop else p.get("detune", [0])
        noise_amt = p.get("noise",0); fm = p.get("frequencyModulation") if p.get("frequencyModulation") and (not loop or isinstance(p["frequencyModulation"].get("ratio"),int)) else None
        base_harm = p.get("harmonics",[1])
        low_layer_weight = _low_register_layer_weight(natural)
        envelope_decay = _low_register_decay(
            p, env.get("decay", .5), low_layer_weight
        )
        low_layer_gain = _low_register_layer_gain(p) * low_layer_weight
        low_layer_active = low_layer_gain > 0
        harm = _low_register_harmonics(p, base_harm, low_layer_weight) if low_layer_weight > 0 else base_harm
        inharm = 0 if loop else p.get("inharmonicity",0)
        voices = [{"phases":[float(v)%1 for v in p.get("phases",[])[:len(harm)]]+[0]*max(0,len(harm)-len(p.get("phases",[]))),
                   "lowLayerPhases":[0.0]*len(harm) if low_layer_active else [],"mod":0,"ratio":2**(c/1200)} for c in detunes]
        if not voices: raise ValueError("Detune must define at least one voice.")
        out=[0.0]*length
        noise_loop_length=max(2,loop_end-loop_start) if loop and p.get("loopNoise") is True else cs
        noise_buf=self._buildLoopNoise(noise_loop_length) if loop and noise_amt and not p.get("noiseOnly") else None
        low_amt=p.get("lowNoise",0) if loop and p.get("noiseOnly") else 0
        low_buf=self._buildLoopNoise(cs,"brown") if low_amt>0 else None
        fade=cs if loop and p.get("loopFadeIn") is not False else 0
        loop_attack=min(loop_start,max(1,round(sr*p.get("loopAttack",0)))) if loop and p.get("loopFadeIn") is not False and p.get("loopAttack") else 0
        pluck_pos=max(.01,min(.49,p["pluckPosition"])) if isinstance(p.get("pluckPosition"),(int,float)) else None
        for i in range(length):
            t=i/sr; scoop=p.get("pitchScoop") if not loop else None
            sc=(scoop.get("depth",.05)*math.exp(-t/(scoop.get("time",.03))) if scoop and t<(scoop.get("time",.03))*4 else 0)
            vd=(vib["depth"]*min(1,t/max(.001,p.get("vibratoOnset",.12)))*math.sin(math.tau*vib["rate"]*t)) if vib else 0
            sample=0
            for voice in voices:
                f0=base*voice["ratio"]*(1+vd)*(1+sc)
                if fm:
                    voice["mod"]=(voice["mod"]+f0*fm["ratio"]/sr)%1
                    voice["phases"][0]=(voice["phases"][0]+f0/sr)%1
                    sample+=math.sin(math.tau*voice["phases"][0]+math.sin(math.tau*voice["mod"])*fm["index"])
                else:
                    for k,a in enumerate(harm):
                        if not a: continue
                        order=k+1; stretch=order*math.sqrt(1+inharm*order*order) if inharm>0 else order
                        pf=f0*stretch; voice["phases"][k]=(voice["phases"][k]+pf/sr)%1
                        if p.get("antiAlias") and pf>=sr*.49: continue
                        amp=a
                        if pluck_pos is not None:
                            amp*=abs(math.sin(math.pi*order*pluck_pos))/max(.01,abs(math.sin(math.pi*pluck_pos)))
                        decay=p.get("partialDecay")
                        if decay: amp*=math.exp(-t/(decay[k] or 1))
                        sample+=amp*math.sin(math.tau*voice["phases"][k])
                        if low_layer_active:
                            layer_frequency=f0*.5*(k+1)
                            voice["lowLayerPhases"][k]=(voice["lowLayerPhases"][k]+layer_frequency/sr)%1
                            if not p.get("antiAlias") or layer_frequency<sr*.49:
                                sample+=low_layer_gain*a*math.sin(math.tau*voice["lowLayerPhases"][k])
            sample/=len(voices)
            if noise_amt:
                n=noise_buf[i%noise_loop_length] if noise_buf else random.random()*2-1
                sample=sample*(1-noise_amt)+n*noise_amt
            if low_buf:
                low=low_buf[i%cs]; sample=sample*(1-low_amt)+low*low_amt
            trem=p.get("tremolo") if loop else None
            if trem:
                rate=max(.1,min(25,trem.get("rate") or 12)); depth=max(0,min(1,trem.get("depth") or .75))
                sample*=1-depth+depth*(.5+.5*math.sin(math.tau*rate*t))
            out[i]=sample*self._envelope(t,length,env,loop,i,fade,loop_attack,envelope_decay)
        attack=p.get("loopAttackNoise") if loop else p.get("attackNoise")
        if attack:
            duration=attack.get("duration",.015); n=min(length,round(sr*duration),loop_start if loop else length)
            burst=GUSPatchGenerator.pinkNoise(n)
            for i in range(n): out[i]+=burst[i]*attack.get("amplitude",.1)*math.exp(-i/(sr*duration*.3))
        pluck=p.get("pluckTransient") if not loop else None
        if pluck:
            n=min(length,max(1,round(sr*pluck.get("duration",.012))))
            burst=GUSPatchGenerator.bandpassNoise(n,pluck.get("frequency",2500),pluck.get("qualityFactor",1),sr,pluck.get("type","pink"))
            for i in range(n): out[i]+=burst[i]*pluck.get("amplitude",.03)*math.exp(-(i/sr)/(pluck.get("decay",n/sr*.45)))
        boost=p.get("attackBoost")
        if not loop and boost:
            duration=max(.001,min(.5,boost.get("duration",.05) if isinstance(boost.get("duration"),(int,float)) else .05))
            gain=max(1,boost.get("gain",1) if isinstance(boost.get("gain"),(int,float)) else 1)
            samples=min(length,round(sr*duration))
            for i in range(samples):
                t=i/sr
                envelope=math.exp(-t/max(duration/3,.001))
                out[i]*=1+(gain-1)*envelope
        if loop and length>loop_end:
            tail=length-loop_end
            for i in range(tail): out[loop_end+i]*=.5*(1+math.cos(math.pi*(i+1)/tail))
        if p.get("brightness"):
            b=p["brightness"]
            if loop and b.get("loopCutoff"): GUSPatchGenerator.lowpass(out,b["loopCutoff"],sr)
            elif not loop: GUSPatchGenerator.brightnessSweep(out,b.get("start",8000),b.get("end",1200),sr)
        if p.get("guitarAmplifier"): GUSPatchGenerator.guitarAmplifier(out,p["guitarAmplifier"],sr)
        if p.get("formants"): GUSPatchGenerator.applyFormants(out,p["formants"],sr)
        if p.get("drive"): GUSPatchGenerator.softClip(out,p["drive"])
        if p.get("graphicEqualizer") is not None: GUSPatchGenerator.applyGraphicEqualizer(out,p["graphicEqualizer"],sr)
        if not loop:
            for i in range(min(round(sr*.002),length)): out[i]*=i/min(round(sr*.002),length)
        if p.get("highpass"): GUSPatchGenerator.highpass(out,p["highpass"],sr)
        GUSPatchGenerator.normalize(out,.9)
        return {"pcm":out,"length":length,"loopStart":loop_start,"loopEnd":loop_end,"loop":loop,"SR":sr,"naturalFreq":natural}

    def _envelope(self,t,length,env,isLoop,i,fade,loopAttack,decayOverride=None):
        if isLoop:
            if loopAttack: return .5*(1-math.cos(math.pi*i/loopAttack)) if i<loopAttack else 1
            return i/fade if i<fade else 1
        a,d,s,r=env.get("attack",.005),decayOverride if decayOverride is not None else env.get("decay",.5),env.get("sustain",0),env.get("release",.3)
        if t<a: e=1-math.exp(-t/max(a/3,.001))
        elif t<a+d: e=s+(1-s)*math.exp(-(t-a)/max(d/3,.001))
        else: e=s
        if r>0:
            release=length/self.SR-r
            if t>release:e*=math.exp(-3*((t-release)/r))
        return e

    def _buildLoopNoise(self,cs,kind="pink"):
        buf=GUSPatchGenerator.brownNoise(cs) if kind=="brown" else GUSPatchGenerator.pinkNoise(cs)
        peak=max((abs(x) for x in buf),default=0)
        return [v/peak for v in buf] if peak else buf


class DrumRenderer:
    def __init__(self,preset,sampleRate=22050):
        if not isinstance(preset,dict): raise TypeError("Drum preset must be a dictionary.")
        self.p,self.SR=preset,int(sampleRate)
        if self.SR<=0:raise ValueError("Sample rate must be positive.")
        self.length=round(self.SR*(preset.get("duration") or .5))
        if self.length<=0 or self.length>20_000_000:raise ValueError("Rendered sample length is invalid or too large.")

    def render(self):
        p, sr, length=self.p,self.SR,self.length; out=[0.0]*length
        envelope=p.get("envelope")
        if envelope is not None and not isinstance(envelope,dict):
            raise TypeError("Drum envelope must be a dictionary.")
        attack=envelope.get("attack",0) if envelope is not None else 0
        if isinstance(attack,bool) or not isinstance(attack,(int,float)) or not math.isfinite(attack) or attack<0:
            raise ValueError("Drum envelope attack must be a finite non-negative number.")
        attack=float(attack)
        onset_delay=p.get("onsetDelay",0)
        if isinstance(onset_delay,bool) or not isinstance(onset_delay,(int,float)) or not math.isfinite(onset_delay) or onset_delay<0:
            raise ValueError("Drum onset delay must be a finite non-negative number.")
        delay_sample_position=sr*onset_delay
        if not math.isfinite(delay_sample_position) or delay_sample_position>20_000_000:
            raise ValueError("Rendered sample length is invalid or too large.")
        onset_delay_samples=math.floor(delay_sample_position+0.5)
        rendered_length=length+onset_delay_samples
        if rendered_length>20_000_000:
            raise ValueError("Rendered sample length is invalid or too large.")
        tones=[{**x,"phase":0.0,"modPhase":0.0} for x in p.get("tones",[])]
        membrane=self._setupMembrane(p["membrane"],sr) if p.get("membrane") else None
        metallic=self._setupMetallic(p["metallic"]) if p.get("metallic") else None
        impacts=p.get("impacts", [p["impact"]] if p.get("impact") else [])
        ib=[(c,self._buildNoise(c,length,sr)) for c in impacts]
        nb=self._buildNoise(p["noise"],length,sr) if p.get("noise") else None
        layers=[(c,self._buildNoise(c,length,sr)) for c in p.get("noiseLayers",[])]
        burst=self._buildNoiseBursts(p["noiseBursts"],length,sr) if p.get("noiseBursts") else None
        for i in range(length):
            t=i/sr; sample=self._tones(t,tones)
            if burst:sample+=burst[i]
            if membrane:sample+=self._membrane(t,membrane)
            if metallic:sample+=self._metallic(t,metallic)
            for c,b in ib:sample+=self._impact(t,b,c)
            if nb:sample+=self._noise(t,nb,p["noise"])
            for c,b in layers:sample+=self._noise(t,b,c)
            click=p.get("click")
            if click and t<click.get("duration",0):sample+=(random.random()*2-1)*click["amplitude"]*(1-t/click["duration"])
            for bt in p.get("bursts",[]):
                if bt<=t<bt+.012:
                    sample=sample*.2+(random.random()*2-1)*(1-(t-bt)/.012)*.95
            if attack>0 and t<attack: sample*=1-math.exp(-t/max(attack/3,.001))
            out[i]=sample
        if p.get("highpass"):GUSPatchGenerator.highpass(out,p["highpass"],sr)
        if p.get("lowpass"):GUSPatchGenerator.lowpass(out,p["lowpass"],sr)
        if p.get("graphicEqualizer") is not None:GUSPatchGenerator.applyGraphicEqualizer(out,p["graphicEqualizer"],sr)
        GUSPatchGenerator.fadeIn(out,min(64,math.floor(length*.01)))
        fade=round(sr*p["fadeOut"]) if isinstance(p.get("fadeOut"),(int,float)) and p["fadeOut"]>0 else min(96,math.floor(length*.05))
        GUSPatchGenerator.fadeOut(out,min(length,fade));GUSPatchGenerator.normalize(out,.9)
        if onset_delay_samples:
            out=[0.0]*onset_delay_samples+out
        return {"pcm":out,"length":rendered_length,"loop":False,"loopStart":0,"loopEnd":0,"SR":sr}

    def _tones(self,t,tones):
        total=0
        for x in tones:
            delay=x.get("delay",0)
            if isinstance(delay,bool) or not isinstance(delay,(int,float)) or not math.isfinite(delay): delay=0
            elapsed=t-max(0,delay)
            if elapsed<0: continue
            if "peakFrequency" in x:
                rise=max(.001,x.get("riseTime") or .1); fall=max(.001,x.get("fallTime") or .03)
                if elapsed<rise:
                    u=elapsed/rise; eased=u*u*(3-2*u); f=x["startFrequency"]+(x["peakFrequency"]-x["startFrequency"])*eased
                else:
                    u=min(1,(elapsed-rise)/fall);f=x["peakFrequency"]+(x["endFrequency"]-x["peakFrequency"])*u*u
            else:f=x["endFrequency"]+(x["startFrequency"]-x["endFrequency"])*math.exp(-elapsed/(x.get("pitchDecay") or .02))
            x["phase"]=(x["phase"]+f/self.SR)%1
            if x.get("frequencyModulation"):
                fm=x["frequencyModulation"];x["modPhase"]=(x["modPhase"]+f*fm["ratio"]/self.SR)%1
                val=math.sin(math.tau*x["phase"]+math.sin(math.tau*x["modPhase"])*fm["index"])
            else:val=math.sin(math.tau*x["phase"])
            total+=val*(x.get("amplitude") or 1)*math.exp(-elapsed/(x.get("decay") or .3))
        return total

    def _setupMembrane(self,cfg,SR):
        base=cfg.get("frequency") or 200; ratios=[1,1.593,2.136,2.295,2.653,2.917,3.156]
        amps=[1,.55,.3,.2,.13,.08,.05];decays=[1,.75,.55,.45,.35,.28,.22]
        modes=cfg.get("modes") or [{"ratio":r,"amplitude":amps[i],"decay":decays[i]} for i,r in enumerate(ratios)]
        return [{"startFrequency":base*m["ratio"]*(m.get("startRatio") or 1.2),"endFrequency":base*m["ratio"],
                 "pitchDecay":cfg.get("pitchDecay") or .05,"amplitude":m["amplitude"],
                 "decay":(cfg.get("decay") or .4)*m["decay"],"phase":0} for m in modes]

    def _membrane(self,t,modes):
        result=0
        for m in modes:
            f=m["endFrequency"]+(m["startFrequency"]-m["endFrequency"])*math.exp(-t/(m.get("pitchDecay") or .05))
            m["phase"]=(m["phase"]+f/self.SR)%1;result+=math.sin(math.tau*m["phase"])*m["amplitude"]*math.exp(-t/m["decay"])
        return result

    def _setupMetallic(self,cfg):
        base=cfg.get("baseFreq") or 400;ratios=cfg.get("partials",[1,1.34,1.71,2.04,2.42,2.83,3.17,3.62,4.15,4.68])
        decay=cfg.get("decay") or .3;amp=cfg.get("amplitude") or .5
        modes=cfg.get("modes") or [{"ratio":r,"amplitude":amp/(1+i*.35),"decay":decay/(1+i*.25)} for i,r in enumerate(ratios)]
        return [{"frequency":base*m["ratio"],"phase":random.random() if cfg.get("randomPhase") else 0,
                 "amplitude":m["amplitude"],"decay":m["decay"]} for m in modes]

    def _metallic(self,t,partials):
        result=0
        for p in partials:
            p["phase"]=(p["phase"]+p["frequency"]/self.SR)%1
            result+=math.sin(math.tau*p["phase"])*p["amplitude"]*math.exp(-t/p["decay"])
        return result

    def _buildNoise(self,cfg,length,SR):
        kind=cfg.get("type","white")
        return GUSPatchGenerator.bandpassNoise(length,cfg["bandpass"]["center"],cfg["bandpass"].get("qualityFactor",1),SR,kind) if cfg.get("bandpass") else (
            GUSPatchGenerator.pinkNoise(length) if kind=="pink" else GUSPatchGenerator.brownNoise(length) if kind=="brown" else [random.random()*2-1 for _ in range(length)])

    def _noise(self,t,buf,cfg):
        if not cfg or not cfg.get("amplitude"):return 0
        i=min(len(buf)-1,math.floor(t*self.SR));attack=min(1,t/cfg["attack"]) if cfg.get("attack",0)>0 else 1
        attack=attack*attack*(3-2*attack)
        return buf[i]*cfg["amplitude"]*attack*math.exp(-t/(cfg.get("decay") or .1))

    def _buildNoiseBursts(self,cfg,length,SR):
        out=[0.0]*length;bands=cfg.get("bands",[{"center":900,"qualityFactor":.7,"amplitude":.31},{"center":1800,"qualityFactor":.75,"amplitude":.69},{"center":3400,"qualityFactor":.8,"amplitude":.60},{"center":6500,"qualityFactor":.7,"amplitude":.24}])
        banks=[]
        for band in bands:
            noise=GUSPatchGenerator.bandpassNoise(max(256,round(SR*.08)),band["center"],band["qualityFactor"],SR)
            rms=math.sqrt(sum(v*v for v in noise)/len(noise))
            if rms:noise=[v/rms for v in noise]
            banks.append((noise,band["amplitude"]))
        def clap(start,intensity):
            fd=.004+random.random()*.009;rd=.018+random.random()*.045
            size=round(SR*(.008+random.random()*.045));attack=max(1,round(SR*(.0004+random.random()*.0012)))
            sources=[(n,a,random.randrange(len(n))) for n,a in banks]
            for j in range(size):
                if start+j>=length:break
                t=j/SR;env=min(1,j/attack)*(.72*math.exp(-t/fd)+.28*math.exp(-t/rd))
                out[start+j]+=sum(n[(offset+j)%len(n)]*a for n,a,offset in sources)*env*intensity
        density=max(1,cfg.get("density") or 155);time=random.random()*.012
        while time<length/SR:
            start=round(time*SR);intensity=.35+random.random()*.9;clap(start,intensity)
            if random.random()<.24:clap(start+round(SR*(.006+random.random()*.018)),intensity*(.18+random.random()*.3))
            time+=-math.log(max(1e-6,random.random()))/density
        GUSPatchGenerator.normalize(out,cfg.get("peak") or .95);return out

    def _impact(self,t,buf,cfg):
        elapsed=t-(cfg.get("delay") or 0)
        if elapsed<0 or elapsed>=(cfg.get("duration") or .06):return 0
        i=min(len(buf)-1,math.floor(elapsed*self.SR))
        return buf[i]*(cfg.get("amplitude") or 1)*math.exp(-elapsed/(cfg.get("decay") or .015))


class InstrumentLibrary:
    def __init__(self,melodicPresets=None,drumPresets=None):
        if melodicPresets is None or drumPresets is None:
            loaded=ProjectPatchGenerator.loadProjectPresets()
            melodicPresets=loaded["melodic"] if melodicPresets is None else melodicPresets
            drumPresets=loaded["drum"] if drumPresets is None else drumPresets
        self.melodic=self._buildMelodic(melodicPresets);self.drums=self._buildDrums(drumPresets)

    @staticmethod
    def resolvePresetBank(presetSet,bankNumber=0):
        if not isinstance(presetSet,dict) or not isinstance(presetSet.get("banks"),list) or isinstance(presetSet.get("instruments"),list):
            return presetSet
        seen=set()
        for bank in presetSet["banks"]:
            if (not isinstance(bank,dict) or not isinstance(bank.get("bank"),int) or bank["bank"]<0
                or bank["bank"] in seen or not isinstance(bank.get("name"),str) or not bank["name"].strip()
                or not isinstance(bank.get("description"),str) or not bank["description"].strip()
                or not isinstance(bank.get("instruments"),list)):
                raise ValueError("Preset bank data is unavailable or invalid.")
            seen.add(bank["bank"])
        for bank in presetSet["banks"]:
            if bank["bank"]==bankNumber:return {**presetSet,"instruments":bank["instruments"]}
        raise ValueError(f"Preset bank {bankNumber} is unavailable.")

    def findMelodic(self,midi):
        return self.melodic[midi] if isinstance(midi,int) and 0<=midi<len(self.melodic) else None

    def findDrum(self,note):
        return next((d for d in self.drums if d["note"]==note),None)

    @staticmethod
    def drumToFreq(note):return round(440*2**((note-69)/12))

    def _buildMelodic(self,data):
        data=self.resolvePresetBank(data)
        if not isinstance(data,dict) or not isinstance(data.get("gain"),(int,float)) or data["gain"]<0 or not math.isfinite(data["gain"]) or not isinstance(data.get("instruments"),list):
            raise ValueError("Melodic preset data is unavailable or invalid.")
        programs=[None]*128
        for item in data["instruments"]:
            if (not isinstance(item,dict) or isinstance(item.get("program"),bool) or not isinstance(item.get("program"),int)
                or not 0<=item["program"]<128 or not isinstance(item.get("family"),str)
                or not isinstance(item.get("name"),str) or not isinstance(item.get("shortName"),str)
                or len(item["shortName"])>16 or not isinstance(item.get("description"),str)
                or not item["description"].strip() or not isinstance(item.get("preset"),dict)):
                raise ValueError("Melodic preset data is unavailable or invalid.")
            i=item["program"]
            if programs[i] is not None:raise ValueError(f"Duplicate melodic preset program: {i}.")
            programs[i]={**item,"description":item["description"][:60],"preset":{"graphicEqualizer":[0]*10,**item["preset"]}}
        if any(x is None for x in programs):raise ValueError("Melodic preset data must define every program from 0 to 127.")
        self.melodicMasterGain=data["gain"];return programs

    def _buildDrums(self,data):
        data=self.resolvePresetBank(data)
        if not isinstance(data,dict) or not isinstance(data.get("gain"),(int,float)) or data["gain"]<0 or not math.isfinite(data["gain"]) or not isinstance(data.get("instruments"),list):
            raise ValueError("Drum preset data is unavailable or invalid.")
        result=[];seen=set()
        for item in data["instruments"]:
            if (not isinstance(item,dict) or isinstance(item.get("note"),bool) or not isinstance(item.get("note"),int)
                or not 0<=item["note"]<=127 or not isinstance(item.get("name"),str)
                or not isinstance(item.get("shortName"),str) or len(item["shortName"])>16
                or not isinstance(item.get("description"),str) or not item["description"].strip()
                or not isinstance(item.get("preset"),dict)):
                raise ValueError("Drum preset data is unavailable or invalid.")
            note=item["note"]
            if note in seen:raise ValueError(f"Duplicate drum preset note: {note}.")
            seen.add(note);result.append({**item,"description":item["description"][:60],"preset":{"graphicEqualizer":[0]*10,**item["preset"]}})
        self.drumMasterGain=data["gain"];return result

