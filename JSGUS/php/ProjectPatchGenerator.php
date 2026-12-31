<?php

declare(strict_types=1);

/**
 * Server-side PHP counterpart of JSGUS/ProjectPatchGenerator.js.
 *
 * Preset banks may be decoded arrays/objects or loaded with
 * ProjectPatchGenerator::loadProjectPresets('gm', 0).
 * Select a project preset set with `new ProjectPatchGenerator(['presetSetId' => 'dangdut'])`.
 * Rendered PCM is returned as a little-endian 16-bit binary string.
 */

/**
 * Retrieve a value from an array or object by key, returning a default if not found.
 * 
 * @param mixed $value The array or object to retrieve the value from.
 * @param string $key The key or property name to look for.
 * @param mixed $default The default value to return if the key is not found.
 * @return mixed The value associated with the key, or the default value if not found.
 */
function gus_value($value, string $key, mixed $default = null): mixed
{
    if (is_array($value) && array_key_exists($key, $value)) return $value[$key];
    if (is_object($value) && property_exists($value, $key)) return $value->{$key};
    return $default;
}

/**
 * Convert a value to an array. If the value is already an array, it is returned as-is. If the value is an object, its properties are converted to an associative array. If the value is traversable, it is converted to an array. Otherwise, an empty array is returned.
 * 
 * @param mixed $value The value to convert to an array.
 * @return array The converted array.
 */
function gus_array($value): array
{
    if (is_array($value)) return $value;
    if ($value instanceof Traversable) return iterator_to_array($value);
    if (is_object($value)) return get_object_vars($value);
    return [];
}

/**
 * Check if an array is associative.
 * 
 * @param array $array The array to check.
 * @return bool True if the array is associative, false otherwise.
 */
function gus_is_assoc(array $array): bool
{
    return $array !== [] && array_keys($array) !== range(0, count($array) - 1);
}

/**
 * Convert an array of values to an array of arrays. If a value is an object, it is converted to an array using gus_array(). Otherwise, the value is returned as-is.
 * 
 * @param array $values The array of values to convert.
 * @return array The converted array of arrays.
 */
function gus_object_list(array $values): array
{
    $out = [];
    foreach ($values as $value) {
        $out[] = is_object($value) ? gus_array($value) : $value;
    }
    return $out;
}

/**
 * Class ProjectPatchGenerator
 *
 * This class is responsible for generating audio patches based on preset configurations.
 * It supports both melodic and drum instruments, allowing for customization of various parameters
 * such as sample rate, duration, pitch range, and waveform type.
 */
final class ProjectPatchGenerator
{
    public const MODE_16BIT = 0x01;
    public const MODE_UNSIGNED_PCM = 0x02;
    public const MODE_LOOP = 0x04;
    public const MODE_SUSTAIN = 0x20;
    public const MODE_ENVELOPE = 0x40;

    public const MELODIC_PITCH_RANGES_HIGH = [
        ['pitchFrom' => 0, 'pitchTo' => 15],
        ['pitchFrom' => 16, 'pitchTo' => 21],
        ['pitchFrom' => 22, 'pitchTo' => 27],
        ['pitchFrom' => 28, 'pitchTo' => 33],
        ['pitchFrom' => 34, 'pitchTo' => 39],
        ['pitchFrom' => 40, 'pitchTo' => 45],
        ['pitchFrom' => 46, 'pitchTo' => 50],
        ['pitchFrom' => 51, 'pitchTo' => 55],
        ['pitchFrom' => 56, 'pitchTo' => 60],
        ['pitchFrom' => 61, 'pitchTo' => 65],
        ['pitchFrom' => 66, 'pitchTo' => 70],
        ['pitchFrom' => 71, 'pitchTo' => 75],
        ['pitchFrom' => 76, 'pitchTo' => 80],
        ['pitchFrom' => 81, 'pitchTo' => 85],
        ['pitchFrom' => 86, 'pitchTo' => 91],
        ['pitchFrom' => 92, 'pitchTo' => 97],
        ['pitchFrom' => 98, 'pitchTo' => 103],
        ['pitchFrom' => 104, 'pitchTo' => 111],
        ['pitchFrom' => 112, 'pitchTo' => 127]
    ];
    public const MELODIC_PITCH_RANGES_BASS = [
        ['pitchFrom' => 0, 'pitchTo' => 5],
        ['pitchFrom' => 6, 'pitchTo' => 10],
        ['pitchFrom' => 11, 'pitchTo' => 15],
        ['pitchFrom' => 16, 'pitchTo' => 20],
        ['pitchFrom' => 21, 'pitchTo' => 25],
        ['pitchFrom' => 26, 'pitchTo' => 30],
        ['pitchFrom' => 31, 'pitchTo' => 35],
        ['pitchFrom' => 36, 'pitchTo' => 40],
        ['pitchFrom' => 41, 'pitchTo' => 45],
        ['pitchFrom' => 46, 'pitchTo' => 50],
        ['pitchFrom' => 51, 'pitchTo' => 55],
        ['pitchFrom' => 56, 'pitchTo' => 60],
        ['pitchFrom' => 61, 'pitchTo' => 66],
        ['pitchFrom' => 67, 'pitchTo' => 72],
        ['pitchFrom' => 73, 'pitchTo' => 95],
        ['pitchFrom' => 96, 'pitchTo' => 127]
    ];
    public const DRUM_PITCH_RANGES = [['pitchFrom' => 1, 'pitchTo' => 127]];
    public const MELODIC_PITCH_RANGES_MEDIUM = [
        ['pitchFrom' => 0, 'pitchTo' => 11],
        ['pitchFrom' => 12, 'pitchTo' => 23],
        ['pitchFrom' => 24, 'pitchTo' => 35],
        ['pitchFrom' => 36, 'pitchTo' => 47],
        ['pitchFrom' => 48, 'pitchTo' => 59],
        ['pitchFrom' => 60, 'pitchTo' => 71],
        ['pitchFrom' => 72, 'pitchTo' => 83],
        ['pitchFrom' => 84, 'pitchTo' => 95],
        ['pitchFrom' => 96, 'pitchTo' => 107],
        ['pitchFrom' => 108, 'pitchTo' => 127]
    ];
    public const MELODIC_PITCH_RANGES_LOW = [
        ['pitchFrom' => 0, 'pitchTo' => 19],
        ['pitchFrom' => 20, 'pitchTo' => 39],
        ['pitchFrom' => 40, 'pitchTo' => 59],
        ['pitchFrom' => 60, 'pitchTo' => 79],
        ['pitchFrom' => 80, 'pitchTo' => 99],
        ['pitchFrom' => 100, 'pitchTo' => 127]
    ];
    public const MELODIC_PRECISION_PROGRAMS_HIGH = [
        0,
        1,
        2,
        3,
        4,
        5,
        6,
        7,
        8,
        9,
        10,
        11,
        12,
        13,
        14,
        15,
        24,
        25,
        26,
        27,
        28,
        29,
        30,
        31,
        40,
        41,
        42,
        43,
        44,
        45,
        46,
        47,
        56,
        57,
        58,
        59,
        60,
        61,
        62,
        63,
        64,
        65,
        66,
        67,
        68,
        69,
        70,
        71,
        72,
        73,
        74,
        75,
        76,
        77,
        78,
        79
    ];
    public const MELODIC_PRECISION_PROGRAMS_BASS = [32, 33, 34, 35, 36, 37, 38, 39];
    public const MELODIC_PRECISION_PROGRAMS_MEDIUM = [
        16,
        17,
        18,
        19,
        20,
        21,
        22,
        23,
        48,
        49,
        50,
        51,
        52,
        53,
        54,
        55,
        80,
        81,
        82,
        83,
        84,
        85,
        86,
        87
    ];
    public const MELODIC_PRECISION_PROGRAMS_LOW = [
        88,
        89,
        90,
        91,
        92,
        93,
        94,
        95,
        96,
        97,
        98,
        99,
        100,
        101,
        102,
        103,
        104,
        105,
        106,
        107,
        108,
        109,
        110,
        111,
        112,
        113,
        114,
        115,
        116,
        117,
        118,
        119,
        120,
        121,
        122,
        123,
        124,
        125,
        126,
        127
    ];
    public const WAVEFORM_TYPES = [
        ['value' => 'sine', 'name' => 'Sine', 'description' => 'Pure tone with no upper harmonics.'],
        ['value' => 'triangle', 'name' => 'Triangle', 'description' => 'Soft, mellow tone with gently fading odd harmonics.'],
        ['value' => 'square', 'name' => 'Square', 'description' => 'Hollow tone with strong odd harmonics.'],
        ['value' => 'saw', 'name' => 'Saw', 'description' => 'Bright, buzzy tone with a full harmonic series.'],
        ['value' => 'pulse', 'name' => 'Pulse', 'description' => 'Nasal, focused tone with a narrow pulse character.'],
        ['value' => 'organ', 'name' => 'Organ', 'description' => 'Rich, steady tone shaped like organ drawbars.'],
        ['value' => 'flute', 'name' => 'Flute', 'description' => 'Smooth, airy tone with very few high harmonics.'],
        ['value' => 'clarinet', 'name' => 'Clarinet', 'description' => 'Woody tone led by odd harmonics.'],
        ['value' => 'reed', 'name' => 'Reed', 'description' => 'Bright, reedy tone with strong upper harmonics.'],
        ['value' => 'string', 'name' => 'String', 'description' => 'Full, sustained tone with a gradual harmonic roll-off.'],
        ['value' => 'bell', 'name' => 'Bell', 'description' => 'Bright, metallic tone with uneven partial strengths.'],
        ['value' => 'pluck', 'name' => 'Pluck', 'description' => 'Rounded attack with harmonics that taper like a plucked string.'],
        ['value' => 'hammer', 'name' => 'Hammer', 'description' => 'Sharp, percussive tone with a quickly softening spectrum.'],
        ['value' => 'bow', 'name' => 'Bow', 'description' => 'Dense, sustained tone with a strong bowed-string character.'],
        ['value' => 'breath', 'name' => 'Breath', 'description' => 'Fundamental-led tone with a light breathy edge.']
    ];

    /**
     * @var float The sample rate for rendering audio.
     */
    public float $sampleRate;

    /**
     * @var float The duration of the generated audio patch.
     */
    public float $duration;

    /**
     * @var bool Indicates whether to use the preset duration for rendering.
     */
    public bool $usePresetDuration;

    /**
     * @var InstrumentLibrary The library of instruments and presets.
     */
    public InstrumentLibrary $library;

    /**
     * ProjectPatchGenerator constructor.
     *
     * @param array|object $options Configuration options for the generator.
     * @throws InvalidArgumentException If the provided options are invalid.
     */
    public function __construct(array|object $options = [])
    {
        $o = gus_array($options);
        $this->sampleRate = (float)($o['sampleRate'] ?? 22050);
        $this->duration = (float)($o['duration'] ?? 0.25);
        $this->usePresetDuration = !array_key_exists('duration', $o);
        $presetId = (string)($o['presetSetId'] ?? $o['presetId'] ?? 'gm');
        $bank = (int)($o['bank'] ?? 0);
        $loaded = null;
        if (!array_key_exists('melodicPresets', $o) || !array_key_exists('drumPresets', $o)) {
            $loaded = self::loadProjectPresets($presetId, $bank);
        }
        $this->library = new InstrumentLibrary(
            array_key_exists('melodicPresets', $o) ? $o['melodicPresets'] : ($loaded['melodic'] ?? null),
            array_key_exists('drumPresets', $o) ? $o['drumPresets'] : ($loaded['drum'] ?? null)
        );
    }

    /**
     * Get the list of available programs (instruments) based on whether it's a drum or melodic instrument.
     *
     * @param bool $isDrum Indicates whether to retrieve drum programs (true) or melodic programs (false).
     * @return array An array of programs, each containing 'id' and 'name'.
     */
    public function getPrograms(bool $isDrum): array
    {
        if ($isDrum) {
            $out = [];
            foreach ($this->library->drums as $drum) $out[] = ['id' => (int)$drum['note'], 'name' => (string)$drum['name']];
            return $out;
        }
        $out = [];
        foreach ($this->library->melodic as $id => $instrument) $out[] = ['id' => $id, 'name' => (string)$instrument['name']];
        return $out;
    }

    /**
     * Load project presets from a specified preset set and bank.
     *
     * @param string $presetId The identifier of the preset set to load (default is 'gm').
     * @param int $bank The bank number to load (default is 0).
     * @param string|null $root Optional root directory for preset files. If null, defaults to the 'presets' directory.
     * @return array An associative array containing 'melodic' and 'drum' presets.
     * @throws InvalidArgumentException If the preset catalog or bank data is unavailable or invalid.
     */
    public static function loadProjectPresets(string $presetId = 'gm', int $bank = 0, ?string $root = null): array
    {
        $root = $root ?? (__DIR__ . DIRECTORY_SEPARATOR . 'presets');
        $catalogPath = $root . DIRECTORY_SEPARATOR . 'preset.json';
        $catalog = self::readPresetJson($catalogPath);
        if (!is_array($catalog)) throw new InvalidArgumentException('Project preset catalog is unavailable.');
        $entry = null;
        foreach (($catalog['presets'] ?? []) as $candidate) {
            if (($candidate['presetId'] ?? null) === $presetId) {
                $entry = $candidate;
                break;
            }
        }
        if (!$entry) throw new InvalidArgumentException("Unknown project preset: {$presetId}");
        foreach (['melodic', 'drum'] as $key) {
            if (
                !is_string($entry[$key] ?? null) || $entry[$key] === ''
                || str_contains($entry[$key], '..') || str_starts_with($entry[$key], '\\')
                || str_starts_with($entry[$key], '/')
            ) {
                throw new InvalidArgumentException('Project preset catalog contains an invalid preset path.');
            }
        }
        $melodic = self::readPresetJson($root . DIRECTORY_SEPARATOR . str_replace(['/', '\\'], DIRECTORY_SEPARATOR, $entry['melodic']));
        $drum = self::readPresetJson($root . DIRECTORY_SEPARATOR . str_replace(['/', '\\'], DIRECTORY_SEPARATOR, $entry['drum']));
        if (!is_array($melodic) || !is_array($drum)) throw new InvalidArgumentException('Project preset bank data is unavailable.');
        return [
            'melodic' => InstrumentLibrary::resolvePresetBank($melodic, $bank),
            'drum' => InstrumentLibrary::resolvePresetBank($drum, $bank)
        ];
    }

