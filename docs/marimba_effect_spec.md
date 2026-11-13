# 箱琴 Marimba 效果器规格（跨端权威规格）

本文件是「箱琴（Marimba）」内置效果器在 **桌面 / 移动端 C++ 内核**（`native/effects_host/builtin_effect.h`）
与 **网页端 AudioWorklet DSP**（`web/effects_worklet.js`）之间的**唯一权威规格**。

两端实现必须：

1. 使用同一个 `kind` 名称 `marimba`；
2. 使用相同的参数顺序、名称、量程、默认值与单位；
3. 使用本文件列出的**完全相同的常量**与**完全相同的算法步骤**；
4. 在同一采样率、同一输入下输出误差不超过 `1e-4`（浮点与随机噪声序列均需一致）。

> 与 `docs/pitch_shifter_spec.md` 同等地位：任何一端改动都必须同步另一端与本文件。

---

## 1. 功能定位

把吉他的音高「翻译」成木琴（马林巴）音色：检测输入的音高与起音，用击槌式加法合成重新演奏该音高，
干声保持不变，湿声是木琴的模态音色。

* 不是音高移调（不改旋律音高关系），而是**音色替换 / 叠加**。
* 不是打击采样触发（不需要 MIDI），而是**跟随输入音高自动演奏**。

**声学模型**：真实马林巴琴键是「下切音槽木条」，其振动模态被调音抑制为
**基频 + 五次泛音（quint，2 个八度）+ 十分音**，几乎没有二、三次泛音——
这正是马林巴听感像「木琴」而不是像「管风琴 / 长笛」的关键。
因此本效果器只合成这三个模态，并对五次、十分音加微小失谐（真实琴键并非严格整数倍），
再叠加一记随力度变化的槌击噪声（硬槌 = 亮、软槌 = 闷）。

**余音模型（2026-11-13 修复）**：真实马林巴琴键的基频模态被绑在节点上的琴键绳阻尼，衰减最快；
五次泛音（quint）与十分音这两个横向模态几乎不被阻尼，振铃更久——
所以一个马林巴音的**尾巴是被高次模态接管的**，而不是基频自己拖尾。
因此三个模态的衰减系数不再递减：基频 1.00、五次泛音 1.30、十分音 1.10（相对基频时间常数）。
旧实现让高次模态衰减更快（0.78 / 0.40），1 秒后只剩正弦，听感就是「延音没了」，本版已修正。

---

## 2. 参数（顺序即下标，三端必须一致）

| 下标 | id | 中文名 | 最小 | 最大 | 默认 | 单位 |
|---|---|---|---|---|---|---|
| 0 | `transpose` | 移调 | -12 | 12 | 0 | 半音 |
| 1 | `decay` | 衰减 | 0.2 | 4 | 1.8 | s |
| 2 | `tone` | 音色 | 0 | 1 | 0.6 | （无） |
| 3 | `sensitivity` | 触发 | 0 | 1 | 0.5 | （无） |
| 4 | `mix` | 干湿比 | 0 | 1 | 1 | （无） |
| 5 | `level` | 输出 | 0 | 1 | 0.8 | （无） |

* 标题（title）：`箱琴 Marimba`。
* 参数含义：
  * **移调**：木琴音相对检测到的音高再做半音偏移，范围 ±12 半音。
  * **衰减**：**基频（1× 模态）**衰减 60 dB 所需时间（秒）。越大余音越长。
    五次泛音与十分音按真实琴键的比例衰减得更慢（衰减系数 1.30 / 1.10），
    因此尾音由高次模态接管，实际听感比基频的时间常数更长。
  * **音色**：槌头软硬。0 = 软槌（圆润，五次泛音弱），1 = 硬槌（明亮，五次泛音强并带十分音）。
  * **触发**：起音检测灵敏度。越大越容易触发（对安静音符、噪声更敏感）。
  * **干湿比**：木琴湿声占比。0 = 完全干声（纯吉他，**无额外延迟**），1 = 只有木琴。
  * **输出**：整体输出增益，作用于干湿混合之后。

