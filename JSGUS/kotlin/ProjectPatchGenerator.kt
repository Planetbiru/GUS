package jsgus

import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.Paths
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

data class GeneratorOptions(
    val sampleRate: Int = 22050,
    val duration: Double = 0.25,
    val presetSetId: String = "gm",
    val bank: Int = 0,
    val presetRoot: Path = defaultPresetRoot(),
    val usePresetDuration: Boolean = true,
    val drumBank: Int = bank
) {
    init {
        require(sampleRate > 0) { "Sample rate must be positive." }
        require(duration.isFinite() && duration > 0.0) { "Duration must be positive and finite." }
        require(presetSetId.isNotBlank()) { "Preset set ID must not be empty." }
        require(bank >= 0) { "Preset bank must be non-negative." }
        require(drumBank >= 0) { "Drum preset bank must be non-negative." }
    }
}

data class GenerateOptions(
    val isDrum: Boolean = false,
    val program: Int = 0,
    val pitchFrom: Int = 0,
    val pitchTo: Int = 127,
    val rootFrequency: Double? = null,
    val waveform: JsonValue? = null,
    val duration: Double? = null
)

data class PitchRange(val from: Int, val to: Int)

data class GenerationResult(
    val patch: GeneratedPatch,
    val name: String,
    val program: Int,
    val isDrum: Boolean,
    val waveform: String?,
    val pitchRange: PitchRange
) {
    fun encodePat(): ByteArray = GusPatchEncoder.encode(patch)
}