    /**
     * Read and decode a JSON file from the specified path.
     *
     * @param string $path The path to the JSON file.
     * @return mixed The decoded JSON data.
     * @throws RuntimeException If the file is missing, unreadable, or contains invalid JSON.
     */
    private static function readPresetJson(string $path): mixed
    {
        if (!is_file($path) || !is_readable($path)) {
            throw new RuntimeException("Preset file is missing or unreadable: {$path}");
        }
        clearstatcache(true, $path);
        $modifiedAt = filemtime($path);
        $fileSize = filesize($path);
        static $cache = [];
        $cacheKey = realpath($path) ?: $path;
        if (
            isset($cache[$cacheKey])
            && $cache[$cacheKey]['modifiedAt'] === $modifiedAt
            && $cache[$cacheKey]['fileSize'] === $fileSize
        ) {
            return $cache[$cacheKey]['data'];
        }
        $json = file_get_contents($path);
        if ($json === false) {
            throw new RuntimeException("Could not read preset file: {$path}");
        }
        try {
            $data = json_decode($json, true, 512, JSON_THROW_ON_ERROR);
            if (!array_key_exists($cacheKey, $cache) && count($cache) >= 6) {
                array_shift($cache);
            }
            $cache[$cacheKey] = [
                'modifiedAt' => $modifiedAt,
                'fileSize' => $fileSize,
                'data' => $data
            ];
            return $data;
        } catch (JsonException $error) {
            throw new RuntimeException("Preset JSON is invalid: {$path}", 0, $error);
        }
    }

    /**
     * Get the pitch ranges for a given instrument type and program.
     *
     * @param bool $isDrum Indicates whether the instrument is a drum (true) or melodic (false).
     * @param int|float $program The program number of the instrument.
     * @param array|object|null $preset Optional preset data to determine custom pitch ranges.
     * @return array An array of pitch ranges, each containing 'pitchFrom' and 'pitchTo'.
     * @throws InvalidArgumentException If the preset zones are invalid.
     */
    public static function getPitchRanges(bool $isDrum, int|float $program, array|object|null $preset = null): array
    {
        if ($isDrum) return self::DRUM_PITCH_RANGES;
        $program = (int)$program;
        $p = $preset === null ? null : gus_array($preset);
        $zones = $p['zones'] ?? null;
        if ($zones !== null) {
            if (!is_array($zones) || count($zones) === 0) throw new InvalidArgumentException('Preset zones must be a non-empty array.');
            $normalized = [];
            $total = 0;
            foreach ($zones as $zoneWidth) {
                $width = (float)$zoneWidth;
                if (!is_finite($width) || $width <= 0) continue;
                $adjusted = min($width, 128 - $total);
                $normalized[] = $adjusted;
                $total += $adjusted;
                if ($total >= 128) break;
            }
            if ($total < 128) {
                if (!$normalized) $normalized[] = 128;
                else $normalized[count($normalized) - 1] += 128 - $total;
            }
            $pitchFrom = 0;
            $ranges = [];
            foreach ($normalized as $width) {
                $width = (int)$width;
                $ranges[] = ['pitchFrom' => $pitchFrom, 'pitchTo' => $pitchFrom + $width - 1];
                $pitchFrom += $width;
            }
            return $ranges;
        }
        if (in_array($program, self::MELODIC_PRECISION_PROGRAMS_BASS, true)) return self::MELODIC_PITCH_RANGES_BASS;
        if (in_array($program, self::MELODIC_PRECISION_PROGRAMS_LOW, true)) return self::MELODIC_PITCH_RANGES_LOW;
        if (in_array($program, self::MELODIC_PRECISION_PROGRAMS_MEDIUM, true)) return self::MELODIC_PITCH_RANGES_MEDIUM;
        if (in_array($program, self::MELODIC_PRECISION_PROGRAMS_HIGH, true)) return self::MELODIC_PITCH_RANGES_HIGH;
        return self::MELODIC_PITCH_RANGES_MEDIUM;
    }

    /**
     * Generate an audio patch based on the provided options.
     *
     * @param array|object $options Configuration options for generating the patch.
     * @return array An associative array containing the generated audio data and metadata.
     * @throws InvalidArgumentException If the provided options are invalid or if the instrument is unknown.
     */
    public function generate(array|object $options): array
    {
        $o = gus_array($options);
        $isDrum = (bool)($o['isDrum'] ?? false);
        $rawProgram = $o['program'] ?? null;
        if (
            !array_key_exists('program', $o) || !is_numeric($rawProgram)
            || !is_finite((float)$rawProgram) || floor((float)$rawProgram) !== (float)$rawProgram
            || (int)$rawProgram < 0 || (int)$rawProgram > 127
        ) {
            throw new InvalidArgumentException('Instrument program must be an integer.');
        }
        $id = (int)$rawProgram;
        $rootFrequency = $o['rootFrequency'] ?? null;
        if ($rootFrequency !== null && (!is_numeric($rootFrequency) || (float)$rootFrequency <= 0)) {
            throw new InvalidArgumentException('Root frequency must be a positive finite number.');
        }
        $range = self::normalizePitchRange($o['pitchFrom'] ?? 0, $o['pitchTo'] ?? 127);
        $pitchFrom = $range['pitchFrom'];
        $pitchTo = $range['pitchTo'];
        $renderSampleRate = $this->sampleRate;

        if ($isDrum) {
            $drum = $this->library->findDrum($id);
            if (!$drum) throw new InvalidArgumentException("Unknown drum instrument: {$id}.");
            $name = $drum['name'];
            $shortName = $drum['shortName'];
            $description = $drum['description'];
            $preset = $drum['preset'];
            if (isset($preset['sampleRate']) && (!is_int($preset['sampleRate']) || $preset['sampleRate'] <= 0)) {
                throw new InvalidArgumentException("Invalid sample rate for drum instrument: {$name}.");
            }
            $renderSampleRate = max($this->sampleRate, (float)($preset['sampleRate'] ?? $this->sampleRate));
            $rendered = (new DrumRenderer($preset, (int)$renderSampleRate))->render();
            $rootFreq = $rootFrequency !== null ? (float)$rootFrequency : $this->library->drumToFreq((int)$drum['note']);
            $appliedWaveform = null;
        } else {
            $instrument = $this->library->melodic[$id] ?? null;
            if (!$instrument) throw new InvalidArgumentException("Unknown melodic instrument: {$id}.");
            $name = $instrument['name'];
            $shortName = $instrument['shortName'];
            $description = $instrument['description'];
            $preset = $instrument['preset'];
            $selectedWaveform = array_key_exists('waveform', $o) && $o['waveform'] !== 'preset'
                ? $o['waveform'] : ($preset['defaultWaveform'] ?? null);
            $appliedWaveform = null;
            if ($selectedWaveform !== null) {
                if (is_array($selectedWaveform)) {
                    $harm = array_map(fn($v) => (float)$v, array_values($selectedWaveform));
                    $appliedWaveform = 'custom';
                } else {
                    $harmLen = count($preset['harmonics'] ?? [1]);
                    $harm = self::waveformHarmonics((string)$selectedWaveform, $harmLen);
                    $appliedWaveform = (string)$selectedWaveform;
                }
                if ($harm === null) {
                    $names = array_column(self::WAVEFORM_TYPES, 'value');
                    throw new InvalidArgumentException('Unknown waveform: ' . (is_string($selectedWaveform) ? $selectedWaveform : 'custom') . '. Use one of: ' . implode(', ', $names) . ', or an array of harmonic amplitudes.');
                }
                $preset = $preset + [];
                $preset['harmonics'] = $harm;
                unset($preset['renderMode']);
                $name .= ' (' . $appliedWaveform . ')';
            }
            $isFullPitchRange = $pitchFrom === 0 && $pitchTo === 127;
            $rootNote = (int)round(($pitchFrom + $pitchTo) / 2);
            $rootFreq = $rootFrequency !== null ? (float)$rootFrequency
                : ($isFullPitchRange ? (float)($preset['frequency'] ?? 441) : self::midiPitchToFrequency($rootNote));
            if (($preset['loop'] ?? false) && $rootFreq > $renderSampleRate / 5) $renderSampleRate = (float)ceil($rootFreq * 5);
            $renderSampleRate = self::getSampleRateForFundamental($renderSampleRate, $rootFreq);
            $duration = (($preset['renderMode'] ?? null) === 'drum' && $this->usePresetDuration)
                ? (float)($preset['duration'] ?? 0.5) : $this->duration;
            $rendered = (new MelodicRenderer($preset, [
                'sampleRate' => (int)$renderSampleRate,
                'frequency' => $rootFreq,
                'duration' => $duration
            ]))->render();
        }

        $tremDef = $preset['tremolo'] ?? null;
        $gusTremoloSweep = $gusTremoloRate = $gusTremoloDepth = 0;
        if ($tremDef !== null) {
            if (!is_array($tremDef) && !is_object($tremDef)) throw new InvalidArgumentException("Invalid tremolo settings for instrument: {$name}.");
            $t = gus_array($tremDef);
            foreach (['sweep', 'rate', 'depth'] as $k) if (isset($t[$k]) && !is_numeric($t[$k])) throw new InvalidArgumentException("Invalid tremolo settings for instrument: {$name}.");
            $rateHz = max(0, min(25, (float)($t['rate'] ?? 0)));
            $depthRatio = max(0, min(1, (float)($t['depth'] ?? 0)));
            $gusTremoloSweep = (int)round(max(0, min(255, (float)($t['sweep'] ?? 0))));
            $gusTremoloRate = (int)round($rateHz * 255 / 25);
            $gusTremoloDepth = (int)round($depthRatio * 255);
        }
        $gusVibratoSweep = $gusVibratoRate = $gusVibratoDepth = 0;
        $vibDef = $preset['vibrato'] ?? null;
        if ($rendered['loop'] && $vibDef && (float)($vibDef['rate'] ?? 0) > 0) {
            $rateHz = max(0, min(25, (float)($vibDef['rate'] ?? 5)));
            $depthRatio = max(0, min(0.02, (float)($vibDef['depth'] ?? 0.005)));
            $gusVibratoRate = (int)round($rateHz * 255 / 25);
            $gusVibratoDepth = (int)round($depthRatio * 500);
            $gusVibratoSweep = (int)max(0, min(255, (float)($vibDef['sweep'] ?? 0)));
        }
        if (isset($preset['gain']) && (!is_numeric($preset['gain']) || (float)$preset['gain'] < 0)) throw new InvalidArgumentException("Invalid output gain for instrument: {$name}.");
        $instrumentGain = isset($preset['gain']) ? (float)$preset['gain'] : 1.0;
        $masterGain = $isDrum ? $this->library->drumMasterGain : $this->library->melodicMasterGain;
        $outputGain = (($preset['mute'] ?? false) === true) ? 0.0 : $masterGain * $instrumentGain;

        $pcm = '';
        $pcmValues = [];
        $pcmValueCount = 0;
        foreach ($rendered['pcm'] as $float) {
            $v = (int)round(max(-1, min(1, $float * $outputGain)) * 32768);
            $v = max(-32768, min(32767, $v));
            if ($v < 0) $v += 65536;
            $pcmValues[] = $v;
            if (++$pcmValueCount === 2048) {
                $pcm .= pack('v*', ...$pcmValues);
                $pcmValues = [];
                $pcmValueCount = 0;
            }
        }
        if ($pcmValues) $pcm .= pack('v*', ...$pcmValues);
        $slug = preg_replace('/[^A-Za-z0-9]/', '_', $name) ?: 'PATCH';
        $sampleName = substr($slug, 0, 7);
        $lowFreq = $isDrum || ($pitchFrom === 0 && $pitchTo === 127) ? (int)round(8.1757989156 * 1000)
            : (int)floor(self::midiPitchToFrequency($pitchFrom) * 1000);
        $highFreq = $isDrum || ($pitchFrom === 0 && $pitchTo === 127) ? (int)round(12543.853951 * 1000)
            : (int)ceil(self::midiPitchToFrequency($pitchTo) * 1000);
        $tuningOffsetCents = 0.0;
        if (!$isDrum && array_key_exists('tuningOffsetCents', $preset)) {
            if (!is_numeric($preset['tuningOffsetCents']) || !is_finite((float)$preset['tuningOffsetCents'])) {
                throw new InvalidArgumentException("Invalid tuning offset for instrument: {$name}.");
            }
            $tuningOffsetCents = (float)$preset['tuningOffsetCents'];
            if (abs($tuningOffsetCents) > 100) throw new InvalidArgumentException("Invalid tuning offset for instrument: {$name}.");
        }
        $tuningRatio = 2 ** ($tuningOffsetCents / 1200);
        $sampleRootFreq = (int)round((($rendered['naturalFreq'] ?? null) ?: $rootFreq) * 1000 / $tuningRatio);
        $scaleFreq = $isDrum ? $id
            : ($pitchFrom === 0 && $pitchTo === 127
                ? self::frequencyToMidiPitch($sampleRootFreq)
                : (int)round(($pitchFrom + $pitchTo) / 2));
        $patchEnvelope = $preset['patchEnvelope'] ?? null;
        $useEnvelope = $rendered['loop'] || !$isDrum;
        $modes = self::MODE_16BIT;
        if ($rendered['loop']) {
            $modes |= self::MODE_LOOP;
            if (!isset($preset['sustainLoop']) || $preset['sustainLoop'] !== false) $modes |= self::MODE_SUSTAIN;
        }
        if ($useEnvelope) $modes |= self::MODE_ENVELOPE;

        $sample = [
            'name' => $sampleName,
            'fractions' => 0,
            'dataSize' => strlen($pcm),
            'loopStart' => $rendered['loop'] ? $rendered['loopStart'] * 2 : 0,
            'loopEnd' => $rendered['loop'] ? $rendered['loopEnd'] * 2 : 0,
            'sampleRate' => (int)$renderSampleRate,
            'lowFreq' => $lowFreq,
            'highFreq' => $highFreq,
            'rootFreq' => $sampleRootFreq,
            'tune' => 0,
            'balance' => 7,
            'envRates' => $useEnvelope ? ($patchEnvelope['rates'] ?? [9, 0, 0, 69, 0, 0]) : [0, 0, 0, 0, 0, 0],
            'envOffsets' => $useEnvelope ? ($patchEnvelope['offsets'] ?? [255, 255, 255, 0, 0, 0]) : [255, 255, 255, 0, 0, 0],
            'tremoloSweep' => $gusTremoloSweep,
            'tremoloRate' => $gusTremoloRate,
            'tremoloDepth' => $gusTremoloDepth,
            'vibratoSweep' => $gusVibratoSweep,
            'vibratoRate' => $gusVibratoRate,
            'vibratoDepth' => $gusVibratoDepth,
            'modes' => $modes,
            'scaleFreq' => $scaleFreq,
            'scaleFactor' => 1024,
            'reserved' => str_repeat("\0", 36),
            'pcm' => $pcm,
            '_float' => null
        ];
        $patch = [
            'header' => ['magic' => 'GF1PATCH110', 'gravisId' => 'ID#000002', 'description' => $description, 'voices' => 14, 'channels' => 0, 'waveForms' => 1, 'masterVolume' => 120, 'dataSize' => 0, 'reserved' => str_repeat("\0", 36)],
            'instruments' => [['instrument' => 0, 'name' => $shortName, 'size' => 0, 'reserved' => str_repeat("\0", 40), 'layers' => [['duplicate' => 0, 'layer' => 0, 'layerSize' => 0, 'reserved' => str_repeat("\0", 40), 'samples' => [$sample]]]]]
        ];
        return ['patch' => $patch, 'name' => $name, 'program' => $id, 'isDrum' => $isDrum, 'waveform' => $appliedWaveform, 'pitchFrom' => $pitchFrom, 'pitchTo' => $pitchTo];
    }