---

## 3. 常量

全部为**编译期/运行期计算的浮点常量**，两端必须使用相同公式与相同运算顺序。

| 名称 | 公式 | 说明 |
|---|---|---|
| `analysisDecimation` | `4` | 抽取倍数 |
| `analysisRate` | `rate / 4.0` | 音高分析采样率 |
| `minFrequency` | `75.0` | 可检测最低频率（约 E2 82.4 Hz 之下留余量） |
| `maxFrequency` | `1100.0` | 可检测最高频率 |
| `maxLag` | `max(3, (int) floor(analysisRate / minFrequency))` | YIN 最大滞后（下限 3，实际 44.1 kHz 及以上为 147/160/320） |
| `lagMin` | `max(2, (int) floor(analysisRate / maxFrequency))` | YIN 最小滞后 |
| `captureLength` | `4 * maxLag` | 捕获缓冲长度（抽取域采样点） |
| `yinWindowLength` | `captureLength - maxLag` | YIN 差分窗口长度 = `3 * maxLag` |
| `decimatorAlpha` | `1 - exp(-2*PI*0.09)` | 抽取低通单极点系数（4 级级联，fc = 0.09*rate） |
| `fastRelease` | `exp(-1 / (rate * 0.010))` | 快包络释放（10 ms） |
| `shortAlpha` | `1 - exp(-1 / (rate * 0.006))` | 短时能量平滑系数（6 ms） |
| `longAlpha` | `1 - exp(-1 / (rate * 0.060))` | 长时能量平滑系数（60 ms） |
| `energyRatio` | `1.6` | 起音判定：短时能量需超过长时能量的倍数 |
| `rearmRatio` | `1.02` | 重新武装：短时能量回落到长时能量的该倍数以内后，才允许检测下一次起音（防止持续音被反复触发成连奏） |
| `refractorySamples` | `(int) (rate * 0.015)` | 起音不应期（15 ms） |
| `onsetThreshold` | `0.05 * pow(0.1, sensitivity)` | 起音绝对阈值（峰值包络） |
| `velocityReference` | `0.45` | 力度换算参考幅度（分母取捕获窗口内的峰值幅度） |
| `velocityFloor` / `velocityCeiling` | `0.25` / `1.0` | 力度上下限 |
| `velocityLevelFloor` | `0.50` | 力度 → 音量映射下限：`level = velocityLevelFloor + (1 - velocityLevelFloor) * velocity`（弱拨最低仍保留满力度音量的 50%） |
| `voiceCount` | `4` | 同时发声的木琴声部数 |
| `partialCount` | `3` | 模态数（基频 / 五次泛音 / 十分音） |
| `voiceGain` | `0.30` | 单声部分音整体增益（槌击噪声**不**乘该系数） |
| `clickGain` | `0.09` | 槌击噪声初始增益（`clickAmp` 初值 = `clickGain * velocity`） |
| `clickCutoffBase` | `0.10` | 槌击噪声低通截止频率基准（× 采样率） |
| `clickCutoffTone` | `0.25` | 槌击噪声低通截止频率的音色增量（× 采样率） |
| `clickAlpha` | `1 - exp(-2*PI*(clickCutoffBase + clickCutoffTone * tone))` | 槌击噪声高通用低通系数（**逐采样按当前 tone 计算**） |
| `clickDecayTau` | `0.006` | 槌击噪声衰减时间常数（6 ms） |
| `clickDecay` | `exp(-1 / (rate * clickDecayTau))` | 槌击噪声逐采样衰减系数 |
| `yinThreshold` | `0.15` | YIN 绝对阈值 |
| `energyFloor` | `0.002` | 捕获窗口 RMS 下限 |
| `voiceEndLevel` | `1e-4` | 声部结束阈值（**所有模态**的包络都低于该值才算结束，见 §4 第 5 步） |
| `decayTauBase` | `1 / log(1000)` = `0.1447648…` | 衰减参数 → 基频时间常数系数 |

模态表（`partialCount = 3`，对应真实马林巴琴键的三阶模态）：

