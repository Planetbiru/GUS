package jsgus

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.random.Random

data class RenderedSample(
    val pcm: DoubleArray,
    val loop: Boolean,
    val loopStart: Int,
    val loopEnd: Int,
    val sampleRate: Int,
    val naturalFrequency: Double
)

class MelodicRenderer(
    private val preset: JsonValue.ObjectValue,
    private val overrides: JsonValue.ObjectValue = JsonValue.ObjectValue(linkedMapOf())
) {
    fun render(): RenderedSample {
        val sampleRate = rounded(overrides.number("sampleRate", preset.number("sampleRate", 22050.0)))
        require(sampleRate > 0) { "Sample rate must be positive." }
        val loop = preset.boolean("loop") && !overrides.boolean("forceNoLoop")
        val targetFrequency = overrides.number("frequency", preset.number("frequency", 441.0))
        require(targetFrequency > 0.0 && targetFrequency.isFinite()) { "Loop frequency must be positive." }

        val cycleSamples = if (loop) {
            max(2, rounded(preset.number("cycleSamples", sampleRate / targetFrequency)))
        } else 0
        val naturalFrequency = if (loop) sampleRate.toDouble() / cycleSamples else targetFrequency
        val envelope = preset.objectOrNull("envelope")
        val attack = envelope?.number("attack", 0.005) ?: 0.005
        val decay = envelope?.number("decay", 0.5) ?: 0.5
        val sustain = envelope?.number("sustain") ?: 0.0
        val release = envelope?.number("release", 0.3) ?: 0.3

        var loopStart = 0
        var loopEnd = 0
        val length = if (loop) {
            val explicitTiming = preset.has("loopStartSeconds") || preset.has("loopEndSeconds")
            require(!explicitTiming || (preset.has("loopStartSeconds") && preset.has("loopEndSeconds")
                && preset.number("loopStartSeconds") >= 0.0
                && preset.number("loopEndSeconds") > preset.number("loopStartSeconds"))) {
                "Loop start and end times must be increasing seconds values."
            }
            var startCycles = if (explicitTiming) {
                rounded(preset.number("loopStartSeconds") * naturalFrequency)
            } else {
                rounded(preset.number("loopSkip", 3.0))
            }
            var cycles = if (explicitTiming) {
                max(startCycles + 1, rounded(preset.number("loopEndSeconds") * naturalFrequency))
            } else {
                rounded(preset.number("cycles", 12.0))
            }
            if (preset.number("lowRegisterLayer") > 0.0 && lowRegisterWeight(naturalFrequency) > 0.0) {
                startCycles -= startCycles % 2
                cycles += cycles % 2
                cycles = max(startCycles + 2, cycles)
            }
            val tailCycles = rounded(preset.number("tailCycles", max(4.0, targetFrequency * max(release, 0.3))))
            loopStart = startCycles * cycleSamples
            loopEnd = cycles * cycleSamples
            loopEnd + tailCycles * cycleSamples
        } else if (preset.number("length") != 0.0) {
            rounded(preset.number("length") * sampleRate / 22050.0)
        } else {
            rounded(sampleRate * overrides.number("duration", 0.25))
        }
        require(length in 1..MAX_RENDERED_SAMPLES) {
            "Rendered sample length is invalid or too large."
        }

        val harmonics = preset.arrayOrNull("harmonics")?.values?.map { it.asNumber() }
            ?: waveformHarmonics(preset.stringOrNull("defaultWaveform") ?: "sine", 24)
        val lowHarmonics = preset.arrayOrNull("lowRegisterHarmonics")?.values?.map { it.asNumber() }
        val layerWeight = lowRegisterWeight(naturalFrequency)
        val activeHarmonics = if (lowHarmonics != null && layerWeight > 0.0) {
            blendHarmonics(harmonics, lowHarmonics, layerWeight)
        } else {
            harmonics
        }
        val partialDecay = preset.arrayOrNull("partialDecay")?.values?.map { it.asNumber() }.orEmpty()
        val noiseAmount = preset.number("noise").coerceIn(0.0, 1.0)
        val random = Random(1)
        val phases = DoubleArray(activeHarmonics.size)
        val lowPhases = DoubleArray(activeHarmonics.size)
        val pcm = DoubleArray(length)
        val baseFrequency = if (loop) naturalFrequency else targetFrequency
        val layerGain = preset.number("lowRegisterLayer") * layerWeight
        val antiAlias = preset.boolean("antiAlias")
        val attackBoost = preset.objectOrNull("attackBoost")
        val brightness = preset.objectOrNull("brightness")

        for (index in pcm.indices) {
            val time = index.toDouble() / sampleRate
            var sample = 0.0
            for (partial in activeHarmonics.indices) {
                val order = partial + 1
                val stretch = if (loop || preset.number("inharmonicity") <= 0.0) {
                    order.toDouble()
                } else {
                    order * sqrt(1.0 + preset.number("inharmonicity") * order * order)
                }
                val frequency = baseFrequency * stretch
                phases[partial] = (phases[partial] + frequency / sampleRate) % 1.0
                if (activeHarmonics[partial] == 0.0 || (antiAlias && frequency >= sampleRate * 0.49)) continue
                val decayTime = partialDecay.getOrNull(partial)?.takeIf { it > 0.0 } ?: Double.POSITIVE_INFINITY
                sample += activeHarmonics[partial] * exp(-time / decayTime) * sin(TAU * phases[partial])
                if (layerGain > 0.0) {
                    val layerFrequency = baseFrequency * order / 2.0
                    if (!antiAlias || layerFrequency < sampleRate * 0.49) {
                        lowPhases[partial] = (lowPhases[partial] + layerFrequency / sampleRate) % 1.0
                        sample += layerGain * activeHarmonics[partial] * sin(TAU * lowPhases[partial])
                    }
                }
            }
            if (noiseAmount != 0.0) {
                sample = sample * (1 - noiseAmount) + (random.nextDouble() * 2 - 1) * noiseAmount
            }
            val ampEnvelope = if (loop) {
                loopEnvelope(index, loopStart, cycleSamples, preset.number("loopAttack"))
            } else {
                envelope(time, length.toDouble() / sampleRate, attack, decay, sustain, release)
            }
            if (attackBoost != null && !loop) {
                val duration = attackBoost.number("duration", 0.05).coerceIn(0.001, 0.5)
                val gain = max(1.0, attackBoost.number("gain", 1.0))
                if (time < duration) sample *= 1 + (gain - 1) * exp(-time / max(duration / 3, 0.001))
            }
            sample *= ampEnvelope
            if (brightness != null && !loop) {
                val start = brightness.number("start", 8000.0)
                val end = brightness.number("end", 1200.0)
                val cutoff = start + (end - start) * (index.toDouble() / max(1, length - 1))
                sample *= min(1.0, cutoff / sampleRate * 2)
            }
            pcm[index] = sample
        }

        if (loop && length > loopEnd) {
            val tail = length - loopEnd
            for (i in 0 until tail) {
                pcm[loopEnd + i] *= 0.5 * (1 + cos(PI * (i + 1) / tail))
            }
        }
        AudioProcessing.apply(pcm, preset, sampleRate, loop)
        return RenderedSample(pcm, loop, loopStart, loopEnd, sampleRate, naturalFrequency)
    }
}

