package jsgus

import java.io.IOException
import java.nio.file.FileVisitResult
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.Paths
import java.nio.file.SimpleFileVisitor
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.nio.file.attribute.BasicFileAttributes
import java.util.UUID

data class PresetCollectionExportResult(
    val presetSetId: String,
    val outputDirectory: Path,
    val bankCount: Int,
    val patchCount: Int
)

class ProjectPresetCollectionExporter(
    private val presetRoot: Path = defaultCollectionPresetRoot()
) {
    fun export(
        presetSetId: String,
        outputDirectory: Path,
        overwrite: Boolean = false
    ): PresetCollectionExportResult {
        require(presetSetId.isNotBlank()) { "Preset ID must not be empty." }
        val output = outputDirectory.toAbsolutePath().normalize()
        val parent = output.parent
            ?: throw IllegalArgumentException("Output directory must have a parent directory.")
        Files.createDirectories(parent)
        if (Files.exists(output)) {
            require(!Files.isSymbolicLink(output) && Files.isDirectory(output)) {
                "Output path is not a regular directory: $output"
            }
            require(overwrite) {
                "Output directory already exists; pass --overwrite to replace generated files: $output"
            }
        }

        val loader = ProjectPresetLoader(presetRoot)
        val melodicBanks = loader.getBanks(presetSetId, isDrum = false)
        val drumBanks = loader.getBanks(presetSetId, isDrum = true)
        require(melodicBanks.isNotEmpty() && drumBanks.isNotEmpty()) {
            "Melodic and drum presets must each define at least one bank."
        }
        val melodicByNumber = melodicBanks.associateBy { it.number }
        val drumByNumber = drumBanks.associateBy { it.number }
        val bankNumbers = (melodicByNumber.keys + drumByNumber.keys).distinct().sorted()
        val baseMelodicBank = melodicBanks.firstOrNull { it.instrumentIds.size == 128 }
            ?: throw IllegalArgumentException("At least one melodic bank must define all programs from 0 to 127.")
        val baseDrumBank = drumBanks.first()
        val staging = parent.resolve(".${output.fileName}.tmp-${UUID.randomUUID()}")
        Files.createDirectory(staging)

        return try {
            val patches = mutableListOf<CollectionPatch>()
            val writtenPaths = mutableSetOf<String>()
            for (bankNumber in bankNumbers) {
                val melodicBank = melodicByNumber[bankNumber]
                val drumBank = drumByNumber[bankNumber]
                val generator = ProjectPatchGenerator(
                    GeneratorOptions(
                        presetSetId = presetSetId,
                        bank = melodicBank?.number ?: baseMelodicBank.number,
                        drumBank = drumBank?.number ?: baseDrumBank.number,
                        presetRoot = presetRoot
                    )
                )
                melodicBank?.instrumentIds?.distinct()?.sorted()?.forEach { program ->
                    val instrument = generator.findInstrument(isDrum = false, program = program)
                        ?: throw IllegalArgumentException(
                            "Melodic preset $program is unavailable in bank $bankNumber."
                        )
                    val name = instrument.string("name")
                    val preset = instrument.objectOrNull("preset")
                        ?: throw IllegalArgumentException("Melodic preset $program has no preset data.")
                    val duration = exportDuration(preset)
                    val samples = ProjectPatchGenerator.getPitchRanges(false, program, preset)
                        .mapIndexed { index, range ->
                            val result = generator.generate(
                                GenerateOptions(
                                    program = program,
                                    pitchFrom = range.from,
                                    pitchTo = range.to,
                                    duration = duration
                                )
                            )
                            val sample = result.patch.samples.singleOrNull()
                                ?: throw IllegalStateException(
                                    "Could not render melodic program $program, zone ${index + 1}."
                                )
                            sample.copy(name = zoneSampleName(name, index + 1))
                        }
                    val patch = GeneratedPatch(
                        name = slugify(name).take(15),
                        description = instrument.string("description"),
                        samples = samples
                    )
                    val path = patchPath(bankNumber, "tone", program, name, writtenPaths)
                    writeStagedFile(staging, path, GusPatchEncoder.encode(patch))
                    patches += CollectionPatch(bankNumber, "tone", program, name, path, presetPan(preset))
                }

                drumBank?.instrumentIds?.distinct()?.sorted()?.forEach { note ->
                    val instrument = generator.findInstrument(isDrum = true, program = note)
                        ?: throw IllegalArgumentException(
                            "Drum preset $note is unavailable in bank $bankNumber."
                        )
                    val name = instrument.string("name")
                    val preset = instrument.objectOrNull("preset")
                        ?: throw IllegalArgumentException("Drum preset $note has no preset data.")
                    val result = generator.generate(
                        GenerateOptions(
                            isDrum = true,
                            program = note,
                            duration = exportDuration(preset)
                        )
                    )
                    val sample = result.patch.samples.singleOrNull()
                        ?: throw IllegalStateException("Could not render drum note $note in bank $bankNumber.")
                    val patch = GeneratedPatch(
                        name = slugify(name).take(15),
                        description = instrument.string("description"),
                        samples = listOf(sample.copy(loop = false, sustainLoop = false))
                    )
                    val path = patchPath(bankNumber, "drum", note, name, writtenPaths)
                    writeStagedFile(staging, path, GusPatchEncoder.encode(patch))
                    patches += CollectionPatch(bankNumber, "drum", note, name, path, presetPan(preset))
                }
            }

            writeStagedFile(
                staging,
                "timidity.cfg",
                buildTimidityConfig(bankNumbers, patches).toByteArray(Charsets.UTF_8)
            )
            commit(staging, output, overwrite)
            PresetCollectionExportResult(presetSetId, output, bankNumbers.size, patches.size)
        } finally {
            if (Files.exists(staging)) deleteTree(staging)
        }
    }

    private fun buildTimidityConfig(bankNumbers: List<Int>, patches: List<CollectionPatch>): String {
        val lines = mutableListOf(
            "# TiMidity++ Configuration File",
            "# Generated by the Kotlin GUS Patch exporter",
            "# Samples are generated algorithmically from the supplied presets.",
            "# No samples from third-party sources",
            "# Visit: https://composer.planetbiru.com",
            "",
            "dir .",
            ""
        )
        for (bank in bankNumbers) {
            val melodic = patches.filter { it.bank == bank && it.type == "tone" }
            if (melodic.isNotEmpty()) {
                lines += "# ---- Bank $bank melodic ----"
                lines += "bank $bank"
                melodic.forEach { patch ->
                    lines += "${patch.instrument} ${patch.path}${patch.pan?.let { " pan=$it" } ?: ""}"
                }
                lines += ""
            }
            val drums = patches.filter { it.bank == bank && it.type == "drum" }
            if (drums.isNotEmpty()) {
                lines += "# ---- Drumset $bank ----"
                lines += "drumset $bank"
                drums.forEach { patch ->
                    lines += "${patch.instrument} ${patch.path}${patch.pan?.let { " pan=$it" } ?: ""}"
                }
                lines += ""
            }
        }
        return lines.joinToString("\n")
    }

    private fun commit(staging: Path, output: Path, overwrite: Boolean) {
        if (!Files.exists(output)) {
            move(staging, output)
            return
        }
        require(overwrite) {
            "Output directory already exists; pass --overwrite to replace generated files: $output"
        }

        val backup = output.parent.resolve(".${output.fileName}.backup-${UUID.randomUUID()}")
        Files.createDirectory(backup)
        val installed = mutableListOf<Path>()
        val backedUp = mutableListOf<Pair<Path, Path>>()
        var cleanupBackup = true
        try {
            Files.walk(staging).use { paths ->
                paths.filter { Files.isRegularFile(it) }
                    .sorted()
                    .forEach { source ->
                        val relative = staging.relativize(source)
                        val target = output.resolve(relative).normalize()
                        require(target.startsWith(output)) { "Generated output path escapes its directory." }
                        Files.createDirectories(target.parent)
                        if (Files.exists(target)) {
                            require(Files.isRegularFile(target)) {
                                "Cannot replace non-file output: $target"
                            }
                            val backupPath = backup.resolve(relative)
                            Files.createDirectories(backupPath.parent)
                            move(target, backupPath)
                            backedUp += target to backupPath
                        }
                        move(source, target)
                        installed.add(target)
                    }
            }
        } catch (error: IOException) {
            cleanupBackup = rollback(installed, backedUp, error)
            throw error
        } catch (error: RuntimeException) {
            cleanupBackup = rollback(installed, backedUp, error)
            throw error
        } finally {
            if (cleanupBackup && Files.exists(backup)) deleteTree(backup)
        }
    }

    private fun rollback(installed: List<Path>, backedUp: List<Pair<Path, Path>>, error: Exception): Boolean {
        for (path in installed.asReversed()) {
            try {
                Files.deleteIfExists(path)
            } catch (rollbackError: IOException) {
                error.addSuppressed(rollbackError)
            }
        }
        for ((target, backup) in backedUp.asReversed()) {
            try {
                Files.createDirectories(target.parent)
                move(backup, target)
            } catch (rollbackError: IOException) {
                error.addSuppressed(rollbackError)
            }
        }
        return error.suppressed.isEmpty()
    }

    private fun writeStagedFile(staging: Path, relativePath: String, contents: ByteArray) {
        val target = staging.resolve(relativePath).normalize()
        require(target.startsWith(staging)) { "Generated output path escapes its staging directory." }
        Files.createDirectories(target.parent)
        Files.write(target, contents, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)
    }

    private fun patchPath(
        bank: Int,
        type: String,
        instrument: Int,
        name: String,
        usedPaths: MutableSet<String>
    ): String {
        val slug = slugify(name).ifEmpty { "instrument" }
        var suffix = 0
        while (true) {
            val suffixText = if (suffix == 0) "" else "_$suffix"
            val path = "$bank/$type/${instrument.toString().padStart(3, '0')}_${slug}${suffixText}.pat"
            if (usedPaths.add(path)) return path
            suffix++
        }
    }

    private fun presetPan(preset: JsonValue.ObjectValue): Int? {
        return when (val value = preset.values["pan"]) {
            null, JsonValue.NullValue -> null
            is JsonValue.NumberValue -> {
                require(value.value.isFinite() && value.value % 1.0 == 0.0 && value.value in 0.0..127.0) {
                    "Preset pan must be an integer from 0 to 127, or null."
                }
                value.value.toInt()
            }
            else -> throw IllegalArgumentException("Preset pan must be an integer from 0 to 127, or null.")
        }
    }

    private fun exportDuration(preset: JsonValue.ObjectValue): Double {
        val duration = preset.number("duration")
        return if (!duration.isFinite() || duration <= 0.0) 0.25 else duration.coerceIn(0.05, 3.0)
    }

    private fun zoneSampleName(name: String, zone: Int): String =
        slugify(name).take(5) + zone.toString().padStart(2, '0')

    private fun move(source: Path, target: Path) {
        try {
            Files.move(source, target, StandardCopyOption.ATOMIC_MOVE)
        } catch (_: java.nio.file.AtomicMoveNotSupportedException) {
            Files.move(source, target)
        }
    }

    private fun deleteTree(path: Path) {
        Files.walkFileTree(path, object : SimpleFileVisitor<Path>() {
            override fun visitFile(file: Path, attrs: BasicFileAttributes): FileVisitResult {
                Files.delete(file)
                return FileVisitResult.CONTINUE
            }

            override fun postVisitDirectory(dir: Path, error: IOException?): FileVisitResult {
                if (error != null) throw error
                Files.delete(dir)
                return FileVisitResult.CONTINUE
            }
        })
    }

    private data class CollectionPatch(
        val bank: Int,
        val type: String,
        val instrument: Int,
        val name: String,
        val path: String,
        val pan: Int?
    )
}

private fun slugify(value: String): String =
    value.map { character ->
        if (character in 'A'..'Z' || character in 'a'..'z' || character in '0'..'9') character else '_'
    }.joinToString("")

private fun defaultCollectionPresetRoot(): Path {
    val projectRoot = Paths.get("JSGUS", "presets")
    return if (Files.isDirectory(projectRoot)) projectRoot else Paths.get("presets")
}
