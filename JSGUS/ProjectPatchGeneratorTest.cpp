#include "ProjectPatchGenerator.hpp"

#include <cassert>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    try {
        jsgus::GeneratorOptions config;
        config.presetRoot = std::filesystem::path(__FILE__).parent_path() / "presets";
        jsgus::ProjectPatchGenerator generator(config);

        jsgus::GenerateOptions breath;
        breath.program = 121;
        const auto result = generator.generate(breath);
        assert(result.patch.samples.size() == 1);
        const auto& sample = result.patch.samples.front();
        assert(sample.loop);
        assert(std::abs(static_cast<double>(sample.pcm.size()) / sample.sampleRate - 1.072) < .001);
        assert(std::abs(static_cast<double>(sample.loopStart) / sample.sampleRate - .646) < .001);
        assert(std::abs(static_cast<double>(sample.loopEnd) / sample.sampleRate - 1.072) < .001);

        const auto patch = jsgus::GusPatchEncoder::encode(result);
        assert(patch.size() == 335 + sample.pcm.size() * 2);
        assert(std::string(patch.begin(), patch.begin() + 11) == "GF1PATCH110");
        const std::uint32_t loopStartBytes =
            static_cast<std::uint32_t>(patch[251]) |
            (static_cast<std::uint32_t>(patch[252]) << 8) |
            (static_cast<std::uint32_t>(patch[253]) << 16) |
            (static_cast<std::uint32_t>(patch[254]) << 24);
        assert(loopStartBytes == sample.loopStart * 2);

        const auto ranges = jsgus::ProjectPatchGenerator::getPitchRanges(false, 121);
        assert(ranges.size() == 6);
        assert(ranges.front().from == 0 && ranges.back().to == 127);

        auto vibratoResult = result;
        vibratoResult.patch.samples.front().vibrato = {{1, 2, 3}};
        const auto vibratoPatch = jsgus::GusPatchEncoder::encode(vibratoResult);
        assert(vibratoPatch[291] == 0 && vibratoPatch[292] == 0 && vibratoPatch[293] == 0);

        jsgus::GenerateOptions drum;
        drum.isDrum = true;
        drum.program = 42;
        const auto drumResult = generator.generate(drum);
        assert(drumResult.isDrum);
        assert(drumResult.patch.samples.size() == 1);
        const auto drumPatch = jsgus::GusPatchEncoder::encode(drumResult);
        assert(drumPatch.size() == 335 + drumResult.patch.samples.front().pcm.size() * 2);

        jsgus::GenerateOptions lowZone;
        lowZone.program = 0;
        lowZone.pitchFrom = 0;
        lowZone.pitchTo = 47;
        jsgus::GenerateOptions highZone = lowZone;
        highZone.pitchFrom = 48;
        highZone.pitchTo = 127;
        auto multiZonePatch = generator.generate(lowZone).patch;
        multiZonePatch.samples.push_back(generator.generate(highZone).patch.samples.front());
        const auto encodedMultiZone = jsgus::GusPatchEncoder::encode(multiZonePatch);
        assert(encodedMultiZone[85] == 2 && encodedMultiZone[86] == 0);

        for (const char* presetSetId : {"gm", "keroncong", "gambus", "pop-minang",
                                        "jaipong", "koplo", "dangdut", "campursari"}) {
            jsgus::GeneratorOptions genreConfig = config;
            genreConfig.presetSetId = presetSetId;
            jsgus::ProjectPatchGenerator genreGenerator(genreConfig);
            assert(genreGenerator.getPrograms().size() == 128);

            const auto genreMelodic = genreGenerator.generate(breath);
            assert(!jsgus::GusPatchEncoder::encode(genreMelodic).empty());
            const auto genreDrum = genreGenerator.generate(drum);
            assert(!jsgus::GusPatchEncoder::encode(genreDrum).empty());
        }
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
    return 0;
}
