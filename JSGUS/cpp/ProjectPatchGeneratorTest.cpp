#include "ProjectPatchGenerator.hpp"

#include <cassert>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    try {
        const auto drumAttackPreset = jsgus::Json::parse(
            R"({"duration":0.02,"tones":[{"startFrequency":300,"endFrequency":300,"pitchDecay":0.02,"amplitude":1,"decay":1}],"envelope":{"attack":0.005}})");
        const auto noDrumAttackPreset = jsgus::Json::parse(
            R"({"duration":0.02,"tones":[{"startFrequency":300,"endFrequency":300,"pitchDecay":0.02,"amplitude":1,"decay":1}]})");
        const auto drumWithAttack = jsgus::DrumRenderer(drumAttackPreset, 48000).render();
        const auto drumWithoutAttack = jsgus::DrumRenderer(noDrumAttackPreset, 48000).render();
        const std::size_t attackSample = 200;
        const std::size_t referenceSample = 360;
        const double attackTime = static_cast<double>(attackSample) / 48000;
        const double attackGain =
            (drumWithAttack.pcm[attackSample] / drumWithoutAttack.pcm[attackSample]) /
            (drumWithAttack.pcm[referenceSample] / drumWithoutAttack.pcm[referenceSample]);
        const double expectedAttackGain = 1 - std::exp(-attackTime / (.005 / 3));
        assert(std::abs(attackGain - expectedAttackGain) < .002);

        const auto drumWithDelayPreset = jsgus::Json::parse(
            R"({"duration":0.02,"onsetDelay":0.005,"tones":[{"startFrequency":300,"endFrequency":300,"pitchDecay":0.02,"amplitude":1,"decay":1}]})");
        const auto drumWithDelay = jsgus::DrumRenderer(drumWithDelayPreset, 48000).render();
        assert(drumWithDelay.length == drumWithoutAttack.length + 240);
        for (std::size_t i = 0; i < 240; ++i) assert(drumWithDelay.pcm[i] == 0);
        for (std::size_t i = 0; i < drumWithoutAttack.length; ++i) {
            assert(drumWithDelay.pcm[i + 240] == drumWithoutAttack.pcm[i]);
        }
        bool invalidDrumDelayRejected = false;
        try {
            jsgus::DrumRenderer(jsgus::Json::parse(
                R"({"duration":0.02,"onsetDelay":-0.001})"), 48000).render();
        } catch (const std::invalid_argument&) {
            invalidDrumDelayRejected = true;
        }
        assert(invalidDrumDelayRejected);

        std::vector<double> guitarInput(4096);
        for (std::size_t i = 0; i < guitarInput.size(); ++i) {
            guitarInput[i] = .3 * std::sin(2 * 3.141592653589793 * 3500 * i / 48000);
        }
        auto guitarWithoutPresence = guitarInput;
        auto guitarZeroPresence = guitarInput;
        jsgus::GUSPatchGenerator::guitarAmplifier(
            guitarWithoutPresence, jsgus::Json::parse(R"({})"), 48000);
        jsgus::GUSPatchGenerator::guitarAmplifier(
            guitarZeroPresence, jsgus::Json::parse(R"({"presence":0})"), 48000);
        assert(guitarWithoutPresence == guitarZeroPresence);
        auto guitarWithPresence = guitarInput;
        jsgus::GUSPatchGenerator::guitarAmplifier(
            guitarWithPresence, jsgus::Json::parse(R"({"presence":3})"), 48000);
        assert(guitarWithPresence != guitarWithoutPresence);
        bool invalidGuitarPresenceRejected = false;
        try {
            jsgus::GUSPatchGenerator::guitarAmplifier(
                guitarInput, jsgus::Json::parse(R"({"presence":12.1})"), 48000);
        } catch (const std::invalid_argument&) {
            invalidGuitarPresenceRejected = true;
        }
        assert(invalidGuitarPresenceRejected);

        std::vector<double> guitarMidInput(4096);
        for (std::size_t i = 0; i < guitarMidInput.size(); ++i) {
            guitarMidInput[i] = .3 * std::sin(2 * 3.141592653589793 * 850 * i / 48000);
        }
        auto guitarFlatMid = guitarMidInput;
        auto guitarBoostedMid = guitarMidInput;
        jsgus::GUSPatchGenerator::guitarAmplifier(
            guitarFlatMid, jsgus::Json::parse(R"({"drive":1,"mix":1,"middle":0})"), 48000);
        jsgus::GUSPatchGenerator::guitarAmplifier(
            guitarBoostedMid,
            jsgus::Json::parse(R"({"drive":1,"mix":1,"middle":6,"midFrequency":850})"), 48000);
        assert(guitarFlatMid != guitarBoostedMid);
        bool invalidGuitarToneGainRejected = false;
        try {
            jsgus::GUSPatchGenerator::guitarAmplifier(
                guitarMidInput, jsgus::Json::parse(R"({"middle":12.1})"), 48000);
        } catch (const std::invalid_argument&) {
            invalidGuitarToneGainRejected = true;
        }
        assert(invalidGuitarToneGainRejected);
        bool invalidGuitarMidFrequencyRejected = false;
        try {
            jsgus::GUSPatchGenerator::guitarAmplifier(
                guitarMidInput, jsgus::Json::parse(R"({"midFrequency":2500.1})"), 48000);
        } catch (const std::invalid_argument&) {
            invalidGuitarMidFrequencyRejected = true;
        }
        assert(invalidGuitarMidFrequencyRejected);

        const auto baseGuitarPreset = jsgus::Json::parse(
            R"({"length":44100,"harmonics":[1],"envelope":{"attack":0.001,"decay":0.2,"sustain":0,"release":0}})");
        auto lowDecayGuitarPreset = baseGuitarPreset;
        lowDecayGuitarPreset.object()["lowRegisterDecay"] = 1.0;
        const auto highNote = jsgus::Json::parse(R"({"sampleRate":22050,"frequency":440})");
        const auto lowNote = jsgus::Json::parse(R"({"sampleRate":22050,"frequency":110})");
        assert(jsgus::MelodicRenderer(lowDecayGuitarPreset, highNote).render().pcm ==
               jsgus::MelodicRenderer(baseGuitarPreset, highNote).render().pcm);
        assert(jsgus::MelodicRenderer(lowDecayGuitarPreset, lowNote).render().pcm !=
               jsgus::MelodicRenderer(baseGuitarPreset, lowNote).render().pcm);

        jsgus::GeneratorOptions config;
        config.presetRoot = std::filesystem::path(__FILE__).parent_path().parent_path() / "presets";
        jsgus::ProjectPatchGenerator generator(config);

        jsgus::GenerateOptions strings;
        strings.program = 48;
        const auto tunedStrings = generator.generate(strings);
        const auto& stringsSample = tunedStrings.patch.samples.front();
        assert(stringsSample.rootFrequency > 439500 && stringsSample.rootFrequency < 440000);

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

        auto layerPreset = jsgus::Json::parse(
            R"({"frequency":110,"loop":true,"loopStartSeconds":0.03,"loopEndSeconds":0.035,"tailCycles":4,"harmonics":[1,0.5],"lowRegisterLayer":0.18,"lowRegisterHarmonics":[0.19,0.2,0.77,1,0.04,0.5,0.35,0.25,0.2,0.15,0.06,0,0.08,0.06,0.05,0.04,0.03,0.025]})");
        auto noLayerPreset = layerPreset;
        noLayerPreset.object().erase("lowRegisterLayer");
        const auto lowOverrides = jsgus::Json::parse(R"({"sampleRate":22050,"frequency":110})");
        const auto layeredLow = jsgus::MelodicRenderer(layerPreset, lowOverrides).render();
        const auto plainLow = jsgus::MelodicRenderer(noLayerPreset, lowOverrides).render();
        auto basePreset = noLayerPreset;
        basePreset.object().erase("lowRegisterHarmonics");
        const auto baseLow = jsgus::MelodicRenderer(basePreset, lowOverrides).render();
        const auto cycleSamples = static_cast<std::size_t>(
            std::round(layeredLow.sampleRate / layeredLow.naturalFrequency));
        assert((layeredLow.loopEnd - layeredLow.loopStart) / cycleSamples % 2 == 0);
        assert(layeredLow.length == jsgus::MelodicRenderer::estimateLength(layerPreset, lowOverrides));
        assert(layeredLow.pcm != plainLow.pcm);
        assert(plainLow.pcm != baseLow.pcm);

        const auto highOverrides = jsgus::Json::parse(R"({"sampleRate":22050,"frequency":220})");
        const auto layeredHigh = jsgus::MelodicRenderer(layerPreset, highOverrides).render();
        const auto plainHigh = jsgus::MelodicRenderer(noLayerPreset, highOverrides).render();
        assert(layeredHigh.pcm != plainHigh.pcm);

        const auto aboveTransitionOverrides = jsgus::Json::parse(R"({"sampleRate":22050,"frequency":440})");
        const auto layeredAboveTransition = jsgus::MelodicRenderer(layerPreset, aboveTransitionOverrides).render();
        const auto plainAboveTransition = jsgus::MelodicRenderer(noLayerPreset, aboveTransitionOverrides).render();
        assert(layeredAboveTransition.pcm == plainAboveTransition.pcm);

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
