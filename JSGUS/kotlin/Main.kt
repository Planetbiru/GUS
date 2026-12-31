package jsgus

import java.io.IOException
import java.nio.file.Files
import java.nio.file.Path
import kotlin.system.exitProcess

fun main(args: Array<String>) {
    if (args.firstOrNull() == "export") {
        if (args.size !in 3..4 || (args.size == 4 && args[3] != "--overwrite")) {
            System.err.println(
                "Usage: jsgus export <preset-id> <output-directory> [--overwrite]"
            )
            exitProcess(2)
        }
        try {
            val result = ProjectPresetCollectionExporter().export(
                presetSetId = args[1],
                outputDirectory = Path.of(args[2]),
                overwrite = args.getOrNull(3) == "--overwrite"
            )
            println(
                "Exported ${result.patchCount} patches across ${result.bankCount} banks " +
                    "to ${result.outputDirectory}"
            )
        } catch (error: IllegalArgumentException) {
            System.err.println(error.message)
            exitProcess(1)
        } catch (error: IllegalStateException) {
            System.err.println(error.message)
            exitProcess(1)
        } catch (error: IOException) {
            System.err.println("Could not write preset collection: ${error.message}")
            exitProcess(1)
        }
        return
    }

    if (args.size !in 5..8) {
        System.err.println(
            "Usage:\n" +
                "  jsgus <preset-id> <bank> <melodic|drum> <program-or-note> " +
                "<output.pat> [pitch-from] [pitch-to] [sample-rate]\n" +
                "  jsgus export <preset-id> <output-directory> [--overwrite]"
        )
        exitProcess(2)
    }

    try {
        val presetId = args[0]
        val bank = args[1].toInt()
        val isDrum = when (args[2].lowercase()) {
            "melodic" -> false
            "drum" -> true
            else -> throw IllegalArgumentException("Instrument type must be 'melodic' or 'drum'.")
        }
        val program = args[3].toInt()
        val outputPath = Path.of(args[4]).toAbsolutePath().normalize()
        val pitchFrom = args.getOrNull(5)?.toInt() ?: 0
        val pitchTo = args.getOrNull(6)?.toInt() ?: 127
        val sampleRate = args.getOrNull(7)?.toInt() ?: 22050
        val generator = ProjectPatchGenerator(
            GeneratorOptions(
                sampleRate = sampleRate,
                presetSetId = presetId,
                bank = bank
            )
        )
        val result = generator.generate(
            GenerateOptions(
                isDrum = isDrum,
                program = program,
                pitchFrom = pitchFrom,
                pitchTo = pitchTo
            )
        )
        outputPath.parent?.let(Files::createDirectories)
        Files.write(outputPath, result.encodePat())
        println("Exported ${result.name} to $outputPath")
    } catch (error: IllegalArgumentException) {
        System.err.println(error.message)
        exitProcess(1)
    }
}