class DrumRenderer(
    private val preset: JsonValue.ObjectValue,
    private val sampleRate: Int = 22050
) {
    fun render(): RenderedSample {
        require(sampleRate > 0) { "Sample rate must be positive." }
        val duration = preset.number("duration", 0.5).let { if (it == 0.0) 0.5 else it }
        val baseLength = rounded(sampleRate * duration)
        val delay = preset.number("onsetDelay")
        require(delay >= 0.0 && delay.isFinite()) { "Drum onset delay must be finite and non-negative." }
        val delaySamples = rounded(sampleRate * delay)
        require(baseLength > 0 && baseLength + delaySamples <= MAX_RENDERED_SAMPLES) {
            "Rendered sample length is invalid or too large."
        }
        val tones = preset.arrayOrNull("tones")?.values?.map { it.asObject() }.orEmpty()
        val tonePhases = DoubleArray(tones.size)
        val toneModPhases = DoubleArray(tones.size)
        val membrane = preset.objectOrNull("membrane")
        val membraneModes = createMembraneModes(membrane)
        val membranePhases = DoubleArray(membraneModes.size)
        val metallic = preset.objectOrNull("metallic")
        val metallicModes = createMetallicModes(metallic)
        val metallicPhases = DoubleArray(metallicModes.size)
        val noiseLayers = buildNoiseLayers()
        val random = Random(1)
        val pcm = DoubleArray(baseLength + delaySamples)
        val attack = preset.objectOrNull("envelope")?.number("attack") ?: 0.0

        for (index in 0 until baseLength) {
            val time = index.toDouble() / sampleRate
            var sample = 0.0
            for (toneIndex in tones.indices) {
                val tone = tones[toneIndex]
                val elapsed = time - tone.number("delay")
                if (elapsed < 0) continue
                val frequency = toneFrequency(tone, elapsed)
                tonePhases[toneIndex] = (tonePhases[toneIndex] + frequency / sampleRate) % 1.0
                val modulation = tone.objectOrNull("frequencyModulation")
                val phase = if (modulation != null) {
                    val ratio = modulation.number("ratio")
                    toneModPhases[toneIndex] =
                        (toneModPhases[toneIndex] + frequency * ratio / sampleRate) % 1.0
                    tonePhases[toneIndex] +
                        sin(TAU * toneModPhases[toneIndex]) * modulation.number("index") / TAU
                } else {
                    tonePhases[toneIndex]
                }
                val decay = tone.number("decay", 0.3).let { if (it == 0.0) 0.3 else it }
                val amplitude = tone.number("amplitude", 1.0).let { if (it == 0.0) 1.0 else it }
                sample += sin(TAU * phase) * amplitude * exp(-elapsed / decay)
            }
            for (modeIndex in membraneModes.indices) {
                val mode = membraneModes[modeIndex]
                val frequency = mode.endFrequency + (mode.startFrequency - mode.endFrequency) *
                    exp(-time / mode.pitchDecay)
                membranePhases[modeIndex] = (membranePhases[modeIndex] + frequency / sampleRate) % 1.0
                sample += sin(TAU * membranePhases[modeIndex]) *
                    mode.amplitude * exp(-time / mode.decay)
            }
            for (modeIndex in metallicModes.indices) {
                val mode = metallicModes[modeIndex]
                metallicPhases[modeIndex] = (metallicPhases[modeIndex] + mode.frequency / sampleRate) % 1.0
                sample += sin(TAU * metallicPhases[modeIndex]) *
                    mode.amplitude * exp(-time / mode.decay)
            }
            for (layer in noiseLayers) {
                val config = layer.config
                val delayTime = config.number("delay")
                val elapsed = time - delayTime
                val isImpact = layer.impact
                val configuredDuration = config.number("duration", layer.buffer.size.toDouble() / sampleRate)
                if (elapsed < 0 || elapsed >= configuredDuration ||
                    elapsed >= layer.buffer.size.toDouble() / sampleRate) continue
                val sampleIndex = min(layer.buffer.lastIndex, (elapsed * sampleRate).toInt())
                val decay = config.number("decay", 0.1).let { if (it == 0.0) 0.1 else it }
                val attackTime = config.number("attack")
                val attackEnvelope = if (attackTime > 0) {
                    val progress = (elapsed / attackTime).coerceIn(0.0, 1.0)
                    progress * progress * (3 - 2 * progress)
                } else 1.0
                val decayEnvelope = if (isImpact) {
                    val impactDecay = config.number("decay", 0.015).let { if (it == 0.0) 0.015 else it }
                    exp(-elapsed / impactDecay)
                } else {
                    exp(-elapsed / decay)
                }
                sample += layer.buffer[sampleIndex] * config.number("amplitude", 1.0) *
                    attackEnvelope * decayEnvelope
            }
            val click = preset.objectOrNull("click")
            if (click != null && time < click.number("duration")) {
                sample += (random.nextDouble() * 2 - 1) * click.number("amplitude") *
                    (1 - time / click.number("duration"))
            }
            if (attack > 0 && time < attack) {
                sample *= 1 - exp(-time / max(attack / 3, 0.001))
            }
            pcm[index + delaySamples] = sample
        }
        AudioProcessing.apply(pcm, preset, sampleRate, isLoop = false, isDrum = true)
        return RenderedSample(pcm, false, 0, 0, sampleRate, 0.0)
    }

    private fun buildNoiseLayers(): List<NoiseLayer> {
        val result = mutableListOf<NoiseLayer>()
        preset.objectOrNull("noise")?.let { result += createNoiseLayer(it, false) }
        preset.arrayOrNull("noiseLayers")?.values?.forEach {
            result += createNoiseLayer(it.asObject(), false)
        }
        preset.arrayOrNull("impacts")?.values?.forEach { result += createNoiseLayer(it.asObject(), true) }
        preset.objectOrNull("impact")?.let { result += createNoiseLayer(it, true) }
        return result
    }

    private fun createNoiseLayer(config: JsonValue.ObjectValue, impact: Boolean): NoiseLayer {
        val defaultDuration = if (impact) 0.06 else preset.number("duration", 0.5)
        val count = max(1, rounded(sampleRate * config.number("duration", defaultDuration)))
        val random = Random(config.hashCode().toLong())
        val type = config.stringOrNull("type") ?: "white"
        var brown = 0.0
        var pink = 0.0
        val buffer = DoubleArray(count) {
            val white = random.nextDouble() * 2 - 1
            when (type) {
                "brown" -> {
                    brown = (brown + white * 0.02).coerceIn(-1.0, 1.0)
                    brown
                }
                "pink" -> {
                    pink = 0.92 * pink + 0.08 * white
                    pink
                }
                else -> white
            }
        }
        config.objectOrNull("bandpass")?.let { bandpass ->
            val center = bandpass.number("center")
            if (center > 0.0 && center < sampleRate / 2.0) {
                AudioProcessing.highpass(buffer, center / sqrt(2.0), sampleRate)
                AudioProcessing.lowpass(buffer, center * sqrt(2.0), sampleRate)
            }
        }
        return NoiseLayer(config, buffer, impact)
    }

    private fun createMembraneModes(config: JsonValue.ObjectValue?): List<MembraneMode> {
        if (config == null) return emptyList()
        val base = config.number("frequency", 200.0)
        val pitchDecay = config.number("pitchDecay", 0.05).let { if (it == 0.0) 0.05 else it }
        val decay = config.number("decay", 0.4).let { if (it == 0.0) 0.4 else it }
        val modes = config.arrayOrNull("modes")?.values?.map { it.asObject() }
            ?: listOf(
                JsonValue.ObjectValue(linkedMapOf("ratio" to JsonValue.NumberValue(1.0), "amplitude" to JsonValue.NumberValue(1.0), "decay" to JsonValue.NumberValue(1.0))),
                JsonValue.ObjectValue(linkedMapOf("ratio" to JsonValue.NumberValue(1.593), "amplitude" to JsonValue.NumberValue(0.55), "decay" to JsonValue.NumberValue(0.75))),
                JsonValue.ObjectValue(linkedMapOf("ratio" to JsonValue.NumberValue(2.136), "amplitude" to JsonValue.NumberValue(0.3), "decay" to JsonValue.NumberValue(0.55)))
            )
        return modes.map { mode ->
            val ratio = mode.number("ratio", 1.0)
            MembraneMode(
                base * ratio * mode.number("startRatio", 1.2),
                base * ratio,
                pitchDecay,
                mode.number("amplitude"),
                decay * mode.number("decay", 1.0)
            )
        }
    }

    private fun createMetallicModes(config: JsonValue.ObjectValue?): List<MetallicMode> {
        if (config == null) return emptyList()
        val base = config.number("baseFreq", 400.0)
        val decay = config.number("decay", 0.3).let { if (it == 0.0) 0.3 else it }
        val amplitude = config.number("amplitude", 0.5)
        val modes = config.arrayOrNull("modes")?.values?.map { it.asObject() }
        if (modes != null && modes.isNotEmpty()) {
            return modes.map {
                MetallicMode(base * it.number("ratio"), it.number("amplitude"), it.number("decay"))
            }
        }
        val partials = config.arrayOrNull("partials")?.values?.map { it.asNumber() }
            ?: listOf(1.0, 1.34, 1.71, 2.04, 2.42, 2.83, 3.17, 3.62, 4.15, 4.68)
        return partials.mapIndexed { index, ratio ->
            MetallicMode(
                base * ratio,
                amplitude / (1 + index * 0.35),
                decay / (1 + index * 0.25)
            )
        }
    }

    private fun toneFrequency(tone: JsonValue.ObjectValue, elapsed: Double): Double {
        val peak = tone.number("peakFrequency")
        if (tone.has("peakFrequency")) {
            val rise = max(0.001, tone.number("riseTime", 0.1))
            val fall = max(0.001, tone.number("fallTime", 0.03))
            if (elapsed < rise) {
                val progress = (elapsed / rise).coerceIn(0.0, 1.0)
                val eased = progress * progress * (3 - 2 * progress)
                return tone.number("startFrequency") +
                    (peak - tone.number("startFrequency")) * eased
            }
            val progress = ((elapsed - rise) / fall).coerceIn(0.0, 1.0)
            return peak + (tone.number("endFrequency") - peak) * progress * progress
        }
        val pitchDecay = tone.number("pitchDecay", 0.02).let { if (it == 0.0) 0.02 else it }
        return tone.number("endFrequency") +
            (tone.number("startFrequency") - tone.number("endFrequency")) * exp(-elapsed / pitchDecay)
    }

    private data class NoiseLayer(
        val config: JsonValue.ObjectValue,
        val buffer: DoubleArray,
        val impact: Boolean
    )

    private data class MembraneMode(
        val startFrequency: Double,
        val endFrequency: Double,
        val pitchDecay: Double,
        val amplitude: Double,
        val decay: Double
    )

    private data class MetallicMode(
        val frequency: Double,
        val amplitude: Double,
        val decay: Double
    )
}

