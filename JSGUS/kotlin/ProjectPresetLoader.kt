package jsgus

import java.nio.file.Files
import java.nio.file.Path

data class LoadedPresetSet(
    val presetId: String,
    val bank: Int,
    val melodic: JsonValue.ObjectValue,
    val drum: JsonValue.ObjectValue,
    val drumBank: Int = bank
)

data class PresetBankInfo(
    val number: Int,
    val name: String,
    val instrumentIds: List<Int>
)

class ProjectPresetLoader(presetRoot: Path) {
    private val root = presetRoot.toAbsolutePath().normalize()

    fun load(presetId: String = "gm", bank: Int = 0, drumBank: Int = bank): LoadedPresetSet {
        require(presetId.isNotBlank()) { "Preset ID must not be empty." }
        require(bank >= 0) { "Preset bank must be non-negative." }
        require(drumBank >= 0) { "Drum preset bank must be non-negative." }

        val entry = findPresetEntry(presetId)

        val melodicPath = entry.string("melodic")
        val drumPath = entry.string("drum")
        val melodic = loadBankSet(readJson(resolvePresetPath(melodicPath)).asObject(), bank, "program")
        val drum = loadBankSet(readJson(resolvePresetPath(drumPath)).asObject(), drumBank, "note")

        validateMelodic(melodic)
        validateDrum(drum)
        return LoadedPresetSet(presetId, bank, melodic, drum, drumBank)
    }

    fun getBanks(presetId: String, isDrum: Boolean): List<PresetBankInfo> {
        require(presetId.isNotBlank()) { "Preset ID must not be empty." }
        val entry = findPresetEntry(presetId)
        val fileKey = if (isDrum) "drum" else "melodic"
        val identifierKey = if (isDrum) "note" else "program"
        val source = readJson(resolvePresetPath(entry.string(fileKey))).asObject()
        val bankValues = source.values["banks"] as? JsonValue.ArrayValue
        val banks = if (bankValues == null) {
            listOf(
                PresetBankInfo(
                    number = (source.values["bank"] as? JsonValue.NumberValue)?.value?.toInt() ?: 0,
                    name = (source.values["name"] as? JsonValue.StringValue)?.value ?: "Bank 0",
                    instrumentIds = source.array("instruments").values.map {
                        it.asObject().integer(identifierKey)
                    }
                )
            )
        } else {
            bankValues.values.map { value ->
                val bank = value.asObject()
                val number = bank.integer("bank")
                PresetBankInfo(
                    number = number,
                    name = (bank.values["name"] as? JsonValue.StringValue)?.value ?: "Bank $number",
                    instrumentIds = bank.array("instruments").values.map {
                        it.asObject().integer(identifierKey)
                    }
                )
            }
        }
        val sorted = banks.sortedBy { it.number }
        require(sorted.all { bank ->
            bank.number >= 0 && bank.instrumentIds.all { it in 0..127 } &&
                bank.instrumentIds.distinct().size == bank.instrumentIds.size
        } && sorted.map { it.number }.distinct().size == sorted.size) {
            "Preset bank data is unavailable or invalid."
        }
        return sorted
    }

    private fun findPresetEntry(presetId: String): JsonValue.ObjectValue {
        val catalog = readJson(root.resolve("preset.json")).asObject()
        val entries = catalog.values["presets"]?.asArray()?.values
            ?: throw IllegalArgumentException("Preset catalog must contain a presets array.")
        return entries
            .map { it.asObject() }
            .firstOrNull { it.string("presetId") == presetId }
            ?: throw IllegalArgumentException("Unknown project preset: $presetId.")
    }

    private fun readJson(path: Path): JsonValue =
        JsonValue.parse(Files.readString(path))

    private fun resolvePresetPath(relativePath: String): Path {
        require(relativePath.isNotBlank()) { "Preset path must not be empty." }
        val normalized = relativePath.replace('\\', '/')
        require(!normalized.startsWith('/') && !Regex("^[A-Za-z]:").containsMatchIn(normalized)) {
            "Preset catalog contains an absolute path."
        }
        val resolved = root.resolve(normalized).normalize()
        require(resolved.startsWith(root)) { "Preset catalog path escapes the preset directory." }
        require(Files.isRegularFile(resolved)) { "Preset file does not exist: $resolved" }
        return resolved
    }