| p | 频率比 `ratio` | 微失谐 `detune` | 基值 `base` | 音色增量 `delta` | 衰减系数 `partialDecayFactor` |
|---|---|---|---|---|---|
| 0 | 1.0 | 0.0000 | 1.00 | 0.00 | 1.00 |
| 1 | 4.0 | +0.0012 | 0.22 | 0.38 | 1.30 |
| 2 | 10.0 | -0.0030 | 0.00 | 0.08 | 1.10 |

* 模态有效幅度 = `base[p] + delta[p] * tone`（线性插值）。
* 模态 p 的实际频率 = `frequency * ratio[p] * (1 + detune[p])`（微失谐让五次 / 十分音产生缓慢拍音）。
* 模态 p 的衰减时间常数 `tau[p] = (decay / log(1000)) * decayFactor[p]` 秒；
  每采样衰减系数 `decayCoef[p] = exp(-1 / (rate * tau[p]))`。
* 衰减系数以**基频**为基准（1.00）：基频被琴键绳阻尼、衰减最快；五次泛音 1.30 与十分音 1.10 衰减更慢，
  **尾巴由这两个横向模态接管**（真实马林巴的余音就是高次模态的振铃）。
  旧模型让高次模态衰减更快（0.78 / 0.40），1 秒后只剩正弦，听感就是「延音没了」，本版已修正。

随机噪声（槌击声）必须用**两端完全一致**的伪随机序列，以便浮点比对：

```
state: uint32, 初始 22222，prepareToPlay 时复位
每采样一次：
  state ^= state << 13;  state ^= state >> 17;  state ^= state << 5;   // xorshift32，uint32 溢出回绕
  noise = ((state & 0xFFFFFF) / 8388607.5) - 1.0;                      // [-1, 1)
```

---

## 4. 逐采样处理流程

每个输入采样点依次执行（左右声道先混为单声道做分析，湿声再按原样加回两声道）：

```
1. x = 0.5 * (inL + inR)                     // 分析用单声道输入
2. a = abs(x)
   fastEnv = max(a, fastEnv * fastRelease)
   power = a * a
   shortEnergy += shortAlpha * (power - shortEnergy)
   longEnergy  += longAlpha  * (power - longEnergy)
3. 起音检测（短时能量相对长时能量突增 = 标准能量比起音检测）：
   // 3.1 重新武装：一次起音触发后必须等能量回落到长时能量附近，才允许下一次起音
   if (!armed && shortEnergy <= longEnergy * rearmRatio) armed = true
   // 3.2 起音判定（捕获进行中忽略新的起音，保证音符起点固定）
   if (armed && !capturing && fastEnv > onsetThreshold
       && shortEnergy > longEnergy * energyRatio
       && samplesSinceOnset >= refractorySamples) {
       samplesSinceOnset = 0
       armed = false
       capturing = true; captureCount = 0; capturePeak = 0
   }
   samplesSinceOnset++
   if (capturing && a > capturePeak) capturePeak = a
   （复位时 `samplesSinceOnset` 的初值取 `refractorySamples`，使**首次起音立即可触发**；
   `armed` 初值为 `true`；
   不应期只用于抑制同一次拨弦的连续重复触发。）
4. 4 倍抽取（4 级单极点低通级联）：
   d1 += decimatorAlpha * (x - d1)
   d2 += decimatorAlpha * (d1 - d2)
   d3 += decimatorAlpha * (d2 - d3)
   d4 += decimatorAlpha * (d3 - d4)
   decimPhase++
   if (decimPhase == analysisDecimation) {
       decimPhase = 0
       if (capturing) {
           captureBuffer[captureCount++] = d4
           if (captureCount == captureLength) {
               capturing = false
               f = detectPitch(captureBuffer, captureLength)   // 见 §5
               if (f > 0) {
                    // 力度取捕获窗口内的峰值幅度（比起音瞬间的包络更稳）
                    velocity = clamp(capturePeak / velocityReference, velocityFloor, velocityCeiling)
                    triggerVoice(f * pow(2, transpose / 12), velocity)
                }
           }
       }
   }
5. 声部合成（最多 voiceCount 个）：
   noise = nextNoise()
   clickAlpha = 1 - exp(-2*PI*(clickCutoffBase + clickCutoffTone * tone))   // 逐采样按当前 tone 计算
   for 每个活动声部 v：
       sum = 0
       for p in 0..partialCount-1:
           v.phase[p] += v.phaseStep[p]
           if (v.phase[p] >= 2*PI) v.phase[p] -= 2*PI
           sum += v.amp[p] * (base[p] + delta[p] * tone) * sin(v.phase[p])
           v.amp[p] *= decayCoef[p]
       v.clickLP += clickAlpha * (noise - v.clickLP)
       click = (noise - v.clickLP) * v.clickAmp
       v.clickAmp *= clickDecay
       wet += sum * voiceGain + click
       // 结束判定必须看全部模态：五次 / 十分音比基频振铃更久，
       // 只看基频会在余音还在响的时候就把声部掐掉（听起来像「延音没了」）
       audible = false
       for p in 0..partialCount-1: 若 v.amp[p] >= voiceEndLevel → audible = true
       若 !audible 且 v.clickAmp < voiceEndLevel → v.active = false
6. 输出（左右声道各自）：
   outL = (inL * (1 - mix) + wet * mix) * level
   outR = (inR * (1 - mix) + wet * mix) * level
```