private object AudioProcessing {
    private val equalizerBands = doubleArrayOf(31.0, 63.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0)

    fun apply(
        pcm: DoubleArray,
        preset: JsonValue.ObjectValue,
        sampleRate: Int,
        isLoop: Boolean,
        isDrum: Boolean = false
    ) {
        if (isDrum) {
            applyDrum(pcm, preset, sampleRate, isLoop)
            return
        }
        if (preset.number("highpass") > 0.0) highpass(pcm, preset.number("highpass"), sampleRate)
        if (preset.number("lowpass") > 0.0) lowpass(pcm, preset.number("lowpass"), sampleRate)
        if (isLoop) {
            val cutoff = preset.objectOrNull("brightness")?.number("loopCutoff") ?: 0.0
            if (cutoff > 0.0) lowpass(pcm, cutoff, sampleRate)
        }
        val amplifier = preset.objectOrNull("guitarAmplifier")
        if (amplifier != null) guitarAmplifier(pcm, amplifier, sampleRate)
        preset.arrayOrNull("formants")?.values?.forEach { formantValue ->
            val formant = formantValue.asObject()
            peakFilter(
                pcm,
                formant.number("frequency"),
                formant.number("qualityFactor", 1.0),
                formant.number("gain"),
                sampleRate
            )
        }
        if (preset.number("drive") > 0.0) softClip(pcm, preset.number("drive"))
        preset.arrayOrNull("graphicEqualizer")?.values?.forEachIndexed { index, value ->
            if (index < equalizerBands.size && value.asNumber() != 0.0) {
                peakFilter(pcm, equalizerBands[index], 1.4, value.asNumber(), sampleRate)
            }
        }
        if (!isLoop) {
            fadeIn(pcm, min(pcm.size, rounded(sampleRate * 0.002)))
        }
        if (preset.number("highpass") > 0.0) highpass(pcm, preset.number("highpass"), sampleRate)
        normalize(pcm, 0.9)
    }