    private fun loadBankSet(
        source: JsonValue.ObjectValue,
        bankNumber: Int,
        identifierKey: String
    ): JsonValue.ObjectValue {
        val banks = source.values["banks"] as? JsonValue.ArrayValue
            ?: return loadFlatSet(source, bankNumber, identifierKey)
        val bankByNumber = linkedMapOf<Int, JsonValue.ObjectValue>()
        for (value in banks.values) {
            val bank = value.asObject()
            val number = bank.integer("bank")
            require(number >= 0 && bankByNumber.put(number, bank) == null) {
                "Preset bank data is unavailable or invalid."
            }
            require(bank.string("name").isNotBlank()
                && bank.string("description").isNotBlank()
                && bank.values["instruments"] is JsonValue.ArrayValue
            ) { "Preset bank data is unavailable or invalid." }
        }

        val base = bankByNumber[0]
            ?: throw IllegalArgumentException("Preset bank 0 is unavailable.")
        val selected = bankByNumber[bankNumber]
            ?: throw IllegalArgumentException("Preset bank $bankNumber is unavailable.")
        val baseInstruments = base.values["instruments"]!!.asArray().values
        val selectedInstruments = selected.values["instruments"]!!.asArray().values
        val merged = mergeInstruments(baseInstruments, selectedInstruments, identifierKey)
        val result = LinkedHashMap(source.values)
        result["bank"] = JsonValue.NumberValue(bankNumber.toDouble())
        result["instruments"] = JsonValue.ArrayValue(merged)
        return JsonValue.ObjectValue(result)
    }

    private fun loadFlatSet(
        source: JsonValue.ObjectValue,
        bankNumber: Int,
        identifierKey: String
    ): JsonValue.ObjectValue {
        val sourceBank = (source.values["bank"] as? JsonValue.NumberValue)?.value?.toInt() ?: 0
        require(sourceBank == bankNumber) {
            "Preset bank $bankNumber is unavailable."
        }
        require(source.values["instruments"] is JsonValue.ArrayValue) {
            "Preset data must contain an instruments array."
        }
        val instruments = source.values["instruments"]!!.asArray().values
        return JsonValue.ObjectValue(LinkedHashMap(source.values).apply {
            this["instruments"] = JsonValue.ArrayValue(mergeInstruments(emptyList(), instruments, identifierKey))
        })
    }

    private fun mergeInstruments(
        base: List<JsonValue>,
        replacements: List<JsonValue>,
        identifierKey: String
    ): List<JsonValue> {
        val merged = linkedMapOf<Int, JsonValue.ObjectValue>()
        for (value in base) {
            val instrument = value.asObject()
            val id = instrument.integer(identifierKey)
            require(merged.put(id, instrument) == null) {
                "Duplicate preset identifier: $id."
            }
        }
        for (value in replacements) {
            val instrument = value.asObject()
            val id = instrument.integer(identifierKey)
            val previous = merged[id]
            val next = if (previous == null) {
                LinkedHashMap(instrument.values)
            } else {
                LinkedHashMap(previous.values).apply { putAll(instrument.values) }
            }
            merged[id] = JsonValue.ObjectValue(next)
        }
        return merged.values.toList()
    }

    private fun validateMelodic(set: JsonValue.ObjectValue) {
        validateGain(set)
        val instruments = set.array("instruments").values
        val programs = mutableSetOf<Int>()
        val normalized = instruments.map { value ->
            val instrument = normalizeInstrument(value, isDrum = false)
            val program = instrument.integer("program")
            require(program in 0..127 && programs.add(program)) {
                "Duplicate or invalid melodic program: $program."
            }
            instrument
        }
        require(programs.size == 128) {
            "Melodic preset data must define every program from 0 to 127."
        }
        set.values["instruments"] = JsonValue.ArrayValue(normalized)
    }

