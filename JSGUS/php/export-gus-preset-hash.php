<?php

declare(strict_types=1);

require_once __DIR__ . DIRECTORY_SEPARATOR . 'ProjectPatchGenerator.php';

function gus_export_read_json(string $path): array
{
    if (!is_file($path) || !is_readable($path)) {
        throw new RuntimeException("Preset file is missing or unreadable: {$path}");
    }

    $contents = file_get_contents($path);
    if ($contents === false) {
        throw new RuntimeException("Could not read preset file: {$path}");
    }

    try {
        $decoded = json_decode($contents, true, 512, JSON_THROW_ON_ERROR);
    } catch (JsonException $error) {
        throw new RuntimeException("Preset JSON is invalid: {$path}", 0, $error);
    }

    if (!is_array($decoded)) {
        throw new RuntimeException("Preset JSON must contain an object: {$path}");
    }

    return $decoded;
}

function gus_export_index_banks(array $presetSet, string $fileType): array
{
    if (isset($presetSet['instruments']) && is_array($presetSet['instruments'])) {
        return [0 => $presetSet];
    }

    if (!isset($presetSet['banks']) || !is_array($presetSet['banks'])) {
        throw new RuntimeException("The {$fileType} preset must contain a banks array.");
    }

    $banks = [];
    foreach ($presetSet['banks'] as $bank) {
        if (!is_array($bank) || !is_int($bank['bank'] ?? null) || $bank['bank'] < 0) {
            throw new RuntimeException("The {$fileType} preset contains an invalid bank.");
        }
        if (isset($banks[$bank['bank']])) {
            throw new RuntimeException("The {$fileType} preset contains a duplicate bank number.");
        }
        $banks[$bank['bank']] = $bank;
    }

    ksort($banks, SORT_NUMERIC);
    return $banks;
}

function gus_export_default_duration(array $preset): float
{
    $duration = $preset['duration'] ?? null;
    if (!is_numeric($duration) || !is_finite((float)$duration) || (float)$duration <= 0) {
        return 0.25;
    }

    return min(3.0, max(0.05, (float)$duration));
}

function gus_export_resolve_path_argument(string $path): string
{
    if (preg_match('/^(?:[A-Za-z]:[\\\\\/]|\\\\\\\\|\/)/', $path) === 1) {
        return $path;
    }

    $workingDirectory = getcwd();
    if ($workingDirectory === false) {
        throw new RuntimeException('Could not determine the current working directory.');
    }

    return $workingDirectory . DIRECTORY_SEPARATOR . $path;
}

function gus_export_sort_object_keys(mixed $value): mixed
{
    if (!is_array($value)) {
        return $value;
    }

    $sorted = [];
    if (!array_is_list($value)) {
        $keys = array_keys($value);
        usort($keys, static fn($left, $right): int => strcmp((string)$left, (string)$right));
        foreach ($keys as $key) {
            $sorted[$key] = gus_export_sort_object_keys($value[$key]);
        }
        return $sorted;
    }

    foreach ($value as $item) {
        $sorted[] = gus_export_sort_object_keys($item);
    }
    return $sorted;
}

function gus_export_open_hash_database(string $path): PDO
{
    $parent = dirname($path);
    if (!is_dir($parent) && !mkdir($parent, 0777, true) && !is_dir($parent)) {
        throw new RuntimeException("Could not create hash database directory: {$parent}");
    }

    $database = new PDO('sqlite:' . $path);
    $database->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $database->exec(
        'CREATE TABLE IF NOT EXISTS preset_hashes (
            cache_key TEXT PRIMARY KEY,
            preset_hash TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )'
    );
    return $database;
}

function gus_export_instrument_hash(
    int $bankNumber,
    string $type,
    int $instrumentNumber,
    array $instrumentPreset,
    float $masterGain,
    float $instrumentGain
): string {
    unset($instrumentPreset['pan']);
    $payload = gus_export_sort_object_keys([
        'bank' => $bankNumber,
        'type' => $type,
        'instrument' => $instrumentNumber,
        'masterGain' => $masterGain,
        'instrumentGain' => $instrumentGain,
        'instrumentPreset' => $instrumentPreset,
        'sampleRate' => 22050,
    ]);
    $json = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    return hash('sha256', $json);
}

function gus_export_instrument_cache_key(
    int $bankNumber,
    string $type,
    int $instrumentNumber
): string {
    return "{$bankNumber}:{$type}:{$instrumentNumber}";
}

function gus_export_read_preset_hash(PDO $database, string $cacheKey): ?string
{
    $statement = $database->prepare('SELECT preset_hash FROM preset_hashes WHERE cache_key = :cache_key');
    $statement->execute(['cache_key' => $cacheKey]);
    $hash = $statement->fetchColumn();
    return is_string($hash) && $hash !== '' ? $hash : null;
}

