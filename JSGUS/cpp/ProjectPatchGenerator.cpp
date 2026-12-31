#include "ProjectPatchGenerator.hpp"

#include <algorithm>
#include <cmath>
#include <fstream>
#include <limits>
#include <numeric>
#include <random>
#include <sstream>

namespace jsgus {
namespace {

constexpr double kTau = 6.283185307179586476925286766559;
constexpr double kLowRegisterLayerStart = 130.81278265;
constexpr double kLowRegisterLayerEnd = 261.6255653;
constexpr std::array<double, 10> kEqBands{{31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000}};

std::string truncateDescription(const std::string& description) {
    std::size_t characterCount = 0;
    std::size_t end = description.size();
    for (std::size_t i = 0; i < description.size(); ++i) {
        if ((static_cast<unsigned char>(description[i]) & 0xc0) == 0x80) continue;
        if (characterCount == 60) {
            end = i;
            break;
        }
        ++characterCount;
    }
    return description.substr(0, end);
}

class JsonParser {
public:
    explicit JsonParser(const std::string& text) : text_(text) {}

    Json parse() {
        skipSpace();
        Json result = parseValue();
        skipSpace();
        if (position_ != text_.size()) fail("Unexpected trailing content");
        return result;
    }

private:
    const std::string& text_;
    std::size_t position_ = 0;

    [[noreturn]] void fail(const std::string& message) const {
        throw std::runtime_error("Invalid JSON at byte " + std::to_string(position_) + ": " + message);
    }

    void skipSpace() {
        while (position_ < text_.size() &&
               (text_[position_] == ' ' || text_[position_] == '\t' ||
                text_[position_] == '\r' || text_[position_] == '\n')) {
            ++position_;
        }
    }

    char take() {
        if (position_ >= text_.size()) fail("Unexpected end of input");
        return text_[position_++];
    }

    bool consume(char c) {
        if (position_ < text_.size() && text_[position_] == c) {
            ++position_;
            return true;
        }
        return false;
    }

    Json parseValue() {
        skipSpace();
        if (position_ >= text_.size()) fail("Expected a value");
        switch (text_[position_]) {
        case '{': return parseObject();
        case '[': return parseArray();
        case '"': return Json(parseString());
        case 't': parseLiteral("true"); return Json(true);
        case 'f': parseLiteral("false"); return Json(false);
        case 'n': parseLiteral("null"); return Json(nullptr);
        default: return Json(parseNumber());
        }
    }

    void parseLiteral(const char* literal) {
        while (*literal) {
            if (position_ >= text_.size() || text_[position_++] != *literal++) {
                fail("Invalid literal");
            }
        }
    }

    Json parseObject() {
        take();
        Json::Object object;
        skipSpace();
        if (consume('}')) return Json(std::move(object));
        for (;;) {
            skipSpace();
            if (position_ >= text_.size() || text_[position_] != '"') fail("Expected an object key");
            std::string key = parseString();
            skipSpace();
            if (!consume(':')) fail("Expected ':' after object key");
            auto inserted = object.emplace(std::move(key), parseValue());
            if (!inserted.second) fail("Duplicate object key");
            skipSpace();
            if (consume('}')) break;
            if (!consume(',')) fail("Expected ',' or '}'");
        }
        return Json(std::move(object));
    }

    Json parseArray() {
        take();
        Json::Array array;
        skipSpace();
        if (consume(']')) return Json(std::move(array));
        for (;;) {
            array.push_back(parseValue());
            skipSpace();
            if (consume(']')) break;
            if (!consume(',')) fail("Expected ',' or ']'");
        }
        return Json(std::move(array));
    }

    unsigned readHex4() {
        unsigned value = 0;
        for (int i = 0; i < 4; ++i) {
            const char c = take();
            value <<= 4;
            if (c >= '0' && c <= '9') value |= static_cast<unsigned>(c - '0');
            else if (c >= 'a' && c <= 'f') value |= static_cast<unsigned>(c - 'a' + 10);
            else if (c >= 'A' && c <= 'F') value |= static_cast<unsigned>(c - 'A' + 10);
            else fail("Invalid Unicode escape");
        }
        return value;
    }

    static void appendUtf8(std::string& output, unsigned codePoint) {
        if (codePoint <= 0x7f) {
            output.push_back(static_cast<char>(codePoint));
        } else if (codePoint <= 0x7ff) {
            output.push_back(static_cast<char>(0xc0 | (codePoint >> 6)));
            output.push_back(static_cast<char>(0x80 | (codePoint & 0x3f)));
        } else if (codePoint <= 0xffff) {
            output.push_back(static_cast<char>(0xe0 | (codePoint >> 12)));
            output.push_back(static_cast<char>(0x80 | ((codePoint >> 6) & 0x3f)));
            output.push_back(static_cast<char>(0x80 | (codePoint & 0x3f)));
        } else {
            output.push_back(static_cast<char>(0xf0 | (codePoint >> 18)));
            output.push_back(static_cast<char>(0x80 | ((codePoint >> 12) & 0x3f)));
            output.push_back(static_cast<char>(0x80 | ((codePoint >> 6) & 0x3f)));
            output.push_back(static_cast<char>(0x80 | (codePoint & 0x3f)));
        }
    }

    std::string parseString() {
        if (take() != '"') fail("Expected a string");
        std::string output;
        while (position_ < text_.size()) {
            const unsigned char c = static_cast<unsigned char>(take());
            if (c == '"') return output;
            if (c < 0x20) fail("Unescaped control character in string");
            if (c != '\\') {
                output.push_back(static_cast<char>(c));
                continue;
            }
            switch (take()) {
            case '"': output.push_back('"'); break;
            case '\\': output.push_back('\\'); break;
            case '/': output.push_back('/'); break;
            case 'b': output.push_back('\b'); break;
            case 'f': output.push_back('\f'); break;
            case 'n': output.push_back('\n'); break;
            case 'r': output.push_back('\r'); break;
            case 't': output.push_back('\t'); break;
            case 'u': {
                unsigned codePoint = readHex4();
                if (codePoint >= 0xd800 && codePoint <= 0xdbff) {
                    if (take() != '\\' || take() != 'u') fail("Expected a low surrogate");
                    const unsigned low = readHex4();
                    if (low < 0xdc00 || low > 0xdfff) fail("Invalid low surrogate");
                    codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (low - 0xdc00);
                } else if (codePoint >= 0xdc00 && codePoint <= 0xdfff) {
                    fail("Unexpected low surrogate");
                }
                appendUtf8(output, codePoint);
                break;
            }
            default: fail("Invalid string escape");
            }
        }
        fail("Unterminated string");
    }