    private fun validateDrum(set: JsonValue.ObjectValue) {
        validateGain(set)
        val notes = mutableSetOf<Int>()
        val normalized = set.array("instruments").values.map { value ->
            val instrument = normalizeInstrument(value, isDrum = true)
            val note = instrument.integer("note")
            require(note in 0..127 && notes.add(note)) {
                "Duplicate or invalid drum note: $note."
            }
            instrument
        }
        set.values["instruments"] = JsonValue.ArrayValue(normalized)
    }

    private fun normalizeInstrument(value: JsonValue, isDrum: Boolean): JsonValue.ObjectValue {
        val instrument = value.asObject()
        val idKey = if (isDrum) "note" else "program"
        val id = instrument.integer(idKey)
        require(id in 0..127) { "Instrument $idKey must be from 0 to 127." }
        require(instrument.string("name").isNotBlank()
            && instrument.string("shortName").isNotBlank()
            && instrument.string("shortName").codePointCount(0, instrument.string("shortName").length) <= 16
            && instrument.string("description").isNotBlank()
            && (isDrum || instrument.string("family").isNotBlank())
            && instrument.values["preset"] is JsonValue.ObjectValue
        ) { "Instrument preset data is unavailable or invalid." }

        val normalized = LinkedHashMap(instrument.values)
        normalized["description"] = JsonValue.StringValue(
            PresetDescriptionTrimmer.truncate(instrument.string("description"))
        )
        return JsonValue.ObjectValue(normalized)
    }

    private fun validateGain(set: JsonValue.ObjectValue) {
        val gain = (set.values["gain"] as? JsonValue.NumberValue)?.value
        require(gain != null && gain.isFinite() && gain >= 0.0) {
            "Preset gain must be a finite non-negative number."
        }
    }
}

class InstrumentLibrary(presets: LoadedPresetSet) {
    val melodic: List<JsonValue.ObjectValue> =
        presets.melodic.array("instruments").values.map { it.asObject() }
    val drums: List<JsonValue.ObjectValue> =
        presets.drum.array("instruments").values.map { it.asObject() }

    fun findMelodic(program: Int): JsonValue.ObjectValue? =
        melodic.firstOrNull { it.integer("program") == program }

    fun findDrum(note: Int): JsonValue.ObjectValue? =
        drums.firstOrNull { it.integer("note") == note }
}

internal fun JsonValue.ObjectValue.string(key: String): String =
    values[key]?.asString()
        ?: throw IllegalArgumentException("Preset field '$key' must be a string.")

internal fun JsonValue.ObjectValue.integer(key: String): Int {
    val value = values[key]?.asNumber()
        ?: throw IllegalArgumentException("Preset field '$key' must be a number.")
    require(value.isFinite() && value % 1.0 == 0.0 && value in Int.MIN_VALUE.toDouble()..Int.MAX_VALUE.toDouble()) {
        "Preset field '$key' must be an integer."
    }
    return value.toInt()
}

internal fun JsonValue.ObjectValue.array(key: String): JsonValue.ArrayValue =
    values[key]?.asArray()
        ?: throw IllegalArgumentException("Preset field '$key' must be an array.")

internal fun JsonValue.ObjectValue.number(key: String, fallback: Double = 0.0): Double =
    (values[key] as? JsonValue.NumberValue)?.value ?: fallback

internal fun JsonValue.ObjectValue.boolean(key: String, fallback: Boolean = false): Boolean =
    (values[key] as? JsonValue.BooleanValue)?.value ?: fallback

internal fun JsonValue.ObjectValue.objectOrNull(key: String): JsonValue.ObjectValue? =
    values[key] as? JsonValue.ObjectValue

internal fun JsonValue.ObjectValue.arrayOrNull(key: String): JsonValue.ArrayValue? =
    values[key] as? JsonValue.ArrayValue

internal fun JsonValue.ObjectValue.has(key: String): Boolean =
    values.containsKey(key)