function gus_export_write_preset_hash(PDO $database, string $cacheKey, string $presetHash): void
{
    $statement = $database->prepare(
        'INSERT INTO preset_hashes (cache_key, preset_hash, updated_at)
         VALUES (:cache_key, :preset_hash, :updated_at)
         ON CONFLICT(cache_key) DO UPDATE SET
            preset_hash = excluded.preset_hash,
            updated_at = excluded.updated_at'
    );
    $statement->execute([
        'cache_key' => $cacheKey,
        'preset_hash' => $presetHash,
        'updated_at' => gmdate('c'),
    ]);
}

function gus_export_output_pat_exists(
    string $outputMode,
    ?string $destinationDirectory,
    ?string $outputPath,
    string $relativePath
): bool {
    if ($outputMode === 'directory') {
        return $destinationDirectory !== null
            && is_file($destinationDirectory . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $relativePath));
    }

    if ($outputMode === 'zip' && $outputPath !== null && is_file($outputPath)) {
        $zip = new ZipArchive();
        if ($zip->open($outputPath) === true) {
            $exists = $zip->locateName($relativePath) !== false;
            $zip->close();
            return $exists;
        }
    }

    return false;
}

function gus_export_copy_existing_zip_pat(
    ZipArchive $targetZip,
    string $outputPath,
    string $relativePath
): bool {
    if (!is_file($outputPath)) {
        return false;
    }

    $sourceZip = new ZipArchive();
    if ($sourceZip->open($outputPath) !== true) {
        return false;
    }
    $contents = $sourceZip->getFromName($relativePath);
    $sourceZip->close();
    if ($contents === false) {
        return false;
    }

    return $targetZip->addFromString($relativePath, $contents);
}

function gus_export_remove_tree(string $path): void
{
    if (!is_dir($path)) {
        return;
    }

    $iterator = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($path, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::CHILD_FIRST
    );
    foreach ($iterator as $entry) {
        $entryPath = $entry->getPathname();
        if ($entry->isDir() && !$entry->isLink()) {
            if (!rmdir($entryPath)) {
                throw new RuntimeException("Could not remove temporary directory: {$entryPath}");
            }
        } elseif (!unlink($entryPath)) {
            throw new RuntimeException("Could not remove temporary file: {$entryPath}");
        }
    }

    if (!rmdir($path)) {
        throw new RuntimeException("Could not remove temporary directory: {$path}");
    }
}

function gus_export_commit_directory(string $stagingDirectory, string $outputDirectory, bool $overwrite): void
{
    if (!file_exists($outputDirectory) && !is_link($outputDirectory)) {
        if (!rename($stagingDirectory, $outputDirectory)) {
            throw new RuntimeException("Could not move output into place: {$outputDirectory}");
        }
        return;
    }
    if (!is_dir($outputDirectory)) {
        throw new RuntimeException("Output path is not a directory: {$outputDirectory}");
    }

    $backupDirectory = $stagingDirectory . '.backup';
    $backedUpFiles = [];
    $installedFiles = [];
    $createdDirectories = [];
    try {
        $iterator = new RecursiveIteratorIterator(
            new RecursiveDirectoryIterator($stagingDirectory, FilesystemIterator::SKIP_DOTS),
            RecursiveIteratorIterator::LEAVES_ONLY
        );
        foreach ($iterator as $entry) {
            if (!$entry->isFile()) {
                continue;
            }

            $sourcePath = $entry->getPathname();
            $relativePath = substr(
                $sourcePath,
                strlen(rtrim($stagingDirectory, DIRECTORY_SEPARATOR)) + 1
            );
            $targetPath = $outputDirectory . DIRECTORY_SEPARATOR . $relativePath;
            $targetDirectory = dirname($targetPath);
            $missingDirectories = [];
            while ($targetDirectory !== $outputDirectory && !is_dir($targetDirectory)) {
                $missingDirectories[] = $targetDirectory;
                $parentDirectory = dirname($targetDirectory);
                if ($parentDirectory === $targetDirectory) {
                    throw new RuntimeException("Could not resolve output directory for: {$relativePath}");
                }
                $targetDirectory = $parentDirectory;
            }
            if (!is_dir($targetDirectory)) {
                throw new RuntimeException("Output directory is unavailable: {$outputDirectory}");
            }
            foreach (array_reverse($missingDirectories) as $directory) {
                if (!mkdir($directory) && !is_dir($directory)) {
                    throw new RuntimeException("Could not create output subdirectory: {$directory}");
                }
                $createdDirectories[] = $directory;
            }

            if (is_dir($targetPath)) {
                throw new RuntimeException("Cannot replace output file with a directory: {$targetPath}");
            }
            if (file_exists($targetPath) || is_link($targetPath)) {
                if (!$overwrite) {
                    throw new RuntimeException("Output file already exists: {$targetPath}");
                }
                $backupPath = $backupDirectory . DIRECTORY_SEPARATOR . $relativePath;
                $backupParent = dirname($backupPath);
                if (!is_dir($backupParent) && !mkdir($backupParent, 0777, true) && !is_dir($backupParent)) {
                    throw new RuntimeException("Could not create backup directory: {$backupParent}");
                }
                if (!rename($targetPath, $backupPath)) {
                    throw new RuntimeException("Could not back up existing output file: {$targetPath}");
                }
                $backedUpFiles[] = [$targetPath, $backupPath];
            }

            if (!rename($sourcePath, $targetPath)) {
                throw new RuntimeException("Could not install output file: {$targetPath}");
            }
            $installedFiles[] = $targetPath;
        }
    } catch (Throwable $error) {
        $rollbackFailures = [];
        foreach (array_reverse($installedFiles) as $path) {
            if ((file_exists($path) || is_link($path)) && !unlink($path)) {
                $rollbackFailures[] = "could not remove {$path}";
            }
        }
        foreach (array_reverse($backedUpFiles) as [$targetPath, $backupPath]) {
            if ((file_exists($backupPath) || is_link($backupPath))
                && !file_exists($targetPath) && !is_link($targetPath)
                && !rename($backupPath, $targetPath)) {
                $rollbackFailures[] = "could not restore {$targetPath}; backup remains at {$backupPath}";
            }
        }
        foreach (array_reverse($createdDirectories) as $directory) {
            if (is_dir($directory)) {
                $entries = scandir($directory);
                if ($entries !== false && count(array_diff($entries, ['.', '..'])) === 0) {
                    rmdir($directory);
                }
            }
        }
        if ($rollbackFailures) {
            throw new RuntimeException(
                $error->getMessage() . ' Rollback incomplete: ' . implode('; ', $rollbackFailures),
                0,
                $error
            );
        }
        if (is_dir($backupDirectory)) {
            try {
                gus_export_remove_tree($backupDirectory);
            } catch (Throwable $cleanupError) {
                fwrite(STDERR, 'Warning: ' . $cleanupError->getMessage() . "\n");
            }
        }
        throw $error;
    }

    foreach ([$backupDirectory, $stagingDirectory] as $temporaryDirectory) {
        if (is_dir($temporaryDirectory)) {
            try {
                gus_export_remove_tree($temporaryDirectory);
            } catch (Throwable $cleanupError) {
                fwrite(STDERR, 'Warning: ' . $cleanupError->getMessage() . "\n");
            }
        }
    }
}