    private fun applyDrum(pcm: DoubleArray, preset: JsonValue.ObjectValue, sampleRate: Int, isLoop: Boolean) {
        if (preset.number("highpass") > 0.0) highpass(pcm, preset.number("highpass"), sampleRate)
        if (preset.number("lowpass") > 0.0) lowpass(pcm, preset.number("lowpass"), sampleRate)
        preset.arrayOrNull("graphicEqualizer")?.values?.forEachIndexed { index, value ->
            if (index < equalizerBands.size && value.asNumber() != 0.0) {
                peakFilter(pcm, equalizerBands[index], 1.4, value.asNumber(), sampleRate)
            }
        }
        preset.arrayOrNull("formants")?.values?.forEach { value ->
            val formant = value.asObject()
            peakFilter(
                pcm,
                formant.number("frequency"),
                formant.number("qualityFactor", 1.0),
                formant.number("gain"),
                sampleRate
            )
        }
        val amplifier = preset.objectOrNull("guitarAmplifier")
        if (amplifier?.boolean("enabled") == true) {
            softClip(pcm, amplifier.number("drive", 1.0))
        } else if (preset.number("drive") > 0.0) {
            softClip(pcm, preset.number("drive"))
        }
        if (isLoop) {
            val cutoff = preset.objectOrNull("brightness")?.number("loopCutoff") ?: 0.0
            if (cutoff > 0.0) lowpass(pcm, cutoff, sampleRate)
        }
        fadeIn(pcm, min(64, (pcm.size * 0.01).toInt()))
        if (!isLoop) fadeOut(pcm, min(96, (pcm.size * 0.05).toInt()))
        normalize(pcm, 0.9)
    }