    /**
     * Convert a given value into a slug format by replacing non-alphanumeric characters with underscores.
     *
     * @param mixed $value The value to be slugified.
     * @return string The slugified string.
     */
    public function slugify(mixed $value): string
    {
        return (string)preg_replace('/[^A-Za-z0-9]/', '_', (string)$value);
    }

    /**
     * Convert a MIDI pitch value to its corresponding frequency in Hertz.
     *
     * @param float|int $pitch The MIDI pitch value (0-127).
     * @return float The corresponding frequency in Hertz.
     */
    public static function midiPitchToFrequency(float|int $pitch): float
    {
        return 440.0 * pow(2.0, ((float)$pitch - 69.0) / 12.0);
    }

    /**
     * Normalize the pitch range to ensure it falls within valid MIDI note values (0-127).
     *
     * @param int|float|string $pitchFrom The starting pitch value.
     * @param int|float|string $pitchTo The ending pitch value.
     * @return array An associative array containing 'pitchFrom' and 'pitchTo'.
     * @throws InvalidArgumentException If the pitch range is invalid.
     */
    public static function normalizePitchRange(int|float|string $pitchFrom = 0, int|float|string $pitchTo = 127): array
    {
        $from = (int)$pitchFrom;
        $to = (int)$pitchTo;
        if (
            !is_numeric($pitchFrom) || (float)$pitchFrom != $from || !is_numeric($pitchTo) || (float)$pitchTo != $to
            || $from < 0 || $from > 127 || $to < 0 || $to > 127 || $from > $to
        ) {
            throw new InvalidArgumentException('Pitch range must be MIDI notes from 0 to 127, with pitchFrom no greater than pitchTo.');
        }
        return ['pitchFrom' => $from, 'pitchTo' => $to];
    }

    /**
     * Convert a frequency in millihertz to its corresponding MIDI pitch value.
     *
     * @param int|float|string $milliHz The frequency in millihertz.
     * @return int|null The corresponding MIDI pitch value (0-127), or null if the frequency is invalid.
     */
    public static function frequencyToMidiPitch(int|float|string $milliHz): ?int
    {
        $frequency = (float)$milliHz / 1000.0;
        if (!is_finite($frequency) || $frequency <= 0) return null;
        return max(0, min(127, (int)round(69 + 12 * log($frequency / 440.0, 2))));
    }

    public static function getSampleRateForFundamental(float|int $sampleRate, float|int $frequency): int
    {
        $rate = (float)$sampleRate;
        $root = (float)$frequency;
        if (!is_finite($rate) || $rate <= 0) throw new InvalidArgumentException('Sample rate must be positive and finite.');
        if (!is_finite($root) || $root <= 0) throw new InvalidArgumentException('Root frequency must be positive and finite.');
        $minimumSampleRate = floor($root / 0.49) + 1;
        $selectedSampleRate = max($rate, $minimumSampleRate);
        if ($selectedSampleRate > 0xFFFF) {
            throw new RangeException('The required sample rate exceeds the GUS patch sample-rate limit.');
        }
        return (int)ceil($selectedSampleRate);
    }

    /**
     * Generate harmonics for a given waveform type and number of partials.
     *
     * @param string $type The waveform type.
     * @param int $n The number of partials.
     * @return array|null The generated harmonics or null if the input is invalid.
     */
    public static function waveformHarmonics(string $type, int $n): ?array
    {
        if ($n < 1) return null;
        static $cache = [];
        $cacheKey = $type . ':' . $n;
        if (array_key_exists($cacheKey, $cache)) return $cache[$cacheKey];
        $out = array_fill(0, $n, 0.0);
        switch ($type) {
            case 'sine':
                $out[0] = 1;
                break;
            case 'triangle':
                for ($k = 0; $k < $n; $k++) {
                    $order = $k + 1;
                    if ($order % 2 === 1) {
                        $sign = (intdiv($order - 1, 2) % 2 === 0) ? 1 : -1;
                        $out[$k] = $sign / ($order * $order);
                    }
                }
                break;
            case 'square':
                for ($k = 0; $k < $n; $k++) {
                    $order = $k + 1;
                    if ($order % 2 === 1) $out[$k] = 1 / $order;
                }
                break;
            case 'saw':
                for ($k = 0; $k < $n; $k++) $out[$k] = 1 / ($k + 1);
                break;
            case 'pulse':
                $pulseNormalization = sin(M_PI / 4);
                for ($k = 0; $k < $n; $k++) {
                    $order = $k + 1;
                    $out[$k] = sin(M_PI * $order / 4) / ($order * $pulseNormalization);
                }
                break;
            case 'organ': {
                    $drawbars = [1, .08, .72, .02, .52, .06, .38, .02, .3, .04, .22, .02, .16, .02, .12, .08];
                    for ($k = 0; $k < $n; $k++) $out[$k] = $drawbars[$k] ?? 0.04 / ($k + 1);
                }
                break;
            case 'flute':
                for ($k = 0; $k < $n; $k++) $out[$k] = 1 / pow($k + 1, 2.4);
                break;
            case 'clarinet':
                for ($k = 0; $k < $n; $k++) {
                    $order = $k + 1;
                    $out[$k] = $order % 2 === 1 ? 1 / $order : .025 / $order;
                }
                break;
            case 'reed':
                for ($k = 0; $k < $n; $k++) $out[$k] = 1 / pow($k + 1, .8);
                break;
            case 'string':
                for ($k = 0; $k < $n; $k++) $out[$k] = 1 / pow($k + 1, 1.15);
                break;
            case 'bell': {
                    $partials = [1, .08, .72, .06, .46, .035, .28, .025, .19, .015, .12, .01, .08, .008, .05, .005];
                    for ($k = 0; $k < $n; $k++) $out[$k] = $partials[$k] ?? 0;
                }
                break;
            case 'pluck':
                for ($k = 0; $k < $n; $k++) $out[$k] = 1 / pow($k + 1, 1.35);
                break;
            case 'hammer':
                for ($k = 0; $k < $n; $k++) {
                    $order = $k + 1;
                    $out[$k] = exp(-$order / ($n * .45)) / sqrt($order);
                }
                break;
            case 'bow':
                for ($k = 0; $k < $n; $k++) {
                    $order = $k + 1;
                    $out[$k] = ($order % 2 === 1 ? 1 : .72) / pow($order, 1.05);
                }
                break;
            case 'breath':
                for ($k = 0; $k < $n; $k++) {
                    $order = $k + 1;
                    $out[$k] = $order === 1 ? 1 : .16 / pow($order, 1.5);
                }
                break;
            default:
                return null;
        }
        if (count($cache) >= 64) array_shift($cache);
        return $cache[$cacheKey] = $out;
    }
}

/**
 * Class GUSPatchGenerator
 *
 * This class provides utility functions for generating audio patches, including waveform generation,
 * noise generation, and audio processing functions such as normalization, fading, and filtering.
 */
final class GUSPatchGenerator
{
    public const TAU = 6.283185307179586;
    public const GRAPHIC_EQUALIZER_BANDS = [
        ['label' => '31 Hz', 'frequency' => 31],
        ['label' => '63 Hz', 'frequency' => 63],
        ['label' => '125 Hz', 'frequency' => 125],
        ['label' => '250 Hz', 'frequency' => 250],
        ['label' => '500 Hz', 'frequency' => 500],
        ['label' => '1 kHz', 'frequency' => 1000],
        ['label' => '2 kHz', 'frequency' => 2000],
        ['label' => '4 kHz', 'frequency' => 4000],
        ['label' => '8 kHz', 'frequency' => 8000],
        ['label' => '16 kHz', 'frequency' => 16000]
    ];

    /**
     * Calculate the sine of a given phase value, scaled by TAU (2π).
     *
     * @param float $p The phase value (0 to 1).
     * @return float The sine of the scaled phase.
     */
    public static function sin(float $p): float
    {
        return sin(self::TAU * $p);
    }

    /**
     * Calculate the sum of partials for a given phase and array of amplitudes.
     *
     * @param float $phase The phase value (0 to 1).
     * @param array $amps An array of amplitudes for each partial.
     * @return float The sum of the partials.
     */
    public static function partials(float $phase, array $amps): float
    {
        $s = 0.0;
        foreach ($amps as $k => $amp) $s += $amp * sin(self::TAU * $phase * ($k + 1));
        return $s;
    }

    /**
     * Normalize the audio buffer to a target amplitude.
     *
     * @param array &$buffer The audio buffer to normalize.
     * @param float $target The target amplitude (default: 0.9).
     * @return void
     */
    public static function normalize(array &$buffer, float $target = 0.9): void
    {
        $peak = 0.0;
        foreach ($buffer as $a) {
            $a = abs($a);
            if ($a > $peak) $peak = $a;
        }
        if ($peak > 0) {
            $k = $target / $peak;
            foreach ($buffer as $i => $v) $buffer[$i] = $v * $k;
        }
    }

    /**
     * Apply a fade-in effect to the audio buffer over a specified length.
     *
     * @param array &$buffer The audio buffer to apply the fade-in effect.
     * @param int $fadeLen The length of the fade-in effect in samples.
     * @return void
     */
    public static function fadeIn(array &$buffer, int $fadeLen): void
    {
        $fadeLen = min($fadeLen, count($buffer));
        for ($i = 0; $i < $fadeLen; $i++) $buffer[$i] *= $fadeLen ? $i / $fadeLen : 0;
    }

    /**
     * Apply a fade-out effect to the audio buffer over a specified length.
     *
     * @param array &$buffer The audio buffer to apply the fade-out effect.
     * @param int $fadeLen The length of the fade-out effect in samples.
     * @return void
     */
    public static function fadeOut(array &$buffer, int $fadeLen): void
    {
        $fadeLen = min($fadeLen, count($buffer));
        $L = count($buffer);
        for ($i = 0; $i < $fadeLen; $i++) $buffer[$L - 1 - $i] *= $i / $fadeLen;
    }

    /**
     * Apply a high-pass filter to the audio buffer.
     *
     * @param array &$buffer The audio buffer to apply the high-pass filter.
     * @param float $cutoff The cutoff frequency in Hertz.
     * @param float $SR The sample rate in Hertz.
     * @return void
     */
    public static function highpass(array &$buffer, float $cutoff, float $SR): void
    {
        $rc = 1 / (2 * M_PI * $cutoff);
        $dt = 1 / $SR;
        $a = $rc / ($rc + $dt);
        $pi = 0.0;
        $po = 0.0;
        foreach ($buffer as $i => $x) {
            $y = $a * ($po + $x - $pi);
            $pi = $x;
            $po = $y;
            $buffer[$i] = $y;
        }
    }

    /**
     * Apply a low-pass filter to the audio buffer.
     *
     * @param array &$buffer The audio buffer to apply the low-pass filter.
     * @param float $cutoff The cutoff frequency in Hertz.
     * @param float $SR The sample rate in Hertz.
     * @return void
     */
    public static function lowpass(array &$buffer, float $cutoff, float $SR): void
    {
        $rc = 1 / (2 * M_PI * $cutoff);
        $dt = 1 / $SR;
        $a = $dt / ($rc + $dt);
        $prev = 0.0;
        foreach ($buffer as $i => $x) {
            $prev += $a * ($x - $prev);
            $buffer[$i] = $prev;
        }
    }

    /**
     * Generate a random float value between -1 and 1.
     *
     * @return float A random float value in the range [-1, 1].
     */
    private static function randomFloat(): float
    {
        return mt_rand() / mt_getrandmax() * 2 - 1;
    }

    /**
     * Generate a random float value for rendering purposes.
     *
     * @return float A random float value in the range [-1, 1].
     */
    public static function randomFloatForRender(): float
    {
        return self::randomFloat();
    }

    /**
     * Generate pink noise using the Voss-McCartney algorithm.
     *
     * @param int $len The length of the pink noise array to generate.
     * @return array An array containing the generated pink noise values.
     */
    public static function pinkNoise(int $len): array
    {
        $out = [];
        $b0 = $b1 = $b2 = $b3 = $b4 = $b5 = $b6 = 0.0;
        for ($i = 0; $i < $len; $i++) {
            $w = self::randomFloat();
            $b0 = .99886 * $b0 + $w * .0555179;
            $b1 = .99332 * $b1 + $w * .0750759;
            $b2 = .969 * $b2 + $w * .153852;
            $b3 = .8665 * $b3 + $w * .3104856;
            $b4 = .55 * $b4 + $w * .5329522;
            $b5 = -.7616 * $b5 - $w * .0168980;
            $out[$i] = ($b0 + $b1 + $b2 + $b3 + $b4 + $b5 + $b6 + $w * .5362) * .11;
            $b6 = $w * .115926;
        }
        return $out;
    }

    /**
     * Generate brown noise using a simple random walk algorithm.
     *
     * @param int $len The length of the brown noise array to generate.
     * @return array An array containing the generated brown noise values.
     */
    public static function brownNoise(int $len): array
    {
        $out = [];
        $last = 0.0;
        for ($i = 0; $i < $len; $i++) {
            $w = self::randomFloat();
            $last = ($last + .02 * $w) / 1.02;
            $out[$i] = $last * 3.5;
        }
        return $out;
    }

    /**
     * Apply a peak filter to the audio buffer using the specified parameters.
     *
     * @param array &$buf The audio buffer to apply the peak filter.
     * @param float $freq The center frequency of the peak filter in Hertz.
     * @param float $q The quality factor of the peak filter.
     * @param float $gainDb The gain of the peak filter in decibels.
     * @param float $SR The sample rate in Hertz.
     * @return void
     */
    public static function peakFilter(array &$buf, float $freq, float $q, float $gainDb, float $SR): void
    {
        if (!$freq || $freq >= $SR * .49) return;
        $w0 = 2 * M_PI * $freq / $SR;
        $cosW = cos($w0);
        $alpha = sin($w0) / (2 * max(.1, $q ?: 1));
        $A = pow(10, ($gainDb ?? 6) / 40);
        $a0 = 1 + $alpha / $A;
        $b0 = (1 + $alpha * $A) / $a0;
        $b1 = (-2 * $cosW) / $a0;
        $b2 = (1 - $alpha * $A) / $a0;
        $a1 = (-2 * $cosW) / $a0;
        $a2 = (1 - $alpha / $A) / $a0;
        $x1 = $x2 = $y1 = $y2 = 0.0;
        foreach ($buf as $i => $x) {
            $y = $b0 * $x + $b1 * $x1 + $b2 * $x2 - $a1 * $y1 - $a2 * $y2;
            $x2 = $x1;
            $x1 = $x;
            $y2 = $y1;
            $y1 = $y;
            $buf[$i] = $y;
        }
    }

