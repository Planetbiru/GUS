class SF2Exporter {
    static toInt16(pcm) {
        const samples = new Int16Array(pcm.length);
        for (let index = 0; index < pcm.length; index++) {
            samples[index] = Math.round(Math.max(-1, Math.min(1, pcm[index])) * 32767);
        }
        return samples;
    }

    static async encodeAsync({name, samples, instruments, presets}, onProgress = () => {}) {
        if (samples.length === 0 || instruments.length === 0 || presets.length === 0) {
            throw new Error('Cannot create an empty SoundFont.');
        }

        const yieldToBrowser = () => new Promise(resolve => setTimeout(resolve, 0));
        const sampleHeaders = [];
        let totalSamplePoints = 0;
        for (const sample of samples) {
            const start = totalSamplePoints;
            const end = start + sample.pcm.length;
            const validLoop = sample.loop && sample.loopEnd > sample.loopStart;
            sampleHeaders.push({
                ...sample,
                start,
                end,
                startLoop: validLoop ? start + sample.loopStart : start,
                endLoop: validLoop ? start + sample.loopEnd : start,
            });
            totalSamplePoints = end;
        }

        const sampleData = new Int16Array(totalSamplePoints + 46);
        for (let index = 0; index < sampleHeaders.length; index++) {
            const sample = sampleHeaders[index];
            sampleData.set(sample.pcm, sample.start);
            if (index % 8 === 7 || index === sampleHeaders.length - 1) {
                onProgress((index + 1) / sampleHeaders.length * 50);
                await yieldToBrowser();
            }
        }

        const copyChunkAsync = async (id, data, startPercent, endPercent) => {
            const paddedLength = data.length + (data.length & 1);
            const result = new Uint8Array(8 + paddedLength);
            result.set(this.text(id), 0);
            new DataView(result.buffer).setUint32(4, data.length, true);
            const chunkSize = 1024 * 1024;
            if (data.length === 0) {
                onProgress(endPercent);
                return result;
            }
            for (let offset = 0; offset < data.length; offset += chunkSize) {
                const end = Math.min(data.length, offset + chunkSize);
                result.set(data.subarray(offset, end), 8 + offset);
                onProgress(startPercent + (end / data.length) * (endPercent - startPercent));
                await yieldToBrowser();
            }
            return result;
        };
        const joinAsync = async (parts, startPercent, endPercent) => {
            const length = parts.reduce((total, part) => total + part.length, 0);
            const result = new Uint8Array(length);
            let offset = 0;
            const chunkSize = 1024 * 1024;
            for (const part of parts) {
                for (let partOffset = 0; partOffset < part.length; partOffset += chunkSize) {
                    const end = Math.min(part.length, partOffset + chunkSize);
                    result.set(part.subarray(partOffset, end), offset + partOffset);
                    onProgress(startPercent + ((offset + end) / length) * (endPercent - startPercent));
                    await yieldToBrowser();
                }
                offset += part.length;
            }
            return result;
        };
        const listAsync = async (type, chunks, startPercent, endPercent) => {
            const content = await joinAsync([this.text(type), ...chunks], startPercent, endPercent);
            return copyChunkAsync('LIST', content, endPercent, endPercent);
        };

        const sampleChunk = await copyChunkAsync(
            'smpl',
            new Uint8Array(sampleData.buffer),
            50,
            60
        );
        const presetHeaders = [];
        const presetBags = [];
        const presetGenerators = [];
        for (const preset of presets) {
            presetHeaders.push(this.presetHeader(preset, presetBags.length));
            for (const zone of preset.zones) {
                presetBags.push(this.bag(presetGenerators.length));
                const pan = this.panGeneratorAmount(zone.pan);
                if (pan !== null) {
                    presetGenerators.push(this.generator(17, pan));
                }
                if (zone.keyRange) {
                    presetGenerators.push(this.generator(43, zone.keyRange[0] | (zone.keyRange[1] << 8)));
                }
                presetGenerators.push(this.generator(41, zone.instrumentIndex));
            }
        }
        presetBags.push(this.bag(presetGenerators.length));
        presetHeaders.push(this.presetHeader({name: 'EOP', program: 0, bank: 0}, presetBags.length - 1));

        const instrumentHeaders = [];
        const instrumentBags = [];
        const instrumentGenerators = [];
        for (const instrument of instruments) {
            instrumentHeaders.push(this.instrumentHeader(instrument.name, instrumentBags.length));
            instrumentBags.push(this.bag(instrumentGenerators.length));
            instrumentGenerators.push(this.generator(54, instrument.loop ? 1 : 0));
            instrumentGenerators.push(this.generator(58, instrument.rootKey));
            instrumentGenerators.push(this.generator(53, instrument.sampleIndex));
        }
        instrumentBags.push(this.bag(instrumentGenerators.length));
        instrumentHeaders.push(this.instrumentHeader('EOI', instrumentBags.length - 1));

        const sampleHeaderRecords = sampleHeaders.map(sample => this.sampleHeader(sample));
        sampleHeaderRecords.push(this.sampleHeader({name: 'EOS'}));
        const info = this.list('INFO', [
            this.chunk('ifil', this.version(2, 1)),
            this.chunk('isng', this.terminated('EMU8000')),
            this.chunk('INAM', this.terminated(name || 'GUS Patch Generator SoundFont')),
            this.chunk('ISFT', this.terminated('GUS Patch Generator')),
        ]);
        const sdta = await listAsync('sdta', [sampleChunk], 60, 70);
        const pdta = this.list('pdta', [
            this.chunk('phdr', this.join(presetHeaders)),
            this.chunk('pbag', this.join(presetBags)),
            this.chunk('pmod', new Uint8Array(10)),
            this.chunk('pgen', this.join(presetGenerators)),
            this.chunk('inst', this.join(instrumentHeaders)),
            this.chunk('ibag', this.join(instrumentBags)),
            this.chunk('imod', new Uint8Array(10)),
            this.chunk('igen', this.join(instrumentGenerators)),
            this.chunk('shdr', this.join(sampleHeaderRecords)),
        ]);
        const body = await joinAsync(
            [this.text('sfbk'), info, sdta, pdta],
            70,
            85
        );
        const result = await copyChunkAsync('RIFF', body, 85, 100);
        return result.buffer;
    }

    static async encodeSF3Async(soundFont, {
        quality = 0.5,
        onProgress = () => {}
    } = {}) {
        if (!Number.isFinite(quality) || quality < 0 || quality > 1) {
            throw new RangeError('Ogg Vorbis quality must be between 0 and 1.');
        }
        if (typeof onProgress !== 'function') {
            throw new TypeError('onProgress must be a function.');
        }
        if (typeof OggVorbisEncoder !== 'function') {
            throw new Error('The Ogg Vorbis encoder is unavailable.');
        }

        const bytes = soundFont instanceof ArrayBuffer
            ? new Uint8Array(soundFont)
            : ArrayBuffer.isView(soundFont)
                ? new Uint8Array(soundFont.buffer, soundFont.byteOffset, soundFont.byteLength)
                : null;
        if (!bytes || bytes.length < 12) {
            throw new TypeError('A valid SF2 SoundFont is required for SF3 encoding.');
        }
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const readFourCC = (offset) => String.fromCharCode(
            bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]
        );
        if (readFourCC(0) !== 'RIFF' || readFourCC(8) !== 'sfbk'
            || view.getUint32(4, true) !== bytes.length - 8) {
            throw new TypeError('The SF2 input has an invalid RIFF SoundFont header.');
        }

        const parseChunks = (start, end) => {
            const chunks = [];
            for (let offset = start; offset < end;) {
                if (offset + 8 > end) {
                    throw new Error('The SF2 input contains a truncated RIFF chunk.');
                }
                const size = view.getUint32(offset + 4, true);
                const dataOffset = offset + 8;
                const chunkEnd = dataOffset + size + (size & 1);
                if (chunkEnd > end) {
                    throw new Error('The SF2 input contains an invalid RIFF chunk size.');
                }
                chunks.push({
                    id: readFourCC(offset),
                    dataOffset,
                    dataEnd: dataOffset + size,
                    raw: bytes.subarray(offset, chunkEnd)
                });
                offset = chunkEnd;
            }
            if (start !== end && chunks.length === 0) {
                throw new Error('The SF2 input contains an empty RIFF chunk list.');
            }
            return chunks;
        };
        const parseList = (chunk) => {
            if (chunk.id !== 'LIST' || chunk.dataEnd - chunk.dataOffset < 4) {
                throw new Error('The SF2 input contains an invalid LIST chunk.');
            }
            return {
                type: readFourCC(chunk.dataOffset),
                chunks: parseChunks(chunk.dataOffset + 4, chunk.dataEnd)
            };
        };
        const sourceChunks = parseChunks(12, bytes.length);
        const lists = sourceChunks.map((chunk) => ({
            chunk,
            list: chunk.id === 'LIST' ? parseList(chunk) : null
        }));
        const info = lists.find(({list}) => list?.type === 'INFO')?.list;
        const sdta = lists.find(({list}) => list?.type === 'sdta')?.list;
        const pdta = lists.find(({list}) => list?.type === 'pdta')?.list;
        const sampleDataChunk = sdta?.chunks.find((chunk) => chunk.id === 'smpl');
        const sampleHeaderChunk = pdta?.chunks.find((chunk) => chunk.id === 'shdr');
        const fileVersionChunk = info?.chunks.find((chunk) => chunk.id === 'ifil');
        if (!info || !sdta || !pdta || !sampleDataChunk || !sampleHeaderChunk || !fileVersionChunk) {
            throw new Error('The SF2 input is missing required SoundFont chunks.');
        }

        const sampleHeaders = new Uint8Array(
            bytes.subarray(sampleHeaderChunk.dataOffset, sampleHeaderChunk.dataEnd)
        );
        if (sampleHeaders.length < 46 || sampleHeaders.length % 46 !== 0) {
            throw new Error('The SF2 input contains invalid sample headers.');
        }
        const sampleCount = sampleHeaders.length / 46 - 1;
        if (sampleCount < 1) {
            throw new Error('The SF2 input contains no samples to encode.');
        }
        const sampleHeaderView = new DataView(sampleHeaders.buffer);
        const sourceSampleData = bytes.subarray(sampleDataChunk.dataOffset, sampleDataChunk.dataEnd);
        const sourceSampleView = new DataView(
            sourceSampleData.buffer,
            sourceSampleData.byteOffset,
            sourceSampleData.byteLength
        );
        const encodedSamples = [];
        let encodedLength = 0;

        for (let index = 0; index < sampleCount; index += 1) {
            const headerOffset = index * 46;
            const name = new TextDecoder().decode(
                sampleHeaders.subarray(headerOffset, headerOffset + 20)
            ).replace(/\0.*$/, '').trim() || `Sample ${index + 1}`;
            const start = sampleHeaderView.getUint32(headerOffset + 20, true);
            const end = sampleHeaderView.getUint32(headerOffset + 24, true);
            const sampleRate = sampleHeaderView.getUint32(headerOffset + 36, true);
            const sampleType = sampleHeaderView.getUint16(headerOffset + 44, true);
            const startLoop = sampleHeaderView.getUint32(headerOffset + 28, true);
            const endLoop = sampleHeaderView.getUint32(headerOffset + 32, true);
            const byteStart = start * 2;
            const byteEnd = end * 2;
            if (end <= start || byteEnd > sourceSampleData.length
                || !Number.isInteger(sampleRate) || sampleRate < 4000 || sampleRate > 192000
                || (sampleType & 0x0F) !== 1) {
                throw new Error(`SF3 sample "${name}" is invalid or is not mono.`);
            }

            const frameCount = end - start;
            const pcm = new Float32Array(frameCount);
            for (let frame = 0; frame < frameCount; frame += 1) {
                pcm[frame] = sourceSampleView.getInt16(byteStart + frame * 2, true) / 32768;
            }

            const encoder = new OggVorbisEncoder(sampleRate, 1, quality);
            let oggBlob;
            try {
                encoder.encode([pcm]);
                oggBlob = encoder.finish();
            } catch (error) {
                if (encoder.encoder && typeof encoder.cleanup === 'function') {
                    encoder.cleanup();
                }
                throw error;
            }
            if (!oggBlob || typeof oggBlob.arrayBuffer !== 'function') {
                throw new Error(`Ogg Vorbis encoding failed for sample "${name}".`);
            }
            const oggBytes = new Uint8Array(await oggBlob.arrayBuffer());
            if (oggBytes.length < 4 || String.fromCharCode(...oggBytes.subarray(0, 4)) !== 'OggS') {
                throw new Error(`Ogg Vorbis encoding returned invalid data for sample "${name}".`);
            }

            const loopStart = endLoop > startLoop ? startLoop - start : 0;
            const loopEnd = endLoop > startLoop ? endLoop - start : 0;
            if (loopEnd > frameCount || loopStart > loopEnd) {
                throw new Error(`SF3 sample "${name}" has invalid loop points.`);
            }
            if (encodedLength + oggBytes.length > 0xFFFFFFFF) {
                throw new RangeError('The compressed SF3 sample data exceeds the format limit.');
            }
            sampleHeaderView.setUint32(headerOffset + 20, encodedLength, true);
            sampleHeaderView.setUint32(headerOffset + 24, encodedLength + oggBytes.length - 1, true);
            sampleHeaderView.setUint32(headerOffset + 28, loopStart, true);
            sampleHeaderView.setUint32(headerOffset + 32, loopEnd, true);
            sampleHeaderView.setUint16(headerOffset + 44, sampleType | 0x10, true);
            encodedSamples.push(oggBytes);
            encodedLength += oggBytes.length;

            onProgress({
                completed: index + 1,
                total: sampleCount,
                percent: Math.round((index + 1) / sampleCount * 100),
                name
            });
            await new Promise((resolve) => setTimeout(resolve, 0));
        }

        const join = (parts) => {
            const length = parts.reduce((total, part) => total + part.length, 0);
            const result = new Uint8Array(length);
            let offset = 0;
            for (const part of parts) {
                result.set(part, offset);
                offset += part.length;
            }
            return result;
        };
        const chunk = (id, data) => {
            const result = new Uint8Array(8 + data.length + (data.length & 1));
            result.set(new TextEncoder().encode(id), 0);
            new DataView(result.buffer).setUint32(4, data.length, true);
            result.set(data, 8);
            return result;
        };
        const list = (type, chunks) => chunk(
            'LIST',
            join([new TextEncoder().encode(type), ...chunks])
        );
        const sampleChunk = chunk('smpl', join(encodedSamples));
        const sampleHeaderReplacement = chunk('shdr', sampleHeaders);
        const version = new Uint8Array(4);
        new DataView(version.buffer).setUint16(0, 3, true);
        const versionReplacement = chunk('ifil', version);

        const replaceListChunk = (sourceList, replacements) => list(
            sourceList.type,
            sourceList.chunks.map((sourceChunk) =>
                replacements.get(sourceChunk.id) || sourceChunk.raw
            )
        );
        const topLevelChunks = lists.map(({chunk: sourceChunk, list: sourceList}) => {
            if (!sourceList) return sourceChunk.raw;
            if (sourceList.type === 'INFO') {
                return replaceListChunk(sourceList, new Map([['ifil', versionReplacement]]));
            }
            if (sourceList.type === 'sdta') {
                return replaceListChunk(sourceList, new Map([['smpl', sampleChunk]]));
            }
            if (sourceList.type === 'pdta') {
                return replaceListChunk(sourceList, new Map([['shdr', sampleHeaderReplacement]]));
            }
            return sourceChunk.raw;
        });
        const content = join([new TextEncoder().encode('sfbk'), ...topLevelChunks]);
        if (content.length > 0xFFFFFFFF) {
            throw new RangeError('The SF3 SoundFont exceeds the RIFF format size limit.');
        }
        const result = chunk('RIFF', content);
        return result.buffer;
    }

    static encode({name, samples, instruments, presets}) {
        if (samples.length === 0 || instruments.length === 0 || presets.length === 0) {
            throw new Error('Cannot create an empty SoundFont.');
        }

        const chunks = [];
        const sampleHeaders = [];
        let totalSamplePoints = 0;
        for (const sample of samples) {
            const start = totalSamplePoints;
            const end = start + sample.pcm.length;
            const validLoop = sample.loop && sample.loopEnd > sample.loopStart;
            sampleHeaders.push({
                ...sample,
                start,
                end,
                startLoop: validLoop ? start + sample.loopStart : start,
                endLoop: validLoop ? start + sample.loopEnd : start,
            });
            totalSamplePoints = end;
        }

        const sampleData = new Int16Array(totalSamplePoints + 46);
        for (const sample of sampleHeaders) sampleData.set(sample.pcm, sample.start);
        chunks.push(this.chunk('smpl', new Uint8Array(sampleData.buffer)));

        const presetHeaders = [];
        const presetBags = [];
        const presetGenerators = [];
        for (const preset of presets) {
            presetHeaders.push(this.presetHeader(preset, presetBags.length));
            for (const zone of preset.zones) {
                presetBags.push(this.bag(presetGenerators.length));
                const pan = this.panGeneratorAmount(zone.pan);
                if (pan !== null) {
                    presetGenerators.push(this.generator(17, pan));
                }
                if (zone.keyRange) {
                    presetGenerators.push(this.generator(43, zone.keyRange[0] | (zone.keyRange[1] << 8)));
                }
                presetGenerators.push(this.generator(41, zone.instrumentIndex));
            }
        }
        presetBags.push(this.bag(presetGenerators.length));
        presetHeaders.push(this.presetHeader({name: 'EOP', program: 0, bank: 0}, presetBags.length - 1));

        const instrumentHeaders = [];
        const instrumentBags = [];
        const instrumentGenerators = [];
        for (const instrument of instruments) {
            instrumentHeaders.push(this.instrumentHeader(instrument.name, instrumentBags.length));
            instrumentBags.push(this.bag(instrumentGenerators.length));
            instrumentGenerators.push(this.generator(54, instrument.loop ? 1 : 0));
            instrumentGenerators.push(this.generator(58, instrument.rootKey));
            instrumentGenerators.push(this.generator(53, instrument.sampleIndex));
        }
        instrumentBags.push(this.bag(instrumentGenerators.length));
        instrumentHeaders.push(this.instrumentHeader('EOI', instrumentBags.length - 1));

        const sampleHeaderRecords = sampleHeaders.map(sample => this.sampleHeader(sample));
        sampleHeaderRecords.push(this.sampleHeader({name: 'EOS'}));

        const info = this.list('INFO', [
            this.chunk('ifil', this.version(2, 1)),
            this.chunk('isng', this.terminated('EMU8000')),
            this.chunk('INAM', this.terminated(name || 'GUS Patch Generator SoundFont')),
            this.chunk('ISFT', this.terminated('GUS Patch Generator')),
        ]);
        const sdta = this.list('sdta', chunks);
        const pdta = this.list('pdta', [
            this.chunk('phdr', this.join(presetHeaders)),
            this.chunk('pbag', this.join(presetBags)),
            this.chunk('pmod', new Uint8Array(10)),
            this.chunk('pgen', this.join(presetGenerators)),
            this.chunk('inst', this.join(instrumentHeaders)),
            this.chunk('ibag', this.join(instrumentBags)),
            this.chunk('imod', new Uint8Array(10)),
            this.chunk('igen', this.join(instrumentGenerators)),
            this.chunk('shdr', this.join(sampleHeaderRecords)),
        ]);
        const body = this.join([this.text('sfbk'), info, sdta, pdta]);
        return this.chunk('RIFF', body);
    }

    static presetHeader({name, program, bank}, bagIndex) {
        const record = new Uint8Array(38);
        record.set(this.fixed(name, 20));
        const view = new DataView(record.buffer);
        view.setUint16(20, program || 0, true);
        view.setUint16(22, bank || 0, true);
        view.setUint16(24, bagIndex, true);
        return record;
    }

    static instrumentHeader(name, bagIndex) {
        const record = new Uint8Array(22);
        record.set(this.fixed(name, 20));
        new DataView(record.buffer).setUint16(20, bagIndex, true);
        return record;
    }

    static sampleHeader(sample) {
        const record = new Uint8Array(46);
        record.set(this.fixed(sample.name || 'EOS', 20));
        if (sample.name === 'EOS') return record;
        const view = new DataView(record.buffer);
        view.setUint32(20, sample.start || 0, true);
        view.setUint32(24, sample.end || 0, true);
        view.setUint32(28, sample.startLoop || 0, true);
        view.setUint32(32, sample.endLoop || 0, true);
        view.setUint32(36, sample.sampleRate || 22050, true);
        view.setUint8(40, sample.rootKey || 0);
        view.setInt8(41, 0);
        view.setUint16(42, 0, true);
        view.setUint16(44, 1, true);
        return record;
    }

    static bag(generatorIndex) {
        const record = new Uint8Array(4);
        new DataView(record.buffer).setUint16(0, generatorIndex, true);
        return record;
    }

    static generator(operator, amount) {
        const record = new Uint8Array(4);
        const view = new DataView(record.buffer);
        view.setUint16(0, operator, true);
        view.setUint16(2, amount, true);
        return record;
    }

    static panGeneratorAmount(pan) {
        if (pan === undefined || pan === null) return null;
        if (!Number.isInteger(pan) || pan < 0 || pan > 127) {
            throw new RangeError('SoundFont pan must be an integer from 0 to 127.');
        }
        return Math.round(pan < 64
            ? (pan - 64) * 500 / 64
            : (pan - 64) * 500 / 63);
    }

    static version(major, minor) {
        const version = new Uint8Array(4);
        const view = new DataView(version.buffer);
        view.setUint16(0, major, true);
        view.setUint16(2, minor, true);
        return version;
    }

    static text(value) {
        return new TextEncoder().encode(value);
    }

    static terminated(value) {
        return this.join([this.text(value), new Uint8Array(1)]);
    }

    static fixed(value, length) {
        const result = new Uint8Array(length);
        result.set(this.text(value || '').subarray(0, length));
        return result;
    }

    static list(type, chunks) {
        return this.chunk('LIST', this.join([this.text(type), ...chunks]));
    }

    static chunk(id, data) {
        const paddedLength = data.length + (data.length & 1);
        const result = new Uint8Array(8 + paddedLength);
        result.set(this.text(id), 0);
        new DataView(result.buffer).setUint32(4, data.length, true);
        result.set(data, 8);
        return result;
    }

    static join(parts) {
        const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
        let offset = 0;
        for (const part of parts) {
            result.set(part, offset);
            offset += part.length;
        }
        return result;
    }
}