    fun highpass(pcm: DoubleArray, cutoff: Double, sampleRate: Int) {
        val rc = 1.0 / (2 * PI * cutoff)
        val dt = 1.0 / sampleRate
        val alpha = rc / (rc + dt)
        var previousInput = 0.0
        var previousOutput = 0.0
        for (index in pcm.indices) {
            val input = pcm[index]
            val output = alpha * (previousOutput + input - previousInput)
            pcm[index] = output
            previousInput = input
            previousOutput = output
        }
    }

    fun lowpass(pcm: DoubleArray, cutoff: Double, sampleRate: Int) {
        val rc = 1.0 / (TAU * cutoff)
        val dt = 1.0 / sampleRate
        val alpha = dt / (rc + dt)
        var previous = 0.0
        for (index in pcm.indices) {
            previous += alpha * (pcm[index] - previous)
            pcm[index] = previous
        }
    }

    private fun peakFilter(pcm: DoubleArray, frequency: Double, q: Double, gainDb: Double, sampleRate: Int) {
        if (frequency <= 0.0 || frequency >= sampleRate * 0.49) return
        val amplitude = 10.0.pow(gainDb / 40)
        val omega = TAU * frequency / sampleRate
        val alpha = sin(omega) / (2 * max(0.1, if (q == 0.0) 1.0 else q))
        val a0 = 1 + alpha / amplitude
        val b0 = (1 + alpha * amplitude) / a0
        val b1 = (-2 * cos(omega)) / a0
        val b2 = (1 - alpha * amplitude) / a0
        val a1 = (-2 * cos(omega)) / a0
        val a2 = (1 - alpha / amplitude) / a0
        var x1 = 0.0
        var x2 = 0.0
        var y1 = 0.0
        var y2 = 0.0
        for (index in pcm.indices) {
            val x = pcm[index]
            val y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
            pcm[index] = y
            x2 = x1
            x1 = x
            y2 = y1
            y1 = y
        }
    }