    /**
     * Apply a graphic equalizer to the audio buffer using the specified gains for each band.
     *
     * @param array &$buf The audio buffer to apply the graphic equalizer.
     * @param array $gains An array of 10 gain values (in dB) for each band of the equalizer.
     * @param float $SR The sample rate in Hertz.
     * @return void
     * @throws InvalidArgumentException If the gains array does not contain exactly 10 values or if any gain is out of range.
     */
    public static function applyGraphicEqualizer(array &$buf, array $gains, float $SR): void
    {
        if (count($gains) !== 10) {
            throw new InvalidArgumentException('Graphic equalizer must contain 10 gains between -12 and +12 dB.');
        }
        foreach ($gains as $gain) if (!is_numeric($gain) || (float)$gain < -12.0 || (float)$gain > 12.0) throw new InvalidArgumentException('Graphic equalizer must contain 10 gains between -12 and +12 dB.');
        $hasNonZeroGain = false;
        foreach ($gains as $gain) {
            if ((float)$gain != 0.0) {
                $hasNonZeroGain = true;
                break;
            }
        }
        if (!$hasNonZeroGain) return;
        foreach (self::GRAPHIC_EQUALIZER_BANDS as $index => $band) if ($gains[$index] != 0) self::peakFilter($buf, (float)$band['frequency'], 1.4, (float)$gains[$index], $SR);
    }

    /**
     * Apply formant filters to the audio buffer using the specified formant parameters.
     *
     * @param array &$buf The audio buffer to apply the formant filters.
     * @param array|object $formants An array or object containing formant parameters (frequency, Q, gain).
     * @param float $SR The sample rate in Hertz.
     * @return void
     */
    public static function applyFormants(array &$buf, array|object $formants, float $SR): void
    {
        foreach (gus_array($formants) as $f) {
            $f = gus_array($f);
            self::peakFilter($buf, (float)$f['frequency'], (float)$f['qualityFactor'], (float)$f['gain'], $SR);
        }
    }

    /**
     * Apply a brightness sweep to the audio buffer, gradually changing the cutoff frequency of a low-pass filter.
     *
     * @param array &$buf The audio buffer to apply the brightness sweep.
     * @param float $startHz The starting frequency in Hertz for the sweep.
     * @param float $endHz The ending frequency in Hertz for the sweep.
     * @param float $SR The sample rate in Hertz.
     * @return void
     */
    public static function brightnessSweep(array &$buf, float $startHz, float $endHz, float $SR): void
    {
        $N = count($buf);
        if (!$N || !$startHz || !$endHz) return;
        $y = 0.0;
        $tau = self::TAU;
        foreach ($buf as $i => $x) {
            $pos = $N > 1 ? $i / ($N - 1) : 0;
            $hz = max(20, min($SR * .49, $startHz * pow($endHz / $startHz, $pos)));
            $dt = 1 / $SR;
            $rc = 1 / ($tau * $hz);
            $a = $dt / ($rc + $dt);
            $y += $a * ($x - $y);
            $buf[$i] = $y;
        }
    }

    /**
     * Apply soft clipping to the audio buffer, limiting the amplitude of the signal.
     *
     * @param array &$buf The audio buffer to apply soft clipping.
     * @param float $drive The drive factor for soft clipping (default: 2).
     * @return void
     */
    public static function softClip(array &$buf, float $drive = 2): void
    {
        if (!$drive || $drive <= 0) return;
        $k = tanh($drive);
        if ($k < 1e-9) return;
        foreach ($buf as $i => $v) $buf[$i] = tanh($v * $drive) / $k;
    }

    /**
     * Apply a guitar amplifier effect to the audio buffer, including preamp filtering, drive, bias, mix, and cabinet filtering.
     *
     * @param array &$buf The audio buffer to apply the guitar amplifier effect.
     * @param array|object $config An array or object containing configuration parameters for the guitar amplifier effect.
     * @param float $SR The sample rate in Hertz.
     * @return void
     * @throws InvalidArgumentException If the character parameter is invalid.
     */
    public static function guitarAmplifier(array &$buf, array|object $config, float $SR): void
    {
        $c = gus_array($config);
        if (($c['enabled'] ?? null) === false) return;
        $character = array_key_exists('character', $c) ? $c['character'] : 0.5;
        if ((!is_int($character) && !is_float($character)) || !is_finite((float)$character)
            || (float)$character < 0 || (float)$character > 1) {
            throw new InvalidArgumentException('Guitar amplifier character must be a number from 0 to 1.');
        }
        $presence = array_key_exists('presence', $c) ? $c['presence'] : 0;
        if ((!is_int($presence) && !is_float($presence)) || !is_finite((float)$presence)
            || (float)$presence < -12 || (float)$presence > 12) {
            throw new InvalidArgumentException('Guitar amplifier presence must be a finite number from -12 to 12 dB.');
        }
        $toneGains = [];
        foreach (['bass', 'middle', 'treble'] as $name) {
            $gain = array_key_exists($name, $c) ? $c[$name] : 0;
            if ((!is_int($gain) && !is_float($gain)) || !is_finite((float)$gain)
                || (float)$gain < -12 || (float)$gain > 12) {
                throw new InvalidArgumentException("Guitar amplifier $name must be a finite number from -12 to 12 dB.");
            }
            $toneGains[$name] = (float)$gain;
        }
        $midFrequency = array_key_exists('midFrequency', $c) ? $c['midFrequency'] : 850;
        if ((!is_int($midFrequency) && !is_float($midFrequency)) || !is_finite((float)$midFrequency)
            || (float)$midFrequency < 400 || (float)$midFrequency > 2500) {
            throw new InvalidArgumentException('Guitar amplifier midFrequency must be a finite number from 400 to 2500 Hz.');
        }
        $characterRange = ((float)$character - 0.5) * 2;
        $preamp = (float)($c['preampCutoff'] ?? 0) * (2 ** ($characterRange * 0.55));
        if ($preamp > 0) self::highpass($buf, $preamp, $SR);
        $drive = max(.1, (float)($c['drive'] ?? 1)) * (2 ** ($characterRange * 1.5));
        $bias = (float)($c['bias'] ?? 0);
        $mix = max(0, min(1, (float)($c['mix'] ?? 1) + $characterRange * 0.15));
        $clip = max(0, min(1, (float)($c['clip'] ?? 0) + $characterRange * 0.22));
        $biasOffset = tanh($bias * $drive);
        $clippedBias = max(-1, min(1, $bias * $drive));
        foreach ($buf as $i => $dry) {
            $driven = ($dry + $bias) * $drive;
            $saturated = tanh($driven) - $biasOffset;
            $hard = max(-1, min(1, $driven)) - ($clippedBias);
            $dist = $saturated * (1 - $clip) + $hard * $clip;
            $buf[$i] = $dry * (1 - $mix) + $dist * $mix;
        }
        $cab = (float)($c['cabinetCutoff'] ?? 0) * (2 ** ($characterRange * 0.75));
        if ($cab > 0) self::lowpass($buf, $cab, $SR);
        if ($toneGains['bass'] !== 0.0) self::peakFilter($buf, 120, 0.7, $toneGains['bass'], $SR);
        if ($toneGains['middle'] !== 0.0) self::peakFilter($buf, (float)$midFrequency, 0.8, $toneGains['middle'], $SR);
        if ($toneGains['treble'] !== 0.0) self::peakFilter($buf, 6000, 0.7, $toneGains['treble'], $SR);
        if ((float)$presence !== 0.0) self::peakFilter($buf, 3500, 0.8, (float)$presence, $SR);
    }

    /**
     * Generate bandpass noise by applying a bandpass filter to white, pink, or brown noise.
     *
     * @param int $len The length of the noise array to generate.
     * @param float $centerFreq The center frequency of the bandpass filter in Hertz.
     * @param float $q The quality factor of the bandpass filter.
     * @param float $SR The sample rate in Hertz.
     * @param string $type The type of noise to generate ('white', 'pink', or 'brown').
     * @return array An array containing the generated bandpass noise values.
     */
    public static function bandpassNoise(int $len, float $centerFreq, float $q, float $SR, string $type = 'white'): array
    {
        $buf = $type === 'pink' ? self::pinkNoise($len) : ($type === 'brown' ? self::brownNoise($len) : array_map(fn() => mt_rand() / mt_getrandmax() * 2 - 1, array_fill(0, $len, null)));
        $centerFreq = max(1.0, min($centerFreq, $SR * .49));
        $w0 = 2 * M_PI * $centerFreq / $SR;
        $cosW = cos($w0);
        $alpha = sin($w0) / (2 * max(.1, $q ?: 1));
        $a0 = 1 + $alpha;
        $b0 = $alpha / $a0;
        $b2 = -$alpha / $a0;
        $a1 = -2 * $cosW / $a0;
        $a2 = (1 - $alpha) / $a0;
        $x1 = $x2 = $y1 = $y2 = 0.0;
        foreach ($buf as $i => $x) {
            $y = $b0 * $x + $b2 * $x2 - $a1 * $y1 - $a2 * $y2;
            $x2 = $x1;
            $x1 = $x;
            $y2 = $y1;
            $y1 = $y;
            $buf[$i] = $y;
        }
        return $buf;
    }
}

/**
 * Class GusPatchEncoder
 *
 * This class provides functionality to encode GUS patch data into a binary format suitable for use with Gravis Ultrasound (GUS) sound cards.
 */
final class GusPatchEncoder
{
    /**
     * Encode the given options into a GUS patch binary format.
     *
     * @param array|object $options The options for encoding the GUS patch.
     * @return string The encoded GUS patch binary data.
     * @throws InvalidArgumentException If the provided options are invalid.
     */
    public static function encode(array|object $options): string
    {
        $o = gus_array($options);
        $name = (string)($o['name'] ?? 'PATCH');
        $pcm = $o['pcm'] ?? null;
        $source = $o['samples'] ?? [['name' => $name, 'pcm' => $pcm, 'loopStart' => $o['loopStart'] ?? 0, 'loopEnd' => $o['loopEnd'] ?? 0, 'isLoop' => $o['isLoop'] ?? false, 'rootFreq' => $o['rootFreq'] ?? 0, 'sampleRate' => $o['sampleRate'] ?? 22050, 'sustainLoop' => $o['sustainLoop'] ?? ($o['isLoop'] ?? false), 'envRates' => $o['envRates'] ?? null, 'envOffsets' => $o['envOffsets'] ?? null, 'lowFreq' => $o['lowFreq'] ?? ($o['rootFreq'] ?? 0), 'highFreq' => $o['highFreq'] ?? ($o['rootFreq'] ?? 0), 'sampleRateHzInHeader' => $o['sampleRateHzInHeader'] ?? false, 'scaleFreq' => $o['scaleFreq'] ?? 60, 'tremoloSweep' => $o['tremoloSweep'] ?? 0, 'tremoloRate' => $o['tremoloRate'] ?? 0, 'tremoloDepth' => $o['tremoloDepth'] ?? 0]];
        if (!is_array($source) || count($source) < 1 || count($source) > 255) throw new InvalidArgumentException('A GUS patch must contain between 1 and 255 samples per layer.');
        $samples = [];
        foreach ($source as $raw) {
            $s = gus_array($raw);
            $s['sampleRate'] = $s['sampleRate'] ?? ($o['sampleRate'] ?? 22050);
            $s['tremoloSweep'] = $s['tremoloSweep'] ?? 0;
            $s['tremoloRate'] = $s['tremoloRate'] ?? 0;
            $s['tremoloDepth'] = $s['tremoloDepth'] ?? 0;
            $s['scaleFreq'] = $s['scaleFreq'] ?? ($o['scaleFreq'] ?? 60);
            $s['isLoop'] = $s['isLoop'] ?? false;
            $samples[] = $s;
        }
        foreach ($samples as $s) {
            if (!isset($s['pcm']) || !is_array($s['pcm']) && !is_string($s['pcm']) || !is_numeric($s['rootFreq'] ?? null) || !is_numeric($s['lowFreq'] ?? null) || !is_numeric($s['highFreq'] ?? null)) throw new InvalidArgumentException('Each GUS patch sample must include PCM and valid frequency values.');
            foreach (['tremoloSweep', 'tremoloRate', 'tremoloDepth'] as $k) {
                if (!is_int($s[$k]) || $s[$k] < 0 || $s[$k] > 255) throw new InvalidArgumentException('Tremolo sample parameters must be integer values from 0 to 255.');
            }
            if (!is_int($s['scaleFreq']) || $s['scaleFreq'] < 0 || $s['scaleFreq'] > 127) throw new InvalidArgumentException('Scale frequency must be an integer MIDI pitch from 0 to 127.');
        }
        $bps = 2;
        $layerSize = 47;
        foreach ($samples as $s) {
            $pcmLength = is_string($s['pcm']) ? strlen($s['pcm']) / 2 : count($s['pcm']);
            $layerSize += 96 + (int)$pcmLength * $bps;
        }
        $instSize = 63 + $layerSize;
        $dataSize = $instSize;
        $buf = '';
        $str = function (string $s, int $n) use (&$buf) {
            $buf .= substr(pack('a' . $n, $s), 0, $n);
        };
        $u8 = function (int $v) use (&$buf) {
            $buf .= pack('C', $v & 255);
        };
        $u16 = function (int $v) use (&$buf) {
            $buf .= pack('v', $v & 65535);
        };
        $u32 = function (int $v) use (&$buf) {
            $buf .= pack('V', $v & 0xffffffff);
        };
        $zeros = function (int $n) use (&$buf) {
            $buf .= str_repeat("\0", $n);
        };
        $str('GF1PATCH110', 12);
        $str('ID#000002', 10);
        $str('Generated by Planetbiru Instrument Creator', 60);
        $u8(1);
        $u8(1);
        $u8(1);
        $u16(count($samples));
        $u16(100);
        $u32($dataSize);
        $zeros(36);
        $u16(0);
        $str($name, 16);
        $u32($instSize);
        $u8(1);
        $zeros(40);
        $u8(0);
        $u8(0);
        $u32($layerSize);
        $u8(count($samples));
        $zeros(40);
        foreach ($samples as $s) {
            $SR = (int)($s['sampleRate'] ?: 22050);
            $period = (int)round(1000000000 / $SR);
            $pcm = $s['pcm'];
            $pcmFloats = is_string($pcm) ? null : $pcm;
            $pcmLength = $pcmFloats === null ? (int)(strlen($pcm) / 2) : count($pcmFloats);
            $pcmBytes = $pcmLength * 2;
            $sampleName = (string)($s['name'] ?? $name);
            $str(substr($sampleName, 0, 7), 7);
            $u8(0);
            $u32($pcmBytes);
            $u32($s['isLoop'] ? ((int)$s['loopStart']) * 2 : 0);
            $u32($s['isLoop'] ? ((int)$s['loopEnd']) * 2 : 0);
            $u16(($s['sampleRateHzInHeader'] ?? false) ? $SR : $period);
            $u32((int)$s['lowFreq']);
            $u32((int)$s['highFreq']);
            $u32((int)$s['rootFreq']);
            $u16(0);
            $u8(7);
            if ($s['isLoop']) {
                $rates = $s['envRates'] ?? [9, 0, 0, 69, 0, 0];
                $offsets = $s['envOffsets'] ?? [255, 255, 255, 0, 0, 0];
                for ($i = 0; $i < 6; $i++) $u8((int)($rates[$i] ?? 0));
                for ($i = 0; $i < 6; $i++) $u8((int)($offsets[$i] ?? 0));
            } else {
                $u8(0);
                $u8(0);
                $u8(0);
                $u8(0);
                $u8(0);
                $u8(0);
                $u8(255);
                $u8(255);
                $u8(255);
                $u8(0);
                $u8(0);
                $u8(0);
            }
            $u8((int)$s['tremoloSweep']);
            $u8((int)$s['tremoloRate']);
            $u8((int)$s['tremoloDepth']);
            $u8(0);
            $u8(0);
            $u8(0);
            $modes = 0x01;
            if ($s['isLoop']) {
                $modes |= 0x04 | 0x40;
                if ($s['sustainLoop'] ?? $s['isLoop']) $modes |= 0x20;
            }
            $u8($modes);
            $u16((int)$s['scaleFreq']);
            $u16(1024);
            $zeros(36);
            if ($pcmFloats !== null) {
                foreach ($pcmFloats as $float) {
                    $v = (int)round(max(-1, min(1, $float)) * 32768);
                    $v = max(-32768, min(32767, $v));
                    if ($v < 0) $v += 65536;
                    $u16($v);
                }
            } else {
                $buf .= $pcm;
            }
        }
        if (strlen($buf) !== 129 + $dataSize) {
            throw new RuntimeException('Generated GUS patch size does not match its header.');
        }
        return $buf;
    }
}

