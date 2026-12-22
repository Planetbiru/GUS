#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>
#include <variant>
#include <vector>

namespace jsgus {

class Json {
public:
    using Array = std::vector<Json>;
    using Object = std::map<std::string, Json>;
    using Value = std::variant<std::nullptr_t, bool, double, std::string, Array, Object>;

    Json();
    Json(std::nullptr_t);
    Json(bool value);
    Json(double value);
    Json(int value);
    Json(std::size_t value);
    Json(const char* value);
    Json(std::string value);
    Json(Array value);
    Json(Object value);

    static Json parse(const std::string& text);
    static Json load(const std::filesystem::path& path);

    bool isNull() const;
    bool isBool() const;
    bool isNumber() const;
    bool isString() const;
    bool isArray() const;
    bool isObject() const;
    bool boolean(bool fallback = false) const;
    double number(double fallback = 0.0) const;
    std::string text(const std::string& fallback = {}) const;
    const Array& array() const;
    Array& array();
    const Object& object() const;
    Object& object();
    const Json* find(const std::string& key) const;
    Json* find(const std::string& key);
    bool contains(const std::string& key) const;
    const Json& at(const std::string& key) const;
    Json& operator[](const std::string& key);
    const Value& value() const;

private:
    Value value_;
};

struct PitchRange {
    int from = 0;
    int to = 127;
};

struct RenderedSample {
    std::vector<double> pcm;
    std::size_t length = 0;
    bool loop = false;
    std::size_t loopStart = 0;
    std::size_t loopEnd = 0;
    int sampleRate = 22050;
    double naturalFrequency = 0.0;
};

struct PatchSample {
    std::string name = "PATCH";
    std::vector<double> pcm;
    bool loop = false;
    bool sustainLoop = true;
    std::size_t loopStart = 0;
    std::size_t loopEnd = 0;
    double sampleRate = 22050;
    double rootFrequency = 440;
    double lowFrequency = 440;
    double highFrequency = 440;
    int scaleFrequency = 60;
    bool sampleRateHzInHeader = false;
    std::array<std::uint8_t, 6> envelopeRates{{9, 0, 0, 69, 0, 0}};
    std::array<std::uint8_t, 6> envelopeOffsets{{255, 255, 255, 0, 0, 0}};
    std::array<std::uint8_t, 3> tremolo{{0, 0, 0}};
    std::array<std::uint8_t, 3> vibrato{{0, 0, 0}};
};

struct GeneratedPatch {
    std::string name;
    std::string description;
    std::vector<PatchSample> samples;
};

struct GenerationResult {
    GeneratedPatch patch;
    std::string name;
    int program = 0;
    bool isDrum = false;
    std::optional<std::string> waveform;
    PitchRange pitchRange;
};

struct GeneratorOptions {
    int sampleRate = 22050;
    double duration = 0.25;
    std::string presetSetId = "gm";
    int bank = 0;
    std::filesystem::path presetRoot;
    bool usePresetDuration = true;
};

struct GenerateOptions {
    bool isDrum = false;
    int program = 0;
    int pitchFrom = 0;
    int pitchTo = 127;
    std::optional<double> rootFrequency;
    std::optional<Json> waveform;
};

struct LoadedPresets {
    Json melodic;
    Json drum;
};

class GUSPatchGenerator {
public:
    static double normalize(std::vector<double>& buffer, double target = 0.9);
    static void fadeIn(std::vector<double>& buffer, std::size_t length);
    static void fadeOut(std::vector<double>& buffer, std::size_t length);
    static void highpass(std::vector<double>& buffer, double cutoff, int sampleRate);
    static void lowpass(std::vector<double>& buffer, double cutoff, int sampleRate);
    static std::vector<double> pinkNoise(std::size_t length);
    static std::vector<double> brownNoise(std::size_t length);
    static void peakFilter(std::vector<double>& buffer, double frequency, double q,
                           double gainDb, int sampleRate);
    static void applyGraphicEqualizer(std::vector<double>& buffer, const Json& gains,
                                      int sampleRate);
    static void applyFormants(std::vector<double>& buffer, const Json& formants,
                              int sampleRate);
    static void brightnessSweep(std::vector<double>& buffer, double startHz,
                                double endHz, int sampleRate);
    static void softClip(std::vector<double>& buffer, double drive = 2.0);
    static void guitarAmplifier(std::vector<double>& buffer, const Json& config, int sampleRate);
    static std::vector<double> bandpassNoise(std::size_t length, double centerFrequency,
                                             double q, int sampleRate,
                                             const std::string& kind = "white");
};

class GusPatchEncoder {
public:
    static std::vector<std::uint8_t> encode(const GeneratedPatch& patch);
    static std::vector<std::uint8_t> encode(const GenerationResult& result);
};

class DrumRenderer {
public:
    DrumRenderer(Json preset, int sampleRate = 22050);
    RenderedSample render() const;

private:
    Json preset_;
    int sampleRate_;
};

class MelodicRenderer {
public:
    MelodicRenderer(Json preset, Json overrides = Json::Object{});
    RenderedSample render() const;
    static std::size_t estimateLength(const Json& preset, const Json& overrides = Json::Object{});

private:
    Json preset_;
    Json overrides_;
    int sampleRate_;
    bool isLoop_;
};

class ProjectPatchGenerator {
public:
    explicit ProjectPatchGenerator(GeneratorOptions options = {});

    GenerationResult generate(const GenerateOptions& options) const;
    std::vector<std::pair<int, std::string>> getPrograms(bool isDrum = false) const;

    static LoadedPresets loadProjectPresets(const std::string& presetSetId = "gm",
                                            int bank = 0,
                                            const std::filesystem::path& root = {});
    static Json resolvePresetBank(const Json& presetSet, int bank = 0);
    static std::vector<PitchRange> getPitchRanges(bool isDrum, int program,
                                                  const Json& preset = Json::Object{});
    static double midiPitchToFrequency(double pitch);
    static PitchRange normalizePitchRange(int pitchFrom = 0, int pitchTo = 127);
    static std::optional<int> frequencyToMidiPitch(double milliHertz);
    static int getSampleRateForFundamental(double sampleRate, double frequency);
    static std::optional<std::vector<double>> waveformHarmonics(const std::string& kind,
                                                                 std::size_t count);

private:
    GeneratorOptions options_;
    Json melodic_;
    Json drum_;
};

}