    private fun guitarAmplifier(pcm: DoubleArray, config: JsonValue.ObjectValue, sampleRate: Int) {
        if (config.values["enabled"] == JsonValue.BooleanValue(false)) return
        val character = config.number("character", 0.5)
        require(character in 0.0..1.0) { "Guitar amplifier character must be a number from 0 to 1." }
        val presence = config.number("presence")
        require(presence in -12.0..12.0) {
            "Guitar amplifier presence must be a finite number from -12 to 12 dB."
        }
        val bass = config.number("bass")
        val middle = config.number("middle")
        val treble = config.number("treble")
        require(listOf(bass, middle, treble).all { it.isFinite() && it in -12.0..12.0 }) {
            "Guitar amplifier tone gains must be finite numbers from -12 to 12 dB."
        }
        val midFrequency = config.number("midFrequency", 850.0)
        require(midFrequency.isFinite() && midFrequency in 400.0..2500.0) {
            "Guitar amplifier midFrequency must be a finite number from 400 to 2500 Hz."
        }

        val range = (character - 0.5) * 2
        val preampCutoff = config.number("preampCutoff") * 2.0.pow(range * 0.55)
        if (preampCutoff > 0.0) highpass(pcm, preampCutoff, sampleRate)
        val drive = max(0.1, config.number("drive", 1.0)) * 2.0.pow(range * 1.5)
        val bias = config.number("bias")
        val mix = (config.number("mix", 1.0) + range * 0.15).coerceIn(0.0, 1.0)
        val clip = (config.number("clip") + range * 0.22).coerceIn(0.0, 1.0)
        val biasTanh = kotlin.math.tanh(bias * drive)
        val biasClip = (bias * drive).coerceIn(-1.0, 1.0)
        for (index in pcm.indices) {
            val dry = pcm[index]
            val value = (dry + bias) * drive
            val distorted = (kotlin.math.tanh(value) - biasTanh) * (1 - clip) +
                (value.coerceIn(-1.0, 1.0) - biasClip) * clip
            pcm[index] = dry * (1 - mix) + distorted * mix
        }

        val cabinetCutoff = config.number("cabinetCutoff") * 2.0.pow(range * 0.75)
        if (cabinetCutoff > 0.0) lowpass(pcm, cabinetCutoff, sampleRate)
        if (bass != 0.0) peakFilter(pcm, 120.0, 0.7, bass, sampleRate)
        if (middle != 0.0) peakFilter(pcm, midFrequency, 0.8, middle, sampleRate)
        if (treble != 0.0) peakFilter(pcm, 6000.0, 0.7, treble, sampleRate)
        if (presence != 0.0) peakFilter(pcm, 3500.0, 0.8, presence, sampleRate)
    }