/**
 * Class MelodicRenderer
 *
 * This class is responsible for rendering melodic audio patches based on provided presets and overrides.
 * It estimates the length of the rendered audio and handles looping and sample rate configurations.
 */
final class MelodicRenderer
{
    private const LOW_REGISTER_LAYER_START = 130.81278265;
    private const LOW_REGISTER_LAYER_END = 261.6255653;

    /**
     * The preset configuration for rendering.
     *
     * @var array
     */
    public array $p;
    
    /**
     * The override configuration for rendering.
     *
     * @var array
     */
    public array $o;
    
    /**
     * The sample rate for rendering the audio.
     *
     * @var int
     */
    public int $SR;
    
    /**
     * Indicates whether the rendered audio should loop.
     *
     * @var bool
     */
    public bool $isLoop;

    private static function lowRegisterLayerGain(array $preset): float
    {
        if (!array_key_exists('lowRegisterLayer', $preset) || $preset['lowRegisterLayer'] === null) return 0.0;
        if (!is_numeric($preset['lowRegisterLayer']) || !is_finite((float)$preset['lowRegisterLayer']) ||
            (float)$preset['lowRegisterLayer'] < 0 || (float)$preset['lowRegisterLayer'] > 1) {
            throw new InvalidArgumentException('Low-register layer gain must be a number from 0 to 1.');
        }
        return (float)$preset['lowRegisterLayer'];
    }

    private static function lowRegisterLayerWeight(float $frequency): float
    {
        if ($frequency <= self::LOW_REGISTER_LAYER_START) return 1.0;
        if ($frequency >= self::LOW_REGISTER_LAYER_END) return 0.0;
        $position = log($frequency / self::LOW_REGISTER_LAYER_START, 2);
        $fade = $position * $position * (3 - 2 * $position);
        return 1 - $fade;
    }

    private static function lowRegisterHarmonics(array $preset, array $fallback, float $weight): array
    {
        if (!array_key_exists('lowRegisterHarmonics', $preset) || $preset['lowRegisterHarmonics'] === null) return $fallback;
        $harmonics = $preset['lowRegisterHarmonics'];
        if (!is_array($harmonics) || $harmonics === []) {
            throw new InvalidArgumentException('Low-register harmonics must be a non-empty array of non-negative numbers.');
        }
        foreach ($harmonics as $amplitude) {
            if (!is_numeric($amplitude) || !is_finite((float)$amplitude) || (float)$amplitude < 0) {
                throw new InvalidArgumentException('Low-register harmonics must be a non-empty array of non-negative numbers.');
            }
        }
        $harmonics = array_map('floatval', $harmonics);
        if ($weight >= 1) return $harmonics;
        $length = max(count($fallback), count($harmonics));
        $blended = [];
        for ($i = 0; $i < $length; $i++) {
            $base = $fallback[$i] ?? 0.0;
            $tuned = $harmonics[$i] ?? 0.0;
            $blended[] = $base * (1 - $weight) + $tuned * $weight;
        }
        return $blended;
    }

    private static function lowRegisterDecay(array $preset, float $fallback, float $weight): float
    {
        if (!array_key_exists('lowRegisterDecay', $preset) || $preset['lowRegisterDecay'] === null) return $fallback;
        if (!is_numeric($preset['lowRegisterDecay']) || !is_finite((float)$preset['lowRegisterDecay']) ||
            (float)$preset['lowRegisterDecay'] < 0) {
            throw new InvalidArgumentException('Low-register decay must be a finite non-negative number.');
        }
        $decay = (float)$preset['lowRegisterDecay'];
        return $fallback * (1 - $weight) + $decay * $weight;
    }

    /**
     * Constructor for the MelodicRenderer class.
     *
     * @param array|object $preset The preset configuration for rendering.
     * @param array|object $override Optional overrides for the preset configuration.
     */
    public function __construct(array|object $preset, array|object $override = [])
    {
        $this->p = gus_array($preset);
        $this->o = gus_array($override);
        $this->SR = (int)($this->o['sampleRate'] ?? $this->p['sampleRate'] ?? 22050);
        $this->isLoop = (bool)(($this->p['loop'] ?? false) && !($this->o['forceNoLoop'] ?? false));
    }

    /**
     * Estimate the length of the rendered audio based on the preset and override configurations.
     *
     * @param array|object $preset The preset configuration for rendering.
     * @param array|object $override Optional overrides for the preset configuration.
     * @return int The estimated length of the rendered audio in samples.
     */
    public static function estimateLength(array|object $preset, array|object $override = []): int
    {
        $p = gus_array($preset);
        $o = gus_array($override);
        $SR = (int)($o['sampleRate'] ?? $p['sampleRate'] ?? 22050);
        if (($p['renderMode'] ?? null) === 'drum') {
            $duration = $o['duration'] ?? $p['duration'] ?? 0.5;
            $length = (int)round($SR * $duration);
            if (($p['loop'] ?? false) !== true) return $length;
            $loopStart = max(0, min($length - 1, (int)round(($p['loopStartSeconds'] ?? 0) * $SR)));
            $loopEnd = max($loopStart + 1, min($length, (int)round(($p['loopEndSeconds'] ?? $duration) * $SR)));
            $cross = min((int)round(($p['loopCrossfadeSeconds'] ?? 0) * $SR), (int)floor(($loopEnd - $loopStart) / 4));
            return $cross > 1 ? $length - $cross : $length;
        }
        if (($p['loop'] ?? false) && !($o['forceNoLoop'] ?? false)) {
            $target = (float)($o['frequency'] ?? $p['frequency'] ?? 441);
            $cs = (int)($p['cycleSamples'] ?? max(2, (int)round($SR / $target)));
            $natural = $SR / $cs;
            $env = $p['envelope'] ?? ['release' => .3];
            $explicit = isset($p['loopStartSeconds']) || isset($p['loopEndSeconds']);
            if ($explicit && (!is_numeric($p['loopStartSeconds'] ?? null) || $p['loopStartSeconds'] < 0 || !is_numeric($p['loopEndSeconds'] ?? null) || $p['loopEndSeconds'] <= ($p['loopStartSeconds'] ?? 0))) throw new InvalidArgumentException('Loop start and end times must be valid, increasing seconds values.');
            $loopStart = $explicit ? (int)round($p['loopStartSeconds'] * $natural) : (int)($p['loopSkip'] ?? 3);
            $cycles = $explicit ? max($loopStart + 1, (int)round($p['loopEndSeconds'] * $natural)) : (int)($p['cycles'] ?? 12);
            if (self::lowRegisterLayerGain($p) > 0 && self::lowRegisterLayerWeight($natural) > 0) {
                $loopStart -= $loopStart % 2;
                $cycles += $cycles % 2;
                $cycles = max($loopStart + 2, $cycles);
            }
            $release = is_numeric($env['release'] ?? null) && $env['release'] > 0 ? $env['release'] : .3;
            $tail = (int)($p['tailCycles'] ?? max(4, ceil($target * $release)));
            return $cs * ($cycles + $tail);
        }
        return !empty($p['length']) ? (int)round($p['length'] * $SR / 22050) : (int)round($SR * (($o['duration'] ?? .25)));
    }