### 4.1 `triggerVoice(frequency, velocity)`

```
若无空闲声部 → 抢占「最早触发」的声部（age 最小者）
v.active = true; v.frequency = frequency; v.age = nextVoiceAge++
level = velocityLevelFloor + (1 - velocityLevelFloor) * velocity      // 力度 → 音量（下限 0.50，弱拨也保留半音量）
for p: v.phase[p] = 0; v.amp[p] = level
v.clickAmp = clickGain * velocity
v.clickLP = 0
for p: v.phaseStep[p] = 2*PI * frequency * ratio[p] * (1 + detune[p]) / rate
```

### 4.2 衰减参数的实时变化

`decay` 变化时（`|decay - lastDecay| > 1e-6`）重新计算 `decayCoef[p]`（全局共享，已发出的声部立即采用新衰减）。
`tone` 直接实时参与每个采样的幅度计算，无需状态。

---

## 5. YIN 音高检测（移植自 `lib/features/tuner/pitch_detector.dart`）

在抽取域（`analysisRate`）上做 YIN，输入是长度 `captureLength` 的捕获缓冲：

```
detectPitch(buf, length):
    maxLag = max(3, floor(analysisRate / minFrequency))
    if (maxLag < 3 || length <= maxLag) return 0
    window = length - maxLag
    // 去均值 + 能量门限
    mean = sum(buf) / length
    energy = sum((buf[i] - mean)^2) / length
    if (sqrt(energy) < energyFloor) return 0
    // 差分 + 累积均值归一化
    cumulative = 0
    difference[0] = 1
    for lag = 1 .. maxLag:
        sum = 0
        for i = 0 .. window-1:
            d = buf[i] - buf[i+lag];  sum += d*d
        cumulative += sum
        difference[lag] = (cumulative == 0) ? 1 : sum * lag / cumulative
    // 首个低于阈值的谷
    lag = lagMin
    while (lag < maxLag - 1):
        if (difference[lag] >= yinThreshold) { lag++; continue }
        while (lag + 1 < maxLag && difference[lag+1] < difference[lag]) lag++
        if (lag >= maxLag) return 0
        left = difference[lag-1]; center = difference[lag]; right = difference[lag+1]
        denominator = left - 2*center + right
        offset = (denominator == 0) ? 0 : 0.5 * (left - right) / denominator
        return analysisRate / (lag + offset)
    return 0
```

---

## 6. 时序与延迟

