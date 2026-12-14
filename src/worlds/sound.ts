import type { WeatherMode } from '../../shared/interaction';

type Ambience = WeatherMode | 'galaxy';
type Cue = 'bell' | 'door' | 'thunder';

/** 合成一个场景的声音，持续音和短促提示音共用音量控制和回收路径。 */
function createMix(ctx: AudioContext, mode: Ambience) {
  const output = ctx.createGain();
  output.connect(ctx.destination);
  output.gain.setValueAtTime(0, ctx.currentTime);
  output.gain.linearRampToValueAtTime(0.55, ctx.currentTime + 0.4);
  const sources = new Set<AudioScheduledSourceNode>();
  let noise: AudioBuffer | undefined;
  let birds: number | undefined;

  /** 用平滑包络避免短音起止时产生爆音，播放完即移出记录。 */
  function play(source: AudioScheduledSourceNode, node: AudioNode, volume: number, duration = 0, delay = 0): GainNode {
    const gain = ctx.createGain();
    node.connect(gain).connect(output);
    const start = ctx.currentTime + delay;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + (duration > 1 ? 0.24 : 0.012));
    sources.add(source);
    source.onended = () => sources.delete(source);
    source.start(start);
    if (duration) {
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      source.stop(start + duration);
    }
    return gain;
  }

  /** 用低频振荡缓慢改变响度，模拟阵风、远车和太空底音。 */
  function pulse(gain: GainNode, rate: number, depth: number): void {
    const wave = ctx.createOscillator();
    wave.frequency.value = rate;
    const amount = ctx.createGain();
    amount.gain.value = depth;
    wave.connect(amount).connect(gain.gain);
    sources.add(wave);
    wave.start();
  }

  /** 纯音叠加少量泛音，用于门铃、车铃和宇宙氛围。 */
  function tone(hz: number, volume: number, duration = 0, delay = 0): GainNode {
    const wave = ctx.createOscillator();
    wave.frequency.value = hz;
    return play(wave, wave, volume, duration, delay);
  }

  /** 复用本地生成的噪声片段，通过不同频段区分雨丝、树叶和闷雷。 */
  function rustle(hz: number, volume: number, duration = 0, delay = 0): GainNode {
    if (!noise) {
      noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    const source = ctx.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = hz < 200 ? 'lowpass' : 'bandpass';
    filter.frequency.value = hz;
    source.connect(filter);
    return play(source, filter, volume, duration, delay);
  }

  /** 晴天偶尔传来两声短促鸟鸣，避免持续高音。 */
  function chirp(): void {
    if (ctx.state !== 'running') return;
    for (const delay of [0, 0.21]) {
      const wave = ctx.createOscillator();
      const start = ctx.currentTime + delay;
      wave.frequency.setValueAtTime(1600 + delay * 900, start);
      wave.frequency.linearRampToValueAtTime(2300, start + 0.1);
      play(wave, wave, 0.018, 0.18, delay);
    }
  }

  if (mode === 'galaxy') {
    pulse(tone(65.4, 0.032), 0.065, 0.012);
    tone(98, 0.013);
  } else if (mode === 'clear') {
    pulse(rustle(740, 0.055), 0.11, 0.022);
    birds = window.setInterval(chirp, 9800);
  } else if (mode === 'windy') {
    pulse(rustle(460, 0.15), 0.13, 0.085);
    pulse(rustle(3700, 0.055), 0.29, 0.038);
  } else {
    rustle(2350, 0.12);
    // 让远处的引擎和轮胎声一起接近、远去。
    pulse(rustle(380, 0.14), 0.076, 0.125);
    pulse(tone(108, 0.012), 0.076, 0.011);
  }

  /** 为车铃加一声金属泛音，开门用两音，远雷稍晚于闪光。 */
  function cue(kind: Cue): void {
    if (kind === 'thunder') {
      rustle(125, 1.6, 3.7, 0.55);
      rustle(85, 1.1, 3.2, 1.1);
    } else if (kind === 'bell') {
      tone(1320, 0.12, 0.84);
      tone(2112, 0.048, 0.43);
    } else {
      tone(784, 0.11, 0.45);
      tone(587, 0.09, 0.54, 0.17);
    }
  }

  /** 停止全部循环及尚未发声的延时音。 */
  function stop(): void {
    window.clearInterval(birds);
    output.disconnect();
    sources.forEach((source) => source.stop());
    sources.clear();
  }
  return { cue, stop };
}

/** 每次进入世界默认静音，只有主动点击才申请音频上下文。 */
export function bindSound(button: HTMLButtonElement, initial: Ambience, signal: AbortSignal) {
  let mode = initial;
  let ctx: AudioContext | undefined;
  let mix: ReturnType<typeof createMix> | undefined;
  const events = { signal };

  /** 静音和卸载立即释放音源，恢复前台不会重新打开已关闭的声音。 */
  function close(): void {
    mix?.stop();
    mix = undefined;
    if (ctx) void ctx.close().catch(() => {});
    ctx = undefined;
    button.textContent = '声音关';
    button.setAttribute('aria-pressed', 'false');
  }

  /** 浏览器拒绝播放时保留重试入口，过期请求不能影响新场景。 */
  async function toggle(): Promise<void> {
    if (ctx) return close();
    let current: AudioContext | undefined;
    try {
      current = ctx = new AudioContext();
      button.textContent = '声音开';
      button.setAttribute('aria-pressed', 'true');
      await current.resume();
      if (ctx !== current) return;
      mix = createMix(current, mode);
      if (document.hidden) visibility();
    } catch {
      if (ctx !== current) return;
      close();
      button.textContent = '重试声音';
    }
  }

  /** 后台暂停音频时钟，返回前台仅恢复本次已开启的音频。 */
  function visibility(): void {
    const current = ctx;
    if (!current) return;
    void (document.hidden ? current.suspend() : current.resume()).catch(() => {
      if (ctx === current) close();
    });
  }

  /** 切换天气时只重建当前声部，不重复申请上下文。 */
  function setMode(next: Ambience): void {
    if (mode === next) return;
    mode = next;
    if (!ctx || !mix) return;
    mix.stop();
    mix = createMix(ctx, mode);
  }

  close();
  button.addEventListener('click', toggle, events);
  document.addEventListener('visibilitychange', visibility, events);
  signal.addEventListener('abort', close, { once: true });
  return { setMode, cue: (kind: Cue) => mix?.cue(kind) };
}