    private fun softClip(pcm: DoubleArray, drive: Double) {
        if (drive <= 0.0) return
        val norm = kotlin.math.tanh(drive)
        if (norm == 0.0) return
        for (index in pcm.indices) pcm[index] = kotlin.math.tanh(pcm[index] * drive) / norm
    }

    private fun fadeIn(pcm: DoubleArray, length: Int) {
        if (length <= 1) return
        for (index in 0 until min(length, pcm.size)) pcm[index] *= index.toDouble() / length
    }

    private fun fadeOut(pcm: DoubleArray, length: Int) {
        if (length <= 0) return
        val start = max(0, pcm.size - length)
        val span = max(1, pcm.size - start)
        for (index in start until pcm.size) pcm[index] *= (pcm.size - index - 1).toDouble() / span
    }

    private fun normalize(pcm: DoubleArray, target: Double) {
        val peak = pcm.maxOfOrNull { abs(it) } ?: return
        if (peak == 0.0) return
        val gain = target / peak
        for (index in pcm.indices) pcm[index] *= gain
    }
}

internal fun JsonValue.ObjectValue.stringOrNull(key: String): String? =
    (values[key] as? JsonValue.StringValue)?.value

internal fun waveformHarmonics(name: String, count: Int): List<Double> {
    require(count > 0) { "Harmonic count must be positive." }
    return (1..count).map { order ->
        when (name) {
            "sine" -> if (order == 1) 1.0 else 0.0
            "triangle" -> if (order % 2 == 1) {
                if (((order - 1) / 2) % 2 == 0) 1.0 / (order * order) else -1.0 / (order * order)
            } else 0.0
            "square" -> if (order % 2 == 1) 1.0 / order else 0.0
            "saw" -> 1.0 / order
            "pulse" -> sin(PI * order / 4) / (order * sin(PI / 4))
            "organ" -> listOf(1.0, 0.08, 0.72, 0.02, 0.52, 0.06, 0.38, 0.02, 0.3, 0.04, 0.22, 0.02, 0.16, 0.02, 0.12, 0.08)
                .getOrElse(order - 1) { 0.04 / order }
            "flute" -> 1.0 / order.toDouble().pow(2.4)
            "clarinet" -> if (order % 2 == 1) 1.0 / order else 0.025 / order
            "reed" -> 1.0 / order.toDouble().pow(0.8)
            "string" -> 1.0 / order.toDouble().pow(1.15)
            "pluck" -> 1.0 / order.toDouble().pow(1.35)
            "bell" -> listOf(1.0, 0.08, 0.72, 0.06, 0.46, 0.035, 0.28, 0.025, 0.19, 0.015, 0.12, 0.01, 0.08, 0.008, 0.05, 0.005)
                .getOrElse(order - 1) { 0.0 }
            "hammer" -> exp(-order / (count * 0.45)) / sqrt(order.toDouble())
            "bow" -> (if (order % 2 == 1) 1.0 else 0.72) / order.toDouble().pow(1.05)
            "breath" -> if (order == 1) 1.0 else 0.16 / order.toDouble().pow(1.5)
            else -> throw IllegalArgumentException("Unknown waveform: $name.")
        }
    }
}