    double parseNumber() {
        const std::size_t start = position_;
        consume('-');
        if (consume('0')) {
            if (position_ < text_.size() && text_[position_] >= '0' && text_[position_] <= '9') {
                fail("Leading zero in number");
            }
        } else {
            if (position_ >= text_.size() || text_[position_] < '1' || text_[position_] > '9') {
                fail("Expected a number");
            }
            while (position_ < text_.size() && text_[position_] >= '0' && text_[position_] <= '9') ++position_;
        }
        if (consume('.')) {
            if (position_ >= text_.size() || text_[position_] < '0' || text_[position_] > '9') {
                fail("Expected digits after decimal point");
            }
            while (position_ < text_.size() && text_[position_] >= '0' && text_[position_] <= '9') ++position_;
        }
        if (position_ < text_.size() && (text_[position_] == 'e' || text_[position_] == 'E')) {
            ++position_;
            if (position_ < text_.size() && (text_[position_] == '+' || text_[position_] == '-')) ++position_;
            if (position_ >= text_.size() || text_[position_] < '0' || text_[position_] > '9') {
                fail("Expected exponent digits");
            }
            while (position_ < text_.size() && text_[position_] >= '0' && text_[position_] <= '9') ++position_;
        }
        try {
            const double value = std::stod(text_.substr(start, position_ - start));
            if (!std::isfinite(value)) fail("Number is outside the finite range");
            return value;
        } catch (const std::exception&) {
            fail("Invalid number");
        }
    }
};

const Json& get(const Json& value, const std::string& key) {
    static const Json nullValue;
    const Json* found = value.find(key);
    return found ? *found : nullValue;
}

double numberOr(const Json& value, double fallback = 0.0) {
    return value.isNumber() ? value.number() : fallback;
}

std::string stringOr(const Json& value, const std::string& fallback = {}) {
    return value.isString() ? value.text() : fallback;
}

bool truthy(const Json& value) {
    if (value.isNull()) return false;
    if (value.isBool()) return value.boolean();
    if (value.isNumber()) return value.number() != 0;
    if (value.isString()) return !value.text().empty();
    if (value.isArray()) return !value.array().empty();
    return !value.object().empty();
}

double checkedNumber(double value, const std::string& label, bool positive = false,
                     bool nonnegative = false) {
    if (!std::isfinite(value) || (positive && value <= 0) || (nonnegative && value < 0)) {
        throw std::invalid_argument(label + " has an invalid numeric value.");
    }
    return value;
}

std::size_t roundedSize(double value) {
    if (!std::isfinite(value) || value < 0 || value > static_cast<double>(std::numeric_limits<std::size_t>::max())) {
        throw std::invalid_argument("Calculated sample position is invalid.");
    }
    return static_cast<std::size_t>(std::nearbyint(value));
}

double randomUnit() {
    static thread_local std::mt19937_64 engine(std::random_device{}());
    static thread_local std::uniform_real_distribution<double> distribution(0.0, 1.0);
    return distribution(engine);
}

double clamp(double value, double low, double high) {
    return std::max(low, std::min(high, value));
}

std::string slugify(const std::string& value) {
    std::string result;
    result.reserve(value.size());
    for (unsigned char c : value) {
        result.push_back(((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
                          (c >= '0' && c <= '9')) ? static_cast<char>(c) : '_');
    }
    return result;
}

std::vector<std::uint8_t> pcm16(const std::vector<double>& samples) {
    std::vector<std::uint8_t> output;
    output.reserve(samples.size() * 2);
    for (double value : samples) {
        value = clamp(value, -1.0, 1.0);
        const auto integer = static_cast<std::int16_t>(clamp(std::floor(value * 32768.0 + 0.5), -32768, 32767));
        const auto bits = static_cast<std::uint16_t>(integer);
        output.push_back(static_cast<std::uint8_t>(bits & 0xff));
        output.push_back(static_cast<std::uint8_t>((bits >> 8) & 0xff));
    }
    return output;
}

void appendU8(std::vector<std::uint8_t>& output, std::uint32_t value) {
    output.push_back(static_cast<std::uint8_t>(value & 0xff));
}

void appendU16(std::vector<std::uint8_t>& output, std::uint32_t value) {
    appendU8(output, value);
    appendU8(output, value >> 8);
}

void appendU32(std::vector<std::uint8_t>& output, std::uint64_t value) {
    appendU8(output, static_cast<std::uint32_t>(value));
    appendU8(output, static_cast<std::uint32_t>(value >> 8));
    appendU8(output, static_cast<std::uint32_t>(value >> 16));
    appendU8(output, static_cast<std::uint32_t>(value >> 24));
}

void appendFixed(std::vector<std::uint8_t>& output, const std::string& text, std::size_t size) {
    for (std::size_t i = 0; i < size; ++i) {
        if (i >= text.size()) output.push_back(0);
        else output.push_back(static_cast<unsigned char>(text[i]) < 0x80
            ? static_cast<std::uint8_t>(text[i]) : static_cast<std::uint8_t>('?'));
    }
}

std::vector<double> jsonNumbers(const Json& value, const std::string& label) {
    if (!value.isArray()) throw std::invalid_argument(label + " must be an array.");
    std::vector<double> result;
    result.reserve(value.array().size());
    for (const Json& item : value.array()) {
        if (!item.isNumber() || !std::isfinite(item.number())) {
            throw std::invalid_argument(label + " must contain finite numbers.");
        }
        result.push_back(item.number());
    }
    return result;
}

}

Json::Json() : value_(nullptr) {}
Json::Json(std::nullptr_t) : value_(nullptr) {}
Json::Json(bool value) : value_(value) {}
Json::Json(double value) : value_(value) {}
Json::Json(int value) : value_(static_cast<double>(value)) {}
Json::Json(std::size_t value) : value_(static_cast<double>(value)) {}
Json::Json(const char* value) : value_(std::string(value)) {}
Json::Json(std::string value) : value_(std::move(value)) {}
Json::Json(Array value) : value_(std::move(value)) {}
Json::Json(Object value) : value_(std::move(value)) {}

Json Json::parse(const std::string& text) { return JsonParser(text).parse(); }

Json Json::load(const std::filesystem::path& path) {
    std::ifstream input(path, std::ios::binary);
    if (!input) throw std::runtime_error("Unable to open JSON file: " + path.string());
    std::ostringstream content;
    content << input.rdbuf();
    return parse(content.str());
}

bool Json::isNull() const { return std::holds_alternative<std::nullptr_t>(value_); }
bool Json::isBool() const { return std::holds_alternative<bool>(value_); }
bool Json::isNumber() const { return std::holds_alternative<double>(value_); }
bool Json::isString() const { return std::holds_alternative<std::string>(value_); }
bool Json::isArray() const { return std::holds_alternative<Array>(value_); }
bool Json::isObject() const { return std::holds_alternative<Object>(value_); }
bool Json::boolean(bool fallback) const { return isBool() ? std::get<bool>(value_) : fallback; }
double Json::number(double fallback) const { return isNumber() ? std::get<double>(value_) : fallback; }
std::string Json::text(const std::string& fallback) const {
    return isString() ? std::get<std::string>(value_) : fallback;
}
const Json::Array& Json::array() const {
    if (!isArray()) throw std::invalid_argument("JSON value is not an array.");
    return std::get<Array>(value_);
}
Json::Array& Json::array() {
    if (!isArray()) throw std::invalid_argument("JSON value is not an array.");
    return std::get<Array>(value_);
}
const Json::Object& Json::object() const {
    if (!isObject()) throw std::invalid_argument("JSON value is not an object.");
    return std::get<Object>(value_);
}
Json::Object& Json::object() {
    if (!isObject()) throw std::invalid_argument("JSON value is not an object.");
    return std::get<Object>(value_);
}
const Json* Json::find(const std::string& key) const {
    if (!isObject()) return nullptr;
    const auto found = object().find(key);
    return found == object().end() ? nullptr : &found->second;
}
Json* Json::find(const std::string& key) {
    if (!isObject()) return nullptr;
    const auto found = object().find(key);
    return found == object().end() ? nullptr : &found->second;
}
bool Json::contains(const std::string& key) const { return find(key) != nullptr; }
const Json& Json::at(const std::string& key) const {
    const Json* found = find(key);
    if (!found) throw std::out_of_range("Missing JSON property: " + key);
    return *found;
}
Json& Json::operator[](const std::string& key) {
    if (isNull()) value_ = Object{};
    if (!isObject()) throw std::invalid_argument("JSON value is not an object.");
    return object()[key];
}
const Json::Value& Json::value() const { return value_; }

double GUSPatchGenerator::normalize(std::vector<double>& buffer, double target) {
    double peak = 0;
    for (double sample : buffer) peak = std::max(peak, std::abs(sample));
    if (peak > 0) {
        const double scale = target / peak;
        for (double& sample : buffer) sample *= scale;
    }
    return peak;
}

void GUSPatchGenerator::fadeIn(std::vector<double>& buffer, std::size_t length) {
    const std::size_t count = std::min(length, buffer.size());
    if (length == 0) return;
    for (std::size_t i = 0; i < count; ++i) buffer[i] *= static_cast<double>(i) / length;
}

void GUSPatchGenerator::fadeOut(std::vector<double>& buffer, std::size_t length) {
    const std::size_t count = std::min(length, buffer.size());
    if (count == 0) return;
    for (std::size_t i = 0; i < count; ++i) {
        buffer[buffer.size() - 1 - i] *= static_cast<double>(i) / count;
    }
}

void GUSPatchGenerator::highpass(std::vector<double>& buffer, double cutoff, int sampleRate) {
    if (cutoff <= 0 || sampleRate <= 0) throw std::invalid_argument("Filter cutoff and sample rate must be positive.");
    const double rc = 1.0 / (kTau * cutoff);
    const double dt = 1.0 / sampleRate;
    const double a = rc / (rc + dt);
    double previousInput = 0, previousOutput = 0;
    for (double& sample : buffer) {
        const double input = sample;
        const double output = a * (previousOutput + input - previousInput);
        previousInput = input;
        previousOutput = output;
        sample = output;
    }
}

void GUSPatchGenerator::lowpass(std::vector<double>& buffer, double cutoff, int sampleRate) {
    if (cutoff <= 0 || sampleRate <= 0) throw std::invalid_argument("Filter cutoff and sample rate must be positive.");
    const double rc = 1.0 / (kTau * cutoff);
    const double dt = 1.0 / sampleRate;
    const double a = dt / (rc + dt);
    double previous = 0;
    for (double& sample : buffer) {
        previous += a * (sample - previous);
        sample = previous;
    }
}

std::vector<double> GUSPatchGenerator::pinkNoise(std::size_t length) {
    std::vector<double> output(length);
    std::array<double, 7> state{};
    constexpr std::array<double, 6> coefficients{{.99886, .99332, .969, .8665, .55, -.7616}};
    constexpr std::array<double, 6> scales{{.0555179, .0750759, .153852, .3104856, .5329522, -.016898}};
    for (double& sample : output) {
        const double white = randomUnit() * 2 - 1;
        double sum = 0;
        for (std::size_t j = 0; j < 6; ++j) {
            state[j] = coefficients[j] * state[j] + scales[j] * white;
            sum += state[j];
        }
        sample = (sum + state[6] + white * .5362) * .11;
        state[6] = white * .115926;
    }
    return output;
}

std::vector<double> GUSPatchGenerator::brownNoise(std::size_t length) {
    std::vector<double> output;
    output.reserve(length);
    double last = 0;
    for (std::size_t i = 0; i < length; ++i) {
        last = (last + .02 * (randomUnit() * 2 - 1)) / 1.02;
        output.push_back(last * 3.5);
    }
    return output;
}

void GUSPatchGenerator::peakFilter(std::vector<double>& buffer, double frequency, double q,
                                  double gainDb, int sampleRate) {
    if (frequency == 0 || frequency >= sampleRate * .49) return;
    const double w = kTau * frequency / sampleRate;
    const double alpha = std::sin(w) / (2 * std::max(.1, q == 0 ? 1.0 : q));
    const double A = std::pow(10.0, gainDb / 40);
    const double a0 = 1 + alpha / A;
    const double b0 = (1 + alpha * A) / a0;
    const double b1 = -2 * std::cos(w) / a0;
    const double b2 = (1 - alpha * A) / a0;
    const double a1 = -2 * std::cos(w) / a0;
    const double a2 = (1 - alpha / A) / a0;
    double x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (double& sample : buffer) {
        const double x = sample;
        const double y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = x; y2 = y1; y1 = y;
        sample = y;
    }
}

void GUSPatchGenerator::applyGraphicEqualizer(std::vector<double>& buffer, const Json& gains,
                                               int sampleRate) {
    if (!gains.isArray() || gains.array().size() != kEqBands.size()) {
        throw std::invalid_argument("Graphic equalizer must contain 10 gains between -12 and +12 dB.");
    }
    for (const Json& value : gains.array()) {
        if (!value.isNumber() || !std::isfinite(value.number()) ||
            value.number() < -12 || value.number() > 12) {
            throw std::invalid_argument("Graphic equalizer must contain 10 gains between -12 and +12 dB.");
        }
    }
    if (std::all_of(gains.array().begin(), gains.array().end(),
                    [](const Json& value) { return value.number() == 0; })) return;
    for (std::size_t i = 0; i < kEqBands.size(); ++i) {
        const double gain = gains.array()[i].number();
        if (gain != 0) peakFilter(buffer, kEqBands[i], 1.4, gain, sampleRate);
    }
}

void GUSPatchGenerator::applyFormants(std::vector<double>& buffer, const Json& formants, int sampleRate) {
    if (!formants.isArray()) throw std::invalid_argument("Formants must be an array.");
    for (const Json& formant : formants.array()) {
        peakFilter(buffer, numberOr(get(formant, "frequency")), numberOr(get(formant, "qualityFactor")),
                   numberOr(get(formant, "gain")), sampleRate);
    }
}

void GUSPatchGenerator::brightnessSweep(std::vector<double>& buffer, double startHz,
                                         double endHz, int sampleRate) {
    if (buffer.empty() || startHz == 0 || endHz == 0) return;
    double previous = 0;
    const double logRatio = std::log(endHz / startHz);
    for (std::size_t i = 0; i < buffer.size(); ++i) {
        const double position = buffer.size() > 1
            ? static_cast<double>(i) / static_cast<double>(buffer.size() - 1) : 0;
        const double frequency = clamp(startHz * std::exp(logRatio * position), 20, sampleRate * .49);
        const double rc = 1.0 / (kTau * frequency);
        const double dt = 1.0 / sampleRate;
        const double a = dt / (rc + dt);
        previous += a * (buffer[i] - previous);
        buffer[i] = previous;
    }
}

void GUSPatchGenerator::softClip(std::vector<double>& buffer, double drive) {
    if (drive <= 0) return;
    const double normalization = std::tanh(drive);
    for (double& sample : buffer) sample = std::tanh(sample * drive) / normalization;
}

void GUSPatchGenerator::guitarAmplifier(std::vector<double>& buffer, const Json& config, int sampleRate) {
    if (!config.isObject()) throw std::invalid_argument("Guitar amplifier configuration must be an object.");
    if (get(config, "enabled").isBool() && !get(config, "enabled").boolean()) return;
    const double character = numberOr(get(config, "character"), .5);
    if (character < 0 || character > 1) throw std::invalid_argument("Guitar amplifier character must be a number from 0 to 1.");
    double presence = 0;
    if (config.contains("presence")) {
        const Json& value = get(config, "presence");
        if (!value.isNumber() || !std::isfinite(value.number()) ||
            value.number() < -12 || value.number() > 12) {
            throw std::invalid_argument("Guitar amplifier presence must be a finite number from -12 to 12 dB.");
        }
        presence = value.number();
    }
    const auto toneGain = [&config](const char* key) {
        if (!config.contains(key)) return 0.0;
        const Json& value = get(config, key);
        if (!value.isNumber() || !std::isfinite(value.number()) ||
            value.number() < -12 || value.number() > 12) {
            throw std::invalid_argument("Guitar amplifier tone gains must be finite numbers from -12 to 12 dB.");
        }
        return value.number();
    };
    const double bass = toneGain("bass");
    const double middle = toneGain("middle");
    const double treble = toneGain("treble");
    double midFrequency = 850;
    if (config.contains("midFrequency")) {
        const Json& value = get(config, "midFrequency");
        if (!value.isNumber() || !std::isfinite(value.number()) ||
            value.number() < 400 || value.number() > 2500) {
            throw std::invalid_argument("Guitar amplifier midFrequency must be a finite number from 400 to 2500 Hz.");
        }
        midFrequency = value.number();
    }
    const double range = (character - .5) * 2;
    const double preampCutoff = numberOr(get(config, "preampCutoff")) * std::pow(2.0, range * .55);
    if (preampCutoff > 0) highpass(buffer, preampCutoff, sampleRate);
    const double drive = std::max(.1, numberOr(get(config, "drive"), 1)) * std::pow(2.0, range * 1.5);
    const double bias = numberOr(get(config, "bias"));
    const double mix = clamp(numberOr(get(config, "mix"), 1) + range * .15, 0, 1);
    const double clip = clamp(numberOr(get(config, "clip")) + range * .22, 0, 1);
    const double biasOffset = std::tanh(bias * drive);
    const double clippedBias = clamp(bias * drive, -1, 1);
    for (double& sample : buffer) {
        const double dry = sample;
        const double driven = (dry + bias) * drive;
        const double distorted = (std::tanh(driven) - biasOffset) * (1 - clip)
            + (clamp(driven, -1, 1) - clippedBias) * clip;
        sample = dry * (1 - mix) + distorted * mix;
    }
    const double cabinetCutoff = numberOr(get(config, "cabinetCutoff")) * std::pow(2.0, range * .75);
    if (cabinetCutoff > 0) lowpass(buffer, cabinetCutoff, sampleRate);
    if (bass != 0) peakFilter(buffer, 120, .7, bass, sampleRate);
    if (middle != 0) peakFilter(buffer, midFrequency, .8, middle, sampleRate);
    if (treble != 0) peakFilter(buffer, 6000, .7, treble, sampleRate);
    if (presence != 0) peakFilter(buffer, 3500, .8, presence, sampleRate);
}

std::vector<double> GUSPatchGenerator::bandpassNoise(std::size_t length, double centerFrequency,
                                                      double q, int sampleRate, const std::string& kind) {
    std::vector<double> buffer = kind == "pink" ? pinkNoise(length)
        : kind == "brown" ? brownNoise(length) : std::vector<double>(length);
    if (kind != "pink" && kind != "brown") {
        for (double& sample : buffer) sample = randomUnit() * 2 - 1;
    }
    centerFrequency = clamp(centerFrequency, 1, sampleRate * .49);
    const double w = kTau * centerFrequency / sampleRate;
    const double alpha = std::sin(w) / (2 * std::max(.1, q == 0 ? 1.0 : q));
    const double a0 = 1 + alpha;
    const double b0 = alpha / a0;
    const double b2 = -alpha / a0;
    const double a1 = -2 * std::cos(w) / a0;
    const double a2 = (1 - alpha) / a0;
    double x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (double& sample : buffer) {
        const double x = sample;
        const double y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = x; y2 = y1; y1 = y;
        sample = y;
    }
    return buffer;
}

std::vector<std::uint8_t> GusPatchEncoder::encode(const GenerationResult& result) {
    return encode(result.patch);
}

std::vector<std::uint8_t> GusPatchEncoder::encode(const GeneratedPatch& patch) {
    if (patch.samples.empty() || patch.samples.size() > 255) {
        throw std::invalid_argument("A GUS patch must contain between 1 and 255 samples per layer.");
    }

    std::uint64_t layerSize = 47;
    for (const PatchSample& sample : patch.samples) {
        if (sample.pcm.empty()) throw std::invalid_argument("Patch PCM data must not be empty.");
        if (sample.pcm.size() > (std::numeric_limits<std::uint32_t>::max() - 96) / 2) {
            throw std::invalid_argument("Patch sample exceeds the GUS format size limit.");
        }
        checkedNumber(sample.rootFrequency, "Root frequency", true);
        checkedNumber(sample.lowFrequency, "Low frequency", true);
        checkedNumber(sample.highFrequency, "High frequency", true);
        checkedNumber(sample.sampleRate, "Sample rate", true);
        if (sample.scaleFrequency < 0 || sample.scaleFrequency > 127) {
            throw std::invalid_argument("Scale frequency must be an integer MIDI pitch from 0 to 127.");
        }
        if (sample.loop && (sample.loopEnd <= sample.loopStart || sample.loopEnd > sample.pcm.size())) {
            throw std::invalid_argument("Loop points must be increasing sample indices within the PCM data.");
        }
        layerSize += 96 + sample.pcm.size() * 2;
        const double rateField = sample.sampleRateHzInHeader
            ? sample.sampleRate : std::nearbyint(1e9 / sample.sampleRate);
        if (rateField < 0 || rateField > 65535) {
            throw std::invalid_argument("Sample rate does not fit the 16-bit GUS header field; use sampleRateHzInHeader for low-rate PCM.");
        }
    }
    if (layerSize > std::numeric_limits<std::uint32_t>::max() - 63) {
        throw std::invalid_argument("GUS patch exceeds the format size limit.");
    }
    const std::uint32_t instrumentSize = static_cast<std::uint32_t>(63 + layerSize);
    const std::uint32_t dataSize = instrumentSize;
    std::vector<std::uint8_t> output;
    output.reserve(static_cast<std::size_t>(129 + dataSize));
    appendFixed(output, "GF1PATCH110", 12);
    appendFixed(output, "ID#000002", 10);
    appendFixed(output, "Generated by C++ ProjectPatchGenerator", 60);
    appendU8(output, 1); appendU8(output, 1); appendU8(output, 1);
    appendU16(output, static_cast<std::uint32_t>(patch.samples.size()));
    appendU16(output, 100);
    appendU32(output, dataSize);
    output.insert(output.end(), 36, 0);
    appendU16(output, 0);
    appendFixed(output, patch.name, 16);
    appendU32(output, instrumentSize);
    appendU8(output, 1);
    output.insert(output.end(), 40, 0);
    appendU8(output, 0); appendU8(output, 0);
    appendU32(output, layerSize);
    appendU8(output, static_cast<std::uint32_t>(patch.samples.size()));
    output.insert(output.end(), 40, 0);

    for (const PatchSample& sample : patch.samples) {
        appendFixed(output, sample.name.substr(0, 7), 7);
        appendU8(output, 0);
        appendU32(output, sample.pcm.size() * 2);
        appendU32(output, sample.loop ? sample.loopStart * 2 : 0);
        appendU32(output, sample.loop ? sample.loopEnd * 2 : 0);
        const std::uint32_t rateField = sample.sampleRateHzInHeader
            ? static_cast<std::uint32_t>(std::nearbyint(sample.sampleRate))
            : static_cast<std::uint32_t>(std::nearbyint(1e9 / sample.sampleRate));
        appendU16(output, rateField);
        appendU32(output, static_cast<std::uint64_t>(std::nearbyint(sample.lowFrequency)));
        appendU32(output, static_cast<std::uint64_t>(std::nearbyint(sample.highFrequency)));
        appendU32(output, static_cast<std::uint64_t>(std::nearbyint(sample.rootFrequency)));
        appendU16(output, 0);
        appendU8(output, 7);
        const std::array<std::uint8_t, 6> rates = sample.loop ? sample.envelopeRates
            : std::array<std::uint8_t, 6>{{0, 0, 0, 0, 0, 0}};
        const std::array<std::uint8_t, 6> offsets = sample.loop ? sample.envelopeOffsets
            : std::array<std::uint8_t, 6>{{255, 255, 255, 0, 0, 0}};
        for (std::uint8_t value : rates) appendU8(output, value);
        for (std::uint8_t value : offsets) appendU8(output, value);
        for (std::uint8_t value : sample.tremolo) appendU8(output, value);
        appendU8(output, 0); appendU8(output, 0); appendU8(output, 0);
        std::uint8_t mode = 0x01;
        if (sample.loop) mode |= 0x04 | 0x40 | (sample.sustainLoop ? 0x20 : 0);
        appendU8(output, mode);
        appendU16(output, static_cast<std::uint32_t>(sample.scaleFrequency));
        appendU16(output, 1024);
        output.insert(output.end(), 36, 0);
        const auto pcm = pcm16(sample.pcm);
        output.insert(output.end(), pcm.begin(), pcm.end());
    }
    if (output.size() != static_cast<std::size_t>(129 + dataSize)) {
        throw std::runtime_error("Internal GUS patch size calculation failed.");
    }
    return output;
}

namespace {

double fieldNumber(const Json& object, const std::string& key, double fallback = 0.0) {
    return numberOr(get(object, key), fallback);
}

double lowRegisterLayerGain(const Json& preset) {
    const Json& value = get(preset, "lowRegisterLayer");
    if (value.isNull()) return 0;
    if (!value.isNumber() || !std::isfinite(value.number()) ||
        value.number() < 0 || value.number() > 1) {
        throw std::invalid_argument("Low-register layer gain must be a number from 0 to 1.");
    }
    return value.number();
}

bool fieldTrue(const Json& object, const std::string& key) {
    const Json* value = object.find(key);
    return value && value->isBool() && value->boolean();
}

std::vector<double> arrayNumbersOr(const Json& value, const std::vector<double>& fallback) {
    if (!value.isArray()) return fallback;
    std::vector<double> result;
    result.reserve(value.array().size());
    for (const Json& item : value.array()) result.push_back(numberOr(item));
    return result;
}

double lowRegisterLayerWeight(double frequency) {
    if (frequency <= kLowRegisterLayerStart) return 1;
    if (frequency >= kLowRegisterLayerEnd) return 0;
    const double position = std::log2(frequency / kLowRegisterLayerStart);
    const double fade = position * position * (3 - 2 * position);
    return 1 - fade;
}

std::vector<double> lowRegisterHarmonics(
    const Json& preset, const std::vector<double>& fallback, double weight) {
    const Json& value = get(preset, "lowRegisterHarmonics");
    if (value.isNull()) return fallback;
    if (!value.isArray() || value.array().empty()) {
        throw std::invalid_argument("Low-register harmonics must be a non-empty array of non-negative numbers.");
    }
    std::vector<double> result;
    result.reserve(value.array().size());
    for (const Json& item : value.array()) {
        if (!item.isNumber() || !std::isfinite(item.number()) || item.number() < 0) {
            throw std::invalid_argument("Low-register harmonics must be a non-empty array of non-negative numbers.");
        }
        result.push_back(item.number());
    }
    if (weight >= 1) return result;
    std::vector<double> blended(std::max(fallback.size(), result.size()), 0);
    for (std::size_t i = 0; i < blended.size(); ++i) {
        const double base = i < fallback.size() ? fallback[i] : 0;
        const double tuned = i < result.size() ? result[i] : 0;
        blended[i] = base * (1 - weight) + tuned * weight;
    }
    return blended;
}

double lowRegisterDecay(const Json& preset, double fallback, double weight) {
    const Json& value = get(preset, "lowRegisterDecay");
    if (value.isNull()) return fallback;
    if (!value.isNumber() || !std::isfinite(value.number()) || value.number() < 0) {
        throw std::invalid_argument("Low-register decay must be a finite non-negative number.");
    }
    return fallback * (1 - weight) + value.number() * weight;
}

double smoothstep(double value) {
    value = clamp(value, 0, 1);
    return value * value * (3 - 2 * value);
}

}

DrumRenderer::DrumRenderer(Json preset, int sampleRate)
    : preset_(std::move(preset)), sampleRate_(sampleRate) {
    if (!preset_.isObject()) throw std::invalid_argument("Drum preset must be an object.");
    if (sampleRate_ <= 0) throw std::invalid_argument("Sample rate must be positive.");
}

RenderedSample DrumRenderer::render() const {
    const Json& p = preset_;
    const int sr = sampleRate_;
    const Json& envelope = get(p, "envelope");
    if (!envelope.isNull() && !envelope.isObject()) {
        throw std::invalid_argument("Drum envelope must be an object.");
    }
    const Json& attackValue = get(envelope, "attack");
    double attackSeconds = 0;
    if (!attackValue.isNull()) {
        if (!attackValue.isNumber() || !std::isfinite(attackValue.number()) || attackValue.number() < 0) {
            throw std::invalid_argument("Drum envelope attack must be a finite non-negative number.");
        }
        attackSeconds = attackValue.number();
    }
    const Json& onsetDelayValue = get(p, "onsetDelay");
    double onsetDelaySeconds = 0;
    if (!onsetDelayValue.isNull()) {
        if (!onsetDelayValue.isNumber() || !std::isfinite(onsetDelayValue.number()) ||
            onsetDelayValue.number() < 0) {
            throw std::invalid_argument("Drum onset delay must be a finite non-negative number.");
        }
        onsetDelaySeconds = onsetDelayValue.number();
    }
    const double duration = fieldNumber(p, "duration", .5);
    const std::size_t length = roundedSize(sr * (duration == 0 ? .5 : duration));
    if (length == 0 || length > 20'000'000) {
        throw std::invalid_argument("Rendered sample length is invalid or too large.");
    }
    const std::size_t onsetDelaySamples = roundedSize(std::floor(sr * onsetDelaySeconds + .5));
    if (onsetDelaySamples > 20'000'000 - length) {
        throw std::invalid_argument("Rendered sample length is invalid or too large.");
    }
    const std::size_t renderedLength = length + onsetDelaySamples;
    std::vector<double> output(length, 0);

    struct ToneState { Json config; double phase = 0; double modPhase = 0; };
    std::vector<ToneState> tones;
    if (get(p, "tones").isArray()) {
        for (const Json& tone : get(p, "tones").array()) tones.push_back({tone, 0, 0});
    }

    struct MembraneMode {
        double fStart, fEnd, pitchDecay, amp, decay, phase = 0;
    };
    std::vector<MembraneMode> membrane;
    const Json& membraneConfig = get(p, "membrane");
    if (truthy(membraneConfig)) {
        const double base = fieldNumber(membraneConfig, "frequency", 200);
        const double pitchDecay = fieldNumber(membraneConfig, "pitchDecay", .05);
        const double decay = fieldNumber(membraneConfig, "decay", .4);
        static const std::array<double, 7> ratios{{1, 1.593, 2.136, 2.295, 2.653, 2.917, 3.156}};
        static const std::array<double, 7> amps{{1, .55, .3, .2, .13, .08, .05}};
        static const std::array<double, 7> decays{{1, .75, .55, .45, .35, .28, .22}};
        if (get(membraneConfig, "modes").isArray() && !get(membraneConfig, "modes").array().empty()) {
            for (const Json& mode : get(membraneConfig, "modes").array()) {
                const double ratio = fieldNumber(mode, "ratio", 1);
                const double startRatio = fieldNumber(mode, "startRatio", 1.2);
                membrane.push_back({
                    base * ratio * (startRatio == 0 ? 1.2 : startRatio),
                    base * ratio,
                    pitchDecay == 0 ? .05 : pitchDecay,
                    fieldNumber(mode, "amplitude"),
                    (decay == 0 ? .4 : decay) * fieldNumber(mode, "decay", 1),
                    0
                });
            }
        } else {
            for (std::size_t i = 0; i < ratios.size(); ++i) {
                membrane.push_back({base * ratios[i] * 1.2, base * ratios[i],
                    pitchDecay == 0 ? .05 : pitchDecay, amps[i],
                    (decay == 0 ? .4 : decay) * decays[i], 0});
            }
        }
    }

    struct MetallicMode { double frequency, phase, amp, decay; };
    std::vector<MetallicMode> metallic;
    const Json& metallicConfig = get(p, "metallic");
    if (truthy(metallicConfig)) {
        const double base = fieldNumber(metallicConfig, "baseFreq", 400);
        const double decay = fieldNumber(metallicConfig, "decay", .3);
        const double amp = fieldNumber(metallicConfig, "amplitude", .5);
        const bool randomPhase = fieldTrue(metallicConfig, "randomPhase");
        const std::vector<double> ratios = arrayNumbersOr(get(metallicConfig, "partials"),
            {1, 1.34, 1.71, 2.04, 2.42, 2.83, 3.17, 3.62, 4.15, 4.68});
        if (get(metallicConfig, "modes").isArray() && !get(metallicConfig, "modes").array().empty()) {
            for (const Json& mode : get(metallicConfig, "modes").array()) {
                metallic.push_back({base * fieldNumber(mode, "ratio"),
                    randomPhase ? randomUnit() : 0,
                    fieldNumber(mode, "amplitude"), fieldNumber(mode, "decay")});
            }
        } else {
            for (std::size_t i = 0; i < ratios.size(); ++i) {
                metallic.push_back({base * ratios[i], randomPhase ? randomUnit() : 0,
                    amp / (1 + static_cast<double>(i) * .35),
                    decay / (1 + static_cast<double>(i) * .25)});
            }
        }
    }

    const auto buildNoise = [sr](const Json& config, std::size_t count) {
        const std::string kind = stringOr(get(config, "type"), "white");
        const Json& bandpass = get(config, "bandpass");
        if (truthy(bandpass)) {
            return GUSPatchGenerator::bandpassNoise(count, fieldNumber(bandpass, "center"),
                fieldNumber(bandpass, "qualityFactor", 1), sr, kind);
        }
        if (kind == "pink") return GUSPatchGenerator::pinkNoise(count);
        if (kind == "brown") return GUSPatchGenerator::brownNoise(count);
        std::vector<double> result(count);
        for (double& value : result) value = randomUnit() * 2 - 1;
        return result;
    };
    struct NoiseLayer { Json config; std::vector<double> buffer; };
    std::vector<NoiseLayer> impacts;
    if (get(p, "impacts").isArray()) {
        for (const Json& impact : get(p, "impacts").array()) impacts.push_back({impact, buildNoise(impact, length)});
    } else if (truthy(get(p, "impact"))) {
        impacts.push_back({get(p, "impact"), buildNoise(get(p, "impact"), length)});
    }
    std::optional<NoiseLayer> noise;
    if (truthy(get(p, "noise"))) noise = NoiseLayer{get(p, "noise"), buildNoise(get(p, "noise"), length)};
    std::vector<NoiseLayer> noiseLayers;
    if (get(p, "noiseLayers").isArray()) {
        for (const Json& layer : get(p, "noiseLayers").array()) {
            noiseLayers.push_back({layer, buildNoise(layer, length)});
        }
    }

    std::vector<double> bursts;
    if (truthy(get(p, "noiseBursts"))) {
        bursts.assign(length, 0);
        const Json& burstConfig = get(p, "noiseBursts");
        Json::Array defaultBands{
            Json::Object{{"center", 900}, {"qualityFactor", .7}, {"amplitude", .31}},
            Json::Object{{"center", 1800}, {"qualityFactor", .75}, {"amplitude", .69}},
            Json::Object{{"center", 3400}, {"qualityFactor", .8}, {"amplitude", .60}},
            Json::Object{{"center", 6500}, {"qualityFactor", .7}, {"amplitude", .24}}
        };
        const Json& bandValue = get(burstConfig, "bands");
        const Json::Array& bands = bandValue.isArray() ? bandValue.array() : defaultBands;
        struct BurstBand { std::vector<double> buffer; double amp; };
        std::vector<BurstBand> banks;
        for (const Json& band : bands) {
            auto buffer = GUSPatchGenerator::bandpassNoise(
                std::max<std::size_t>(256, roundedSize(sr * .08)),
                fieldNumber(band, "center"), fieldNumber(band, "qualityFactor", .7), sr);
            double rms = 0;
            for (double value : buffer) rms += value * value;
            rms = std::sqrt(rms / std::max<std::size_t>(1, buffer.size()));
            if (rms > 0) for (double& value : buffer) value /= rms;
            banks.push_back({std::move(buffer), fieldNumber(band, "amplitude")});
        }
        const auto addClap = [&](std::size_t start, double intensity) {
            const double fd = .004 + randomUnit() * .009;
            const double rd = .018 + randomUnit() * .045;
            const std::size_t size = roundedSize(sr * (.008 + randomUnit() * .045));
            const std::size_t attack = std::max<std::size_t>(1, roundedSize(sr * (.0004 + randomUnit() * .0012)));
            std::vector<std::size_t> offsets;
            offsets.reserve(banks.size());
            for (const auto& bank : banks) offsets.push_back(bank.buffer.empty() ? 0
                : static_cast<std::size_t>(randomUnit() * bank.buffer.size()) % bank.buffer.size());
            for (std::size_t j = 0; j < size && start + j < length; ++j) {
                const double t = static_cast<double>(j) / sr;
                const double envelope = std::min(1.0, static_cast<double>(j) / attack)
                    * (.72 * std::exp(-t / fd) + .28 * std::exp(-t / rd));
                double mixed = 0;
                for (std::size_t k = 0; k < banks.size(); ++k) {
                    if (!banks[k].buffer.empty()) {
                        mixed += banks[k].buffer[(offsets[k] + j) % banks[k].buffer.size()] * banks[k].amp;
                    }
                }
                bursts[start + j] += mixed * envelope * intensity;
            }
        };
        const double density = std::max(1.0, fieldNumber(burstConfig, "density", 155));
        double time = randomUnit() * .012;
        while (time < static_cast<double>(length) / sr) {
            const std::size_t start = roundedSize(time * sr);
            const double intensity = .35 + randomUnit() * .9;
            addClap(start, intensity);
            if (randomUnit() < .24) {
                addClap(start + roundedSize(sr * (.006 + randomUnit() * .018)),
                        intensity * (.18 + randomUnit() * .3));
            }
            time += -std::log(std::max(1e-6, randomUnit())) / density;
        }
        GUSPatchGenerator::normalize(bursts, fieldNumber(burstConfig, "peak", .95));
    }

    auto tonesAt = [&](double time) {
        double total = 0;
        for (ToneState& tone : tones) {
            const double delay = std::max(0.0, fieldNumber(tone.config, "delay"));
            const double elapsed = time - delay;
            if (elapsed < 0) continue;
            double frequency;
            if (get(tone.config, "peakFrequency").isNumber()) {
                const double rise = std::max(.001, fieldNumber(tone.config, "riseTime", .1));
                const double fall = std::max(.001, fieldNumber(tone.config, "fallTime", .03));
                if (elapsed < rise) {
                    const double progress = elapsed / rise;
                    const double eased = progress * progress * (3 - 2 * progress);
                    frequency = fieldNumber(tone.config, "startFrequency")
                        + (fieldNumber(tone.config, "peakFrequency") - fieldNumber(tone.config, "startFrequency")) * eased;
                } else {
                    const double progress = std::min(1.0, (elapsed - rise) / fall);
                    frequency = fieldNumber(tone.config, "peakFrequency")
                        + (fieldNumber(tone.config, "endFrequency") - fieldNumber(tone.config, "peakFrequency")) * progress * progress;
                }
            } else {
                const double pitchDecay = fieldNumber(tone.config, "pitchDecay", .02);
                frequency = fieldNumber(tone.config, "endFrequency")
                    + (fieldNumber(tone.config, "startFrequency") - fieldNumber(tone.config, "endFrequency"))
                    * std::exp(-elapsed / (pitchDecay == 0 ? .02 : pitchDecay));
            }
            tone.phase = std::fmod(tone.phase + frequency / sr, 1.0);
            double value;
            if (truthy(get(tone.config, "frequencyModulation"))) {
                const Json& fm = get(tone.config, "frequencyModulation");
                tone.modPhase = std::fmod(tone.modPhase + frequency * fieldNumber(fm, "ratio") / sr, 1.0);
                value = std::sin(kTau * tone.phase
                    + std::sin(kTau * tone.modPhase) * fieldNumber(fm, "index"));
            } else value = std::sin(kTau * tone.phase);
            const double amp = fieldNumber(tone.config, "amplitude", 1);
            const double decay = fieldNumber(tone.config, "decay", .3);
            total += value * (amp == 0 ? 1 : amp) * std::exp(-elapsed / (decay == 0 ? .3 : decay));
        }
        return total;
    };

    const auto noiseAt = [sr](double time, const NoiseLayer& layer) {
        const double amp = fieldNumber(layer.config, "amplitude");
        if (amp == 0 || layer.buffer.empty()) return 0.0;
        const std::size_t index = std::min(layer.buffer.size() - 1,
            static_cast<std::size_t>(std::floor(time * sr)));
        const double attackTime = fieldNumber(layer.config, "attack");
        const double attackProgress = attackTime > 0 ? std::min(1.0, time / attackTime) : 1.0;
        const double decay = fieldNumber(layer.config, "decay", .1);
        return layer.buffer[index] * amp * smoothstep(attackProgress)
            * std::exp(-time / (decay == 0 ? .1 : decay));
    };

    auto membraneAt = [sr, &membrane](double time) {
        double result = 0;
        for (MembraneMode& mode : membrane) {
            const double frequency = mode.fEnd + (mode.fStart - mode.fEnd)
                * std::exp(-time / (mode.pitchDecay == 0 ? .05 : mode.pitchDecay));
            mode.phase = std::fmod(mode.phase + frequency / sr, 1.0);
            result += std::sin(kTau * mode.phase) * mode.amp * std::exp(-time / mode.decay);
        }
        return result;
    };
    auto metallicAt = [sr, &metallic](double time) {
        double result = 0;
        for (MetallicMode& mode : metallic) {
            mode.phase = std::fmod(mode.phase + mode.frequency / sr, 1.0);
            result += std::sin(kTau * mode.phase) * mode.amp * std::exp(-time / mode.decay);
        }
        return result;
    };

    const auto impactAt = [sr](double time, const NoiseLayer& layer) {
        const double elapsed = time - fieldNumber(layer.config, "delay");
        const double duration = fieldNumber(layer.config, "duration", .06);
        if (elapsed < 0 || elapsed >= (duration == 0 ? .06 : duration) || layer.buffer.empty()) return 0.0;
        const std::size_t index = std::min(layer.buffer.size() - 1,
            static_cast<std::size_t>(std::floor(elapsed * sr)));
        const double amp = fieldNumber(layer.config, "amplitude", 1);
        const double decay = fieldNumber(layer.config, "decay", .015);
        return layer.buffer[index] * (amp == 0 ? 1 : amp)
            * std::exp(-elapsed / (decay == 0 ? .015 : decay));
    };

    const Json& click = get(p, "click");
    const Json& burstsConfig = get(p, "bursts");
    const auto& burstTimes = burstsConfig.isArray() ? burstsConfig.array() : Json::Array{};
    for (std::size_t i = 0; i < length; ++i) {
        const double time = static_cast<double>(i) / sr;
        double sample = tonesAt(time);
        if (!bursts.empty()) sample += bursts[i];
        sample += membraneAt(time);
        sample += metallicAt(time);
        for (const NoiseLayer& impact : impacts) sample += impactAt(time, impact);
        if (noise) sample += noiseAt(time, *noise);
        for (const NoiseLayer& layer : noiseLayers) sample += noiseAt(time, layer);
        if (truthy(click)) {
            const double clickDuration = fieldNumber(click, "duration");
            if (clickDuration > 0 && time < clickDuration) {
                sample += (randomUnit() * 2 - 1) * fieldNumber(click, "amplitude")
                    * (1 - time / clickDuration);
            }
        }
        for (const Json& burstTime : burstTimes) {
            const double start = numberOr(burstTime);
            if (start <= time && time < start + .012) {
                sample = sample * .2 + (randomUnit() * 2 - 1) * (1 - (time - start) / .012) * .95;
            }
        }
        if (attackSeconds > 0 && time < attackSeconds) {
            sample *= 1 - std::exp(-time / std::max(attackSeconds / 3, .001));
        }
        output[i] = sample;
    }

    const double highpass = fieldNumber(p, "highpass");
    const double lowpass = fieldNumber(p, "lowpass");
    if (highpass > 0) GUSPatchGenerator::highpass(output, highpass, sr);
    if (lowpass > 0) GUSPatchGenerator::lowpass(output, lowpass, sr);
    if (p.contains("graphicEqualizer") && !get(p, "graphicEqualizer").isNull()) {
        GUSPatchGenerator::applyGraphicEqualizer(output, get(p, "graphicEqualizer"), sr);
    }
    GUSPatchGenerator::fadeIn(output, std::min<std::size_t>(64, static_cast<std::size_t>(std::floor(length * .01))));
    const Json& fadeValue = get(p, "fadeOut");
    const std::size_t fadeLength = fadeValue.isNumber() && fadeValue.number() > 0
        ? roundedSize(sr * fadeValue.number())
        : std::min<std::size_t>(96, static_cast<std::size_t>(std::floor(length * .05)));
    GUSPatchGenerator::fadeOut(output, std::min(length, fadeLength));
    GUSPatchGenerator::normalize(output, .9);
    if (onsetDelaySamples > 0) {
        std::vector<double> delayed(renderedLength, 0);
        std::move(output.begin(), output.end(), delayed.begin() + onsetDelaySamples);
        output = std::move(delayed);
    }
    return {std::move(output), renderedLength, false, 0, 0, sr, 0};
}

MelodicRenderer::MelodicRenderer(Json preset, Json overrides)
    : preset_(std::move(preset)), overrides_(std::move(overrides)),
      sampleRate_(static_cast<int>(fieldNumber(overrides_, "sampleRate",
          fieldNumber(preset_, "sampleRate", 22050)))),
      isLoop_(truthy(get(preset_, "loop")) && !fieldTrue(overrides_, "forceNoLoop")) {
    if (!preset_.isObject()) throw std::invalid_argument("Melodic preset must be an object.");
    if (sampleRate_ <= 0) throw std::invalid_argument("Sample rate must be positive.");
}

std::size_t MelodicRenderer::estimateLength(const Json& preset, const Json& overrides) {
    const int sr = static_cast<int>(fieldNumber(overrides, "sampleRate",
        fieldNumber(preset, "sampleRate", 22050)));
    if (sr <= 0) throw std::invalid_argument("Sample rate must be positive.");
    if (stringOr(get(preset, "renderMode")) == "drum") {
        double duration = fieldNumber(overrides, "duration", fieldNumber(preset, "duration", .5));
        if (duration == 0) duration = .5;
        const std::size_t length = roundedSize(sr * duration);
        if (!fieldTrue(preset, "loop")) return length;
        const std::size_t start = std::min(length - 1,
            roundedSize(std::max(0.0, fieldNumber(preset, "loopStartSeconds")) * sr));
        const std::size_t end = std::max(start + 1, std::min(length,
            roundedSize(fieldNumber(preset, "loopEndSeconds", duration) * sr)));
        const std::size_t cross = std::min(
            roundedSize(fieldNumber(preset, "loopCrossfadeSeconds") * sr), (end - start) / 4);
        return cross > 1 ? length - cross : length;
    }
    if (truthy(get(preset, "loop")) && !fieldTrue(overrides, "forceNoLoop")) {
        const double target = fieldNumber(overrides, "frequency", fieldNumber(preset, "frequency", 441));
        if (target <= 0) throw std::invalid_argument("Loop frequency must be positive.");
        const std::size_t cycleSamples = get(preset, "cycleSamples").isNumber()
            ? roundedSize(get(preset, "cycleSamples").number())
            : std::max<std::size_t>(2, roundedSize(sr / target));
        const double natural = static_cast<double>(sr) / cycleSamples;
        const Json& env = get(preset, "envelope");
        const bool explicitTiming = preset.contains("loopStartSeconds") || preset.contains("loopEndSeconds");
        if (explicitTiming) {
            const Json& startValue = get(preset, "loopStartSeconds");
            const Json& endValue = get(preset, "loopEndSeconds");
            if (!startValue.isNumber() || !endValue.isNumber() ||
                startValue.number() < 0 || endValue.number() <= startValue.number()) {
                throw std::invalid_argument("Loop start and end times must be valid, increasing seconds values.");
            }
        }
        std::size_t start = explicitTiming
            ? roundedSize(get(preset, "loopStartSeconds").number() * natural)
            : roundedSize(fieldNumber(preset, "loopSkip", 3));
        std::size_t cycles = explicitTiming
            ? std::max(start + 1, roundedSize(get(preset, "loopEndSeconds").number() * natural))
            : roundedSize(fieldNumber(preset, "cycles", 12));
        if (lowRegisterLayerGain(preset) > 0 && lowRegisterLayerWeight(natural) > 0) {
            start -= start % 2;
            cycles += cycles % 2;
            cycles = std::max(start + 2, cycles);
        }
        const double release = fieldNumber(env, "release", .3);
        const std::size_t tail = get(preset, "tailCycles").isNumber()
            ? roundedSize(get(preset, "tailCycles").number())
            : std::max<std::size_t>(4, roundedSize(target * (release > 0 ? release : .3)));
        return cycleSamples * (cycles + tail);
    }
    if (get(preset, "length").isNumber() && get(preset, "length").number() != 0) {
        return roundedSize(get(preset, "length").number() * sr / 22050.0);
    }
    double duration = fieldNumber(overrides, "duration", .25);
    if (duration == 0) duration = .25;
    return roundedSize(sr * duration);
}

RenderedSample MelodicRenderer::render() const {
    const Json& p = preset_;
    const Json& o = overrides_;
    const int sr = sampleRate_;

    if (stringOr(get(p, "renderMode")) == "drum") {
        double reference = fieldNumber(p, "frequency");
        if (reference <= 0 && get(p, "tones").isArray() && !get(p, "tones").array().empty()) {
            reference = fieldNumber(get(p, "tones").array().front(), "endFrequency");
        }
        const double frequency = fieldNumber(o, "frequency", reference);
        if (reference <= 0 || frequency <= 0) {
            throw std::invalid_argument("One-shot melodic presets require a positive reference frequency.");
        }
        const double scale = fieldTrue(p, "pitchInvariant") ? 1 : frequency / reference;
        Json drumPreset = p;
        drumPreset["duration"] = fieldNumber(o, "duration", fieldNumber(p, "duration", .5));
        Json::Array tones;
        if (get(p, "tones").isArray()) {
            for (const Json& source : get(p, "tones").array()) {
                Json tone = source;
                tone["startFrequency"] = fieldNumber(source, "startFrequency") * scale;
                tone["endFrequency"] = fieldNumber(source, "endFrequency") * scale;
                if (get(source, "peakFrequency").isNumber()) tone["peakFrequency"] = get(source, "peakFrequency").number() * scale;
                tones.push_back(std::move(tone));
            }
        }
        drumPreset["tones"] = std::move(tones);
        const Json& sourceNoise = get(p, "noise");
        if (sourceNoise.isObject() && get(sourceNoise, "bandpass").isObject()) {
            Json noise = sourceNoise;
            noise["bandpass"]["center"] = fieldNumber(get(sourceNoise, "bandpass"), "center") * scale;
            drumPreset["noise"] = std::move(noise);
        }
        for (const char* key : {"highpass", "lowpass"}) {
            if (get(p, key).isNumber()) drumPreset[key] = get(p, key).number() * scale;
        }
        RenderedSample rendered = DrumRenderer(std::move(drumPreset), sr).render();
        const bool loop = fieldTrue(p, "loop");
        std::vector<double> pcm = rendered.pcm;
        std::size_t loopStart = 0;
        std::size_t loopEnd = rendered.length;
        if (loop) {
            loopStart = std::min(rendered.length - 1,
                roundedSize(std::max(0.0, fieldNumber(p, "loopStartSeconds")) * sr));
            loopEnd = std::max(loopStart + 1, std::min(rendered.length,
                roundedSize(fieldNumber(p, "loopEndSeconds", fieldNumber(p, "duration", .5)) * sr)));
            const std::size_t cross = std::min(
                roundedSize(fieldNumber(p, "loopCrossfadeSeconds") * sr), (loopEnd - loopStart) / 4);
            if (cross > 1) {
                std::vector<double> loopPcm(loopEnd - loopStart - cross, 0);
                for (std::size_t i = 0; i < cross; ++i) {
                    const double mix = static_cast<double>(i) / (cross - 1);
                    const double tail = rendered.pcm[loopEnd - cross + i];
                    const double head = rendered.pcm[loopStart + i];
                    loopPcm[i] = tail * (1 - mix) + head * mix;
                }
                for (std::size_t i = loopStart + cross; i < loopEnd - cross; ++i) {
                    loopPcm[i - loopStart] = rendered.pcm[i];
                }
                std::vector<double> joined;
                joined.reserve(loopStart + loopPcm.size() + rendered.length - loopEnd);
                joined.insert(joined.end(), rendered.pcm.begin(), rendered.pcm.begin() + loopStart);
                joined.insert(joined.end(), loopPcm.begin(), loopPcm.end());
                joined.insert(joined.end(), rendered.pcm.begin() + loopEnd, rendered.pcm.end());
                pcm = std::move(joined);
                loopEnd = loopStart + loopPcm.size();
            }
        }
        const std::size_t pcmLength = pcm.size();
        return {std::move(pcm), pcmLength, loop,
            loop ? loopStart : rendered.loopStart, loop ? loopEnd : rendered.loopEnd,
            sr, frequency};
    }

    const Json& env = p.contains("envelope") ? get(p, "envelope")
        : Json(Json::Object{{"attack", .005}, {"decay", .5}, {"sustain", 0}, {"release", .3}});
    double base = 0, natural = 0;
    std::size_t cycleSamples = 50, loopStart = 0, loopEnd = 0, length = 0;
    if (isLoop_) {
        double target = fieldNumber(o, "frequency", fieldNumber(p, "frequency", 441));
        if (target == 0) target = 441;
        cycleSamples = get(p, "cycleSamples").isNumber()
            ? roundedSize(get(p, "cycleSamples").number())
            : std::max<std::size_t>(2, roundedSize(sr / target));
        natural = static_cast<double>(sr) / cycleSamples;
        const bool explicitTiming = p.contains("loopStartSeconds") || p.contains("loopEndSeconds");
        if (explicitTiming) {
            if (!get(p, "loopStartSeconds").isNumber() || !get(p, "loopEndSeconds").isNumber() ||
                fieldNumber(p, "loopStartSeconds") < 0 ||
                fieldNumber(p, "loopEndSeconds") <= fieldNumber(p, "loopStartSeconds")) {
                throw std::invalid_argument("Loop start and end times must be valid, increasing seconds values.");
            }
        }
        std::size_t startCycles = explicitTiming
            ? roundedSize(fieldNumber(p, "loopStartSeconds") * natural)
            : roundedSize(fieldNumber(p, "loopSkip", 3));
        std::size_t cycles = explicitTiming
            ? std::max(startCycles + 1, roundedSize(fieldNumber(p, "loopEndSeconds") * natural))
            : roundedSize(fieldNumber(p, "cycles", 12));
        if (lowRegisterLayerGain(p) > 0 && lowRegisterLayerWeight(natural) > 0) {
            startCycles -= startCycles % 2;
            cycles += cycles % 2;
            cycles = std::max(startCycles + 2, cycles);
        }
        const double release = fieldNumber(env, "release", .3);
        const std::size_t tailCycles = get(p, "tailCycles").isNumber()
            ? roundedSize(get(p, "tailCycles").number())
            : std::max<std::size_t>(4, roundedSize(target * (release > 0 ? release : .3)));
        loopStart = startCycles * cycleSamples;
        loopEnd = cycles * cycleSamples;
        length = loopEnd + tailCycles * cycleSamples;
        base = natural;
    } else {
        if (get(p, "length").isNumber() && get(p, "length").number() != 0) {
            length = roundedSize(get(p, "length").number() * sr / 22050.0);
        } else {
            double duration = fieldNumber(o, "duration", .25);
            if (duration == 0) duration = .25;
            length = roundedSize(sr * duration);
        }
        base = fieldNumber(o, "frequency", fieldNumber(p, "frequency", 441));
        if (base == 0) base = 441;
        natural = base;
    }
    if (length == 0 || length > 20'000'000) {
        throw std::invalid_argument("Rendered sample length is invalid or too large.");
    }

    const Json& vibrato = isLoop_ ? Json() : get(p, "vibrato");
    const Json& detune = get(p, "detune");
    std::vector<double> detunes = isLoop_ ? std::vector<double>{0}
        : arrayNumbersOr(detune, {0});
    const double noiseAmount = fieldNumber(p, "noise");
    const Json& fm = get(p, "frequencyModulation");
    bool useFm = truthy(fm);
    if (useFm && isLoop_) {
        const Json& ratio = get(fm, "ratio");
        useFm = ratio.isNumber() && std::floor(ratio.number()) == ratio.number();
    }
    const double layerWeight = lowRegisterLayerWeight(natural);
    const double envelopeDecay = lowRegisterDecay(p, fieldNumber(env, "decay", .5), layerWeight);
    const double layerGain = lowRegisterLayerGain(p) * layerWeight;
    const bool layerActive = layerGain > 0;
    const std::vector<double> baseHarmonics = arrayNumbersOr(get(p, "harmonics"), {1});
    const std::vector<double> harmonics = layerWeight > 0
        ? lowRegisterHarmonics(p, baseHarmonics, layerWeight) : baseHarmonics;
    const double inharmonicity = isLoop_ ? 0 : fieldNumber(p, "inharmonicity");
    std::vector<double> detuneRatios;
    for (double cents : detunes) detuneRatios.push_back(std::pow(2.0, cents / 1200));
    if (detuneRatios.empty()) throw std::invalid_argument("Detune must define at least one voice.");

    std::vector<double> phases(harmonics.size(), 0);
    if (!isLoop_ && get(p, "phases").isArray()) {
        for (std::size_t i = 0; i < std::min(phases.size(), get(p, "phases").array().size()); ++i) {
            phases[i] = std::fmod(numberOr(get(p, "phases").array()[i]), 1.0);
        }
    }
    std::vector<std::vector<double>> voicePhases(detuneRatios.size(), phases);
    std::vector<std::vector<double>> layerPhases;
    if (layerActive) {
        layerPhases.assign(detuneRatios.size(), std::vector<double>(harmonics.size(), 0));
    }
    std::vector<double> modPhases(detuneRatios.size(), 0);
    std::vector<double> output(length, 0);

    const std::size_t noiseLoopLength = isLoop_ && fieldTrue(p, "loopNoise")
        ? std::max<std::size_t>(2, loopEnd - loopStart) : cycleSamples;
    std::vector<double> noiseBuffer;
    if (isLoop_ && noiseAmount != 0 && !fieldTrue(p, "noiseOnly")) {
        noiseBuffer = GUSPatchGenerator::pinkNoise(noiseLoopLength);
        GUSPatchGenerator::normalize(noiseBuffer, 1);
    }
    const double lowNoiseAmount = isLoop_ && fieldTrue(p, "noiseOnly") ? fieldNumber(p, "lowNoise") : 0;
    std::vector<double> lowNoiseBuffer;
    if (lowNoiseAmount > 0) {
        lowNoiseBuffer = GUSPatchGenerator::brownNoise(cycleSamples);
        GUSPatchGenerator::normalize(lowNoiseBuffer, 1);
    }
    const Json& loopFadeInValue = get(p, "loopFadeIn");
    const bool loopFadeInEnabled = !(loopFadeInValue.isBool() && !loopFadeInValue.boolean());
    const std::size_t fade = isLoop_ && loopFadeInEnabled ? cycleSamples : 0;
    const double loopAttackValue = fieldNumber(p, "loopAttack");
    const std::size_t loopAttack = isLoop_ && loopFadeInEnabled && loopAttackValue > 0
        ? std::min(loopStart, std::max<std::size_t>(1, roundedSize(sr * loopAttackValue))) : 0;
    std::optional<double> pluckPosition;
    if (get(p, "pluckPosition").isNumber()) {
        pluckPosition = clamp(get(p, "pluckPosition").number(), .01, .49);
    }

    for (std::size_t i = 0; i < length; ++i) {
        const double time = static_cast<double>(i) / sr;
        const Json& pitchScoop = isLoop_ ? Json() : get(p, "pitchScoop");
        const double scoopTime = fieldNumber(pitchScoop, "time", .03);
        const double scoopDepth = fieldNumber(pitchScoop, "depth", .05);
        const double scoop = !isLoop_ && truthy(pitchScoop) && time < scoopTime * 4
            ? scoopDepth * std::exp(-time / scoopTime) : 0;
        const double vibratoOnset = fieldNumber(p, "vibratoOnset", .12);
        const double vibratoDepth = fieldNumber(vibrato, "depth");
        const double vibratoRate = fieldNumber(vibrato, "rate");
        const double vibratoValue = !isLoop_ && truthy(vibrato)
            ? vibratoDepth * std::min(1.0, time / std::max(.001, vibratoOnset))
                * std::sin(kTau * vibratoRate * time)
            : 0;
        double sample = 0;
        for (std::size_t voice = 0; voice < detuneRatios.size(); ++voice) {
            const double frequency = base * detuneRatios[voice] * (1 + vibratoValue) * (1 + scoop);
            if (useFm) {
                modPhases[voice] = std::fmod(modPhases[voice] + frequency * fieldNumber(fm, "ratio") / sr, 1.0);
                voicePhases[voice][0] = std::fmod(voicePhases[voice][0] + frequency / sr, 1.0);
                sample += std::sin(kTau * voicePhases[voice][0]
                    + std::sin(kTau * modPhases[voice]) * fieldNumber(fm, "index"));
            } else {
                for (std::size_t k = 0; k < harmonics.size(); ++k) {
                    const double harmonic = harmonics[k];
                    if (harmonic == 0) continue;
                    const std::size_t order = k + 1;
                    const double stretch = inharmonicity > 0
                        ? order * std::sqrt(1 + inharmonicity * order * order) : static_cast<double>(order);
                    const double partialFrequency = frequency * stretch;
                    voicePhases[voice][k] = std::fmod(voicePhases[voice][k] + partialFrequency / sr, 1.0);
                    if (fieldTrue(p, "antiAlias") && partialFrequency >= sr * .49) continue;
                    double amplitude = harmonic;
                    if (pluckPosition) {
                        amplitude *= std::abs(std::sin(3.14159265358979323846 * order * *pluckPosition))
                            / std::max(.01, std::abs(std::sin(3.14159265358979323846 * *pluckPosition)));
                    }
                    if (get(p, "partialDecay").isArray() &&
                        k < get(p, "partialDecay").array().size()) {
                        double decay = numberOr(get(p, "partialDecay").array()[k], 1);
                        if (decay == 0) decay = 1;
                        amplitude *= std::exp(-time / decay);
                    }
                    sample += amplitude * std::sin(kTau * voicePhases[voice][k]);
                    if (layerActive) {
                        const double layerFrequency = frequency * .5 * (k + 1);
                        layerPhases[voice][k] = std::fmod(
                            layerPhases[voice][k] + layerFrequency / sr, 1.0);
                        if (!fieldTrue(p, "antiAlias") || layerFrequency < sr * .49) {
                            sample += layerGain * harmonic
                                * std::sin(kTau * layerPhases[voice][k]);
                        }
                    }
                }
            }
        }
        sample /= detuneRatios.size();
        if (noiseAmount != 0) {
            const double noise = !noiseBuffer.empty()
                ? noiseBuffer[i % noiseLoopLength] : randomUnit() * 2 - 1;
            sample = sample * (1 - noiseAmount) + noise * noiseAmount;
        }
        if (!lowNoiseBuffer.empty()) {
            const double noise = lowNoiseBuffer[i % cycleSamples];
            sample = sample * (1 - lowNoiseAmount) + noise * lowNoiseAmount;
        }
        const Json& tremolo = isLoop_ ? get(p, "tremolo") : Json();
        if (truthy(tremolo)) {
            double rate = fieldNumber(tremolo, "rate", 12);
            double depth = fieldNumber(tremolo, "depth", .75);
            if (rate == 0) rate = 12;
            if (depth == 0) depth = .75;
            rate = clamp(rate, .1, 25);
            depth = clamp(depth, 0, 1);
            sample *= 1 - depth + depth * (.5 + .5 * std::sin(kTau * rate * time));
        }
        double envelope = 1;
        if (isLoop_) {
            if (loopAttack > 0 && i < loopAttack) {
                envelope = .5 * (1 - std::cos(3.14159265358979323846 * i / loopAttack));
            } else if (loopAttack == 0 && i < fade) {
                envelope = static_cast<double>(i) / fade;
            }
        } else {
            const double attack = fieldNumber(env, "attack", .005);
            const double decay = envelopeDecay;
            const double sustain = fieldNumber(env, "sustain");
            const double release = fieldNumber(env, "release", .3);
            if (time < attack) envelope = 1 - std::exp(-time / std::max(attack / 3, .001));
            else if (time < attack + decay) envelope = sustain + (1 - sustain)
                * std::exp(-(time - attack) / std::max(decay / 3, .001));
            else envelope = sustain;
            if (release > 0) {
                const double releaseTime = static_cast<double>(length) / sr - release;
                if (time > releaseTime) envelope *= std::exp(-3 * ((time - releaseTime) / release));
            }
        }
        output[i] = sample * envelope;
    }

    const Json& attackConfig = isLoop_ ? get(p, "loopAttackNoise") : get(p, "attackNoise");
    if (truthy(attackConfig)) {
        const double duration = fieldNumber(attackConfig, "duration", .015);
        const std::size_t count = std::min({length, roundedSize(sr * duration), isLoop_ ? loopStart : length});
        std::vector<double> burst = GUSPatchGenerator::pinkNoise(count);
        for (std::size_t i = 0; i < count; ++i) {
            output[i] += burst[i] * fieldNumber(attackConfig, "amplitude", .1)
                * std::exp(-static_cast<double>(i) / (sr * duration * .3));
        }
    }
    const Json& pluck = isLoop_ ? Json() : get(p, "pluckTransient");
    if (truthy(pluck)) {
        const std::size_t count = std::min(length,
            std::max<std::size_t>(1, roundedSize(sr * fieldNumber(pluck, "duration", .012))));
        const double duration = count / static_cast<double>(sr);
        auto burst = GUSPatchGenerator::bandpassNoise(count, fieldNumber(pluck, "frequency", 2500),
            fieldNumber(pluck, "qualityFactor", 1), sr, stringOr(get(pluck, "type"), "pink"));
        const double decay = fieldNumber(pluck, "decay", duration * .45);
        for (std::size_t i = 0; i < count; ++i) {
            output[i] += burst[i] * fieldNumber(pluck, "amplitude", .03)
                * std::exp(-(static_cast<double>(i) / sr) / (decay == 0 ? duration * .45 : decay));
        }
    }
    const Json& attackBoost = get(p, "attackBoost");
    if (!isLoop_ && truthy(attackBoost)) {
        const double duration = clamp(fieldNumber(attackBoost, "duration", .05), .001, .5);
        const double gain = std::max(1.0, fieldNumber(attackBoost, "gain", 1));
        const std::size_t count = std::min(length, roundedSize(sr * duration));
        for (std::size_t i = 0; i < count; ++i) {
            const double time = static_cast<double>(i) / sr;
            const double envelope = std::exp(-time / std::max(duration / 3, .001));
            output[i] *= 1 + (gain - 1) * envelope;
        }
    }
    if (isLoop_ && length > loopEnd) {
        const std::size_t tail = length - loopEnd;
        for (std::size_t i = 0; i < tail; ++i) {
            output[loopEnd + i] *= .5 * (1 + std::cos(3.14159265358979323846 * (i + 1) / tail));
        }
    }
    const Json& brightness = get(p, "brightness");
    if (truthy(brightness)) {
        if (isLoop_ && fieldNumber(brightness, "loopCutoff") > 0) {
            GUSPatchGenerator::lowpass(output, fieldNumber(brightness, "loopCutoff"), sr);
        } else if (!isLoop_) {
            GUSPatchGenerator::brightnessSweep(output, fieldNumber(brightness, "start", 8000),
                fieldNumber(brightness, "end", 1200), sr);
        }
    }
    if (truthy(get(p, "guitarAmplifier"))) GUSPatchGenerator::guitarAmplifier(output, get(p, "guitarAmplifier"), sr);
    if (truthy(get(p, "formants"))) GUSPatchGenerator::applyFormants(output, get(p, "formants"), sr);
    if (truthy(get(p, "drive"))) GUSPatchGenerator::softClip(output, fieldNumber(p, "drive"));
    if (p.contains("graphicEqualizer") && !get(p, "graphicEqualizer").isNull()) {
        GUSPatchGenerator::applyGraphicEqualizer(output, get(p, "graphicEqualizer"), sr);
    }
    if (!isLoop_) {
        const std::size_t count = std::min(length, roundedSize(sr * .002));
        for (std::size_t i = 0; i < count; ++i) output[i] *= static_cast<double>(i) / count;
    }
    if (fieldNumber(p, "highpass") > 0) {
        GUSPatchGenerator::highpass(output, fieldNumber(p, "highpass"), sr);
    }
    GUSPatchGenerator::normalize(output, .9);
    return {std::move(output), length, isLoop_, loopStart, loopEnd, sr, natural};
}

LoadedPresets ProjectPatchGenerator::loadProjectPresets(const std::string& presetSetId,
                                                         int bank,
                                                         const std::filesystem::path& requestedRoot) {
    if (presetSetId.empty()) throw std::invalid_argument("Preset set ID must be a non-empty string.");
    if (bank < 0) throw std::invalid_argument("Preset bank must be a non-negative integer.");
    const std::filesystem::path root = requestedRoot.empty()
        ? std::filesystem::path(__FILE__).parent_path() / "presets"
        : requestedRoot;
    const Json catalog = Json::load(root / "preset.json");
    const Json& entries = get(catalog, "presets");
    if (!entries.isArray()) throw std::invalid_argument("Preset catalog is unavailable or invalid.");
    const Json* selected = nullptr;
    for (const Json& entry : entries.array()) {
        if (stringOr(get(entry, "presetId")) == presetSetId) {
            selected = &entry;
            break;
        }
    }
    if (!selected) throw std::invalid_argument("Preset set '" + presetSetId + "' is unavailable.");
    const std::string melodicPath = stringOr(get(*selected, "melodic"));
    const std::string drumPath = stringOr(get(*selected, "drum"));
    if (melodicPath.empty() || drumPath.empty()) {
        throw std::invalid_argument("Preset catalog entry is missing melodic or drum data.");
    }
    return {
        resolvePresetBank(Json::load(root / std::filesystem::path(melodicPath)), bank),
        resolvePresetBank(Json::load(root / std::filesystem::path(drumPath)), bank)
    };
}

Json ProjectPatchGenerator::resolvePresetBank(const Json& presetSet, int bank) {
    if (!presetSet.isObject()) return presetSet;
    const Json& banks = get(presetSet, "banks");
    const Json& instruments = get(presetSet, "instruments");
    if (!banks.isArray() || instruments.isArray()) return presetSet;
    std::vector<int> seen;
    const Json* selected = nullptr;
    for (const Json& entry : banks.array()) {
        const Json& id = get(entry, "bank");
        const Json& name = get(entry, "name");
        const Json& description = get(entry, "description");
        const Json& items = get(entry, "instruments");
        if (!id.isNumber() || id.number() < 0 || std::floor(id.number()) != id.number() ||
            !name.isString() || name.text().empty() || !description.isString() ||
            description.text().empty() || !items.isArray()) {
            throw std::invalid_argument("Preset bank data is unavailable or invalid.");
        }
        const int bankId = static_cast<int>(id.number());
        if (std::find(seen.begin(), seen.end(), bankId) != seen.end()) {
            throw std::invalid_argument("Preset bank data is unavailable or invalid.");
        }
        seen.push_back(bankId);
        if (bankId == bank) selected = &entry;
    }
    if (!selected) throw std::invalid_argument("Preset bank " + std::to_string(bank) + " is unavailable.");
    Json resolved = presetSet;
    resolved["instruments"] = get(*selected, "instruments");
    return resolved;
}

std::vector<PitchRange> ProjectPatchGenerator::getPitchRanges(bool isDrum, int program,
                                                               const Json& preset) {
    if (isDrum) return {{1, 127}};
    if (preset.contains("zones")) {
        const Json& zones = get(preset, "zones");
        if (!zones.isArray() || zones.array().empty()) {
            throw std::invalid_argument("Preset zones must be a non-empty array.");
        }
        std::vector<double> widths;
        double total = 0;
        for (const Json& zone : zones.array()) {
            if (!zone.isNumber() || !std::isfinite(zone.number()) || zone.number() <= 0) continue;
            const double width = std::min(zone.number(), 128 - total);
            widths.push_back(width);
            total += width;
            if (total >= 128) break;
        }
        if (total < 128) {
            if (!widths.empty()) widths.back() += 128 - total;
            else widths.push_back(128);
        }
        std::vector<PitchRange> ranges;
        int start = 0;
        for (double width : widths) {
            const int end = start + static_cast<int>(width) - 1;
            ranges.push_back({start, end});
            start = end + 1;
        }
        return ranges;
    }

    static const std::vector<int> highPrograms = [] {
        std::vector<int> values;
        for (int i = 0; i <= 15; ++i) values.push_back(i);
        for (int i = 24; i <= 31; ++i) values.push_back(i);
        for (int i = 40; i <= 79; ++i) values.push_back(i);
        return values;
    }();
    const bool bass = program >= 32 && program <= 39;
    const bool low = program >= 88 && program <= 127;
    const bool high = std::find(highPrograms.begin(), highPrograms.end(), program) != highPrograms.end();
    if (bass) return {{0,5},{6,10},{11,15},{16,20},{21,25},{26,30},{31,35},{36,40},
        {41,45},{46,50},{51,55},{56,60},{61,66},{67,72},{73,95},{96,127}};
    if (low) return {{0,19},{20,39},{40,59},{60,79},{80,99},{100,127}};
    if (high) return {{0,15},{16,21},{22,27},{28,33},{34,39},{40,45},{46,50},{51,55},
        {56,60},{61,65},{66,70},{71,75},{76,80},{81,85},{86,91},{92,97},{98,103},
        {104,111},{112,127}};
    return {{0,11},{12,23},{24,35},{36,47},{48,59},{60,71},{72,83},{84,95},{96,107},{108,127}};
}

double ProjectPatchGenerator::midiPitchToFrequency(double pitch) {
    checkedNumber(pitch, "MIDI pitch");
    return 440 * std::pow(2.0, (pitch - 69) / 12);
}

PitchRange ProjectPatchGenerator::normalizePitchRange(int pitchFrom, int pitchTo) {
    if (pitchFrom < 0 || pitchFrom > 127 || pitchTo < 0 || pitchTo > 127 || pitchFrom > pitchTo) {
        throw std::invalid_argument("Pitch range must be MIDI notes from 0 to 127, with pitchFrom no greater than pitchTo.");
    }
    return {pitchFrom, pitchTo};
}

std::optional<int> ProjectPatchGenerator::frequencyToMidiPitch(double milliHertz) {
    if (!std::isfinite(milliHertz) || milliHertz <= 0) return std::nullopt;
    const double frequency = milliHertz / 1000;
    const double pitch = std::floor(69 + 12 * std::log2(frequency / 440) + .5);
    return static_cast<int>(clamp(pitch, 0, 127));
}

int ProjectPatchGenerator::getSampleRateForFundamental(double sampleRate, double frequency) {
    checkedNumber(sampleRate, "Sample rate", true);
    checkedNumber(frequency, "Root frequency", true);
    const double rate = std::max(sampleRate, std::floor(frequency / .49) + 1);
    if (rate > 0xffff) throw std::invalid_argument("The sample root frequency exceeds the GUS patch sample-rate limit.");
    return static_cast<int>(std::ceil(rate));
}

std::optional<std::vector<double>> ProjectPatchGenerator::waveformHarmonics(const std::string& kind,
                                                                             std::size_t count) {
    if (count < 1) return std::nullopt;
    std::vector<double> output(count, 0);
    static const std::array<double, 16> organ{{1,.08,.72,.02,.52,.06,.38,.02,.3,.04,.22,.02,.16,.02,.12,.08}};
    static const std::array<double, 16> bell{{1,.08,.72,.06,.46,.035,.28,.025,.19,.015,.12,.01,.08,.008,.05,.005}};
    for (std::size_t k = 0; k < count; ++k) {
        const std::size_t order = k + 1;
        if (kind == "sine") output[k] = k == 0 ? 1 : 0;
        else if (kind == "triangle") {
            if (order % 2) output[k] = ((order - 1) / 2) % 2 == 0 ? 1.0 / (order * order) : -1.0 / (order * order);
        } else if (kind == "square") output[k] = order % 2 ? 1.0 / order : 0;
        else if (kind == "saw") output[k] = 1.0 / order;
        else if (kind == "pulse") output[k] = std::sin(3.14159265358979323846 * order / 4)
            / (order * std::sin(3.14159265358979323846 / 4));
        else if (kind == "organ") output[k] = k < organ.size() ? organ[k] : .04 / order;
        else if (kind == "flute") output[k] = 1 / std::pow(static_cast<double>(order), 2.4);
        else if (kind == "clarinet") output[k] = order % 2 ? 1.0 / order : .025 / order;
        else if (kind == "reed") output[k] = 1 / std::pow(static_cast<double>(order), .8);
        else if (kind == "string") output[k] = 1 / std::pow(static_cast<double>(order), 1.15);
        else if (kind == "bell") output[k] = k < bell.size() ? bell[k] : 0;
        else if (kind == "pluck") output[k] = 1 / std::pow(static_cast<double>(order), 1.35);
        else if (kind == "hammer") output[k] = std::exp(-static_cast<double>(order) / (count * .45)) / std::sqrt(static_cast<double>(order));
        else if (kind == "bow") output[k] = (order % 2 ? 1.0 : .72) / std::pow(static_cast<double>(order), 1.05);
        else if (kind == "breath") output[k] = order == 1 ? 1 : .16 / std::pow(static_cast<double>(order), 1.5);
        else return std::nullopt;
    }
    return output;
}

ProjectPatchGenerator::ProjectPatchGenerator(GeneratorOptions options) : options_(std::move(options)) {
    if (options_.sampleRate <= 0) throw std::invalid_argument("Sample rate must be a positive integer.");
    checkedNumber(options_.duration, "Duration", true);
    if (options_.bank < 0) throw std::invalid_argument("Preset bank must be a non-negative integer.");
    const LoadedPresets presets = loadProjectPresets(options_.presetSetId, options_.bank, options_.presetRoot);
    melodic_ = presets.melodic;
    drum_ = presets.drum;

    const auto prepare = [](Json& presetSet, bool isDrum) {
        const Json& gain = get(presetSet, "gain");
        const Json& instruments = get(presetSet, "instruments");
        if (!gain.isNumber() || !std::isfinite(gain.number()) || gain.number() < 0 || !instruments.isArray()) {
            throw std::invalid_argument(isDrum
                ? "Drum preset data is unavailable or invalid."
                : "Melodic preset data is unavailable or invalid.");
        }
        std::vector<int> ids;
        for (Json& instrument : presetSet["instruments"].array()) {
            const Json& id = get(instrument, isDrum ? "note" : "program");
            const Json& name = get(instrument, "name");
            const Json& shortName = get(instrument, "shortName");
            const Json& description = get(instrument, "description");
            if (!id.isNumber() || std::floor(id.number()) != id.number() ||
                id.number() < 0 || id.number() > 127 ||
                !name.isString() || !shortName.isString() || shortName.text().size() > 16 ||
                !description.isString() || description.text().empty() ||
                !get(instrument, "preset").isObject()) {
                throw std::invalid_argument(isDrum
                    ? "Drum preset data is unavailable or invalid."
                    : "Melodic preset data is unavailable or invalid.");
            }
            instrument["description"] = Json(truncateDescription(description.text()));
            const int number = static_cast<int>(id.number());
            if (std::find(ids.begin(), ids.end(), number) != ids.end()) {
                throw std::invalid_argument("Duplicate preset identifier: " + std::to_string(number) + ".");
            }
            ids.push_back(number);
            Json& preset = instrument["preset"];
            if (!preset.contains("graphicEqualizer")) {
                preset["graphicEqualizer"] = Json::Array(10, Json(0));
            }
        }
        if (!isDrum && (ids.size() != 128 ||
            std::find(ids.begin(), ids.end(), 0) == ids.end() ||
            std::find(ids.begin(), ids.end(), 127) == ids.end())) {
            throw std::invalid_argument("Melodic preset data must define every program from 0 to 127.");
        }
    };
    prepare(melodic_, false);
    prepare(drum_, true);
}

std::vector<std::pair<int, std::string>> ProjectPatchGenerator::getPrograms(bool isDrum) const {
    const Json& instruments = get(isDrum ? drum_ : melodic_, "instruments");
    std::vector<std::pair<int, std::string>> result;
    if (!instruments.isArray()) return result;
    for (std::size_t i = 0; i < instruments.array().size(); ++i) {
        const Json& item = instruments.array()[i];
        result.emplace_back(static_cast<int>(fieldNumber(item, isDrum ? "note" : "program",
                                                        static_cast<double>(i))),
                            stringOr(get(item, "name")));
    }
    return result;
}

GenerationResult ProjectPatchGenerator::generate(const GenerateOptions& options) const {
    if (options.program < 0 || options.program > 127) {
        throw std::invalid_argument(options.isDrum
            ? "Unknown drum instrument: " + std::to_string(options.program) + "."
            : "Unknown melodic instrument: " + std::to_string(options.program) + ".");
    }
    if (options.rootFrequency) checkedNumber(*options.rootFrequency, "Root frequency", true);
    const PitchRange range = normalizePitchRange(options.pitchFrom, options.pitchTo);
    const Json& instruments = get(options.isDrum ? drum_ : melodic_, "instruments");
    const Json* instrument = nullptr;
    for (const Json& item : instruments.array()) {
        const int id = static_cast<int>(fieldNumber(item, options.isDrum ? "note" : "program", -1));
        if (id == options.program) {
            instrument = &item;
            break;
        }
    }
    if (!instrument) {
        throw std::invalid_argument(options.isDrum
            ? "Unknown drum instrument: " + std::to_string(options.program) + "."
            : "Unknown melodic instrument: " + std::to_string(options.program) + ".");
    }

    Json preset = get(*instrument, "preset");
    int renderRate = options_.sampleRate;
    double rootFrequency = 0;
    double naturalFrequency = 0;
    std::string patchName = stringOr(get(*instrument, "name"));
    std::string shortName = stringOr(get(*instrument, "shortName"));
    const std::string description = stringOr(get(*instrument, "description"));
    std::optional<std::string> appliedWaveform;
    RenderedSample rendered;

    if (options.isDrum) {
        if (get(preset, "sampleRate").isNumber()) {
            const double rate = get(preset, "sampleRate").number();
            if (rate <= 0 || std::floor(rate) != rate) {
                throw std::invalid_argument("Invalid sample rate for drum instrument: " + patchName + ".");
            }
            renderRate = std::max(renderRate, static_cast<int>(rate));
        }
        rendered = DrumRenderer(preset, renderRate).render();
        rootFrequency = options.rootFrequency.value_or(
            std::nearbyint(440 * std::pow(2.0, (options.program - 69) / 12.0)));
        naturalFrequency = rootFrequency;
    } else {
        const Json* selected = nullptr;
        if (options.waveform && !options.waveform->isNull() &&
            !(options.waveform->isString() && options.waveform->text() == "preset")) {
            selected = &*options.waveform;
        } else if (const Json* defaultWaveform = preset.find("defaultWaveform")) {
            if (!defaultWaveform->isNull()) selected = defaultWaveform;
        }
        if (selected) {
            std::vector<double> harmonics;
            if (selected->isArray()) {
                harmonics = jsonNumbers(*selected, "Custom waveform");
                appliedWaveform = "custom";
            } else if (selected->isString()) {
                const std::size_t count = get(preset, "harmonics").isArray()
                    ? get(preset, "harmonics").array().size() : 1;
                const auto generated = waveformHarmonics(selected->text(), count);
                if (!generated) {
                    throw std::invalid_argument("Unknown waveform: " + selected->text()
                        + ". Use a supported waveform name or harmonic array.");
                }
                harmonics = *generated;
                appliedWaveform = selected->text();
            } else {
                throw std::invalid_argument("Waveform must be a supported name or harmonic array.");
            }
            Json::Array values;
            values.reserve(harmonics.size());
            for (double value : harmonics) values.emplace_back(value);
            preset["harmonics"] = std::move(values);
            preset.object().erase("renderMode");
            patchName += " (" + *appliedWaveform + ")";
        }
        const bool fullRange = range.from == 0 && range.to == 127;
        rootFrequency = options.rootFrequency.value_or(
            fullRange ? fieldNumber(preset, "frequency", 441)
                : midiPitchToFrequency(std::nearbyint((range.from + range.to) / 2.0)));
        if (rootFrequency <= 0) throw std::invalid_argument("Root frequency must be positive.");
        if (truthy(get(preset, "loop")) && rootFrequency > renderRate / 5.0) {
            renderRate = static_cast<int>(std::ceil(rootFrequency * 5));
        }
        renderRate = getSampleRateForFundamental(renderRate, rootFrequency);
        const bool usePresetDuration = stringOr(get(preset, "renderMode")) == "drum"
            && options_.usePresetDuration;
        const double renderDuration = usePresetDuration
            ? fieldNumber(preset, "duration", .5) : options_.duration;
        Json overrides = Json::Object{
            {"sampleRate", renderRate},
            {"frequency", rootFrequency},
            {"duration", renderDuration}
        };
        rendered = MelodicRenderer(preset, std::move(overrides)).render();
        naturalFrequency = rendered.naturalFrequency > 0 ? rendered.naturalFrequency : rootFrequency;
    }

    const double presetGain = fieldNumber(preset, "gain", 1);
    checkedNumber(presetGain, "Instrument gain", false, true);
    const bool muted = fieldTrue(preset, "mute");
    const double masterGain = fieldNumber(options.isDrum ? drum_ : melodic_, "gain");
    const double gain = muted ? 0 : masterGain * presetGain;
    PatchSample sample;
    sample.name = slugify(patchName);
    if (sample.name.size() > 7) sample.name.resize(7);
    if (sample.name.empty()) sample.name = "PATCH";
    sample.pcm.reserve(rendered.pcm.size());
    for (double value : rendered.pcm) sample.pcm.push_back(value * gain);
    sample.loop = rendered.loop;
    sample.sustainLoop = !preset.contains("sustainLoop") || !get(preset, "sustainLoop").isBool()
        || get(preset, "sustainLoop").boolean();
    sample.loopStart = rendered.loop ? rendered.loopStart : 0;
    sample.loopEnd = rendered.loop ? rendered.loopEnd : 0;
    sample.sampleRate = renderRate;
    double tuningOffsetCents = 0;
    if (!options.isDrum && !get(preset, "tuningOffsetCents").isNull()) {
        const Json& value = get(preset, "tuningOffsetCents");
        if (!value.isNumber() || !std::isfinite(value.number()) || std::abs(value.number()) > 100) {
            throw std::invalid_argument("Tuning offset must be a finite value between -100 and 100 cents.");
        }
        tuningOffsetCents = value.number();
    }
    const double tuningRatio = std::pow(2.0, tuningOffsetCents / 1200.0);
    sample.rootFrequency = std::nearbyint(naturalFrequency * 1000 / tuningRatio);
    const bool fullRange = !options.isDrum && range.from == 0 && range.to == 127;
    sample.lowFrequency = options.isDrum || fullRange
        ? 8176 : std::floor(midiPitchToFrequency(range.from) * 1000);
    sample.highFrequency = options.isDrum || fullRange
        ? 12543854 : std::ceil(midiPitchToFrequency(range.to) * 1000);
    sample.scaleFrequency = options.isDrum ? options.program
        : (fullRange ? frequencyToMidiPitch(sample.rootFrequency).value_or(60)
                     : static_cast<int>(std::nearbyint((range.from + range.to) / 2.0)));
    sample.sampleRateHzInHeader = std::nearbyint(1e9 / renderRate) > 65535;
    if (rendered.loop || !options.isDrum) {
        const Json& envelope = get(preset, "patchEnvelope");
        if (envelope.isObject()) {
            const Json& rates = get(envelope, "rates");
            const Json& offsets = get(envelope, "offsets");
            if (rates.isArray()) {
                if (rates.array().size() != 6) throw std::invalid_argument("Patch envelopes must contain six rates and offsets.");
                for (std::size_t i = 0; i < 6; ++i) sample.envelopeRates[i] =
                    static_cast<std::uint8_t>(roundedSize(numberOr(rates.array()[i])));
            }
            if (offsets.isArray()) {
                if (offsets.array().size() != 6) throw std::invalid_argument("Patch envelopes must contain six rates and offsets.");
                for (std::size_t i = 0; i < 6; ++i) sample.envelopeOffsets[i] =
                    static_cast<std::uint8_t>(roundedSize(numberOr(offsets.array()[i])));
            }
        }
    } else {
        sample.envelopeRates = {{0, 0, 0, 0, 0, 0}};
    }

    const Json& tremolo = get(preset, "tremolo");
    if (!tremolo.isNull()) {
        if (!tremolo.isObject()) throw std::invalid_argument("Invalid tremolo settings for instrument: " + patchName + ".");
        const double rate = clamp(fieldNumber(tremolo, "rate"), 0, 25);
        const double depth = clamp(fieldNumber(tremolo, "depth"), 0, 1);
        const double sweep = clamp(fieldNumber(tremolo, "sweep"), 0, 255);
        sample.tremolo = {{
            static_cast<std::uint8_t>(std::nearbyint(sweep)),
            static_cast<std::uint8_t>(std::nearbyint(rate * 255 / 25)),
            static_cast<std::uint8_t>(std::nearbyint(depth * 255))
        }};
    }
    const Json& vibrato = get(preset, "vibrato");
    if (rendered.loop && vibrato.isObject() && fieldNumber(vibrato, "rate") > 0) {
        const double rate = clamp(fieldNumber(vibrato, "rate"), 0, 25);
        const double depth = clamp(fieldNumber(vibrato, "depth", .005), 0, .02);
        sample.vibrato = {{
            static_cast<std::uint8_t>(std::nearbyint(clamp(fieldNumber(vibrato, "sweep"), 0, 255))),
            static_cast<std::uint8_t>(std::nearbyint(rate * 255 / 25)),
            static_cast<std::uint8_t>(std::nearbyint(depth * 500))
        }};
    }

    GeneratedPatch patch;
    patch.name = shortName;
    patch.description = description;
    patch.samples.push_back(std::move(sample));
    return {std::move(patch), patchName, options.program, options.isDrum, appliedWaveform, range};
}

}