class ProjectPatchGenerator(
    private val options: GeneratorOptions = GeneratorOptions()
) {
    private val presetSet = ProjectPresetLoader(options.presetRoot)
        .load(options.presetSetId, options.bank, options.drumBank)
    private val melodic = InstrumentLibrary(presetSet).melodic
    private val drums = InstrumentLibrary(presetSet).drums

    fun getPrograms(isDrum: Boolean = false): List<Pair<Int, String>> =
        (if (isDrum) drums else melodic).map { instrument ->
            val idKey = if (isDrum) "note" else "program"
            instrument.integer(idKey) to instrument.string("name")
        }

    internal fun findInstrument(isDrum: Boolean, program: Int): JsonValue.ObjectValue? {
        val idKey = if (isDrum) "note" else "program"
        return (if (isDrum) drums else melodic)
            .firstOrNull { it.integer(idKey) == program }
    }

    fun generate(generateOptions: GenerateOptions): GenerationResult {
        require(generateOptions.program in 0..127) {
            "Unknown ${if (generateOptions.isDrum) "drum instrument" else "melodic instrument"}: ${generateOptions.program}."
        }
        generateOptions.rootFrequency?.let {
            require(it.isFinite() && it > 0.0) { "Root frequency must be positive and finite." }
        }
        generateOptions.duration?.let {
            require(it.isFinite() && it > 0.0) { "Duration must be positive and finite." }
        }
        val range = normalizePitchRange(generateOptions.pitchFrom, generateOptions.pitchTo)
        val idKey = if (generateOptions.isDrum) "note" else "program"
        val instrument = (if (generateOptions.isDrum) drums else melodic)
            .firstOrNull { it.integer(idKey) == generateOptions.program }
            ?: throw IllegalArgumentException(
                "Unknown ${if (generateOptions.isDrum) "drum instrument" else "melodic instrument"}: ${generateOptions.program}."
            )
        val preset = JsonValue.ObjectValue(LinkedHashMap(instrument.objectOrNull("preset")!!.values))
        generateOptions.duration?.let {
            preset.values["duration"] = JsonValue.NumberValue(it)
        }
        var patchName = instrument.string("name")
        var renderRate = options.sampleRate
        var rootFrequency: Double
        var appliedWaveform: String? = null

        if (generateOptions.isDrum) {
            val presetRate = preset.number("sampleRate")
            if (presetRate != 0.0) {
                require(presetRate > 0.0 && presetRate % 1.0 == 0.0 && presetRate <= Int.MAX_VALUE) {
                    "Invalid sample rate for drum instrument: $patchName."
                }
                renderRate = max(renderRate, presetRate.toInt())
            }
            rootFrequency = generateOptions.rootFrequency
                ?: floor(midiPitchToFrequency(generateOptions.program.toDouble()) + 0.5)
        } else {
            val selectedWaveform = when (val requested = generateOptions.waveform) {
                is JsonValue.StringValue -> if (requested.value == "preset") null else requested
                null -> null
                else -> requested
            } ?: preset.values["defaultWaveform"]?.takeUnless { it == JsonValue.NullValue }

            if (selectedWaveform != null) {
                val harmonics = when (selectedWaveform) {
                    is JsonValue.ArrayValue -> selectedWaveform.values.map { value ->
                        val number = value.asNumber()
                        require(number.isFinite()) { "Custom waveform harmonics must be finite numbers." }
                        number
                    }
                    is JsonValue.StringValue -> {
                        val count = preset.arrayOrNull("harmonics")?.values?.size ?: 1
                        waveformHarmonics(selectedWaveform.value, count)
                    }
                    else -> throw IllegalArgumentException("Waveform must be a supported name or harmonic array.")
                }
                require(harmonics.isNotEmpty()) { "Custom waveform must contain at least one harmonic." }
                preset.values["harmonics"] = JsonValue.ArrayValue(harmonics.map(JsonValue::NumberValue))
                preset.values.remove("renderMode")
                appliedWaveform = if (selectedWaveform is JsonValue.ArrayValue) {
                    "custom"
                } else {
                    (selectedWaveform as JsonValue.StringValue).value
                }
                patchName += " ($appliedWaveform)"
            }

            val fullRange = range.from == 0 && range.to == 127
            rootFrequency = generateOptions.rootFrequency ?: if (fullRange) {
                preset.number("frequency", 441.0)
            } else {
                midiPitchToFrequency(floor((range.from + range.to) / 2.0 + 0.5))
            }
            require(rootFrequency.isFinite() && rootFrequency > 0.0) { "Root frequency must be positive and finite." }
            if (preset.boolean("loop") && rootFrequency > renderRate / 5.0) {
                renderRate = ceil(rootFrequency * 5).toInt()
            }
            renderRate = getSampleRateForFundamental(renderRate, rootFrequency)
        }

        val rendered = if (generateOptions.isDrum) {
            DrumRenderer(preset, renderRate).render()
        } else {
            val presetDuration = preset.number("duration", 0.5)
            val renderDuration = generateOptions.duration ?: if (preset.stringOrNull("renderMode") == "drum" && options.usePresetDuration) {
                presetDuration
            } else {
                options.duration
            }
            val overrides = JsonValue.ObjectValue(linkedMapOf(
                "sampleRate" to JsonValue.NumberValue(renderRate.toDouble()),
                "frequency" to JsonValue.NumberValue(rootFrequency),
                "duration" to JsonValue.NumberValue(renderDuration)
            ))
            MelodicRenderer(preset, overrides).render()
        }

        val presetGain = preset.number("gain", 1.0)
        require(presetGain.isFinite() && presetGain >= 0.0) { "Instrument gain must be finite and non-negative." }
        val masterGain = (if (generateOptions.isDrum) presetSet.drum else presetSet.melodic).number("gain")
        val gain = if (preset.boolean("mute")) 0.0 else masterGain * presetGain
        val fullRange = !generateOptions.isDrum && range.from == 0 && range.to == 127
        val naturalFrequency = rendered.naturalFrequency.takeIf { it > 0.0 } ?: rootFrequency
        val tuningOffset = preset.number("tuningOffsetCents")
        require(tuningOffset.isFinite() && kotlin.math.abs(tuningOffset) <= 100.0) {
            "Tuning offset must be a finite value between -100 and 100 cents."
        }
        val sampleRoot = naturalFrequency * 1000 / 2.0.pow(tuningOffset / 1200.0)
        val sample = PatchSample(
            name = slugify(patchName).take(7).ifEmpty { "PATCH" },
            pcm = DoubleArray(rendered.pcm.size) { rendered.pcm[it] * gain },
            loop = rendered.loop,
            sustainLoop = (preset.values["sustainLoop"] as? JsonValue.BooleanValue)?.value ?: true,
            loopStart = if (rendered.loop) rendered.loopStart else 0,
            loopEnd = if (rendered.loop) rendered.loopEnd else 0,
            sampleRate = renderRate.toDouble(),
            rootFrequency = sampleRoot,
            lowFrequency = if (generateOptions.isDrum || fullRange) {
                8176.0
            } else {
                floor(midiPitchToFrequency(range.from.toDouble()) * 1000)
            },
            highFrequency = if (generateOptions.isDrum || fullRange) {
                12543854.0
            } else {
                ceil(midiPitchToFrequency(range.to.toDouble()) * 1000)
            },
            scaleFrequency = if (generateOptions.isDrum) {
                generateOptions.program
            } else if (fullRange) {
                frequencyToMidiPitch(sampleRoot).toInt()
            } else {
                floor((range.from + range.to) / 2.0 + 0.5).toInt()
            },
            sampleRateHzInHeader = true,
            envelopeRates = preset.objectOrNull("patchEnvelope")
                ?.arrayOrNull("rates")?.values?.map { byteField(it) }
                ?: DEFAULT_ENVELOPE_RATES,
            envelopeOffsets = preset.objectOrNull("patchEnvelope")
                ?.arrayOrNull("offsets")?.values?.map { byteField(it) }
                ?: DEFAULT_ENVELOPE_OFFSETS,
            tremolo = modulationFields(preset.objectOrNull("tremolo"), isVibrato = false),
            vibrato = if (rendered.loop) {
                modulationFields(preset.objectOrNull("vibrato"), isVibrato = true)
            } else {
                listOf(0, 0, 0)
            }
        )
        val description = PresetDescriptionTrimmer.truncate(instrument.string("description"))
        val patch = GeneratedPatch(instrument.string("shortName"), description, listOf(sample))
        return GenerationResult(patch, patchName, generateOptions.program, generateOptions.isDrum, appliedWaveform, range)
    }

    fun generatePat(generateOptions: GenerateOptions): ByteArray =
        generate(generateOptions).encodePat()

    companion object {
        fun getPitchRanges(
            isDrum: Boolean,
            program: Int,
            preset: JsonValue.ObjectValue? = null
        ): List<PitchRange> {
            require(program in 0..127) { "Program must be a MIDI value from 0 to 127." }
            if (isDrum) return listOf(PitchRange(1, 127))

            val zonesValue = preset?.values?.get("zones")
                ?.takeUnless { it == JsonValue.NullValue }
            if (zonesValue != null) {
                val zones = zonesValue as? JsonValue.ArrayValue
                    ?: throw IllegalArgumentException("Preset zones must be a non-empty array.")
                require(zones.values.isNotEmpty()) { "Preset zones must be a non-empty array." }
                val widths = mutableListOf<Double>()
                var total = 0.0
                for (value in zones.values) {
                    val width = value.asNumber()
                    if (!width.isFinite() || width <= 0.0) continue
                    val adjusted = min(width, 128.0 - total)
                    widths += adjusted
                    total += adjusted
                    if (total >= 128.0) break
                }
                if (total < 128.0) {
                    if (widths.isEmpty()) widths += 128.0
                    else widths[widths.lastIndex] += 128.0 - total
                }
                var pitchFrom = 0
                return widths.map { width ->
                    val zoneWidth = width.toInt()
                    require(zoneWidth > 0) { "Preset zones must contain positive integer widths." }
                    PitchRange(pitchFrom, pitchFrom + zoneWidth - 1).also {
                        pitchFrom += zoneWidth
                    }
                }
            }

            if (program in 32..39) {
                val endpoints = listOf(5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 66, 72, 95, 127)
                return rangesFromEndpoints(endpoints)
            }
            if (program >= 88) {
                return rangesFromEndpoints(listOf(19, 39, 59, 79, 99, 127))
            }
            if (program in 0..15 || program in 24..31 || program in 40..79) {
                return rangesFromEndpoints(
                    listOf(15, 21, 27, 33, 39, 45, 50, 55, 60, 65, 70, 75, 80, 85, 91, 97, 103, 111, 127)
                )
            }
            return rangesFromEndpoints(listOf(11, 23, 35, 47, 59, 71, 83, 95, 107, 127))
        }

        fun midiPitchToFrequency(pitch: Double): Double {
            require(pitch.isFinite()) { "MIDI pitch must be finite." }
            return 440.0 * 2.0.pow((pitch - 69.0) / 12.0)
        }

        fun normalizePitchRange(from: Int = 0, to: Int = 127): PitchRange {
            require(from in 0..127 && to in 0..127 && from <= to) {
                "Pitch range must be MIDI notes from 0 to 127, with pitchFrom no greater than pitchTo."
            }
            return PitchRange(from, to)
        }

        fun frequencyToMidiPitch(milliHertz: Double): Int {
            require(milliHertz.isFinite() && milliHertz > 0.0) { "Frequency must be positive and finite." }
            return floor(69.0 + 12.0 * kotlin.math.ln(milliHertz / 1000.0 / 440.0) / kotlin.math.ln(2.0) + 0.5)
                .toInt().coerceIn(0, 127)
        }

        fun getSampleRateForFundamental(sampleRate: Int, frequency: Double): Int {
            require(sampleRate > 0 && frequency.isFinite() && frequency > 0.0) {
                "Sample rate and root frequency must be positive and finite."
            }
            val rate = max(sampleRate.toDouble(), floor(frequency / 0.49) + 1)
            require(rate <= 65535.0) {
                "The sample root frequency exceeds the GUS patch sample-rate limit."
            }
            return ceil(rate).toInt()
        }

        private fun rangesFromEndpoints(endpoints: List<Int>): List<PitchRange> {
            var pitchFrom = 0
            return endpoints.map { pitchTo ->
                PitchRange(pitchFrom, pitchTo).also { pitchFrom = pitchTo + 1 }
            }
        }
    }
}