private fun blendHarmonics(base: List<Double>, low: List<Double>, weight: Double): List<Double> =
    (0 until max(base.size, low.size)).map { index ->
        (base.getOrElse(index) { 0.0 } * (1 - weight)) +
            (low.getOrElse(index) { 0.0 } * weight)
    }

private fun lowRegisterWeight(frequency: Double): Double {
    val start = 130.81278265
    val end = 261.6255653
    if (frequency <= start) return 1.0
    if (frequency >= end) return 0.0
    val position = ln(frequency / start) / ln(2.0)
    val fade = position * position * (3 - 2 * position)
    return 1 - fade
}

private fun loopEnvelope(index: Int, loopStart: Int, cycleSamples: Int, attackSeconds: Double): Double {
    val attackSamples = min(loopStart, max(1, (attackSeconds * cycleSamples).toInt()))
    if (attackSeconds > 0 && index < attackSamples) {
        return 0.5 * (1 - cos(PI * index / attackSamples))
    }
    return if (index < cycleSamples) index.toDouble() / max(1, cycleSamples) else 1.0
}

private fun envelope(
    time: Double,
    totalDuration: Double,
    attack: Double,
    decay: Double,
    sustain: Double,
    release: Double
): Double {
    val level = when {
        time < attack -> 1 - exp(-time / max(attack / 3, 0.001))
        time < attack + decay -> sustain + (1 - sustain) * exp(-(time - attack) / max(decay / 3, 0.001))
        else -> sustain
    }
    val releaseStart = totalDuration - release
    return if (release > 0 && time > releaseStart) {
        level * exp(-3 * ((time - releaseStart) / release))
    } else {
        level
    }
}

private fun rounded(value: Double): Int {
    require(value.isFinite() && value >= 0.0 && value <= Int.MAX_VALUE) {
        "Rendered sample length is invalid or too large."
    }
    return floor(value + 0.5).toInt()
}

private const val TAU = PI * 2
private const val MAX_RENDERED_SAMPLES = 20_000_000