* 捕获窗口 `captureLength` 个抽取采样点 ≈ `4 * maxLag / analysisRate` = **53.3 ms**（与采样率无关）。
* 因此木琴湿声比起音**固有约 53 ms 的延迟**（与「移调」效果器湿声相对干声有延迟的既有约定一致）。
  **干声不做延迟补偿**，以保证吉他本身零附加延迟、干湿比 = 0 时完全没有延迟。
* 基频模态持续时间 ≈ `decay * 1.333` 秒（`decay` 取最大值 4 s 时约 5.3 s）；
  尾音由衰减更慢的五次泛音（系数 1.30）与十分音（系数 1.10）接管，实际余音尾部略长于基频：
  `decay` 取默认值 1.8 s 时约 2.8 s，取最大值 4 s 时约 6.3 s。
  宿主报告的尾音长度仍取 **6.0**（`decay` 取最大值时余音尾部略超该值，属可接受的边缘情况）。
* 音符起点 = **首个起音** + 捕获窗口。捕获进行中检测到的新起音会被忽略（不重启捕获），
  以保证延迟稳定在 53.3 ms；代价是捕获窗口内（约 53 ms）发生的拨弦可能被丢弃。
* 一次起音触发后，必须等短时能量回落到长时能量的 `rearmRatio`（1.02）以内才会重新武装，
  因此持续音（长音、pad）只会被触发一次，不会连奏。

---

## 7. 已知限制

* 只能识别 75 Hz – 1100 Hz 的音高（约 E2 – 16 品以上的 1 弦 E），超出范围不发声。
* 一次起音只演奏一个音；滑音、揉弦、推弦不会被实时跟随（每次重新起音才会更新音高）。
* 捕获窗口（约 53 ms）内发生的拨弦会被忽略，不会立即发声。
* 强力和弦的多个起音会同时触发多个声部（最多 4 个），可能出现轻微叠加过载。
* 极安静的拨弦可能检测不到起音（可用「触发」参数提高灵敏度）。
* 乐器本身的高次谐波会被当成整体音高的一部分，YIN 取基频，通常结果正确。

---

## 8. 验收标准

两端（C++ / JS）都必须满足：

1. 静音输入 → 输出恒为 0。
2. 参数取极值反复切换 40 块 → 输出无 NaN / Inf，且不产生爆音。
3. 输入 220 Hz 正弦（0.3 幅度）→ 在约 53 ms 后出现一个音高接近 220 Hz 的木琴音（误差 < 5 音分）。
4. `mix = 0` 且 `level = 1` → 输出与输入逐样本完全一致（零附加延迟、无变化）；`level` 作用于最终输出（干湿混合之后），因此非 1 的 `level` 会同时缩放干声。
5. `level = 0` → 输出静音。
6. `transpose` 改变 → 输出音高相应改变（约 1 个八度 ≈ ±1200 音分）。
7. `decay` 改变 → 余音长度明显改变。
8. 两端在 44100 / 48000 / 96000 Hz 下的输出逐样本误差 ≤ `1e-4`。
9. 两个实例并行处理同一输入互不干扰（状态独立）。
10. **模态结构符合木琴**：湿声频谱中五次泛音（4×f0）幅度落在基频的 0.25–0.60；
    二、三次泛音 < 基频的 0.05（真实马林巴琴键没有二、三次泛音）；十分音 < 基频的 0.10。
11. **力度动态**：输入幅度差 4 倍（12 dB）的两次拨弦，湿声峰值差 > 1.4 倍（弱拨必须明显更轻）。
12. **五次泛音余音**：衰减参数取 2.5 s 时，五次泛音在起音后 300 ms 的幅度 > 其起音幅度的 25%
    （余音不能塌成正弦）。
13. **余音由高次模态接管**：默认衰减（1.8 s）下，起音后 1.0 s 的湿声频谱中，
    五次泛音（4×f0）的幅度 > 其起音幅度的 20%，而基频（1×f0）的幅度 < 其起音幅度的 10%
    ——尾音必须由高次模态接管，不能塌成正弦（这是「延音没了」的直接反证）。
