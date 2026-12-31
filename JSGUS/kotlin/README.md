# Kotlin preset generator

This is a Kotlin/JVM implementation using only the JDK and Kotlin standard
library at runtime. It loads the existing JSON preset files, trims instrument
descriptions to 60 Unicode code points, renders melodic or drum samples, and
exports GUS `.pat` files.

## Build and run

With `kotlinc` installed, run from the repository root:

```powershell
$sources = Get-ChildItem .\JSGUS\kotlin\*.kt | ForEach-Object FullName
kotlinc $sources -include-runtime -d .\jsgus-generator.jar
java -jar .\jsgus-generator.jar gm 0 melodic 30 .\distortion.pat
```

The default preset root is `JSGUS\presets` when run from the repository root,
or `presets` when run from `JSGUS`.

## Export a complete collection

The batch command compiles the Kotlin sources and exports every melodic and
drum patch in every bank for one preset set:

```bat
JSGUS\kotlin\export-presets.bat gm
```

By default, files are written to
`JSGUS\kotlin\exports\gm-gus-patches`. Choose another preset set or output
directory with:

```bat
JSGUS\kotlin\export-presets.bat rock D:\exports\rock-gus-patches
```

An existing output directory is preserved unless `--overwrite` is supplied.
The exporter replaces only generated files and keeps unrelated files. Each
collection contains `timidity.cfg` and bank-specific paths such as
`0\tone\000_Acoustic_Grand_Piano.pat` and `0\drum\036_Bass_Drum_1.pat`.

To regenerate into an existing directory:

```bat
JSGUS\kotlin\export-presets.bat gm D:\exports\gm-gus-patches --overwrite
```

The equivalent CLI command is:

```powershell
java -jar .\jsgus-generator.jar export gm .\JSGUS\kotlin\exports\gm-gus-patches
```

## Use as a library

All generator and collection-export APIs are in the `jsgus` package and have
no runtime dependencies beyond the JDK and Kotlin standard library. Compile
the sources into a jar, then add it to another Kotlin/JVM application's
classpath:

```powershell
$sources = Get-ChildItem .\JSGUS\kotlin\*.kt | ForEach-Object FullName
kotlinc $sources -include-runtime -d .\jsgus-generator.jar
```

Generate an individual PAT in an application:

```kotlin
import java.nio.file.Files
import java.nio.file.Path
import jsgus.GenerateOptions
import jsgus.GeneratorOptions
import jsgus.ProjectPatchGenerator

val generator = ProjectPatchGenerator(
    GeneratorOptions(presetSetId = "gm", bank = 0)
)
val patBytes = generator.generatePat(GenerateOptions(program = 30))
Files.write(Path.of("distortion.pat"), patBytes)
```

Or use the reusable collection API directly:

```kotlin
import java.nio.file.Path
import jsgus.ProjectPresetCollectionExporter

val result = ProjectPresetCollectionExporter().export(
    presetSetId = "gm",
    outputDirectory = Path.of("JSGUS/kotlin/exports/gm-gus-patches")
)
println("Exported ${result.patchCount} patches across ${result.bankCount} banks")
```

CLI arguments are:

```text
<preset-id> <bank> <melodic|drum> <program-or-note> <output.pat>
[pitch-from] [pitch-to] [sample-rate]
```

Collection export uses:

```text
export <preset-id> <output-directory> [--overwrite]
```

For example, export drum note 36 with an explicit sample rate:

```powershell
java -jar .\jsgus-generator.jar gm 0 drum 36 .\bass-drum.pat 0 127 22050
```

## Kotlin API

Use `ProjectPatchGenerator` directly when the CLI options are insufficient:

```kotlin
val generator = ProjectPatchGenerator(
    GeneratorOptions(presetSetId = "gm", bank = 0)
)
val result = generator.generate(
    GenerateOptions(program = 30, pitchFrom = 40, pitchTo = 90)
)
val patBytes = result.encodePat()
```

Pass a custom `presetRoot` in `GeneratorOptions` to load presets from another
directory. `GusPatchEncoder.encode` also accepts a `GeneratedPatch` assembled
from custom `PatchSample` values.

## C/WASM comparison

The PAT sample-rate field is written in Hz, and default drum root frequencies
are rounded to whole Hz to match the C/WASM generator. The Kotlin renderer is
not yet PCM-identical: at 22,050 Hz with seed 1, Piano 0, Distortion Guitar 30,
and Bass Drum 1 had matching file lengths and non-creator header fields, but
PCM RMSEs were about 427, 639, and 79 on signed 16-bit samples, respectively.
The creator label remains Kotlin-specific.
