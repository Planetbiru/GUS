# Export GUS Presets

`export-gus-preset.php` builds TiMidity++ Gravis Ultrasound (`.pat`) patches from a preset directory containing `melodic.json` and `drum.json`.

## Requirements

- PHP CLI 8.0 or later.
- The PHP `ZipArchive` extension is required only when using ZIP output (`-z`).

Run the commands below from the `JSGUS` directory, or provide an absolute path to the script.

## Choose an output mode

Create a ZIP archive:

```powershell
php export-gus-preset.php "presets\gm" -z "output\gm-gus-patches.zip"
```

Write the package directly into a directory:

```powershell
php export-gus-preset.php "presets\gm" -d "output\gm-gus-patches"
```

The direct-output directory is created if it does not exist. Its parent directory must already exist. An existing empty directory can be used without `--overwrite`.

Both the preset directory and the output file or directory can be specified using absolute or relative paths. Relative paths are resolved from the current working directory, not from the script's location.

For example, from `D:\MagicServer\www\GUSMalik\JSGUS`:

```powershell
php export-gus-preset.php "presets\gm" -d "D:\MagicServer\www\cipta-lagu\composer\gus-patch"
```

## Overwrite existing output

Add `--overwrite` to replace an existing ZIP file or matching files in an output directory:

```powershell
php export-gus-preset.php "presets\gm" -z "output\gm-gus-patches.zip" --overwrite
php export-gus-preset.php "presets\gm" -d "output\gm-gus-patches" --overwrite
```

For directory output, matching generated files are replaced; unrelated files in the destination are preserved. Without `--overwrite`, a non-empty output directory or an existing ZIP file is rejected.

Use `-d` when the destination is a directory. A positional destination is interpreted as ZIP output for compatibility with the earlier command format.

## Optional filters

Export one melodic program, one drum note, or both. MIDI program and drum-note numbers must be from 0 to 127:

```powershell
php export-gus-preset.php "presets\gm" -d "output\gm-piano" --program=0
php export-gus-preset.php "presets\gm" -z "output\gm-splash.zip" --drum-note=55
php export-gus-preset.php "presets\gm" -d "output\gm-selection" --program=0 --drum-note=55
```

## Output contents

The output contains bank-specific `tone` and `drum` folders with `.pat` files, plus:

- `manifest.json` — exported bank and instrument details.
- `timidity.cfg` — TiMidity++ configuration.
- `README.txt` — package contents and usage instructions.

## Help

```powershell
php export-gus-preset.php --help
```

## Hash-based export

`export-gus-preset-hash.php` (also available as `export-gus-preset2.php`) caches a canonical preset hash in SQLite:

```powershell
php export-gus-preset-hash.php "presets\gm" -d "output\gm-gus-patches" --overwrite
```

The default cache is `<preset-directory>\.gus-preset-hashes.sqlite3`. Use `--hash-db=<sqlite-path>` to choose another database:

```powershell
php export-gus-preset-hash.php "presets\gm" -d "output\gm-gus-patches" --overwrite --hash-db="cache\preset-hashes.sqlite3"
```

Each bank, instrument type, and instrument number has an independent cache record. Its effective preset object is recursively sorted by object key, serialized as minimized JSON, and hashed with SHA-256. A PAT is rendered only when that instrument record is missing, its hash changed, or the PAT file/archive entry is missing. Other unchanged PAT files are copied or left in place. `manifest.json` and `timidity.cfg` are always regenerated.

The cache hash includes the master gain of the melodic or drum collection and
the effective gain of the individual instrument. A master-gain change updates
the hash for every instrument in that collection. A change to one instrument
gain updates only that instrument's cache record and PAT.

## Per-register decay

Melodic instrument presets may define `lowRegisterDecay` alongside `envelope`.
It sets the envelope decay used in the low register. The renderer blends it
with `envelope.decay` from C3 (MIDI note 48) through C4 (MIDI note 60), using
the same smooth transition as `lowRegisterHarmonics`; notes at or below C3
use `lowRegisterDecay`, and notes at or above C4 use `envelope.decay`.
If omitted, the existing envelope decay is unchanged.