    /**
     * Render the melodic audio based on the preset and override configurations.
     *
     * @return array An associative array containing the rendered PCM data, length, loop information, and natural frequency.
     * @throws InvalidArgumentException If required parameters are missing or invalid.
     */
    public function render(): array
    {
        $p = $this->p;
        $o = $this->o;
        $SR = $this->SR;
        $isLoop = $this->isLoop;
        if (($p['renderMode'] ?? null) === 'drum') {
            $reference = is_numeric($p['frequency'] ?? null) && $p['frequency'] > 0 ? $p['frequency'] : ($p['tones'][0]['endFrequency'] ?? null);
            $renderFreq = is_numeric($o['frequency'] ?? null) && $o['frequency'] > 0 ? $o['frequency'] : ($reference ?? null);
            if (!is_numeric($reference) || $reference <= 0 || !is_numeric($renderFreq) || $renderFreq <= 0) throw new InvalidArgumentException('One-shot melodic presets require a positive reference frequency.');
            $scale = ($p['pitchInvariant'] ?? false) ? 1 : (float)$renderFreq / (float)$reference;
            $preset = $p;
            $preset['duration'] = $o['duration'] ?? $p['duration'] ?? .5;
            $preset['tones'] = [];
            foreach ($p['tones'] ?? [] as $tone) {
                $tone['startFrequency'] = (float)$tone['startFrequency'] * $scale;
                $tone['endFrequency'] = (float)$tone['endFrequency'] * $scale;
                if (is_numeric($tone['peakFrequency'] ?? null)) $tone['peakFrequency'] = (float)$tone['peakFrequency'] * $scale;
                $preset['tones'][] = $tone;
            }
            if (isset($p['noise']['bandpass']['center'])) $preset['noise']['bandpass']['center'] = $p['noise']['bandpass']['center'] * $scale;
            if (is_numeric($preset['highpass'] ?? null)) $preset['highpass'] = (float)$preset['highpass'] * $scale;
            if (is_numeric($preset['lowpass'] ?? null)) $preset['lowpass'] = (float)$preset['lowpass'] * $scale;
            $rendered = (new DrumRenderer($preset, $SR))->render();
            $loop = ($p['loop'] ?? false) === true;
            $pcm = $rendered['pcm'];
            $loopStart = 0;
            $loopEnd = $rendered['length'];
            if ($loop) {
                $loopStart = max(0, min($rendered['length'] - 1, (int)round(($p['loopStartSeconds'] ?? 0) * $SR)));
                $loopEnd = max($loopStart + 1, min($rendered['length'], (int)round(($p['loopEndSeconds'] ?? ($p['duration'] ?? .5)) * $SR)));
                $cross = min((int)round(($p['loopCrossfadeSeconds'] ?? 0) * $SR), (int)floor(($loopEnd - $loopStart) / 4));
                if ($cross > 1) {
                    $loopPcm = array_fill(0, $loopEnd - $loopStart - $cross, 0.0);
                    for ($i = 0; $i < $cross; $i++) {
                        $mix = $i / ($cross - 1);
                        $tail = $rendered['pcm'][$loopEnd - $cross + $i];
                        $head = $rendered['pcm'][$loopStart + $i];
                        $loopPcm[$i] = $tail * (1 - $mix) + $head * $mix;
                    }
                    for ($i = $loopStart + $cross, $j = $cross; $i < $loopEnd - $cross; $i++, $j++) $loopPcm[$j] = $rendered['pcm'][$i];
                    $pcm = array_fill(0, $loopStart + count($loopPcm) + $rendered['length'] - $loopEnd, 0.0);
                    for ($i = 0; $i < $loopStart; $i++) $pcm[$i] = $rendered['pcm'][$i];
                    for ($i = 0; $i < count($loopPcm); $i++) $pcm[$loopStart + $i] = $loopPcm[$i];
                    for ($i = $loopEnd, $j = $loopStart + count($loopPcm); $i < $rendered['length']; $i++, $j++) $pcm[$j] = $rendered['pcm'][$i];
                    $loopEnd = $loopStart + count($loopPcm);
                }
            }
            $rendered['pcm'] = $pcm;
            $rendered['length'] = count($pcm);
            $rendered['loop'] = $loop;
            $rendered['loopStart'] = $loop ? $loopStart : $rendered['loopStart'];
            $rendered['loopEnd'] = $loop ? $loopEnd : $rendered['loopEnd'];
            $rendered['naturalFreq'] = $renderFreq;
            return $rendered;
        }

        $length = 0;
        $baseFreq = 0.0;
        $loopStart = 0;
        $loopEnd = 0;
        $cs = 50;
        $naturalFreq = 0.0;
        $env = $p['envelope'] ?? ['attack' => .005, 'decay' => .5, 'sustain' => 0, 'release' => .3];
        if ($isLoop) {
            $target = (float)($o['frequency'] ?? $p['frequency'] ?? 441);
            $cs = (int)($p['cycleSamples'] ?? max(2, (int)round($SR / $target)));
            $naturalFreq = $SR / $cs;
            $explicit = isset($p['loopStartSeconds']) || isset($p['loopEndSeconds']);
            if ($explicit && (!is_numeric($p['loopStartSeconds'] ?? null) || $p['loopStartSeconds'] < 0 || !is_numeric($p['loopEndSeconds'] ?? null) || $p['loopEndSeconds'] <= ($p['loopStartSeconds'] ?? 0))) throw new InvalidArgumentException('Loop start and end times must be valid, increasing seconds values.');
            $loopStartCycles = $explicit ? (int)round($p['loopStartSeconds'] * $naturalFreq) : (int)($p['loopSkip'] ?? 3);
            $cycles = $explicit ? max($loopStartCycles + 1, (int)round($p['loopEndSeconds'] * $naturalFreq)) : (int)($p['cycles'] ?? 12);
            if (self::lowRegisterLayerGain($p) > 0 && self::lowRegisterLayerWeight($naturalFreq) > 0) {
                $loopStartCycles -= $loopStartCycles % 2;
                $cycles += $cycles % 2;
                $cycles = max($loopStartCycles + 2, $cycles);
            }
            $release = is_numeric($env['release'] ?? null) && $env['release'] > 0 ? $env['release'] : .3;
            $tail = (int)($p['tailCycles'] ?? max(4, ceil($target * $release)));
            $loopStart = $loopStartCycles * $cs;
            $loopEnd = $cs * $cycles;
            $length = $loopEnd + $cs * $tail;
            $baseFreq = $naturalFreq;
        } else {
            $length = !empty($p['length']) ? (int)round($p['length'] * $SR / 22050) : (int)round($SR * (($o['duration'] ?? .25)));
            $baseFreq = (float)($o['frequency'] ?? $p['frequency'] ?? 441);
            $naturalFreq = $baseFreq;
        }

        $vib = $isLoop ? null : ($p['vibrato'] ?? null);
        $detunes = $isLoop ? [0] : ($p['detune'] ?? [0]);
        $noiseAmt = (float)($p['noise'] ?? 0);
        $fm = ($p['frequencyModulation'] ?? null) && (!$isLoop || is_int($p['frequencyModulation']['ratio'] ?? null)) ? $p['frequencyModulation'] : null;
        $lowLayerWeight = self::lowRegisterLayerWeight($naturalFreq);
        $envelopeDecay = self::lowRegisterDecay($p, (float)($env['decay'] ?? .5), $lowLayerWeight);
        $lowLayerGain = self::lowRegisterLayerGain($p) * $lowLayerWeight;
        $lowLayerActive = $lowLayerGain > 0;
        $baseHarm = $p['harmonics'] ?? [1];
        $harm = $lowLayerWeight > 0
            ? self::lowRegisterHarmonics($p, $baseHarm, $lowLayerWeight)
            : $baseHarm;
        $inharm = $isLoop ? 0 : (float)($p['inharmonicity'] ?? 0);
        $atk = $isLoop ? ($p['loopAttackNoise'] ?? null) : ($p['attackNoise'] ?? null);
        $pluck = $isLoop ? null : ($p['pluckTransient'] ?? null);
        $trem = $isLoop ? ($p['tremolo'] ?? null) : null;
        $pluckPosition = is_numeric($p['pluckPosition'] ?? null) ? max(.01, min(.49, (float)$p['pluckPosition'])) : null;
        $scoop = $isLoop ? null : ($p['pitchScoop'] ?? null);
        $scoopTime = $scoop ? (($scoop['time'] ?? 0) ?: .03) : 0.0;
        $scoopDepth = $scoop ? (($scoop['depth'] ?? 0) ?: .05) : 0.0;
        $vibOnset = $p['vibratoOnset'] ?? ($isLoop ? 0 : .12);
        $pDecay = $p['partialDecay'] ?? null;
        $nP = count($harm);
        $harmonicBaseAmplitudes = [];
        $harmonicAmplitudes = [];
        $harmonicStretch = [];
        $partialDecayGains = [];
        $partialDecaySteps = [];
        $pluckFundamental = $pluckPosition !== null
            ? max(.01, abs(sin(M_PI * $pluckPosition)))
            : 1.0;
        for ($k = 0; $k < $nP; $k++) {
            $order = $k + 1;
            $amplitude = (float)$harm[$k];
            $harmonicBaseAmplitudes[$k] = $amplitude;
            if ($pluckPosition !== null) {
                $amplitude *= abs(sin(M_PI * $order * $pluckPosition)) / $pluckFundamental;
            }
            $harmonicAmplitudes[$k] = $amplitude;
            $harmonicStretch[$k] = $inharm > 0
                ? $order * sqrt(1 + $inharm * $order * $order)
                : $order;
            if ($pDecay) {
                $decay = (float)($pDecay[$k] ?? 1);
                $partialDecayGains[$k] = 1.0;
                $partialDecaySteps[$k] = exp(-1 / ($SR * $decay));
            }
        }
        $antiAlias = !empty($p['antiAlias']);
        $tau = GUSPatchGenerator::TAU;
        $voices = [];
        foreach ($detunes as $c) {
            $phases = array_fill(0, $nP, 0.0);
            if (is_array($p['phases'] ?? null)) {
                foreach ($phases as $k => $v) {
                    $x = $p['phases'][$k] ?? 0;
                    $phases[$k] = is_numeric($x) ? $x - floor($x) : 0;
                }
            }
            $voices[] = ['phases' => $phases, 'lowLayerPhases' => $lowLayerActive ? array_fill(0, $nP, 0.0) : [], 'modPhase' => 0.0, 'ratio' => pow(2, (float)$c / 1200)];
        }
        $voiceCount = count($voices);
        $out = array_fill(0, $length, 0.0);
        $noiseLoopLength = $cs;
        if ($isLoop && ($p['loopNoise'] ?? false) === true) {
            $noiseLoopLength = max(2, $loopEnd - $loopStart);
        }
        $noiseBuf = $isLoop && $noiseAmt > 0 && empty($p['noiseOnly']) ? $this->buildLoopNoise($noiseLoopLength, 'pink') : null;
        $lowNoiseAmt = $isLoop && ($p['noiseOnly'] ?? false) ? (float)($p['lowNoise'] ?? 0) : 0;
        $lowNoiseBuf = $lowNoiseAmt > 0 ? $this->buildLoopNoise($cs, 'brown') : null;
        $fadeSamples = $isLoop && ($p['loopFadeIn'] ?? true) !== false ? $cs : 0;
        $loopAttackSamples = $isLoop && ($p['loopFadeIn'] ?? true) !== false && !empty($p['loopAttack']) ? min($loopStart, max(1, (int)round($SR * $p['loopAttack']))) : 0;
        for ($i = 0; $i < $length; $i++) {
            $t = $i / $SR;
            $sc = 0.0;
            if ($scoopTime > 0 && $t < $scoopTime * 4) $sc = $scoopDepth * exp(-$t / $scoopTime);
            $vDepth = 0.0;
            if ($vib) {
                $onset = min(1, $t / max(.001, (float)$vibOnset));
                $vDepth = (float)$vib['depth'] * $onset * sin($tau * (float)($vib['rate'] ?? 0) * $t);
            }
            $sample = 0.0;
            foreach ($voices as &$v) {
                $f0 = $baseFreq * $v['ratio'] * (1 + $vDepth) * (1 + $sc);
                if ($fm) {
                    $v['modPhase'] += ($f0 * (float)$fm['ratio']) / $SR;
                    $v['modPhase'] -= floor($v['modPhase']);
                    $mod = sin($tau * $v['modPhase']) * (float)$fm['index'];
                    $v['phases'][0] += $f0 / $SR;
                    $v['phases'][0] -= floor($v['phases'][0]);
                    $sample += sin($tau * $v['phases'][0] + $mod);
                } else {
                    for ($k = 0; $k < $nP; $k++) {
                        $a = $harmonicBaseAmplitudes[$k];
                        if ($a == 0) continue;
                        $pf = $f0 * $harmonicStretch[$k];
                        $v['phases'][$k] += $pf / $SR;
                        $v['phases'][$k] -= floor($v['phases'][$k]);
                        if ($antiAlias && $pf > $SR * .49) continue;
                        $pAmp = $harmonicAmplitudes[$k];
                        if ($pDecay) $pAmp *= $partialDecayGains[$k];
                        $sample += $pAmp * sin($tau * $v['phases'][$k]);
                        if ($lowLayerActive) {
                            $layerFrequency = $f0 * .5 * ($k + 1);
                            $v['lowLayerPhases'][$k] += $layerFrequency / $SR;
                            $v['lowLayerPhases'][$k] -= floor($v['lowLayerPhases'][$k]);
                            if (!$antiAlias || $layerFrequency < $SR * .49) {
                                $sample += $lowLayerGain * $a * sin($tau * $v['lowLayerPhases'][$k]);
                            }
                        }
                    }
                }
            }
            $sample /= $voiceCount;
            if ($noiseAmt > 0) {
                $n = $noiseBuf ? $noiseBuf[$i % $noiseLoopLength] : GUSPatchGenerator::randomFloatForRender();
                $sample = $sample * (1 - $noiseAmt) + $n * $noiseAmt;
            }
            if ($lowNoiseBuf) {
                $low = $lowNoiseBuf[$i % $cs];
                $sample = $sample * (1 - $lowNoiseAmt) + $low * $lowNoiseAmt;
            }
            $tremolo = 1.0;
            if ($trem) {
                $rate = max(.1, min(25, (float)($trem['rate'] ?? 12)));
                $depth = max(0, min(1, (float)($trem['depth'] ?? .75)));
                $chop = .5 + .5 * sin($tau * $rate * $t);
                $tremolo = 1 - $depth + $depth * $chop;
            }
            $out[$i] = $sample * $tremolo * $this->envelope(
                $t, $length, $env, $isLoop, $i, $fadeSamples, $loopAttackSamples, $envelopeDecay
            );
            if ($pDecay) {
                for ($k = 0; $k < $nP; $k++) {
                    $partialDecayGains[$k] *= $partialDecaySteps[$k];
                }
            }
        }
        if ($atk) {
            $dur = max(1, (int)round($SR * (($atk['duration'] ?? .015))));
            $L = min($length, $dur, $isLoop ? $loopStart : $length);
            $burst = GUSPatchGenerator::pinkNoise($L);
            $amp = (float)($atk['amplitude'] ?? .1);
            for ($i = 0; $i < $L; $i++) {
                $e = exp(-$i / ($SR * (($atk['duration'] ?? .015)) * .3));
                $out[$i] += $burst[$i] * $amp * $e;
            }
        }
        if ($pluck && !$isLoop) {
            $dur = max(1, (int)round($SR * (($pluck['duration'] ?? .012))));
            $L = min($length, $dur);
            $burst = GUSPatchGenerator::bandpassNoise($L, (float)($pluck['frequency'] ?? 2500), (float)($pluck['qualityFactor'] ?? 1), $SR, (string)($pluck['type'] ?? 'pink'));
            $amp = (float)($pluck['amplitude'] ?? .03);
            for ($i = 0; $i < $L; $i++) {
                $t = $i / $SR;
                $envExp = exp(-$t / (($pluck['decay'] ?? $dur / $SR * .45)));
                $out[$i] += $burst[$i] * $amp * $envExp;
            }
        }
        if (!$isLoop && isset($p['attackBoost'])) {
            $boost = $p['attackBoost'];
            $dur = max(.001, min(.5, is_numeric($boost['duration'] ?? null) ? (float)$boost['duration'] : .05));
            $gain = max(1.0, is_numeric($boost['gain'] ?? null) ? (float)$boost['gain'] : 1.0);
            $samples = min($length, (int)round($SR * $dur));
            for ($i = 0; $i < $samples; $i++) {
                $t = $i / $SR;
                $envelope = exp(-$t / max($dur / 3, .001));
                $out[$i] *= 1 + ($gain - 1) * $envelope;
            }
        }
        if ($isLoop && $length > $loopEnd) {
            $tail = $length - $loopEnd;
            for ($i = 0; $i < $tail; $i++) {
                $g = .5 * (1 + cos(M_PI * (($i + 1) / $tail)));
                $out[$loopEnd + $i] *= $g;
            }
        }
        if (isset($p['brightness'])) {
            if ($isLoop) {
                if (!empty($p['brightness']['loopCutoff'])) GUSPatchGenerator::lowpass($out, (float)$p['brightness']['loopCutoff'], $SR);
            } else {
                GUSPatchGenerator::brightnessSweep($out, (float)((($p['brightness']['start'] ?? 0) ?: 8000)), (float)((($p['brightness']['end'] ?? 0) ?: 1200)), $SR);
            }
        }
        if (isset($p['guitarAmplifier'])) GUSPatchGenerator::guitarAmplifier($out, $p['guitarAmplifier'], $SR);
        if (isset($p['formants'])) GUSPatchGenerator::applyFormants($out, $p['formants'], $SR);
        if (isset($p['drive'])) GUSPatchGenerator::softClip($out, (float)$p['drive']);
        if (isset($p['graphicEqualizer'])) GUSPatchGenerator::applyGraphicEqualizer($out, array_map('floatval', $p['graphicEqualizer']), $SR);
        if (!$isLoop) {
            $fi = min((int)round($SR * .002), $length);
            for ($i = 0; $i < $fi; $i++) $out[$i] *= $fi ? $i / $fi : 0;
        }
        if (!empty($p['highpass'])) GUSPatchGenerator::highpass($out, (float)$p['highpass'], $SR);
        GUSPatchGenerator::normalize($out, .9);
        return ['pcm' => $out, 'length' => $length, 'loopStart' => $loopStart, 'loopEnd' => $loopEnd, 'loop' => $isLoop, 'SR' => $SR, 'naturalFreq' => $naturalFreq];
    }

    /**
     * Calculate the envelope value at a given time.
     *
     * @param float $t The current time in seconds.
     * @param int $length The total length of the audio in samples.
     * @param array $env The envelope parameters (attack, decay, sustain, release).
     * @param bool $isLoop Whether the audio is looping.
     * @param int $i The current sample index.
     * @param int $fade The number of samples to fade in/out for looping.
     * @param int $loopAttack The number of samples for loop attack.
     * @return float The envelope value at time $t.
     */
    private function envelope(
        float $t,
        int $length,
        array $env,
        bool $isLoop,
        int $i,
        int $fade,
        int $loopAttack,
        float $decay
    ): float
    {
        if ($isLoop) {
            if ($loopAttack > 0) return $i < $loopAttack ? .5 * (1 - cos(M_PI * $i / $loopAttack)) : 1.0;
            return $i < $fade ? $i / $fade : 1.0;
        }
        $e = 0.0;
        if ($t < $env['attack']) {
            $tau = max($env['attack'] / 3, .001);
            $e = 1 - exp(-$t / $tau);
        } elseif ($t < $env['attack'] + $decay) {
            $dt = $t - $env['attack'];
            $tau = max($decay / 3, .001);
            $e = $env['sustain'] + (1 - $env['sustain']) * exp(-$dt / $tau);
        } else {
            $e = $env['sustain'];
        }
        if (($env['release'] ?? 0) > 0) {
            $rel = $length / $this->SR - $env['release'];
            if ($t > $rel) $e *= exp(-3 * (($t - $rel) / $env['release']));
        }
        return $e;
    }