function gus_export_pan(array $preset): ?int
{
    if (!array_key_exists('pan', $preset) || $preset['pan'] === null) {
        return null;
    }

    if (!is_int($preset['pan']) || $preset['pan'] < 0 || $preset['pan'] > 127) {
        throw new RuntimeException('Preset pan must be an integer from 0 to 127, or null.');
    }

    return $preset['pan'];
}

function gus_export_build_timidity_config(array $banks, array $patches, string $sampleRateLabel): string
{
    $lines = [
        '# TiMidity++ Configuration File',
        '# Generated by the PHP GUS Patch exporter',
        '# Samples are generated algorithmically from the supplied presets.',
        '# No samples from third-party sources',
        '# Visit: https://composer.planetbiru.com',
        "# Sample rate: {$sampleRateLabel}",
        '',
        'dir .',
        '',
    ];

    foreach ($banks as $bank) {
        $melodic = array_values(array_filter(
            $patches,
            static fn(array $patch): bool => $patch['bank'] === $bank['bankNumber'] && $patch['type'] === 'tone'
        ));
        if ($melodic) {
            $lines[] = "# ---- Bank {$bank['bankNumber']} melodic ----";
            $lines[] = "bank {$bank['bankNumber']}";
            foreach ($melodic as $patch) {
                $lines[] = $patch['instrument'] . ' ' . $patch['filePath']
                    . (isset($patch['pan']) ? ' pan=' . $patch['pan'] : '');
            }
            $lines[] = '';
        }

        $drums = array_values(array_filter(
            $patches,
            static fn(array $patch): bool => $patch['bank'] === $bank['bankNumber'] && $patch['type'] === 'drum'
        ));
        if ($drums) {
            $lines[] = "# ---- Drumset {$bank['bankNumber']} ----";
            $lines[] = "drumset {$bank['bankNumber']}";
            foreach ($drums as $patch) {
                $lines[] = $patch['instrument'] . ' ' . $patch['filePath']
                    . (isset($patch['pan']) ? ' pan=' . $patch['pan'] : '');
            }
            $lines[] = '';
        }
    }

    return implode("\n", $lines);
}

function gus_export_build_readme(string $sampleRateLabel, array $banks, int $patchCount, bool $isZip): string
{
    $contents = [];
    foreach ($banks as $bank) {
        $contents[] = "  {$bank['bankNumber']}/";
        if ($bank['melodicCount'] > 0) {
            $contents[] = "    tone/  {$bank['melodicCount']} melodic patches";
        }
        if ($bank['drumCount'] > 0) {
            $contents[] = "    drum/  {$bank['drumCount']} drum patches";
        }
    }

    return implode("\n", [
        'GUS Patch Generator - Output Package',
        '=====================================',
        '',
        "Sample rate : {$sampleRateLabel}",
        'Format      : Gravis Ultrasound Patch (.pat, 16-bit signed PCM, little-endian)',
        "PAT files   : {$patchCount}",
        '',
        'Package contents:',
        '  timidity.cfg   TiMidity++ configuration',
        '  manifest.json  Bank, type, instrument, and file-path details',
        '  README.txt     This file',
        '  <bank>/        Bank-specific tone/ and drum/ patch folders:',
        ...$contents,
        '',
        'Usage with TiMidity++:',
        $isZip
            ? '  1. Extract the entire ZIP into one folder.'
            : '  1. Change to this directory.',
        '  2. Run: timidity -c timidity.cfg song.mid',
        '  3. To render WAV: timidity -c timidity.cfg -Ow -o out.wav song.mid',
        '',
        'Patches are generated from the supplied preset JSON files; no recorded samples are included.',
        '',
    ]);
}