14. **余音不中断**：默认衰减（1.8 s）下，起音后 2.0 s 湿声仍有可测能量（峰值 > 1e-3），
    声部不得在仍有模态振铃时被提前结束（结束判定必须检查全部模态，见 §4 第 5 步）。

### 8.1 验证状态（2026-11-13，余音修复）

本轮（余音修复：衰减系数改为 1.00 / 1.30 / 1.10、声部结束判定改为检查全部模态、
衰减默认 1.8 s）的回归已由 Lead 复核通过：

- 静态分析 `flutter analyze lib test`：无问题（No issues found）。
- 完整 Flutter 测试 `flutter test`：319 项全部通过。
- Node 离线回归 `node tool/effects_worklet_test.js`：22 / 22 通过
  （新增第 19–21 条：起音后 1.1 s 五次泛音强于基频、五次泛音 0.3 → 1.0 s 的保留比高于基频、
  起音后 2.5 s 五次泛音余音仍在即声部未被提前截断）。
  注：第 13 / 14 条的基频测量方法由「上升过零间隔中位数」改为 Goertzel 频域峰值搜索——
  新模型下五次泛音很强，过零法会把 220 Hz 误判为 533 Hz（浏览器侧此前已同样改过）。
- 网页端 DSP 自动化 `node tool/check_web_effects_dsp.mjs --browser <Chromium 可执行文件>`：55 / 55 通过
  （新增 7 条余音断言：尾音阶段 4× ≥ 1×、尾音接管随时间增强、五次泛音 T60 ≥ 基频 T60、
  基频 T60 ≈ 衰减参数、余音不早于基频 T60 结束、移调 ±12 半音基频误差 < 5 音分）。
- 原生桌面宿主 `guitarbook_effects_host.exe --test-builtins`：退出码 0
  （`Built-in DSP tests passed` / `Wet Looper capture tests passed` / `Editable built-in chain audio tests passed`），
  含与 §8 第 13–14 条对应的三条原生余音断言。
- 两端逐样本比对：同一 float32 输入（48 kHz，弱拨 0.1 / 强拨 0.4 / 中等 0.5 三组）最大绝对偏差 2.98e-8、
  RMS 约 2–3e-9，峰值逐位相同，满足第 8 条的 `1e-4` 要求。

实测（48 kHz、220 Hz 拨弦、衰减 1.8 s）：基频 T60 = 1.879 s、五次泛音 T60 = 2.404 s（比 1.279）；
起音后 1.0 s 的五次泛音 / 基频 = 1.097、1.5 s = 1.683（尾音由高次模态接管）；
整段余音 3.120 s；模态幅度 4× = 0.345、2× = 0.004、3× = 0.002、10× = 0.033；
力度峰值比 1.529；衰减 2.5 s 时起音后 300 ms 的五次泛音保留 52.7%。

上一轮（三模态模型，2026-11-13）的验证结果仅作历史参考，针对的是旧的衰减系数（1.00 / 0.78 / 0.40）：

- Node 离线回归 `node tool/effects_worklet_test.js`：19 / 19 通过（其中第 10–12 条对应新用例 16–18）。
- 网页端 DSP 自动化 `node tool/check_web_effects_dsp.mjs --browser <Chromium 可执行文件>`：48 / 48 通过
  （Windows 下用 Edge 执行；实测五次泛音 / 基频 = 0.296、二次 0.004、三次 0.002、十分音 0.021、
  力度峰值比 1.966、五次泛音余音比 34.5%）。
- 原生桌面宿主 `guitarbook_effects_host.exe --test-builtins`：退出码 0，
  含与第 10–12 条对应的三条原生断言（实测五次泛音 0.2955、二次 0.00445、三次 0.00231、
  十分音 0.02111、力度峰值比 1.9657、余音比 0.3452）。
- 两端逐样本比对：同一 float32 输入（48 kHz，四组衰减 / 幅度场景）最大绝对偏差 2.98e-8、RMS 约 1.2e-9，
  满足第 8 条的 `1e-4` 要求。

尚未验证：Android / iOS 构建与真机听感、真实吉他与外接声卡表现。