    /**
     * Build a loopable noise buffer of a specified type and length.
     *
     * @param int $cs The number of samples in the noise buffer.
     * @param string $type The type of noise to generate ('pink' or 'brown').
     * @return array The generated noise buffer as an array of floats.
     */
    private function buildLoopNoise(int $cs, string $type = 'pink'): array
    {
        $buf = $type === 'brown' ? GUSPatchGenerator::brownNoise($cs) : GUSPatchGenerator::pinkNoise($cs);
        $np = 0.0;
        foreach ($buf as $v) $np = max($np, abs($v));
        if ($np > 0) foreach ($buf as $i => $v) $buf[$i] = $v / $np;
        return $buf;
    }
}

/**
 * Class DrumRenderer
 *
 * This class is responsible for rendering drum audio patches based on provided presets.
 * It handles the generation of tones, noise, impacts, and other drum-specific characteristics.
 */
final class DrumRenderer
{
    /**
     * The preset configuration for rendering.
     *
     * @var array
     */
    public array $p;
    
    /**
     * The sample rate for rendering the audio.
     *
     * @var int
     */
    public int $SR;
    
    /**
     * The length of the rendered audio in samples.
     *
     * @var int
     */
    public int $length;

    /**
     * Constructor for the DrumRenderer class.
     *
     * @param array|object $preset The preset configuration for rendering.
     * @param int $sampleRate The sample rate for rendering (default is 22050 Hz).
     */
    public function __construct(array|object $preset, int $sampleRate = 22050)
    {
        $this->p = gus_array($preset);
        $this->SR = $sampleRate;
        $this->length = (int)round($sampleRate * ($this->p['duration'] ?? 0.5));
    }

    /**
     * Render the drum audio based on the preset configuration.
     *
     * @return array An associative array containing the rendered PCM data, length, loop information, and sample rate.
     */
    public function render(): array
    {
        $p = $this->p;
        $SR = $this->SR;
        $length = $this->length;
        $envelope = $p['envelope'] ?? [];
        if (!is_array($envelope)) {
            throw new InvalidArgumentException('Drum envelope must be an object.');
        }
        $attackSeconds = $envelope['attack'] ?? 0;
        if (!is_numeric($attackSeconds) || !is_finite((float)$attackSeconds) || (float)$attackSeconds < 0) {
            throw new InvalidArgumentException('Drum envelope attack must be a finite non-negative number.');
        }
        $attackSeconds = (float)$attackSeconds;
        $onsetDelay = $p['onsetDelay'] ?? 0;
        if (!is_numeric($onsetDelay) || !is_finite((float)$onsetDelay) || (float)$onsetDelay < 0) {
            throw new InvalidArgumentException('Drum onset delay must be a finite non-negative number.');
        }
        $delaySamplePosition = $SR * (float)$onsetDelay;
        if (!is_finite($delaySamplePosition) || $delaySamplePosition > 20000000) {
            throw new InvalidArgumentException('Rendered sample length is invalid or too large.');
        }
        $onsetDelaySamples = (int)round($delaySamplePosition);
        $renderedLength = $length + $onsetDelaySamples;
        if ($renderedLength > 20000000) {
            throw new InvalidArgumentException('Rendered sample length is invalid or too large.');
        }
        $out = array_fill(0, $length, 0.0);
        $tones = [];
        foreach ($p['tones'] ?? [] as $tone) {
            $tone['phase'] = 0.0;
            $tone['modPhase'] = 0.0;
            $tones[] = $tone;
        }
        $membrane = isset($p['membrane']) ? $this->setupMembrane($p['membrane'], $SR) : null;
        $metallic = isset($p['metallic']) ? $this->setupMetallic($p['metallic']) : null;
        $impacts = is_array($p['impacts'] ?? null) ? $p['impacts'] : (isset($p['impact']) ? [$p['impact']] : []);
        $impactBuffers = [];
        foreach ($impacts as $cfg) $impactBuffers[] = ['cfg' => $cfg, 'buffer' => $this->buildNoise($cfg, $length, $SR)];
        $noiseBuf = isset($p['noise']) ? $this->buildNoise($p['noise'], $length, $SR) : null;
        $noiseLayers = [];
        foreach ($p['noiseLayers'] ?? [] as $cfg) $noiseLayers[] = ['cfg' => $cfg, 'buffer' => $this->buildNoise($cfg, $length, $SR)];
        $noiseBurstsBuf = isset($p['noiseBursts']) ? $this->buildNoiseBursts($p['noiseBursts'], $length, $SR) : null;

        for ($i = 0; $i < $length; $i++) {
            $t = $i / $SR;
            $sample = $this->tones($t, $tones);
            if ($noiseBurstsBuf) $sample += $noiseBurstsBuf[$i];
            if ($membrane) $sample += $this->membrane($t, $membrane);
            if ($metallic) $sample += $this->metallic($t, $metallic);
            foreach ($impactBuffers as $impact) $sample += $this->impact($t, $impact['buffer'], $impact['cfg']);
            if ($noiseBuf) $sample += $this->noise($t, $noiseBuf, $p['noise']);
            foreach ($noiseLayers as $layer) $sample += $this->noise($t, $layer['buffer'], $layer['cfg']);
            $sample += $this->click($t);
            $sample = $this->bursts($t, $sample);
            if ($attackSeconds > 0 && $t < $attackSeconds) {
                $sample *= 1 - exp(-$t / max($attackSeconds / 3, 0.001));
            }
            $out[$i] = $sample;
        }
        if (!empty($p['highpass'])) GUSPatchGenerator::highpass($out, (float)$p['highpass'], (float)$SR);
        if (!empty($p['lowpass'])) GUSPatchGenerator::lowpass($out, (float)$p['lowpass'], (float)$SR);
        if (isset($p['graphicEqualizer'])) GUSPatchGenerator::applyGraphicEqualizer($out, array_map('floatval', $p['graphicEqualizer']), (float)$SR);
        GUSPatchGenerator::fadeIn($out, min(64, (int)floor($length * 0.01)));
        $fadeOutSamples = is_numeric($p['fadeOut'] ?? null) && (float)$p['fadeOut'] > 0
            ? (int)round($SR * (float)$p['fadeOut']) : min(96, (int)floor($length * 0.05));
        GUSPatchGenerator::fadeOut($out, min($length, $fadeOutSamples));
        GUSPatchGenerator::normalize($out, 0.9);
        if ($onsetDelaySamples > 0) {
            $out = array_merge(array_fill(0, $onsetDelaySamples, 0.0), $out);
        }
        return ['pcm' => $out, 'length' => $renderedLength, 'loop' => false, 'loopStart' => 0, 'loopEnd' => 0, 'SR' => $SR];
    }

    /**
     * Calculate the combined output of all tones at a given time.
     *
     * @param float $t The current time in seconds.
     * @param array $tones An array of tone configurations, each containing frequency and amplitude parameters.
     * @return float The combined output of all tones at time $t.
     */
    private function tones(float $t, array &$tones): float
    {
        $tau = GUSPatchGenerator::TAU;
        $s = 0.0;
        foreach ($tones as &$tn) {
            $delay = is_numeric($tn['delay'] ?? null) && is_finite((float)$tn['delay'])
                ? max(0.0, (float)$tn['delay']) : 0.0;
            $elapsed = $t - $delay;
            if ($elapsed < 0) continue;
            if (is_numeric($tn['peakFrequency'] ?? null)) {
                $rise = max(0.001, (float)($tn['riseTime'] ?? 0.1));
                $fall = max(0.001, (float)($tn['fallTime'] ?? 0.03));
                if ($elapsed < $rise) {
                    $progress = $elapsed / $rise;
                    $eased = $progress * $progress * (3 - 2 * $progress);
                    $f = (float)$tn['startFrequency'] + ((float)$tn['peakFrequency'] - (float)$tn['startFrequency']) * $eased;
                } else {
                    $progress = min(1.0, ($elapsed - $rise) / $fall);
                    $f = (float)$tn['peakFrequency'] + ((float)$tn['endFrequency'] - (float)$tn['peakFrequency']) * $progress * $progress;
                }
            } else {
                $f = (float)$tn['endFrequency'] + ((float)$tn['startFrequency'] - (float)$tn['endFrequency']) * exp(-$elapsed / (float)($tn['pitchDecay'] ?? 0.02));
            }
            $tn['phase'] += $f / $this->SR;
            if ($tn['phase'] >= 1) $tn['phase'] -= floor($tn['phase']);
            if (isset($tn['frequencyModulation'])) {
                $mf = $f * (float)$tn['frequencyModulation']['ratio'];
                $tn['modPhase'] += $mf / $this->SR;
                if ($tn['modPhase'] >= 1) $tn['modPhase'] -= floor($tn['modPhase']);
                $val = sin($tau * $tn['phase'] + sin($tau * $tn['modPhase']) * (float)$tn['frequencyModulation']['index']);
            } else {
                $val = sin($tau * $tn['phase']);
            }
            $s += $val * (float)($tn['amplitude'] ?? 1) * exp(-$elapsed / (float)($tn['decay'] ?? 0.3));
        }
        unset($tn);
        return $s;
    }

    /**
     * Set up the membrane modes based on the provided configuration.
     *
     * @param array $cfg The configuration for the membrane, including frequency, modes, and decay parameters.
     * @param int $SR The sample rate for rendering.
     * @return array An array of membrane mode configurations, each containing start/end frequencies, amplitude, decay, and phase.
     */
    private function setupMembrane(array $cfg, int $SR): array
    {
        $base = (float)($cfg['frequency'] ?? 200);
        $ratios = [1.0, 1.593, 2.136, 2.295, 2.653, 2.917, 3.156];
        $amps = [1.0, .55, .30, .20, .13, .08, .05];
        $decays = [1.0, .75, .55, .45, .35, .28, .22];
        $list = $cfg['modes'] ?? [];
        if (!$list) foreach ($ratios as $i => $r) $list[] = ['ratio' => $r, 'amplitude' => $amps[$i] ?? .1, 'decay' => $decays[$i] ?? .3];
        $out = [];
        foreach ($list as $m) $out[] = [
            'startFrequency' => $base * (float)$m['ratio'] * (float)($m['startRatio'] ?? 1.2),
            'endFrequency' => $base * (float)$m['ratio'],
            'pitchDecay' => (float)($cfg['pitchDecay'] ?? .05),
            'amplitude' => (float)$m['amplitude'],
            'decay' => (float)($cfg['decay'] ?? .4) * (float)$m['decay'],
            'phase' => 0.0
        ];
        return $out;
    }

    /**
     * Calculate the combined output of all membrane modes at a given time.
     *
     * @param float $t The current time in seconds.
     * @param array $modes An array of membrane mode configurations, each containing start/end frequencies, amplitude, decay, and phase.
     * @return float The combined output of all membrane modes at time $t.
     */
    private function membrane(float $t, array &$modes): float
    {
        $tau = GUSPatchGenerator::TAU;
        $s = 0.0;
        foreach ($modes as &$m) {
            $f = $m['endFrequency'] + ($m['startFrequency'] - $m['endFrequency']) * exp(-$t / $m['pitchDecay']);
            $m['phase'] += (float)$f / $this->SR;
            if ($m['phase'] >= 1) $m['phase'] -= floor($m['phase']);
            $s += sin($tau * $m['phase']) * $m['amplitude'] * exp(-$t / $m['decay']);
        }
        unset($m);
        return $s;
    }

    /**
     * Set up the metallic modes based on the provided configuration.
     *
     * @param array $cfg The configuration for the metallic sound, including base frequency, partials, decay, and amplitude.
     * @return array An array of metallic mode configurations, each containing frequency, phase, amplitude, and decay.
     */
    private function setupMetallic(array $cfg): array
    {
        $base = (float)($cfg['baseFreq'] ?? 400);
        $ratios = $cfg['partials'] ?? [1, 1.34, 1.71, 2.04, 2.42, 2.83, 3.17, 3.62, 4.15, 4.68];
        $decay = (float)($cfg['decay'] ?? .3);
        $amp = (float)($cfg['amplitude'] ?? .5);
        $out = [];
        $modes = $cfg['modes'] ?? null;
        if (!$modes) {
            foreach ($ratios as $i => $ratio) $modes[] = ['ratio' => $ratio, 'amplitude' => $amp / (1 + $i * .35), 'decay' => $decay / (1 + $i * .25)];
        }
        foreach ($modes as $mode) $out[] = ['frequency' => $base * (float)$mode['ratio'], 'phase' => ($cfg['randomPhase'] ?? false) ? mt_rand() / mt_getrandmax() : 0.0, 'amplitude' => (float)$mode['amplitude'], 'decay' => (float)$mode['decay']];
        return $out;
    }

    /**
     * Calculate the combined output of all metallic modes at a given time.
     *
     * @param float $t The current time in seconds.
     * @param array $partials An array of metallic mode configurations, each containing frequency, phase, amplitude, and decay.
     * @return float The combined output of all metallic modes at time $t.
     */
    private function metallic(float $t, array &$partials): float
    {
        $tau = GUSPatchGenerator::TAU;
        $s = 0.0;
        foreach ($partials as &$pt) {
            $pt['phase'] += (float)$pt['frequency'] / ($this->SR);
            if ($pt['phase'] >= 1) $pt['phase'] -= floor($pt['phase']);
            $s += sin($tau * $pt['phase']) * $pt['amplitude'] * exp(-$t / $pt['decay']);
        }
        unset($pt);
        return $s;
    }

    /**
     * Build a noise buffer based on the provided configuration.
     *
     * @param array $cfg The configuration for the noise, including type, bandpass parameters, and amplitude.
     * @param int $length The length of the noise buffer in samples.
     * @param int $SR The sample rate for rendering.
     * @return array The generated noise buffer as an array of floats.
     */
    private function buildNoise(array $cfg, int $length, int $SR): array
    {
        $type = $cfg['type'] ?? 'white';
        if (isset($cfg['bandpass'])) return GUSPatchGenerator::bandpassNoise($length, (float)$cfg['bandpass']['center'], (float)($cfg['bandpass']['qualityFactor'] ?? 1), $SR, $type);
        return $type === 'pink' ? GUSPatchGenerator::pinkNoise($length) : ($type === 'brown' ? GUSPatchGenerator::brownNoise($length) : array_map(fn() => GUSPatchGenerator::randomFloatForRender(), array_fill(0, $length, null)));
    }

