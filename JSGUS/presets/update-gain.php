<?php


// Read all presets

$masterGainFactor = 1;
$instrumentGainFactor = 1;

$masterGainFactor = 1;
$instrumentGainFactor = 0.7;

//$masterGainFactor = 1;
//$instrumentGainFactor = 1.7;
//$instruments = [48, 49];

$gainPrecision = 6;


$genres = json_decode(file_get_contents(__DIR__ . '/preset.json'), true);

function updateGainPrecission($currentGain, $precision)
{
    $newGain = round($currentGain, $precision);
    return $newGain;
}

/**
 * Writes the preset data to a JSON file.
 *
 * @param string $file The file path to write to.
 * @param array $data The preset data to write.
 * @return void
 * @throws RuntimeException If the file cannot be written.
 */
function writePresetFile($file, $data)
{
    $json = json_encode($data, JSON_PRETTY_PRINT);
    if ($json === false) {
        throw new RuntimeException('Unable to encode preset JSON: ' . $file . '. ' . json_last_error_msg());
    }

    $json = preg_replace_callback('/^( +)/m', function ($matches) {
        return str_repeat('  ', (int) (strlen($matches[1]) / 4));
    }, $json);

    if ($json === null) {
        throw new RuntimeException('Unable to format preset JSON: ' . $file . '. ' . preg_last_error_msg());
    }

    if (file_put_contents($file, $json) === false) {
        throw new RuntimeException(
            'Unable to write preset file: ' . $file . '. Grant Modify permission to the PHP/web-server account.'
        );
    }
}



foreach ($genres['presets'] as $data) {

    
    // Update the gain for melodic presets
    if (isset($data['melodic'])) {
        $melodicFile = __DIR__ . '/' . $data['melodic'];
        if (file_exists($melodicFile)) {
            $melodicData = json_decode(file_get_contents($melodicFile), true);

            if (isset($melodicData['gain'])) {
                $melodicData['gain'] /= $masterGainFactor;
                $melodicData['gain'] = updateGainPrecission($melodicData['gain'], $gainPrecision);

                foreach ($melodicData['banks'] as &$bank) {
                    if (isset($bank['instruments'])) {
                        foreach ($bank['instruments'] as &$instrument) {
                            if (isset($instrument['preset']['gain'])
                                && ($instrument['program'] == 62 || $instrument['program'] == 63)
                                // && in_array($instrument['program'], $instruments) 
                            ) {
                                $instrument['preset']['gain'] *= $instrumentGainFactor;

                                $instrument['preset']['gain'] = updateGainPrecission($instrument['preset']['gain'], $gainPrecision);
                            }
                        }
                    }
                }

                writePresetFile($melodicFile, $melodicData);
            }
        }
    }
   
    /*



    // Update the gain for drum presets
    if (isset($data['drum'])) {
        $drumFile = __DIR__ . '/' . $data['drum'];
        if (file_exists($drumFile)) {
            $drumData = json_decode(file_get_contents($drumFile), true);
            if (isset($drumData['gain'])) {
                $drumData['gain'] /= $masterGainFactor;
                $drumData['gain'] = updateGainPrecission($drumData['gain'], $gainPrecision);

                foreach ($drumData['banks'] as &$bank) {
                    if (isset($bank['instruments'])) {
                        foreach ($bank['instruments'] as &$instrument) {
                            if (isset($instrument['preset']['gain']) && strpos($instrument['name'], ' Tom') !== false) {
                                $instrument['preset']['gain'] *= $instrumentGainFactor;
                                $instrument['preset']['gain'] = updateGainPrecission($instrument['preset']['gain'], $gainPrecision);
                            }
                        }
                    }
                }

                writePresetFile($drumFile, $drumData);
            }
        }
    }
    */
}
