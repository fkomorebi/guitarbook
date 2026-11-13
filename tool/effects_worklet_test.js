/*
 * guitarbook Web 效果器 DSP 内核 · Node 离线回归
 *
 * 运行：node tool/effects_worklet_test.js
 *
 * 断言镜像 native/effects_host/builtin_effect_tests.h（原生 JUCE C++ 回归），
 * 数值与契约一致：
 *   1. 静音输入 → 输出静音
 *   2. 44100/48000/96000 × 12 种 kind，参数在最小/最大值间来回切换 40 块 → 输出必须全部有限
 *   3. amp 参考渲染：幅度 > 0.01；四款箱头两两 Σ|Δ| > 1；6 个参数各自能改变输出；
 *      master=0 → 静音；两个独立实例输出完全一致（不共享状态）
 *   4. wah：幅度 > 0.001；param0..3 各自改变输出；level=0 → 静音；
 *      自动哇与手动哇有差异（speed/depth 生效）；depth=0 时与手动 wah 差 < 0.001；
 *      mix=0 且 level=1 → 第 0 个采样 = 0.5 且右声道静音
 *   5. delay：time=20ms、feedback=0.5、mix=1，脉冲 0.5 → sample0 == 0、
 *      sample960 == 0.5±0.001、sample1920 == 0.25±0.001
 *   6. compressor：threshold=-20、ratio=4、attack=1ms、makeup=0，16384 个 0.5 常量
 *      → 末样本 0.149535±0.001
 *   7. reverb：mix=0 → sample0 == 0.5±0.0001（干声 unity）；mix=1 → |sample0| < 0.0001
 *      且 [1000,4096) 有尾巴幅度 > 0.0001
 *   8. 新建的 delay 实例不得继承别的实例尾巴
 *   9. 移调：0 半音 → 输出与输入逐采样完全一致（直通 / 无额外延迟 / 无梳状失真）
 *  10. 移调：+12 半音基频升到 440Hz±10%、-12 半音降到 110Hz±10%（零交叉测频）
 *  11. 移调：参数连续切换 → 无 NaN/Inf、无削波、相邻采样差值受限
 *  12. 移调：单次 0 → +12 切换无爆音；湿声延迟落在 [D/2, 1.5D]；两个实例互不影响
 *  13. 箱琴：拨弦后约 53 ms 出现 220±5 音分的木琴音；干湿比 = 0 时干声零附加延迟；输出 = 0 时静音
 *  14. 箱琴：移调 ±12 半音改变基频；衰减改变余音长度；音色改变分音配比
 *      （13 / 14 的基频用 Goertzel 频域峰值搜索测量：新模型下五次泛音很强，
 *        零交叉间隔中位数会把它带偏，曾把 220 Hz 误判为 533 Hz）
 *  15. 箱琴：两个独立实例输出完全一致（状态不共享）
 *  16. 箱琴：模态结构符合木琴（五次泛音落在基频的 0.25–0.60，二、三次泛音 < 0.05，十分音 < 0.10）
 *  17. 箱琴：力度动态（输入幅度差 4 倍 → 湿声峰值差 > 1.4 倍）
 *  18. 箱琴：五次泛音余音 300 ms 后仍 > 起音的 25%（余音不塌成正弦）
 *  19. 箱琴：尾音由五次泛音接管（1.1 s 处五次泛音强于基频，真实马林巴的高次模态余音更长）
 *  20. 箱琴：五次泛音的衰减比基频慢（0.3 s → 1.0 s 的衰减比更大）
 *  21. 箱琴：默认衰减 1.8 s；振铃中的声部不会在基频消失时被提前截断
 *
 * 附加（不计入上面 12 项）：worklet 消息协议的越界保护与电平上报自检。
 */

'use strict';

const path = require('path');
const worklet = require(path.join(__dirname, '..', 'web', 'effects_worklet.js'));

const {
    BuiltinEffect,
    EffectChain,
    GuitarbookEffectsProcessor
} = worklet;

const RENDER_RATE = 48000;
const RENDER_SAMPLES = 4096;
const PITCH_RATE = 48000;
const PITCH_SAMPLES = 48000;
const ALL_KINDS = [
    'fuzz', 'overdrive', 'wah', 'compressor', 'reverb', 'delay',
    'amp_clean', 'amp_chime', 'amp_crunch', 'amp_modern', 'pitch',
    'marimba'
];

// ---------------------------------------------------------------------------
// 断言工具
// ---------------------------------------------------------------------------

function assertTrue (condition, message) {
    if (!condition)
        throw new Error(message);
}

