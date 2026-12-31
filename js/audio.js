/* SolsticeOS — Sol.Audio (Backend 4)
   Lazy AudioContext: created only inside ensure(), which callers invoke
   from user-gesture handlers (Play buttons, key presses, taps).
   note()/drum() accept an explicit ctx+dest so the DAW can render the
   exact same sounds into an OfflineAudioContext for WAV export. */
(function () {
  'use strict';
  var Sol = (window.Sol = window.Sol || {});

  var liveCtx = null;      // the one live AudioContext, or null until ensure()
  var master = null;       // master GainNode -> compressor -> destination
  var volume = 0.8;        // 0..1, applied to master when it exists
  var liveSources = new Set(); // sounding sources on the live ctx (for stopAll)
  var noiseBuffers = (typeof WeakMap === 'function') ? new WeakMap() : null;

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  /* Create (once) and resume the live context. MUST be called from a
     user gesture the first time, or the browser keeps it suspended. */
  function ensure() {
    if (!liveCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      liveCtx = new AC();
      master = liveCtx.createGain();
      master.gain.value = volume;
      var comp = null;
      try {
        comp = liveCtx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 24;
        comp.ratio.value = 6;
        comp.attack.value = 0.003;
        comp.release.value = 0.18;
      } catch (e) { comp = null; }
      if (comp) { master.connect(comp); comp.connect(liveCtx.destination); }
      else master.connect(liveCtx.destination);
    }
    if (liveCtx.state === 'suspended' && liveCtx.resume) {
      var p = liveCtx.resume();
      if (p && p.catch) p.catch(function () { /* stays suspended until a gesture */ });
    }
    return liveCtx;
  }

  function now() { return liveCtx ? liveCtx.currentTime : 0; }

  function setVolume(v) {
    volume = clamp(Number(v) || 0, 0, 1);
    if (master && liveCtx) {
      master.gain.setTargetAtTime(volume, liveCtx.currentTime, 0.02);
    }
    return volume;
  }

  /* Stop every source currently sounding on the live context.
     Already-scheduled future notes are stopped too (they are tracked
     from the moment note()/drum() creates them). */
  function stopAll() {
    var t = liveCtx ? liveCtx.currentTime : 0;
    liveSources.forEach(function (src) {
      try { src.stop(t); } catch (e) { /* already stopped */ }
    });
    liveSources.clear();
  }

  function track(ctx, src) {
    if (ctx !== liveCtx) return; // offline renders are not stoppable live sources
    liveSources.add(src);
    src.onended = function () { liveSources.delete(src); };
  }

  function resolveCtxDest(opts) {
    var ctx = (opts && opts.ctx) || liveCtx || ensure();
    if (!ctx) return null;
    var dest = (opts && opts.dest) || (ctx === liveCtx ? master : ctx.destination);
    return { ctx: ctx, dest: dest };
  }

  function noiseBuffer(ctx) {
    if (noiseBuffers && noiseBuffers.has(ctx)) return noiseBuffers.get(ctx);
    var len = Math.max(1, Math.floor(ctx.sampleRate * 1));
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    if (noiseBuffers) noiseBuffers.set(ctx, buf);
    return buf;
  }

  function noiseSource(ctx) {
    var src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    src.loop = true;
    return src;
  }

  /* ADSR gain envelope: fast attack, decay to sustain, release tail.
     Returns the GainNode; caller connects source -> [filter] -> env -> dest. */
  function adsr(ctx, time, dur, peak, sustainRatio) {
    var g = ctx.createGain();
    var attack = Math.min(0.01, dur * 0.1);
    var decay = Math.min(0.09, dur * 0.3);
    var release = Math.min(0.12, Math.max(0.03, dur * 0.35));
    var sustain = peak * (sustainRatio == null ? 0.55 : sustainRatio);
    var sustainEnd = Math.max(time + attack + decay, time + dur - release);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), time + attack);
    g.gain.exponentialRampToValueAtTime(Math.max(sustain, 0.0002), time + attack + decay);
    g.gain.setValueAtTime(Math.max(sustain, 0.0002), sustainEnd);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    return g;
  }

  function midiToFreq(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }

  /* note({midi|freq, time, dur, type, gain, cutoff, ctx, dest})
     time is an absolute time on ctx (default: ctx.currentTime).
     Returns the oscillator node, or null if no audio is available. */
  function note(opts) {
    opts = opts || {};
    var cd = resolveCtxDest(opts);
    if (!cd) return null;
    var ctx = cd.ctx;
    var time = (opts.time != null) ? opts.time : ctx.currentTime;
    var dur = Math.max(0.03, opts.dur != null ? opts.dur : 0.3);
    var freq = opts.freq != null ? opts.freq
      : midiToFreq(opts.midi != null ? opts.midi : 69);
    var peak = clamp(opts.gain != null ? opts.gain : 0.22, 0, 1);
    var type = opts.type || 'triangle';

    var osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, time);
    if (opts.detune) osc.detune.setValueAtTime(opts.detune, time);

    var filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(
      clamp(opts.cutoff != null ? opts.cutoff : 6000, 40, 18000), time);
    filter.Q.value = opts.resonance != null ? opts.resonance : 0.7;

    var env = adsr(ctx, time, dur, peak, opts.sustain);
    osc.connect(filter);
    filter.connect(env);
    env.connect(cd.dest);
    track(ctx, osc);
    osc.start(time);
    osc.stop(time + dur + 0.05);
    return osc;
  }

  /* drum(type, time, gain, ctx, dest)
     Also accepts drum({type, time, gain, ctx, dest}).
     Types: kick, snare, hat, openhat, clap, tom. */
  function drum(type, time, gain, ctxArg, destArg) {
    var opts = {};
    if (type && typeof type === 'object') {
      opts = type;
      type = opts.type;
      time = opts.time; gain = opts.gain; ctxArg = opts.ctx; destArg = opts.dest;
    }
    var cd = resolveCtxDest({ ctx: ctxArg, dest: destArg });
    if (!cd) return null;
    var ctx = cd.ctx, dest = cd.dest;
    var t = (time != null) ? time : ctx.currentTime;
    var g = clamp(gain != null ? gain : 0.8, 0, 1.5);

    function percEnv(peak, dur) {
      var env = ctx.createGain();
      env.gain.setValueAtTime(Math.max(peak, 0.0002), t);
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      env.connect(dest);
      return env;
    }
    function oscHit(oscType, f0, f1, peak, dur) {
      var osc = ctx.createOscillator();
      osc.type = oscType;
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur * 0.8);
      osc.connect(percEnv(peak, dur));
      track(ctx, osc);
      osc.start(t); osc.stop(t + dur + 0.05);
      return osc;
    }
    function noiseHit(filterType, freq, q, peak, dur) {
      var src = noiseSource(ctx);
      var f = ctx.createBiquadFilter();
      f.type = filterType; f.frequency.value = freq; f.Q.value = q;
      src.connect(f);
      f.connect(percEnv(peak, dur));
      track(ctx, src);
      src.start(t); src.stop(t + dur + 0.05);
      return src;
    }

    switch (String(type || '').toLowerCase()) {
      case 'kick':
        oscHit('sine', 150, 42, 0.95 * g, 0.26);
        noiseHit('highpass', 1200, 0.7, 0.12 * g, 0.02); // beater click
        break;
      case 'snare':
        noiseHit('bandpass', 1900, 0.8, 0.55 * g, 0.16);
        oscHit('triangle', 195, 150, 0.35 * g, 0.09);
        break;
      case 'hat':
      case 'closedhat':
        noiseHit('highpass', 7500, 0.7, 0.32 * g, 0.055);
        break;
      case 'openhat':
        noiseHit('highpass', 7200, 0.7, 0.3 * g, 0.38);
        break;
      case 'clap': {
        // Three quick noise bursts + a tail, through a bandpass.
        var src = noiseSource(ctx);
        var f = ctx.createBiquadFilter();
        f.type = 'bandpass'; f.frequency.value = 1250; f.Q.value = 1.6;
        var env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t);
        [0, 0.018, 0.036].forEach(function (off) {
          env.gain.exponentialRampToValueAtTime(Math.max(0.0001, 0.5 * g), t + off + 0.004);
          env.gain.exponentialRampToValueAtTime(Math.max(0.0001, 0.08 * g), t + off + 0.016);
        });
        env.gain.exponentialRampToValueAtTime(Math.max(0.0001, 0.34 * g), t + 0.05);
        env.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
        src.connect(f); f.connect(env); env.connect(dest);
        track(ctx, src);
        src.start(t); src.stop(t + 0.3);
        break;
      }
      case 'tom':
        oscHit('sine', 132, 68, 0.7 * g, 0.3);
        break;
      default:
        return null;
    }
    return true;
  }

  Sol.Audio = {
    ensure: ensure,
    now: now,
    setVolume: setVolume,
    stopAll: stopAll,
    note: note,
    drum: drum,
    midiToFreq: midiToFreq,
    get master() { return master; },
    get ctx() { return liveCtx; },
    get volume() { return volume; }
  };
})();