function gus_export_run(array $arguments): int
{
    if (count($arguments) < 2 || in_array($arguments[1], ['-h', '--help'], true)) {
        fwrite(STDOUT, "Usage:\n");
        fwrite(STDOUT, "  php export-gus-preset-hash.php <preset-directory> -z <output.zip> [--overwrite] [--program=N] [--drum-note=N] [--hash-db=<sqlite-path>]\n");
        fwrite(STDOUT, "  php export-gus-preset-hash.php <preset-directory> -d <output-directory> [--overwrite] [--program=N] [--drum-note=N] [--hash-db=<sqlite-path>]\n");
        fwrite(STDOUT, "Paths may be absolute or relative to the current working directory.\n");
        fwrite(STDOUT, "ZIP is the default when the destination option is omitted; a legacy [output.zip] argument is also accepted.\n");
        fwrite(STDOUT, "--overwrite replaces matching output files while preserving unrelated files in a destination directory.\n");
        fwrite(STDOUT, "Examples:\n");
        fwrite(STDOUT, "  php export-gus-preset-hash.php presets\\gm -z gm-gus-patches.zip\n");
        fwrite(STDOUT, "  php export-gus-preset-hash.php presets\\gm -d output\\gm-gus-patches --overwrite\n");
        return count($arguments) < 2 ? 2 : 0;
    }

    $presetDirectory = realpath($arguments[1]);
    if ($presetDirectory === false || !is_dir($presetDirectory)) {
        throw new RuntimeException("Preset directory does not exist: {$arguments[1]}");
    }

    $melodicSet = gus_export_read_json($presetDirectory . DIRECTORY_SEPARATOR . 'melodic.json');
    $drumSet = gus_export_read_json($presetDirectory . DIRECTORY_SEPARATOR . 'drum.json');
    $melodicBanks = gus_export_index_banks($melodicSet, 'melodic');
    $drumBanks = gus_export_index_banks($drumSet, 'drum');
    if (!$melodicBanks || !$drumBanks) {
        throw new RuntimeException('Melodic and drum presets must each define at least one bank.');
    }
    $bankNumbers = array_values(array_unique(array_merge(
        array_keys($melodicBanks),
        array_keys($drumBanks)
    )));
    sort($bankNumbers, SORT_NUMERIC);
    if (!$bankNumbers) {
        throw new RuntimeException('No preset banks are available to export.');
    }

    $seedMelodicBankNumber = null;
    foreach ($melodicBanks as $bankNumber => $bank) {
        if (count($bank['instruments'] ?? []) === 128) {
            $seedMelodicBankNumber = (int)$bankNumber;
            break;
        }
    }
    if ($seedMelodicBankNumber === null) {
        throw new RuntimeException('At least one melodic bank must define all programs from 0 to 127.');
    }
    $seedMelodicBank = InstrumentLibrary::resolvePresetBank($melodicSet, $seedMelodicBankNumber);
    $seedDrumBankNumber = (int)array_key_first($drumBanks);
    $seedDrumBank = InstrumentLibrary::resolvePresetBank($drumSet, $seedDrumBankNumber);

    $programFilter = null;
    $drumNoteFilter = null;
    $outputMode = null;
    $outputArgument = null;
    $overwrite = false;
    $hashDatabaseArgument = null;
    for ($index = 2; $index < count($arguments); $index++) {
        $argument = $arguments[$index];
        if (preg_match('/^--program=(\d+)$/', $argument, $matches)) {
            $programFilter = (int)$matches[1];
        } elseif (preg_match('/^--drum-note=(\d+)$/', $argument, $matches)) {
            $drumNoteFilter = (int)$matches[1];
        } elseif (preg_match('/^--hash-db=(.+)$/', $argument, $matches)) {
            $hashDatabaseArgument = $matches[1];
        } elseif ($argument === '--overwrite') {
            $overwrite = true;
        } elseif ($argument === '-z' || $argument === '-d') {
            if ($outputMode !== null || $outputArgument !== null) {
                throw new InvalidArgumentException('Choose only one output destination.');
            }
            $destination = $arguments[$index + 1] ?? null;
            if ($destination === null || in_array($destination, ['-z', '-d'], true)
                || str_starts_with($destination, '--')) {
                throw new InvalidArgumentException("Option {$argument} requires a destination path.");
            }
            $outputMode = $argument === '-z' ? 'zip' : 'directory';
            $outputArgument = $destination;
            $index++;
        } elseif (str_starts_with($argument, '-')) {
            throw new InvalidArgumentException("Unknown option: {$argument}");
        } elseif ($outputArgument === null) {
            $outputMode = 'zip';
            $outputArgument = $argument;
        } else {
            throw new InvalidArgumentException("Unexpected argument: {$argument}");
        }
    }
    if ($outputMode === null) {
        $outputMode = 'zip';
    }
    if (($programFilter !== null && $programFilter > 127) || ($drumNoteFilter !== null && $drumNoteFilter > 127)) {
        throw new InvalidArgumentException('Program and drum note filters must be from 0 to 127.');
    }
    if ($outputMode === 'zip' && !class_exists(ZipArchive::class)) {
        throw new RuntimeException('The PHP ZipArchive extension is required for ZIP output.');
    }

    $outputArgument = $outputArgument
        ?? (basename($presetDirectory) . '-gus-patches.zip');
    $requestedOutputPath = gus_export_resolve_path_argument($outputArgument);
    $outputParentDirectory = realpath(dirname($requestedOutputPath));
    if ($outputParentDirectory === false || !is_dir($outputParentDirectory)) {
        throw new RuntimeException('Output parent directory does not exist.');
    }
    $outputPath = $outputParentDirectory . DIRECTORY_SEPARATOR . basename($requestedOutputPath);
    $destinationDirectory = null;
    if ($outputMode === 'zip') {
        if (is_dir($outputPath)) {
            throw new RuntimeException("ZIP output path is a directory; use -d for direct output: {$outputPath}");
        }
        if ((file_exists($outputPath) || is_link($outputPath)) && !$overwrite) {
            throw new RuntimeException("Output already exists; choose a different path: {$outputPath}");
        }
    } else {
        if ((file_exists($outputPath) || is_link($outputPath)) && !is_dir($outputPath)) {
            throw new RuntimeException("Output path is not a directory: {$outputPath}");
        }
        if (is_dir($outputPath)) {
            if (!$overwrite) {
                $entries = scandir($outputPath);
                if ($entries === false) {
                    throw new RuntimeException("Could not read output directory: {$outputPath}");
                }
                if (count(array_diff($entries, ['.', '..'])) > 0) {
                    throw new RuntimeException("Output directory must be empty unless --overwrite is specified: {$outputPath}");
                }
            }
            $destinationDirectory = realpath($outputPath);
        } else {
            $destinationDirectory = $outputPath;
        }
    }

    $hashDatabasePath = $hashDatabaseArgument === null
        ? $presetDirectory . DIRECTORY_SEPARATOR . '.gus-preset-hashes.sqlite3'
        : gus_export_resolve_path_argument($hashDatabaseArgument);
    $hashDatabase = gus_export_open_hash_database($hashDatabasePath);

    $temporaryPath = null;
    $backupPath = null;
    $zip = null;
    $zipOpen = false;
    $outputDirectory = null;
    $stagingDirectory = null;
    $writtenOutputFiles = [];
    $createdOutputDirectories = [];
    try {
        if ($outputMode === 'zip') {
            $temporaryPath = $outputPath . '.tmp.' . bin2hex(random_bytes(6));
            $zip = new ZipArchive();
            if ($zip->open($temporaryPath, ZipArchive::CREATE) !== true) {
                throw new RuntimeException("Could not create ZIP archive: {$temporaryPath}");
            }
            $zipOpen = true;
        } else {
            $stagingDirectory = $destinationDirectory . '.tmp.' . bin2hex(random_bytes(6));
            if (!mkdir($stagingDirectory)) {
                throw new RuntimeException("Could not create temporary output directory: {$stagingDirectory}");
            }
            $outputDirectory = $stagingDirectory;
        }

        $writeOutputFile = static function (string $path, string $contents) use (
            $outputMode,
            $zip,
            $outputDirectory,
            &$writtenOutputFiles,
            &$createdOutputDirectories
        ): void {
            if ($outputMode === 'zip') {
                if (!$zip->addFromString($path, $contents)) {
                    throw new RuntimeException("Could not add output file to ZIP: {$path}");
                }
                return;
            }

            $relativePath = str_replace('/', DIRECTORY_SEPARATOR, $path);
            $targetPath = $outputDirectory . DIRECTORY_SEPARATOR . $relativePath;
            $targetDirectory = dirname($targetPath);
            $missingDirectories = [];
            while (!is_dir($targetDirectory)) {
                if ($targetDirectory === $outputDirectory) {
                    throw new RuntimeException("Output directory is unavailable: {$outputDirectory}");
                }
                $missingDirectories[] = $targetDirectory;
                $parentDirectory = dirname($targetDirectory);
                if ($parentDirectory === $targetDirectory) {
                    throw new RuntimeException("Could not resolve output directory for: {$path}");
                }
                $targetDirectory = $parentDirectory;
            }
            foreach (array_reverse($missingDirectories) as $directory) {
                if (!mkdir($directory) && !is_dir($directory)) {
                    throw new RuntimeException("Could not create output subdirectory: {$directory}");
                }
                $createdOutputDirectories[] = $directory;
            }

            $handle = fopen($targetPath, 'xb');
            if ($handle === false) {
                throw new RuntimeException("Could not create output file: {$targetPath}");
            }
            $writtenOutputFiles[] = $targetPath;
            try {
                $offset = 0;
                $length = strlen($contents);
                while ($offset < $length) {
                    $written = fwrite($handle, substr($contents, $offset));
                    if ($written === false || $written === 0) {
                        throw new RuntimeException("Could not write output file: {$targetPath}");
                    }
                    $offset += $written;
                }
            } finally {
                fclose($handle);
            }
        };

        $patches = [];
        $changedPatchCount = 0;
        $unchangedPatchCount = 0;
        $sampleRates = [22050 => true];
        $bankGroups = [];

        foreach ($bankNumbers as $bankNumber) {
            $hasMelodicBank = isset($melodicBanks[$bankNumber]);
            $hasDrumBank = isset($drumBanks[$bankNumber]);
            $bankMelodic = $hasMelodicBank
                ? InstrumentLibrary::resolvePresetBank($melodicSet, $bankNumber)
                : $seedMelodicBank;
            $drumBank = $hasDrumBank
                ? InstrumentLibrary::resolvePresetBank($drumSet, $bankNumber)
                : $seedDrumBank;
            $melodicPrograms = $hasMelodicBank ? $bankMelodic['instruments'] : [];
            $drumPrograms = $hasDrumBank ? $drumBank['instruments'] : [];

            $mergedMelodic = [];
            foreach ($seedMelodicBank['instruments'] as $instrument) {
                if (!is_array($instrument) || !is_int($instrument['program'] ?? null)) {
                    throw new RuntimeException('The complete melodic bank contains an invalid program.');
                }
                $mergedMelodic[$instrument['program']] = $instrument;
            }
            foreach ($melodicPrograms as $instrument) {
                if (!is_array($instrument) || !is_int($instrument['program'] ?? null)) {
                    throw new RuntimeException("Melodic bank {$bankNumber} contains an invalid program.");
                }
                $mergedMelodic[$instrument['program']] = $instrument;
            }
            ksort($mergedMelodic, SORT_NUMERIC);
            $generatorMelodicBank = $bankMelodic;
            $generatorMelodicBank['instruments'] = array_values($mergedMelodic);

            foreach ($drumBank['instruments'] as &$drum) {
                $drumPreset = gus_array($drum['preset'] ?? []);
                $drumPreset['duration'] = gus_export_default_duration($drumPreset);
                $drum['preset'] = $drumPreset;
            }
            unset($drum);

            $generator = new ProjectPatchGenerator([
                'sampleRate' => 22050,
                'duration' => 0.25,
                'melodicPresets' => $generatorMelodicBank,
                'drumPresets' => $drumBank,
            ]);
            $bankName = (string)($melodicBanks[$bankNumber]['name'] ?? $drumBanks[$bankNumber]['name'] ?? "Bank {$bankNumber}");
            $bankGroup = [
                'bankNumber' => $bankNumber,
                'bankName' => $bankName,
                'melodicCount' => 0,
                'drumCount' => 0,
            ];
            $usedPaths = [];

            usort($melodicPrograms, static fn(array $left, array $right): int => (int)$left['program'] <=> (int)$right['program']);
            foreach ($melodicPrograms as $program) {
                $id = (int)$program['program'];
                if ($programFilter !== null && $id !== $programFilter) continue;
                $instrument = $generator->library->findMelodic($id);
                if ($instrument === null) {
                    throw new RuntimeException("Melodic preset {$id} is unavailable in bank {$bankNumber}.");
                }
                $name = (string)$instrument['name'];
                $preset = gus_array($instrument['preset']);
                $filename = sprintf('%03d_%s.pat', $id, $generator->slugify($name) ?: 'instrument');
                $path = "{$bankNumber}/tone/{$filename}";
                $suffix = 1;
                while (isset($usedPaths[$path])) {
                    $filename = sprintf('%03d_%s_%d.pat', $id, $generator->slugify($name) ?: 'instrument', $suffix++);
                    $path = "{$bankNumber}/tone/{$filename}";
                }
                $usedPaths[$path] = true;

                $instrumentHash = gus_export_instrument_hash(
                    $bankNumber,
                    'tone',
                    $id,
                    $preset,
                    is_numeric($melodicSet['gain'] ?? null) ? (float)$melodicSet['gain'] : 0.0,
                    is_numeric($preset['gain'] ?? null) ? (float)$preset['gain'] : 1.0
                );
                $instrumentCacheKey = gus_export_instrument_cache_key($bankNumber, 'tone', $id);
                $previousInstrumentHash = gus_export_read_preset_hash($hashDatabase, $instrumentCacheKey);
                $patExists = gus_export_output_pat_exists(
                    $outputMode,
                    $destinationDirectory,
                    $outputPath,
                    $path
                );
                $generatePat = $previousInstrumentHash !== $instrumentHash || !$patExists;

                if ($generatePat) {
                    $generator->duration = gus_export_default_duration($preset);
                    $ranges = ProjectPatchGenerator::getPitchRanges(false, $id, $preset);
                    $samples = [];
                    foreach ($ranges as $zoneIndex => $range) {
                        $generated = $generator->generate([
                            'program' => $id,
                            'pitchFrom' => $range['pitchFrom'],
                            'pitchTo' => $range['pitchTo'],
                        ]);
                        $sample = $generated['patch']['instruments'][0]['layers'][0]['samples'][0] ?? null;
                        if (!is_array($sample)) {
                            throw new RuntimeException("Could not render melodic program {$id}, zone " . ($zoneIndex + 1) . '.');
                        }
                        $sample['name'] = substr($generator->slugify($name), 0, 5)
                            . str_pad((string)($zoneIndex + 1), 2, '0', STR_PAD_LEFT);
                        $sample['isLoop'] = (((int)$sample['modes'] & ProjectPatchGenerator::MODE_LOOP) !== 0);
                        $sample['sustainLoop'] = (((int)$sample['modes'] & ProjectPatchGenerator::MODE_SUSTAIN) !== 0);
                        $sample['loopStart'] = intdiv((int)$sample['loopStart'], 2);
                        $sample['loopEnd'] = intdiv((int)$sample['loopEnd'], 2);
                        $sample['sampleRateHzInHeader'] = true;
                        $sampleRates[(int)$sample['sampleRate']] = true;
                        $samples[] = $sample;
                    }

                    $patchName = substr($generator->slugify($name), 0, 15);
                    $binary = GusPatchEncoder::encode(['name' => $patchName, 'samples' => $samples]);
                    $writeOutputFile($path, $binary);
                    gus_export_write_preset_hash($hashDatabase, $instrumentCacheKey, $instrumentHash);
                } elseif ($outputMode === 'zip') {
                    if (!gus_export_copy_existing_zip_pat($zip, $outputPath, $path)) {
                        throw new RuntimeException("Could not preserve existing PAT archive entry: {$path}");
                    }
                }

                $patch = [
                    'bank' => $bankNumber,
                    'bankName' => $bankName,
                    'type' => 'tone',
                    'instrument' => $id,
                    'name' => $name,
                    'filePath' => $path,
                ];
                $pan = gus_export_pan($preset);
                if ($pan !== null) $patch['pan'] = $pan;
                $patches[] = $patch;
                $bankGroup['melodicCount']++;
                if ($generatePat) {
                    $changedPatchCount++;
                } else {
                    $unchangedPatchCount++;
                }
                fwrite(STDOUT, "Bank {$bankNumber} tone " . sprintf('%03d', $id) . " - {$name} - " . ($generatePat ? 'changed' : 'unchanged') . "\n");
            }

            usort($drumPrograms, static fn(array $left, array $right): int => (int)$left['note'] <=> (int)$right['note']);
            foreach ($drumPrograms as $program) {
                $id = (int)$program['note'];
                if ($drumNoteFilter !== null && $id !== $drumNoteFilter) continue;
                $instrument = $generator->library->findDrum($id);
                if ($instrument === null) {
                    throw new RuntimeException("Drum preset {$id} is unavailable in bank {$bankNumber}.");
                }
                $name = (string)$instrument['name'];
                $preset = gus_array($instrument['preset']);
                $filename = sprintf('%03d_%s.pat', $id, $generator->slugify($name) ?: 'instrument');
                $path = "{$bankNumber}/drum/{$filename}";
                $suffix = 1;
                while (isset($usedPaths[$path])) {
                    $filename = sprintf('%03d_%s_%d.pat', $id, $generator->slugify($name) ?: 'instrument', $suffix++);
                    $path = "{$bankNumber}/drum/{$filename}";
                }
                $usedPaths[$path] = true;

                $instrumentHash = gus_export_instrument_hash(
                    $bankNumber,
                    'drum',
                    $id,
                    $preset,
                    is_numeric($drumSet['gain'] ?? null) ? (float)$drumSet['gain'] : 0.0,
                    is_numeric($preset['gain'] ?? null) ? (float)$preset['gain'] : 1.0
                );
                $instrumentCacheKey = gus_export_instrument_cache_key($bankNumber, 'drum', $id);
                $previousInstrumentHash = gus_export_read_preset_hash($hashDatabase, $instrumentCacheKey);
                $patExists = gus_export_output_pat_exists(
                    $outputMode,
                    $destinationDirectory,
                    $outputPath,
                    $path
                );
                $generatePat = $previousInstrumentHash !== $instrumentHash || !$patExists;

                if ($generatePat) {
                    $generated = $generator->generate(['isDrum' => true, 'program' => $id]);
                    $sample = $generated['patch']['instruments'][0]['layers'][0]['samples'][0] ?? null;
                    if (!is_array($sample)) {
                        throw new RuntimeException("Could not render drum note {$id} in bank {$bankNumber}.");
                    }
                    $sample['isLoop'] = false;
                    $sample['sustainLoop'] = false;
                    $sample['sampleRateHzInHeader'] = true;
                    $sampleRates[(int)$sample['sampleRate']] = true;
                    $patchName = substr($generator->slugify($name), 0, 15);
                    $binary = GusPatchEncoder::encode(['name' => $patchName, 'samples' => [$sample]]);
                    $writeOutputFile($path, $binary);
                    gus_export_write_preset_hash($hashDatabase, $instrumentCacheKey, $instrumentHash);
                } elseif ($outputMode === 'zip') {
                    if (!gus_export_copy_existing_zip_pat($zip, $outputPath, $path)) {
                        throw new RuntimeException("Could not preserve existing PAT archive entry: {$path}");
                    }
                }

                $patch = [
                    'bank' => $bankNumber,
                    'bankName' => $bankName,
                    'type' => 'drum',
                    'instrument' => $id,
                    'name' => $name,
                    'filePath' => $path,
                ];
                $pan = gus_export_pan($preset);
                if ($pan !== null) $patch['pan'] = $pan;
                $patches[] = $patch;
                $bankGroup['drumCount']++;
                if ($generatePat) {
                    $changedPatchCount++;
                } else {
                    $unchangedPatchCount++;
                }
                fwrite(STDOUT, "Bank {$bankNumber} drum " . sprintf('%03d', $id) . " - {$name} - " . ($generatePat ? 'changed' : 'unchanged') . "\n");
            }

            if ($bankGroup['melodicCount'] > 0 || $bankGroup['drumCount'] > 0) {
                $bankGroups[] = $bankGroup;
            }
        }

        $rates = array_keys($sampleRates);
        sort($rates, SORT_NUMERIC);
        $sampleRateLabel = count($rates) === 1
            ? $rates[0] . ' Hz'
            : 'Varies by instrument state';
        $manifest = json_encode($patches, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        foreach ([
            'manifest.json' => $manifest,
            'timidity.cfg' => gus_export_build_timidity_config($bankGroups, $patches, $sampleRateLabel),
            'README.txt' => gus_export_build_readme(
                $sampleRateLabel,
                $bankGroups,
                count($patches),
                $outputMode === 'zip'
            ),
        ] as $path => $contents) {
            $writeOutputFile($path, $contents);
        }

        if ($outputMode === 'zip') {
            if (!$zip->close()) {
                throw new RuntimeException("Could not finalize ZIP archive: {$temporaryPath}");
            }
            $zipOpen = false;

            if (file_exists($outputPath) || is_link($outputPath)) {
                if (!$overwrite) {
                    throw new RuntimeException("Output appeared while exporting; refusing to overwrite: {$outputPath}");
                }
                $backupPath = $outputPath . '.bak.' . bin2hex(random_bytes(6));
                if (!rename($outputPath, $backupPath)) {
                    throw new RuntimeException("Could not back up existing output: {$outputPath}");
                }
            }
            if (!rename($temporaryPath, $outputPath)) {
                throw new RuntimeException("Could not move completed ZIP to: {$outputPath}");
            }
            if ($backupPath !== null && (file_exists($backupPath) || is_link($backupPath))) {
                if (!unlink($backupPath)) {
                    fwrite(STDERR, "Warning: could not remove old output backup: {$backupPath}\n");
                }
                $backupPath = null;
            }
        } else {
            gus_export_commit_directory($stagingDirectory, $destinationDirectory, $overwrite);
            $stagingDirectory = null;
        }

        fwrite(STDOUT, "Created {$outputPath}\n");
        fwrite(STDOUT, count($patches) . " GUS patches exported.\n");
        fwrite(STDOUT, "{$changedPatchCount} changed, {$unchangedPatchCount} unchanged.\n");
        return 0;
    } catch (Throwable $error) {
        if ($zipOpen) {
            $zip->close();
        }
        if ($temporaryPath !== null && is_file($temporaryPath)) {
            unlink($temporaryPath);
        }
        foreach (array_reverse($writtenOutputFiles) as $path) {
            if (is_file($path)) {
                unlink($path);
            }
        }
        foreach (array_reverse($createdOutputDirectories) as $directory) {
            if (is_dir($directory)) {
                rmdir($directory);
            }
        }
        if ($stagingDirectory !== null && is_dir($stagingDirectory)) {
            try {
                gus_export_remove_tree($stagingDirectory);
            } catch (Throwable $cleanupError) {
                fwrite(STDERR, 'Warning: ' . $cleanupError->getMessage() . "\n");
            }
        }
        if ($backupPath !== null && (file_exists($backupPath) || is_link($backupPath))) {
            if (!file_exists($outputPath) && !is_link($outputPath)) {
                if (!rename($backupPath, $outputPath)) {
                    fwrite(STDERR, "Warning: could not restore previous output; backup remains at {$backupPath}\n");
                }
            } else {
                fwrite(STDERR, "Warning: previous output backup remains at {$backupPath}\n");
            }
        }
        throw $error;
    }
}

try {
    exit(gus_export_run($argv));
} catch (Throwable $error) {
    fwrite(STDERR, 'Export failed: ' . $error->getMessage() . "\n");
    exit(1);
}