private fun byteField(value: JsonValue): Int {
    val number = value.asNumber()
    require(number.isFinite() && number in 0.0..255.0) {
        "Patch envelope values must be bytes."
    }
    return floor(number + 0.5).toInt()
}

private fun modulationFields(config: JsonValue.ObjectValue?, isVibrato: Boolean): List<Int> {
    if (config == null) return listOf(0, 0, 0)
    val rate = config.number("rate").coerceIn(0.0, 25.0)
    val depth = if (isVibrato) {
        config.number("depth", 0.005).coerceIn(0.0, 0.02)
    } else {
        config.number("depth").coerceIn(0.0, 1.0)
    }
    val sweep = config.number("sweep").coerceIn(0.0, 255.0)
    val scaledDepth = if (isVibrato) depth * 500 else depth * 255
    return listOf(
        floor(sweep + 0.5).toInt(),
        floor(rate * 255 / 25 + 0.5).toInt(),
        floor(scaledDepth + 0.5).toInt()
    )
}

private fun slugify(value: String): String =
    value.map { character ->
        if (character in 'A'..'Z' || character in 'a'..'z' || character in '0'..'9') character else '_'
    }.joinToString("")

private fun defaultPresetRoot(): Path {
    val projectRoot = Paths.get("JSGUS", "presets")
    return if (Files.isDirectory(projectRoot)) projectRoot else Paths.get("presets")
}

private val DEFAULT_ENVELOPE_RATES = listOf(9, 0, 0, 69, 0, 0)
private val DEFAULT_ENVELOPE_OFFSETS = listOf(255, 255, 255, 0, 0, 0)