    /**
     * Calculate the noise output at a given time based on the provided buffer and configuration.
     *
     * @param float $t The current time in seconds.
     * @param array $buf The noise buffer containing pre-generated noise samples.
     * @param array $cfg The configuration for the noise, including amplitude, attack, and decay parameters.
     * @return float The noise output at time $t.
     */
    private function noise(float $t, array $buf, array $cfg): float
    {
        if (!($cfg['amplitude'] ?? 0)) return 0.0;
        $idx = min(count($buf) - 1, (int)floor($t * $this->SR));
        $attack = is_numeric($cfg['attack'] ?? null) && $cfg['attack'] > 0 ? min(1, $t / (float)$cfg['attack']) : 1;
        $attack = $attack * $attack * (3 - 2 * $attack);
        return $buf[$idx] * (float)$cfg['amplitude'] * $attack * exp(-$t / (float)($cfg['decay'] ?? .1));
    }

    /**
     * Build a noise burst buffer based on the provided configuration.
     *
     * @param array $cfg The configuration for the noise bursts, including band parameters and density.
     * @param int $length The length of the noise burst buffer in samples.
     * @param int $SR The sample rate for rendering.
     * @return array The generated noise burst buffer as an array of floats.
     */
    private function buildNoiseBursts(array $cfg, int $length, int $SR): array
    {
        $out = array_fill(0, $length, 0.0);
        $bands = $cfg['bands'] ?? [['center' => 900, 'qualityFactor' => .7, 'amplitude' => .31], ['center' => 1800, 'qualityFactor' => .75, 'amplitude' => .69], ['center' => 3400, 'qualityFactor' => .8, 'amplitude' => .60], ['center' => 6500, 'qualityFactor' => .7, 'amplitude' => .24]];
        $bankLength = max(256, (int)round($SR * .08));
        $noiseBanks = [];
        foreach ($bands as $band) {
            $noise = GUSPatchGenerator::bandpassNoise($bankLength, (float)$band['center'], (float)$band['qualityFactor'], $SR);
            $energy = 0.0;
            foreach ($noise as $v) $energy += $v * $v;
            $rms = sqrt($energy / count($noise));
            if ($rms > 0) foreach ($noise as $i => $v) $noise[$i] = $v / $rms;
            $noiseBanks[] = ['noise' => $noise, 'amplitude' => (float)$band['amplitude']];
        }
        $density = max(1, (float)($cfg['density'] ?? 155));
        $addClap = static function (int $start, float $intensity) use (&$out, $noiseBanks, $SR, $length): void {
            $fastDecay = .004 + mt_rand() / mt_getrandmax() * .009;
            $roomDecay = .018 + mt_rand() / mt_getrandmax() * .045;
            $eventLength = (int)round($SR * (.008 + mt_rand() / mt_getrandmax() * .045));
            $attackLength = max(1, (int)round($SR * (.0004 + mt_rand() / mt_getrandmax() * .0012)));
            $sources = [];
            foreach ($noiseBanks as $band) {
                $sources[] = [
                    'noise' => $band['noise'],
                    'amplitude' => $band['amplitude'],
                    'offset' => (int)floor(mt_rand() / mt_getrandmax() * count($band['noise']))
                ];
            }
            for ($j = 0; $j < $eventLength && $start + $j < $length; $j++) {
                $attack = min(1, $j / $attackLength);
                $time = $j / $SR;
                $envelope = $attack * (.72 * exp(-$time / $fastDecay) + .28 * exp(-$time / $roomDecay));
                $sample = 0.0;
                foreach ($sources as $source) {
                    $sample += $source['noise'][($source['offset'] + $j) % count($source['noise'])] * $source['amplitude'];
                }
                $out[$start + $j] += $sample * $envelope * $intensity;
            }
        };
        $time = mt_rand() / mt_getrandmax() * .012;
        while ($time < $length / $SR) {
            $start = (int)round($time * $SR);
            $intensity = .35 + mt_rand() / mt_getrandmax() * .9;
            $addClap($start, $intensity);
            if (mt_rand() / mt_getrandmax() < .24) {
                $doubleOffset = (int)round($SR * (.006 + mt_rand() / mt_getrandmax() * .018));
                $doubleIntensity = $intensity * (.18 + mt_rand() / mt_getrandmax() * .3);
                $addClap($start + $doubleOffset, $doubleIntensity);
            }
            $time += -log(max(1e-6, mt_rand() / mt_getrandmax())) / $density;
        }
        GUSPatchGenerator::normalize($out, (float)($cfg['peak'] ?? 0.95));
        return $out;
    }

    /**
     * Calculate the impact output at a given time based on the provided buffer and configuration.
     *
     * @param float $t The current time in seconds.
     * @param array $buf The impact buffer containing pre-generated impact samples.
     * @param array $cfg The configuration for the impact, including delay, duration, amplitude, and decay parameters.
     * @return float The impact output at time $t.
     */
    private function impact(float $t, array $buf, array $cfg): float
    {
        $elapsed = $t - (float)($cfg['delay'] ?? 0);
        if ($elapsed < 0 || $elapsed >= ($cfg['duration'] ?? 0.06)) return 0.0;
        $idx = min(count($buf) - 1, (int)floor($elapsed * $this->SR));
        return $buf[$idx] * (float)($cfg['amplitude'] ?? 1) * exp(-$elapsed / (float)($cfg['decay'] ?? 0.015));
    }

    /**
     * Calculate the click output at a given time.
     *
     * @param float $t The current time in seconds.
     * @return float The click output at time $t.
     */
    private function click(float $t): float
    {
        $c = $this->p['click'] ?? null;
        if (!$c || $t >= ($c['duration'] ?? 0)) return 0.0;
        return GUSPatchGenerator::randomFloatForRender() * ($c['amplitude'] ?? 1) * (1 - $t / $c['duration']);
    }

    /**
     * Calculate the burst output at a given time based on the provided sample.
     *
     * @param float $t The current time in seconds.
     * @param float $sample The current sample value before applying bursts.
     * @return float The sample value after applying bursts.
     */
    private function bursts(float $t, float $sample): float
    {
        if (!isset($this->p['bursts'])) return $sample;
        $burst = 0.0;
        foreach ($this->p['bursts'] as $bt) if ($t >= ($bt) && $t < $bt + 0.012) $burst = max($burst, 1 - ($t - $bt) / 0.012);
        return $burst > 0 ? $sample * 0.2 + GUSPatchGenerator::randomFloatForRender() * $burst * 0.95 : $sample;
    }
}

/**
 * Class InstrumentLibrary
 *
 * This class manages the collection of melodic and drum instrument presets.
 * It provides methods to load, resolve, and retrieve instrument presets based on MIDI program numbers or drum notes.
 */
final class InstrumentLibrary
{
    /**
     * @var array The collection of melodic instrument presets, indexed by MIDI program numbers (0-127).
     */
    public array $melodic;
    
    /**
     * @var array The collection of drum instrument presets, indexed by drum note numbers.
     */
    public array $drums;
    
    /**
     * @var float The master gain for melodic instruments.
     */
    public float $melodicMasterGain;
    
    /**
     * @var float The master gain for drum instruments.
     */
    public float $drumMasterGain;

    /**
     * Constructor for the InstrumentLibrary class.
     *
     * @param mixed|null $melodicPresets The melodic instrument presets (array or object). If null, defaults will be loaded.
     * @param mixed|null $drumPresets The drum instrument presets (array or object). If null, defaults will be loaded.
     */
    public function __construct(mixed $melodicPresets = null, mixed $drumPresets = null)
    {
        if ($melodicPresets === null || $drumPresets === null) {
            $loaded = ProjectPatchGenerator::loadProjectPresets('gm', 0);
            if ($melodicPresets === null) $melodicPresets = $loaded['melodic'];
            if ($drumPresets === null) $drumPresets = $loaded['drum'];
        }
        $this->melodic = $this->buildMelodic($melodicPresets);
        $this->drums = $this->buildDrums($drumPresets);
    }

    /**
     * Resolve a specific preset bank from the provided preset set.
     *
     * @param mixed $presetSet The preset set (array or object) containing banks of instruments.
     * @param int $bankNumber The bank number to resolve (default is 0).
     * @return mixed The resolved preset bank with instruments, or the original set if no banks are defined.
     * @throws InvalidArgumentException If the preset bank data is unavailable or invalid.
     */
    public static function resolvePresetBank(mixed $presetSet, int $bankNumber = 0): mixed
    {
        $set = is_object($presetSet) ? gus_array($presetSet) : $presetSet;
        if (!is_array($set) || isset($set['instruments']) || !isset($set['banks']) || !is_array($set['banks'])) return $set;
        $bankNumbers = [];
        foreach ($set['banks'] as $bank) {
            if (!is_array($bank) || !is_int($bank['bank'] ?? null) || $bank['bank'] < 0 || isset($bankNumbers[$bank['bank']]) || !is_string($bank['name'] ?? null) || trim((string)$bank['name']) === '' || !is_string($bank['description'] ?? null) || trim((string)$bank['description']) === '' || !is_array($bank['instruments'] ?? null)) throw new InvalidArgumentException('Preset bank data is unavailable or invalid.');
            $bankNumbers[$bank['bank']] = true;
        }
        foreach ($set['banks'] as $bank) if (($bank['bank'] ?? null) === $bankNumber) return [...$set, 'instruments' => $bank['instruments']];
        throw new InvalidArgumentException("Preset bank {$bankNumber} is unavailable.");
    }

    /**
     * Find a melodic instrument preset by its MIDI program number.
     *
     * @param int $midi The MIDI program number (0-127).
     * @return array|null The melodic instrument preset if found, or null if not found.
     */
    public function findMelodic(int $midi): ?array
    {
        return $this->melodic[$midi] ?? null;
    }

    /**
     * Find a drum instrument preset by its drum note number.
     *
     * @param int $note The drum note number (0-127).
     * @return array|null The drum instrument preset if found, or null if not found.
     */
    public function findDrum(int $note): ?array
    {
        foreach ($this->drums as $d) if ($d['note'] === $note) return $d;
        return null;
    }

    /**
     * Convert a drum note number to its corresponding frequency in Hertz.
     *
     * @param int $note The drum note number (0-127).
     * @return float The frequency in Hertz corresponding to the drum note.
     */
    public function drumToFreq(int $note): float
    {
        return round(440 * pow(2, (($note) - 69) / 12));
    }

    /**
     * Build the melodic instrument presets from the provided preset set.
     *
     * @param mixed $presetSet The preset set (array or object) containing melodic instruments.
     * @return array An array of melodic instrument presets indexed by MIDI program numbers (0-127).
     * @throws InvalidArgumentException If the melodic preset data is unavailable or invalid.
     */
    private function buildMelodic(mixed $presetSet): array
    {
        $set = $this->normalizeSet($presetSet);
        $set = self::resolvePresetBank($set);
        if (!is_array($set) || !is_numeric($set['gain'] ?? null) || (float)$set['gain'] < 0 || !is_array($set['instruments'] ?? null)) throw new InvalidArgumentException('Melodic preset data is unavailable or invalid.');
        $this->melodicMasterGain = (float)$set['gain'];
        $programs = array_fill(0, 128, null);
        foreach ($set['instruments'] as $i) {
            if (!is_array($i) || !is_int($i['program'] ?? null) || $i['program'] < 0 || $i['program'] > 127 || !is_string($i['family'] ?? null) || !is_string($i['name'] ?? null) || !is_string($i['shortName'] ?? null) || strlen($i['shortName']) > 16 || !is_string($i['description'] ?? null) || trim($i['description']) === '' || !is_array($i['preset'] ?? null)) throw new InvalidArgumentException('Melodic preset data is unavailable or invalid.');
            if ($programs[$i['program']] !== null) throw new InvalidArgumentException("Duplicate melodic preset program: {$i['program']}.");
            $i['description'] = self::truncateDescription($i['description']);
            $programs[$i['program']] = $this->withDefaultGraphicEqualizer($i);
        }
        foreach ($programs as $i) if ($i === null) throw new InvalidArgumentException('Melodic preset data must define every program from 0 to 127.');
        return $programs;
    }

    /**
     * Build the drum instrument presets from the provided preset set.
     *
     * @param mixed $presetSet The preset set (array or object) containing drum instruments.
     * @return array An array of drum instrument presets indexed by drum note numbers.
     * @throws InvalidArgumentException If the drum preset data is unavailable or invalid.
     */
    private function buildDrums(mixed $presetSet): array
    {
        $set = $this->normalizeSet($presetSet);
        $set = self::resolvePresetBank($set);
        if (!is_array($set) || !is_numeric($set['gain'] ?? null) || (float)$set['gain'] < 0 || !is_array($set['instruments'] ?? null)) throw new InvalidArgumentException('Drum preset data is unavailable or invalid.');
        $this->drumMasterGain = (float)$set['gain'];
        $notes = [];
        $out = [];
        foreach ($set['instruments'] as $i) {
            if (!is_array($i) || !is_int($i['note'] ?? null) || $i['note'] < 0 || $i['note'] > 127 || !is_string($i['name'] ?? null) || !is_string($i['shortName'] ?? null) || strlen($i['shortName']) > 16 || !is_string($i['description'] ?? null) || trim($i['description']) === '' || !is_array($i['preset'] ?? null)) throw new InvalidArgumentException('Drum preset data is unavailable or invalid.');
            if (isset($notes[$i['note']])) throw new InvalidArgumentException("Duplicate drum preset note: {$i['note']}.");
            $notes[$i['note']] = true;
            $i['description'] = self::truncateDescription($i['description']);
            $out[] = $this->withDefaultGraphicEqualizer($i);
        }
        return $out;
    }

    private static function truncateDescription(string $description): string
    {
        if (function_exists('mb_substr')) {
            return mb_substr($description, 0, 60, 'UTF-8');
        }

        $characters = preg_split('//u', $description, -1, PREG_SPLIT_NO_EMPTY);
        return is_array($characters)
            ? implode('', array_slice($characters, 0, 60))
            : substr($description, 0, 60);
    }

    /**
     * Normalize the preset set to an array if it is an object.
     *
     * @param mixed $set The preset set (array or object).
     * @return mixed The normalized preset set as an array, or the original set if it is already an array.
     */
    private function normalizeSet(mixed $set): mixed
    {
        return is_object($set) ? gus_array($set) : $set;
    }

    /**
     * Ensure that the instrument preset has a default graphic equalizer configuration.
     *
     * @param array $instrument The instrument preset to modify.
     * @return array The modified instrument preset with a default graphic equalizer if not already defined.
     */
    private function withDefaultGraphicEqualizer(array $instrument): array
    {
        $preset = ['graphicEqualizer' => array_fill(0, count(GUSPatchGenerator::GRAPHIC_EQUALIZER_BANDS), 0)];
        foreach ($instrument['preset'] as $k => $v) $preset[$k] = $v;
        $instrument['preset'] = $preset;
        return $instrument;
    }
}