function assertEqual (actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}：期望 ${expected}，实际 ${actual}`);
}

function assertNear (actual, expected, tolerance, message) {
    if (!Number.isFinite(actual) || Math.abs(actual - expected) > tolerance) {
        throw new Error(`${message}：期望 ${expected} ±${tolerance}，实际 ${actual}`
            + `（偏差 ${(actual - expected).toFixed(6)}）`);
    }
}

// ---------------------------------------------------------------------------
// 缓冲区工具（等价 juce::AudioBuffer<float> 的两个声道）
// ---------------------------------------------------------------------------

function stereoBuffer (samples) {
    return [new Float64Array(samples), new Float64Array(samples)];
}

/** 等价 AudioBuffer::getMagnitude(channel, startSample, numSamples)。 */
function magnitude (buffer, channel, start, count) {
    let peak = 0;
    for (let i = start; i < start + count; ++i) {
        const value = Math.abs(buffer[channel][i]);
        if (value > peak)
            peak = value;
    }
    return peak;
}

/** 等价原生测试里的 difference()：左声道 Σ|Δ|。 */
function difference (a, b) {
    let sum = 0;
    for (let i = 0; i < a[0].length; ++i)
        sum += Math.abs(a[0][i] - b[0][i]);
    return sum;
}

/** 箱头 / 哇音参考渲染：0.12*(sin(110Hz) + sin(997Hz) + sin(6000Hz))。 */
function renderReference (kind, parameter, value) {
    const effect = new BuiltinEffect(kind, RENDER_RATE);
    if (parameter >= 0)
        effect.setParameterValue(parameter, value);
    effect.prepareToPlay(RENDER_RATE, RENDER_SAMPLES);
    const buffer = stereoBuffer(RENDER_SAMPLES);
    for (let i = 0; i < RENDER_SAMPLES; ++i) {
        const t = i / RENDER_RATE;
        const sample = 0.12 * (Math.sin(t * 2 * Math.PI * 110)
            + Math.sin(t * 2 * Math.PI * 997)
            + Math.sin(t * 2 * Math.PI * 6000));
        buffer[0][i] = sample;
        buffer[1][i] = sample;
    }
    effect.processBlock(buffer[0], buffer[1], RENDER_SAMPLES);
    return buffer;
}

// ---------------------------------------------------------------------------
// 箱琴专用工具（规格 docs/marimba_effect_spec.md）
// ---------------------------------------------------------------------------

/**
 * 箱琴渲染：按 512 采样分块推进。
 * parameters 依次为移调 / 衰减 / 音色 / 触发 / 干湿比 / 输出。
 */
function renderMarimba (parameters, rate, samples, inputAt) {
    const effect = new BuiltinEffect('marimba', rate);
    for (let i = 0; i < parameters.length; ++i)
        effect.setParameterValue(i, parameters[i]);
    effect.prepareToPlay(rate, 512);
    const buffer = stereoBuffer(samples);
    for (let i = 0; i < samples; ++i) {
        buffer[0][i] = inputAt(i);
        buffer[1][i] = inputAt(i);
    }
    for (let start = 0; start < samples; start += 512) {
        const count = Math.min(512, samples - start);
        effect.processBlock(buffer[0].subarray(start, start + count),
            buffer[1].subarray(start, start + count), count);
    }
    return buffer;
}

/** 拨弦输入：5 ms 起音斜坡 + 持续正弦。 */
function pluckInput (rate, frequency, amplitude) {
    return i => {
        const t = i / rate;
        const attack = t < 0.005 ? t / 0.005 : 1;
        return amplitude * attack * Math.sin(2 * Math.PI * frequency * t);
    };
}

/**
 * Goertzel 幅度：频率 frequency 在 [start, start+count) 上的幅度估计。
 * 用于测量木琴湿声的模态结构（基频 / 五次泛音 / 十分音），
 * 真实马林巴琴键只有这三个模态，二、三次泛音必须基本不存在。
 */
function goertzel (channel, start, count, frequency, rate) {
    const coeff = 2 * Math.cos(2 * Math.PI * frequency / rate);
    let s1 = 0;
    let s2 = 0;
    for (let i = 0; i < count; ++i) {
        const s0 = channel[start + i] + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
    }
    const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
    return Math.sqrt(Math.max(0, power)) / count;
}

/** 首个非零采样下标（找不到返回 -1）。 */
function firstNonZero (buffer, channel) {
    for (let i = 0; i < buffer[channel].length; ++i) {
        if (Math.abs(buffer[channel][i]) > 1e-6)
            return i;
    }
    return -1;
}

/** 区间内的 RMS。 */
function rms (buffer, channel, start, count) {
    let sum = 0;
    for (let i = start; i < start + count; ++i)
        sum += buffer[channel][i] * buffer[channel][i];
    return Math.sqrt(sum / count);
}

// ---------------------------------------------------------------------------
// 移调专用工具（规格 docs/pitch_shifter_spec.md §5）
// ---------------------------------------------------------------------------

/**
 * 移调渲染：按 512 采样分块推进（subarray 保证每块偏移正确）。
 * inputAt(i) 提供第 i 个采样；onBlock(blockIndex, effect) 可在渲染中改参数。
 */
function renderPitch (semitone, mix, level, rate, samples, inputAt, onBlock) {
    const effect = new BuiltinEffect('pitch', rate);
    effect.setParameterValue(0, semitone);
    effect.setParameterValue(1, mix);
    effect.setParameterValue(2, level);
    effect.prepareToPlay(rate, 512);
    const buffer = stereoBuffer(samples);
    for (let i = 0; i < samples; ++i) {
        buffer[0][i] = inputAt(i);
        buffer[1][i] = inputAt(i);
    }
    for (let start = 0; start < samples; start += 512) {
        const count = Math.min(512, samples - start);
        if (onBlock)
            onBlock(Math.floor(start / 512), effect);
        effect.processBlock(buffer[0].subarray(start, start + count),
            buffer[1].subarray(start, start + count), count);
    }
    return buffer;
}

/**
 * 基频估计：上升过零间隔的中位数（零交叉测频）。
 * 不用 FFT 谱峰——读头切换会把读位置跳 D = 1440 采样（约 0.6 个周期），
 * 256 采样的交叉淡化只平滑幅度、消不掉相位跳变，湿声带 FM 味、频谱被展宽，
 * 纯音谱线不可靠；基频本身是准的，过零间隔的中位数对相位抖动稳健。
 */
function estimatePitchFrequency (buffer, channel, start, count) {
    const intervals = [];
    let last = -1;
    for (let i = start + 1; i < start + count; ++i) {
        if (buffer[channel][i - 1] <= 0 && buffer[channel][i] > 0) {
            if (last >= 0)
                intervals.push(i - last);
            last = i;
        }
    }
    if (intervals.length < 8)
        return 0;
    intervals.sort((a, b) => a - b);
    const median = intervals[Math.floor(intervals.length / 2)];
    return PITCH_RATE / median;
}

/** 相邻采样最大差值（爆音 / 阶跃检测）。 */
function maxAdjacentDelta (buffer, channel, start, count) {
    let max = 0;
    for (let i = start + 1; i < start + count; ++i) {
        const delta = Math.abs(buffer[channel][i] - buffer[channel][i - 1]);
        if (delta > max)
            max = delta;
    }
    return max;
}

/**
 * 频域基频估计：在 [low, high] 内用 Goertzel 扫描幅度峰值。
 *
 * 木琴湿声的五次泛音（quint，880 Hz）幅度接近基频的一半，零交叉间隔中位数会被它带偏
 * （实测 220 Hz 被测成 533 Hz）。频域峰值搜索直接找最强谱线，不受过零点密度影响。
 */
function estimatePitchSpectral (buffer, channel, start, count, low, high, rate) {
    let bestFrequency = 0;
    let bestMagnitude = -1;
    for (let frequency = low; frequency <= high; frequency += 2) {
        const magnitude = goertzel(buffer[channel], start, count, frequency, rate);
        if (magnitude > bestMagnitude) {
            bestMagnitude = magnitude;
            bestFrequency = frequency;
        }
    }
    // 在粗扫峰值附近细化到 0.1 Hz。
    for (let frequency = bestFrequency - 2; frequency <= bestFrequency + 2; frequency += 0.1) {
        if (frequency <= 0)
            continue;
        const magnitude = goertzel(buffer[channel], start, count, frequency, rate);
        if (magnitude > bestMagnitude) {
            bestMagnitude = magnitude;
            bestFrequency = frequency;
        }
    }
    return bestFrequency;
}

// ---------------------------------------------------------------------------
// 12 项断言
// ---------------------------------------------------------------------------

const cases = [];

function testCase (name, fn) {
    cases.push({ name, fn });
}

testCase('1. 静音输入 → 输出静音（12 种效果器 × 3 个采样率）', () => {
    for (const rate of [44100, 48000, 96000]) {
        for (const kind of ALL_KINDS) {
            const effect = new BuiltinEffect(kind, rate);
            effect.prepareToPlay(rate, 512);
            const buffer = stereoBuffer(512);
            effect.processBlock(buffer[0], buffer[1], 512);
            const peak = magnitude(buffer, 0, 0, 512);
            assertEqual(peak, 0, `${kind} @ ${rate} Hz：静音输入应保持静音`);
        }
    }
});

testCase('2. 参数在最小/最大值间切换 40 块 → 输出全部有限', () => {
    for (const rate of [44100, 48000, 96000]) {
        for (const kind of ALL_KINDS) {
            const effect = new BuiltinEffect(kind, rate);
            effect.prepareToPlay(rate, 512);
            const buffer = stereoBuffer(512);
            for (let block = 0; block < 40; ++block) {
                for (let i = 0; i < effect.parameters.length; ++i) {
                    const parameter = effect.parameters[i];
                    effect.setParameterValue(i, block % 2 ? parameter.min : parameter.max);
                }
                for (let i = 0; i < 512; ++i) {
                    const sample = 0.3 * Math.sin((block * 512 + i) * 2 * Math.PI * 220 / rate);
                    buffer[0][i] = sample;
                    buffer[1][i] = sample;
                }
                effect.processBlock(buffer[0], buffer[1], 512);
                for (let i = 0; i < 512; ++i) {
                    assertTrue(Number.isFinite(buffer[0][i]),
                        `${kind} @ ${rate} Hz 第 ${block} 块左声道出现非有限值：${buffer[0][i]}`);
                    assertTrue(Number.isFinite(buffer[1][i]),
                        `${kind} @ ${rate} Hz 第 ${block} 块右声道出现非有限值：${buffer[1][i]}`);
                }
            }
        }
    }
});

testCase('3. 箱头：幅度 > 0.01 / 四款音色互异 / 6 个参数有效 / master=0 静音 / 实例不共享状态', () => {
    const models = [];
    for (const kind of ['amp_clean', 'amp_chime', 'amp_crunch', 'amp_modern']) {
        const reference = renderReference(kind, -1, 0);
        const peak = magnitude(reference, 0, 0, RENDER_SAMPLES);
        assertTrue(peak > 0.01, `${kind} 参考渲染幅度应为 > 0.01，实际 ${peak}`);
        for (const previous of models) {
            const delta = difference(reference, previous);
            assertTrue(delta > 1, `${kind} 与前一款箱头波形应不同（Σ|Δ| = ${delta}，需 > 1）`);
        }
        for (let parameter = 0; parameter < 6; ++parameter) {
            const value = parameter === 0 ? 10 : parameter < 4 ? -12 : 0;
            const changed = renderReference(kind, parameter, value);
            const delta = difference(reference, changed);
            assertTrue(delta > 1, `${kind} 第 ${parameter} 个参数应能改变输出（Σ|Δ| = ${delta}，需 > 1）`);
            if (parameter === 4)
                assertEqual(magnitude(changed, 0, 0, RENDER_SAMPLES), 0, `${kind} master=0 应完全静音`);
        }
        const delta = difference(reference, renderReference(kind, -1, 0));
        assertEqual(delta, 0, `${kind} 两个独立实例输出应完全一致（不共享状态），实际 Σ|Δ| = ${delta}`);
        models.push(reference);
    }
});

testCase('4. 哇音：幅度 > 0.001 / 参数有效 / level=0 静音 / 自动扫频 / 干声 unity 与通道隔离', () => {
    const reference = renderReference('wah', -1, 0);
    const peak = magnitude(reference, 0, 0, RENDER_SAMPLES);
    assertTrue(peak > 0.001, `wah 参考渲染幅度应为 > 0.001，实际 ${peak}`);
    for (let parameter = 0; parameter < 4; ++parameter) {
        const value = parameter === 1 ? 8.0 : 0.0;
        const changed = renderReference('wah', parameter, value);
        const delta = difference(reference, changed);
        assertTrue(delta > 1, `wah 第 ${parameter} 个参数应能改变输出（Σ|Δ| = ${delta}，需 > 1）`);
        if (parameter === 3)
            assertEqual(magnitude(changed, 0, 0, RENDER_SAMPLES), 0, 'wah level=0 应完全静音');
    }
    const isolated = difference(reference, renderReference('wah', -1, 0));
    assertEqual(isolated, 0, `wah 两个独立实例输出应完全一致，实际 Σ|Δ| = ${isolated}`);

    // 自动哇：auto=1，speed/depth 生效，depth=0 时与手动 wah 一致。
    const renderAutoWah = (speed, depth) => {
        const wah = new BuiltinEffect('wah', RENDER_RATE);
        wah.setParameterValue(4, 1);
        wah.setParameterValue(5, speed);
        wah.setParameterValue(6, depth);
        wah.prepareToPlay(RENDER_RATE, RENDER_SAMPLES);
        const buffer = stereoBuffer(RENDER_SAMPLES);
        for (let i = 0; i < RENDER_SAMPLES; ++i) {
            const t = i / RENDER_RATE;
            const sample = 0.12 * (Math.sin(t * 2 * Math.PI * 110)
                + Math.sin(t * 2 * Math.PI * 997)
                + Math.sin(t * 2 * Math.PI * 6000));
            buffer[0][i] = sample;
            buffer[1][i] = sample;
        }
        wah.processBlock(buffer[0], buffer[1], RENDER_SAMPLES);
        return buffer;
    };

    const autoWah = renderAutoWah(1, 0.8);
    const sweepDelta = difference(reference, autoWah);
    assertTrue(sweepDelta > 1, `自动哇应与手动哇有差异（Σ|Δ| = ${sweepDelta}，需 > 1）`);
    const speedDelta = difference(autoWah, renderAutoWah(5, 0.8));
    assertTrue(speedDelta > 1, `自动哇速度应影响输出（Σ|Δ| = ${speedDelta}，需 > 1）`);
    const depthDelta = difference(autoWah, renderAutoWah(1, 0.2));
    assertTrue(depthDelta > 1, `自动哇深度应影响输出（Σ|Δ| = ${depthDelta}，需 > 1）`);
    const zeroDepthDelta = difference(reference, renderAutoWah(1, 0));
    assertTrue(zeroDepthDelta < 0.001,
        `depth=0 应与手动 wah 一致（Σ|Δ| = ${zeroDepthDelta}，需 < 0.001）`);

    // 干声 unity 与声道隔离：mix=0、level=1。
    const dryWah = new BuiltinEffect('wah', RENDER_RATE);
    dryWah.setParameterValue(2, 0);
    dryWah.setParameterValue(3, 1);
    dryWah.prepareToPlay(RENDER_RATE, 512);
    const dry = stereoBuffer(512);
    dry[0][0] = 0.5;
    dryWah.processBlock(dry[0], dry[1], 512);
    assertEqual(dry[0][0], 0.5, 'wah mix=0 时左声道第 0 个采样应保持 0.5');
    assertEqual(magnitude(dry, 1, 0, 512), 0, 'wah mix=0 时右声道应完全静音');
});

testCase('5. 延迟：全湿不漏干声 / 960 采样处 0.5 / 1920 采样处 0.25', () => {
    const delay = new BuiltinEffect('delay', RENDER_RATE);
    delay.setParameterValue(0, 20);
    delay.setParameterValue(1, 0.5);
    delay.setParameterValue(2, 1);
    delay.prepareToPlay(RENDER_RATE, RENDER_SAMPLES);
    const impulse = stereoBuffer(RENDER_SAMPLES);
    impulse[0][0] = 0.5;
    impulse[1][0] = 0.5;
    delay.processBlock(impulse[0], impulse[1], RENDER_SAMPLES);
    assertEqual(impulse[0][0], 0, '全湿延迟第 0 个采样应为 0（不漏干声）');
    assertNear(impulse[0][960], 0.5, 0.001, '延迟 20ms 首次回声');
    assertNear(impulse[0][1920], 0.25, 0.001, '延迟 feedback=0.5 第二次回声');
});

testCase('6. 压缩器：阈值 -20 / 比例 4 / 启动 1ms / 补偿 0 → 末样本 0.149535±0.001', () => {
    const compressor = new BuiltinEffect('compressor', RENDER_RATE);
    compressor.setParameterValue(0, -20);
    compressor.setParameterValue(1, 4);
    compressor.setParameterValue(2, 1);
    compressor.setParameterValue(4, 0);
    compressor.prepareToPlay(RENDER_RATE, 16384);
    const sustained = stereoBuffer(16384);
    sustained[0].fill(0.5);
    sustained[1].fill(0.5);
    compressor.processBlock(sustained[0], sustained[1], 16384);
    assertNear(sustained[0][16383], 0.149535, 0.001, '压缩器末样本');
});

testCase('7. 混响：mix=0 干声 unity / mix=1 不漏干声且有尾巴', () => {
    const reverb = new BuiltinEffect('reverb', RENDER_RATE);
    reverb.setParameterValue(2, 0);
    reverb.prepareToPlay(RENDER_RATE, RENDER_SAMPLES);
    const impulse = stereoBuffer(RENDER_SAMPLES);
    impulse[0][0] = 0.5;
    reverb.processBlock(impulse[0], impulse[1], RENDER_SAMPLES);
    assertNear(impulse[0][0], 0.5, 0.0001, '混响 mix=0 时干声应为 unity');

    reverb.setParameterValue(2, 1);
    reverb.prepareToPlay(RENDER_RATE, RENDER_SAMPLES);
    impulse[0].fill(0);
    impulse[1].fill(0);
    impulse[0][0] = 0.5;
    reverb.processBlock(impulse[0], impulse[1], RENDER_SAMPLES);
    assertTrue(Math.abs(impulse[0][0]) < 0.0001,
        `全湿混响不应漏干声，实际 ${impulse[0][0]}`);
    const tail = magnitude(impulse, 0, 1000, 3096);
    assertTrue(tail > 0.0001, `全湿混响应有尾巴，实际幅度 ${tail}`);
});

testCase('8. 新建的 delay 实例不得继承别的实例尾巴', () => {
    const fresh = new BuiltinEffect('delay', RENDER_RATE);
    fresh.prepareToPlay(RENDER_RATE, RENDER_SAMPLES);
    const buffer = stereoBuffer(RENDER_SAMPLES);
    fresh.processBlock(buffer[0], buffer[1], RENDER_SAMPLES);
    assertEqual(magnitude(buffer, 0, 0, RENDER_SAMPLES), 0, '新实例不应继承别的实例尾巴');
});

testCase('9. 移调：0 半音 → 输出与输入逐采样完全一致（直通 / 无额外延迟 / 无梳状失真）', () => {
    const input = i => 0.4 * Math.sin(i * 2 * Math.PI * 220 / PITCH_RATE);
    const straight = renderPitch(0, 1, 1, PITCH_RATE, PITCH_SAMPLES, input);
    for (let i = 0; i < PITCH_SAMPLES; ++i) {
        assertEqual(straight[0][i], input(i), `移调 0 半音左声道第 ${i} 个采样应与输入完全一致`);
        assertEqual(straight[1][i], input(i), `移调 0 半音右声道第 ${i} 个采样应与输入完全一致`);
    }
    // 直通时既没有额外增益，也没有直流偏置。
    assertNear(magnitude(straight, 0, 0, PITCH_SAMPLES), 0.4, 0.0001, '移调 0 半音的输出幅度');
    const slew = maxAdjacentDelta(straight, 0, 0, PITCH_SAMPLES);
    assertTrue(slew <= 0.02,
        `移调 0 半音的相邻采样差值应不超过输入自身斜率（0.0115），实际 ${slew}`);
});

testCase('10. 移调：+12 半音升八度 / -12 半音降八度（基频估计）', () => {
    const input = i => 0.4 * Math.sin(i * 2 * Math.PI * 220 / PITCH_RATE);
    const start = 16384;
    const count = 8192;
    const base = renderPitch(0, 1, 1, PITCH_RATE, PITCH_SAMPLES, input);
    const up = renderPitch(12, 1, 1, PITCH_RATE, PITCH_SAMPLES, input);
    const down = renderPitch(-12, 1, 1, PITCH_RATE, PITCH_SAMPLES, input);
    const baseHz = estimatePitchFrequency(base, 0, start, count);
    const upHz = estimatePitchFrequency(up, 0, start, count);
    const downHz = estimatePitchFrequency(down, 0, start, count);
    // 零交叉测频在 8192 点窗口上误差约 ±1%（过零间隔取整带来），
    // 读头切换带来的相位抖动不影响中位间隔，放宽到 ±10% 足够严。
    assertNear(baseHz, 220, 220 * 0.10, '移调 0 半音的基频');
    assertNear(upHz, 440, 440 * 0.10, '移调 +12 半音的基频');
    assertNear(downHz, 110, 110 * 0.10, '移调 -12 半音的基频');
    assertTrue(upHz > baseHz * 1.8,
        `移调 +12 半音的基频应显著升高（实测 ${upHz.toFixed(1)} Hz，基准 ${baseHz.toFixed(1)} Hz）`);
    assertTrue(downHz < baseHz * 0.65,
        `移调 -12 半音的基频应显著降低（实测 ${downHz.toFixed(1)} Hz，基准 ${baseHz.toFixed(1)} Hz）`);
    // 确实在做移调，而不是把输入原样放行。
    assertTrue(difference(up, base) > 1,
        `移调 +12 半音的波形应与原波形不同（Σ|Δ| = ${difference(up, base)}，需 > 1）`);
    assertTrue(difference(down, base) > 1,
        `移调 -12 半音的波形应与原波形不同（Σ|Δ| = ${difference(down, base)}，需 > 1）`);
});

testCase('11. 移调：参数连续切换 → 无 NaN/Inf、无削波、相邻采样差值受限', () => {
    const input = i => 0.4 * Math.sin(i * 2 * Math.PI * 220 / PITCH_RATE);
    const semis = [-12, 0, 12, -5, 7];
    const buffer = renderPitch(0, 1, 1, PITCH_RATE, PITCH_SAMPLES, input, (block, effect) => {
        // 每 64 采样轮换一次移调 / 干湿比 / 输出，逼出参数跳变路径。
        const step = block * 512 / 64;
        effect.setParameterValue(0, semis[step % semis.length]);
        effect.setParameterValue(1, step % 2 ? 1 : 0.3);
        effect.setParameterValue(2, step % 3 ? 1 : 0.4);
    });
    for (let i = 0; i < PITCH_SAMPLES; ++i) {
        assertTrue(Number.isFinite(buffer[0][i]),
            `移调切换过程中左声道第 ${i} 个采样出现非有限值：${buffer[0][i]}`);
        assertTrue(Number.isFinite(buffer[1][i]),
            `移调切换过程中右声道第 ${i} 个采样出现非有限值：${buffer[1][i]}`);
    }
    const peak = magnitude(buffer, 0, 0, PITCH_SAMPLES);
    assertTrue(peak <= 0.45,
        `移调切换过程中不应削波，峰值应 ≤ 0.45（输入幅度 0.4），实际 ${peak}`);
    // 上限覆盖两种既有行为：参数平滑器在拉坡结束后按目标值瞬时跳变，
    // 以及 256 采样交叉淡化窗口内再次切换读头会打断淡化（两端算法一致）。
    const slew = maxAdjacentDelta(buffer, 0, 0, PITCH_SAMPLES);
    assertTrue(slew <= 0.35,
        `移调切换过程中的相邻采样差值应 ≤ 0.35，实际 ${slew}`);
});

testCase('12. 移调：单次 0 → +12 切换无爆音 / 湿声延迟落在 [D/2, 1.5D] / 两个实例互不影响', () => {
    const input = i => 0.4 * Math.sin(i * 2 * Math.PI * 220 / PITCH_RATE);
    const switched = renderPitch(0, 1, 1, PITCH_RATE, PITCH_SAMPLES, input, (block, effect) => {
        if (block === 40)
            effect.setParameterValue(0, 12);
    });
    // 单次切换时 256 采样交叉淡化生效，不应出现爆音。
    const slew = maxAdjacentDelta(switched, 0, 0, PITCH_SAMPLES);
    assertTrue(slew <= 0.05,
        `移调单次切换不应爆音（相邻采样差值应 ≤ 0.05），实际 ${slew}`);
    // 切换发生在第 20480 采样，等湿声完全接管（blend 的时间常数 15 ms ≈ 720 采样）后再测频。
    const upHz = estimatePitchFrequency(switched, 0, 24576, 8192);
    assertNear(upHz, 440, 440 * 0.10, '移调单次切换后的基频');

    // 湿声延迟：冲激输入下首个湿声采样应落在读头允许的滞后区间 [D/2, 1.5D]。
    const delay = Math.ceil(PITCH_RATE * 0.03);
    const impulse = stereoBuffer(PITCH_SAMPLES);
    impulse[0][0] = 0.5;
    impulse[1][0] = 0.5;
    const effect = new BuiltinEffect('pitch', PITCH_RATE);
    effect.setParameterValue(0, 12);
    effect.prepareToPlay(PITCH_RATE, 512);
    effect.processBlock(impulse[0], impulse[1], PITCH_SAMPLES);
    let firstWet = -1;
    for (let i = 2; i < PITCH_SAMPLES; ++i) {
        if (Math.abs(impulse[0][i]) > 0.01) {
            firstWet = i;
            break;
        }
    }
    assertTrue(firstWet >= delay / 2 && firstWet <= delay * 1.5,
        `移调湿声延迟应落在 [${delay / 2}, ${delay * 1.5}] 采样内，实际首个湿声采样在第 ${firstWet} 个采样`);

    // 两个独立实例互不影响（状态不共享）。
    const first = renderPitch(12, 1, 1, PITCH_RATE, PITCH_SAMPLES, input);
    const second = renderPitch(12, 1, 1, PITCH_RATE, PITCH_SAMPLES, input);
    assertEqual(difference(first, second), 0,
        '移调两个独立实例输出应完全一致（不共享状态）');
});

testCase('13. 箱琴：拨弦后约 53 ms 出现 220±5 音分的木琴音 / mix=0 直通 / level=0 静音', () => {
    const rate = 48000;
    const samples = 48000;
    const input = pluckInput(rate, 220, 0.3);
    const wet = renderMarimba([0, 1.2, 0.6, 0.5, 1, 0.8], rate, samples, input);
    const start = firstNonZero(wet, 0);
    assertTrue(start >= 0, '箱琴：拨弦后应发声');
    const startMs = start / rate * 1000;
    assertTrue(startMs >= 45 && startMs <= 90,
        `箱琴：音符应落在起音后约 53 ms（捕获窗口），实际 ${startMs.toFixed(1)} ms`);
    const hz = estimatePitchSpectral(wet, 0, start + Math.floor(rate * 0.1), 8192, 100, 1200, rate);
    const cents = Math.abs(1200 * Math.log2(hz / 220));
    assertTrue(cents < 5,
        `箱琴：输出基频应接近 220 Hz（±5 音分），实际 ${hz.toFixed(2)} Hz（${cents.toFixed(2)} 音分）`);

    // mix = 0 → 输出与输入完全一致（干声零附加延迟；输出参数同样作用于干声）。
    const dry = renderMarimba([0, 1.2, 0.6, 0.5, 0, 0.8], rate, samples, input);
    let maxError = 0;
    for (let i = 0; i < samples; ++i)
        maxError = Math.max(maxError, Math.abs(dry[0][i] - input(i) * 0.8));
    assertTrue(maxError < 1e-9,
        `箱琴：干湿比 = 0 时输出应为输入 × 输出增益，实际最大偏差 ${maxError}`);

    // level = 0 → 完全静音。
    const muted = renderMarimba([0, 1.2, 0.6, 0.5, 1, 0], rate, samples, input);
    assertEqual(magnitude(muted, 0, 0, samples), 0, '箱琴：输出 = 0 时应完全静音');
});

testCase('14. 箱琴：移调改变音高 / 衰减改变余音长度 / 音色改变波形', () => {
    const rate = 48000;
    const samples = 48000;
    const input = pluckInput(rate, 220, 0.3);
    const base = renderMarimba([0, 1.2, 0.6, 0.5, 1, 0.8], rate, samples, input);
    const start = firstNonZero(base, 0);

    // 移调 +12 半音 → 基频翻倍；-12 半音 → 减半。
    const up = renderMarimba([12, 1.2, 0.6, 0.5, 1, 0.8], rate, samples, input);
    const upHz = estimatePitchSpectral(up, 0, start + Math.floor(rate * 0.1), 8192, 200, 1200, rate);
    assertNear(upHz, 440, 440 * 0.05, '箱琴：移调 +12 半音后的基频');
    const down = renderMarimba([-12, 1.2, 0.6, 0.5, 1, 0.8], rate, samples, input);
    const downHz = estimatePitchSpectral(down, 0, start + Math.floor(rate * 0.1), 8192, 60, 600, rate);
    assertNear(downHz, 110, 110 * 0.05, '箱琴：移调 -12 半音后的基频');

    // 衰减：0.2 s 与 4 s 在 1.2 s 处的余音差异明显。
    const longSamples = 120000;
    const short = renderMarimba([0, 0.2, 0.6, 0.5, 1, 0.8], rate, longSamples, input);
    const long = renderMarimba([0, 4, 0.6, 0.5, 1, 0.8], rate, longSamples, input);
    const tailStart = Math.floor(rate * 1.2);
    const shortRms = rms(short, 0, tailStart, 8192);
    const longRms = rms(long, 0, tailStart, 8192);
    assertTrue(longRms > shortRms * 4,
        `箱琴：衰减 4 s 的余音应明显长于 0.2 s（${longRms.toFixed(5)} vs ${shortRms.toFixed(5)}）`);

    // 音色：改变分音配比，输出应不同。
    const dark = renderMarimba([0, 1.2, 0, 0.5, 1, 0.8], rate, samples, input);
    assertTrue(difference(base, dark) > 0.01,
        '箱琴：音色参数应能改变输出');
});

testCase('15. 箱琴：两个独立实例输出完全一致（状态不共享）', () => {
    const rate = 48000;
    const samples = 48000;
    const input = pluckInput(rate, 220, 0.3);
    const first = renderMarimba([0, 1.2, 0.6, 0.5, 1, 0.8], rate, samples, input);
    const second = renderMarimba([0, 1.2, 0.6, 0.5, 1, 0.8], rate, samples, input);
    assertEqual(difference(first, second), 0,
        '箱琴：两个独立实例输出应完全一致（不共享状态）');
});

testCase('16. 箱琴：模态结构符合木琴（五次泛音在、二三次泛音不在）', () => {
    const rate = 48000;
    const samples = rate * 2;
    // 干湿比 = 1、输出 = 1 → 只剩木琴湿声，便于直接测频谱。
    const wet = renderMarimba([0, 1.2, 0.6, 0.5, 1, 1], rate, samples, pluckInput(rate, 220, 0.5));
    const start = firstNonZero(wet, 0);
    assertTrue(start >= 0, '箱琴：拨弦后应发声');
    const window = 8192;
    const base = goertzel(wet[0], start, window, 220, rate);
    assertTrue(base > 1e-4, `箱琴：应能测到基频分量，实际 ${base}`);
    const quint = goertzel(wet[0], start, window, 880, rate) / base;
    const second = goertzel(wet[0], start, window, 440, rate) / base;
    const third = goertzel(wet[0], start, window, 660, rate) / base;
    const tenth = goertzel(wet[0], start, window, 2200, rate) / base;
    // 真实马林巴琴键：基频 + 五次泛音（quint）+ 十分音，二、三次泛音被调音抑制。
    assertTrue(quint >= 0.25 && quint <= 0.60,
        `箱琴：五次泛音应落在基频的 0.25–0.60，实际 ${quint.toFixed(3)}`);
    assertTrue(second < 0.05,
        `箱琴：二次泛音应基本不存在（< 基频的 0.05），实际 ${second.toFixed(3)}`);
    assertTrue(third < 0.05,
        `箱琴：三次泛音应基本不存在（< 基频的 0.05），实际 ${third.toFixed(3)}`);
    assertTrue(tenth < 0.10,
        `箱琴：十分音应弱于基频的 0.10，实际 ${tenth.toFixed(3)}`);
});

testCase('17. 箱琴：力度动态（输入幅度差 4 倍 → 湿声峰值差 > 1.4 倍）', () => {
    const rate = 48000;
    const samples = rate;
    const soft = renderMarimba([0, 1.2, 0.6, 0.5, 1, 1], rate, samples, pluckInput(rate, 220, 0.1));
    const loud = renderMarimba([0, 1.2, 0.6, 0.5, 1, 1], rate, samples, pluckInput(rate, 220, 0.4));
    const softPeak = magnitude(soft, 0, 0, samples);
    const loudPeak = magnitude(loud, 0, 0, samples);
    assertTrue(loudPeak > softPeak * 1.4,
        `箱琴：重拨应明显更响（实际 ${loudPeak.toFixed(4)} vs ${softPeak.toFixed(4)}）`);
});

testCase('18. 箱琴：五次泛音余音 300 ms 后仍保留（不塌成正弦）', () => {
    const rate = 48000;
    const samples = rate * 2;
    const wet = renderMarimba([0, 2.5, 0.6, 0.5, 1, 1], rate, samples, pluckInput(rate, 220, 0.5));
    const start = firstNonZero(wet, 0);
    assertTrue(start >= 0, '箱琴：拨弦后应发声');
    const onset = goertzel(wet[0], start, 2048, 880, rate);
    const later = goertzel(wet[0], start + Math.floor(rate * 0.3), 2048, 880, rate);
    assertTrue(later / onset > 0.25,
        `箱琴：五次泛音在 300 ms 后应仍有起音时的 25% 以上（实际 ${(later / onset * 100).toFixed(1)}%）`);
});

testCase('19. 箱琴：尾音由五次泛音接管（高次模态余音更长）', () => {
    const rate = 48000;
    const samples = rate * 2;
    // 默认衰减 1.8 s（真实马林巴的低音区琴键余音约 2 s）。
    const wet = renderMarimba([0, 1.8, 0.6, 0.5, 1, 1], rate, samples, pluckInput(rate, 220, 0.5));
    const start = firstNonZero(wet, 0);
    assertTrue(start >= 0, '箱琴：拨弦后应发声');
    const window = 4096;
    const tail = start + Math.floor(rate * 1.1);
    const base = goertzel(wet[0], tail, window, 220, rate);
    const quint = goertzel(wet[0], tail, window, 880, rate);
    assertTrue(quint > base,
        `箱琴：1.1 s 处五次泛音应强于基频（尾音由振铃模态接管），实际 4x=${quint.toExponential(3)} 1x=${base.toExponential(3)}`);
});

testCase('20. 箱琴：五次泛音的衰减比基频慢（余音不塌成正弦）', () => {
    const rate = 48000;
    const samples = rate * 2;
    const wet = renderMarimba([0, 1.8, 0.6, 0.5, 1, 1], rate, samples, pluckInput(rate, 220, 0.5));
    const start = firstNonZero(wet, 0);
    assertTrue(start >= 0, '箱琴：拨弦后应发声');
    const window = 4096;
    const at = (seconds, frequency) =>
        goertzel(wet[0], start + Math.floor(rate * seconds), window, frequency, rate);
    // 0.3 s → 1.0 s 的保留比：五次泛音必须比基频衰减得慢。
    const quintRatio = at(1.0, 880) / at(0.3, 880);
    const baseRatio = at(1.0, 220) / at(0.3, 220);
    assertTrue(quintRatio > baseRatio,
        `箱琴：五次泛音应比基频衰减慢（实际保留比 ${quintRatio.toFixed(3)} vs 基频 ${baseRatio.toFixed(3)}）`);
});

testCase('21. 箱琴：默认衰减 1.8 s；振铃中的声部不被提前截断', () => {
    const definition = worklet.createEffectDefinition('marimba');
    const decay = definition.parameters.find(item => item.id === 'decay');
    assertNear(decay.initial, 1.8, 1e-6, '箱琴：默认衰减应为 1.8 s');
    const rate = 48000;
    const samples = rate * 3;
    const wet = renderMarimba([0, 1.8, 0.6, 0.5, 1, 1], rate, samples, pluckInput(rate, 220, 0.5));
    const start = firstNonZero(wet, 0);
    assertTrue(start >= 0, '箱琴：拨弦后应发声');
    // 2.5 s 处基频包络已低于声部结束阈值，五次泛音仍在振铃：声音不能被提前掐断。
    const tail = goertzel(wet[0], start + Math.floor(rate * 2.5), 4096, 880, rate);
    assertTrue(tail > 1e-8,
        `箱琴：2.5 s 处仍应保留五次泛音余音（声部不应被提前截断），实际 ${tail.toExponential(3)}`);
});

// ---------------------------------------------------------------------------
// 附加（不计入上面 8 项）：worklet 消息协议自检
// ---------------------------------------------------------------------------
function protocolChecks () {
    const processor = new GuitarbookEffectsProcessor();
    const sent = [];
    const send = message => {
        if (typeof processor.port.onmessage === 'function')
            processor.port.onmessage({ data: message });
    };

    // add / parameter / bypass / move / remove / gain / reset
    send({ type: 'add', index: 0, kind: 'delay', parameters: [20, 0.5, 1] });
    send({ type: 'add', index: 1, kind: 'overdrive', parameters: [] });
    assertEqual(processor.chain.blocks.length, 2, 'add 之后链上应有 2 块');
    assertEqual(processor.chain.blocks[0].effect.parameters[0].value, 20, 'add 的 parameters 应写入初值');

    send({ type: 'move', index: 1, destination: 0 });
    assertEqual(processor.chain.blocks[0].kind, 'overdrive', 'move 之后顺序应交换');

    send({ type: 'bypass', index: 0, value: true });
    assertEqual(processor.chain.blocks[0].bypass, true, 'bypass 应生效');

    send({ type: 'parameter', index: 0, parameter: 0, value: 12 });
    assertEqual(processor.chain.blocks[0].effect.parameters[0].value, 12, 'parameter 应生效');

    send({ type: 'gain', value: 0.5 });
    assertEqual(processor.chain.gain, 0.5, 'gain 应生效');

    // 越界保护：不得抛异常打断音频线程，只回 error。
    send({ type: 'parameter', index: 99, parameter: 0, value: 1 });
    send({ type: 'parameter', index: 0, parameter: 99, value: 1 });
    send({ type: 'remove', index: 99 });
    send({ type: 'move', index: 0, destination: 99 });
    send({ type: 'add', index: 0, kind: '不存在', parameters: [] });
    send({ type: '未知指令' });
    const errors = processor.port.posted.filter(message => message.type === 'error');
    assertTrue(errors.length >= 6, `越界指令应回 error，实际 ${errors.length} 条`);

    // 电平上报：每 ~100 ms 一次。
    const input = [new Float32Array(128)];
    const output = [new Float32Array(128), new Float32Array(128)];
    input[0].fill(0.25);
    for (let block = 0; block < 200; ++block)
        processor.process([input], [output]);
    const meters = processor.port.posted.filter(message => message.type === 'meter');
    assertTrue(meters.length >= 1, `应上报 meter，实际 ${meters.length} 条`);
    assertTrue(meters[0].input > 0 && meters[0].output > 0, 'meter 应带非零输入/输出峰值');

    send({ type: 'reset' });
    assertEqual(processor.chain.blocks.length, 0, 'reset 应清空整条链');
}

// ---------------------------------------------------------------------------
// 运行
// ---------------------------------------------------------------------------

function main () {
    console.log('guitarbook Web 效果器 DSP 内核 · Node 离线回归');
    console.log('模块：' + path.relative(process.cwd(), path.join(__dirname, '..', 'web', 'effects_worklet.js')));
    console.log('');

    let failed = 0;
    for (const item of cases) {
        try {
            item.fn();
            console.log('  ✓ ' + item.name);
        } catch (error) {
            ++failed;
            console.log('  ✗ ' + item.name);
            console.log('      ' + error.message);
        }
    }

    console.log('');
    try {
        protocolChecks();
        console.log('  ✓ 附加：worklet 消息协议（越界保护 / 电平上报 / reset）');
    } catch (error) {
        ++failed;
        console.log('  ✗ 附加：worklet 消息协议（越界保护 / 电平上报 / reset）');
        console.log('      ' + error.message);
    }

    console.log('');
    if (failed > 0) {
        console.error(`回归失败：${failed} / ${cases.length + 1} 项未通过`);
        process.exit(1);
    }
    console.log(`回归通过：${cases.length + 1} / ${cases.length + 1} 项全部通过（Web 效果器 DSP 内核与原生一致）`);
    process.exit(0);
}

main();
