(() => {
  const ICON_PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l11.02-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z"/></svg>';
  const ICON_PAUSE = '<svg viewBox="0 0 24 24"><rect x="6" y="4" width="4.5" height="16" rx="1.4"/><rect x="13.5" y="4" width="4.5" height="16" rx="1.4"/></svg>';

  const scrollBar = document.getElementById('scroll-bar');
  const gallery = document.getElementById('gallery');
  const emptyEl = document.getElementById('empty');
  const searchEl = document.getElementById('search');
  const searchClearEl = document.getElementById('search-clear');
  const countEl = document.getElementById('count');
  const blindToggle = document.getElementById('blind-toggle');
  const shuffleBtn = document.getElementById('shuffle-btn');
  const stopBtn = document.getElementById('stop-btn');
  const legendEl = document.getElementById('legend');

  const dock = document.getElementById('dock');
  const dockPlay = document.getElementById('dock-play');
  const dockTrack = document.getElementById('dock-track');
  const dockText = document.getElementById('dock-text');
  const dockBar = document.getElementById('dock-bar');
  const dockFill = document.getElementById('dock-fill');
  const dockTime = document.getElementById('dock-time');
  const dockSwitch = document.getElementById('dock-switch');
  const dockClose = document.getElementById('dock-close');

  const statPairs = document.getElementById('stat-pairs');
  if (statPairs) statPairs.textContent = SAMPLES.length;

  // Spotlight benchmark tabs
  document.querySelectorAll('.spot-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.panel;
      document.querySelectorAll('.spot-tab').forEach(t => {
        const active = t === tab;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      document.querySelectorAll('.spot-panel').forEach(p => {
        p.classList.toggle('active', p.id === target);
      });
    });
  });

  // BibTeX copy
  const copyBibBtn = document.getElementById('copy-bib');
  const bibPre = document.getElementById('bibtex-code');
  if (copyBibBtn && bibPre) {
    copyBibBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(bibPre.textContent.trim());
        copyBibBtn.textContent = 'Copied ✓';
        setTimeout(() => { copyBibBtn.textContent = 'Copy BibTeX'; }, 1800);
      } catch {
        copyBibBtn.textContent = 'Select & Copy';
      }
    });
  }

  let playbackRate = 1;
  let blindMode = false;
  let activeController = null;
  let chainState = null;
  let cardControllers = [];
  let order = SAMPLES.map((_, i) => i);
  let rafId = null;

  // Web Audio API (real-time live spectrum/energy when served over HTTP/HTTPS; graceful fallback on file://)
  let sharedAudioCtx = null;
  const CAN_USE_WEBAUDIO = window.location.protocol !== 'file:' && Boolean(window.AudioContext || window.webkitAudioContext);

  function getAudioCtx() {
    if (!CAN_USE_WEBAUDIO) return null;
    if (!sharedAudioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      sharedAudioCtx = new Ctx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  }

  function attachAnalyser(tc) {
    if (tc.analyser || tc.analyserFailed || !CAN_USE_WEBAUDIO) return;
    try {
      const ctx = getAudioCtx();
      if (!ctx) return;
      const src = ctx.createMediaElementSource(tc.audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      src.connect(analyser);
      analyser.connect(ctx.destination);
      tc.analyser = analyser;
      tc.freqData = new Uint8Array(analyser.frequencyBinCount);
    } catch {
      tc.analyserFailed = true;
    }
  }

  const fmt = t => {
    if (!isFinite(t) || t < 0) t = 0;
    return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  };

  const esc = s => String(s).replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));

  const PALETTES = {
    ref: {
      top: ['#c084fc', '#f472b6'],
      idle: 'rgba(192,132,252,0.22)',
      hover: 'rgba(216,180,254,0.52)',
      glow: 'rgba(232,121,249,0.55)',
      beam: '#f5d0fe',
      dock: '#e879f9',
    },
    a: {
      top: ['#60a5fa', '#93c5fd'],
      idle: 'rgba(148,163,184,0.24)',
      hover: 'rgba(96,165,250,0.5)',
      glow: 'rgba(96,165,250,0.5)',
      beam: '#bfdbfe',
      dock: '#93c5fd',
    },
    b: {
      top: ['#2dd4bf', '#38bdf8', '#34d399'],
      idle: 'rgba(45,212,191,0.22)',
      hover: 'rgba(45,212,191,0.54)',
      glow: 'rgba(45,212,191,0.62)',
      beam: '#99f6e4',
      dock: '#2dd4bf',
    },
    blind: {
      top: ['#a78bfa', '#818cf8'],
      idle: 'rgba(167,139,250,0.22)',
      hover: 'rgba(167,139,250,0.52)',
      glow: 'rgba(167,139,250,0.56)',
      beam: '#ddd6fe',
      dock: '#c4b5fd',
    },
  };

  function drawWave(canvas, peaks, progress, hoverFrac, theme, isPlaying, liveFreq, nowMs) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssH = rect.height || 78;
    const w = Math.max(260, Math.round((rect.width || 460) * dpr));
    const h = Math.round(cssH * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    const pal = PALETTES[theme] || PALETTES.a;
    const midY = h * 0.56;
    const maxUp = h * 0.44;
    const maxDown = h * 0.30;

    // Subtle acoustic horizon & grid lines
    ctx.save();
    ctx.strokeStyle = 'rgba(148,163,184,0.09)';
    ctx.lineWidth = 1 * dpr;
    [0.25, 0.5, 0.75].forEach(r => {
      const gx = Math.round(w * r) + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, 4 * dpr);
      ctx.lineTo(gx, h - 4 * dpr);
      ctx.stroke();
    });
    ctx.strokeStyle = 'rgba(148,163,184,0.16)';
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();
    ctx.restore();

    const n = peaks.length;
    const gap = Math.max(1.4 * dpr, (w / n) * 0.28);
    const barW = Math.max(1.8 * dpr, (w - gap * (n - 1)) / n);

    // Active horizontal gradient
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    if (pal.top.length === 3) {
      grad.addColorStop(0, pal.top[0]);
      grad.addColorStop(0.55, pal.top[1]);
      grad.addColorStop(1, pal.top[2]);
    } else {
      grad.addColorStop(0, pal.top[0]);
      grad.addColorStop(1, pal.top[1]);
    }

    // Live audio energy (from Web Audio AnalyserNode when available)
    let liveEnergy = 0;
    if (isPlaying && liveFreq && liveFreq.length) {
      let sum = 0;
      const bins = Math.min(48, liveFreq.length);
      for (let k = 0; k < bins; k++) sum += liveFreq[k];
      liveEnergy = sum / (bins * 255);
    }

    const headIdx = progress * n;
    const tSec = nowMs * 0.001;

    // Subtle glowing radial energy aura around the playhead when playing
    if (isPlaying && progress > 0 && progress < 1) {
      const px = w * progress;
      const curBin = Math.min(n - 1, Math.max(0, Math.floor(headIdx)));
      const localAmp = Math.max(peaks[curBin] || 0.2, liveEnergy * 1.4);
      const rad = (28 + localAmp * 34) * dpr;
      const aura = ctx.createRadialGradient(px, midY, 0, px, midY, rad);
      aura.addColorStop(0, pal.glow);
      aura.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = aura;
      ctx.fillRect(px - rad, 0, rad * 2, h);
    }

    for (let i = 0; i < n; i++) {
      const frac = (i + 0.5) / n;
      let amp = Math.pow(Math.min(1, Math.max(0.03, peaks[i])), 0.78);

      // Dynamic motion while playing
      if (isPlaying) {
        const dist = Math.abs(i - headIdx);
        const proximity = Math.exp(-(dist * dist) / 26); // bell around playhead
        let specBoost = 0;
        if (liveFreq && liveFreq.length) {
          const bin = Math.min(liveFreq.length - 1, Math.floor((i / n) * 44));
          specBoost = (liveFreq[bin] / 255) * 0.42;
        }
        const waveOsc = 0.5 + 0.5 * Math.sin(tSec * 12.5 - i * 0.55);
        const microOsc = 0.5 + 0.5 * Math.cos(tSec * 19.0 + i * 0.9);
        const livePulse = proximity * (0.18 + 0.34 * waveOsc + liveEnergy * 0.55);
        const ambientMotion = frac <= progress
          ? (0.04 + specBoost * 0.35 + 0.06 * microOsc) * amp
          : 0;
        amp = Math.min(1.06, amp * (1 + livePulse) + ambientMotion);
      }

      const upH = Math.max(3 * dpr, amp * maxUp);
      const downH = Math.max(2 * dpr, amp * maxDown);
      const x = i * (barW + gap);
      const r = Math.min(barW / 2, 3 * dpr);

      const isPlayed = frac <= progress;
      const isHovered = hoverFrac !== null && frac <= hoverFrac;

      // Upper main bar
      ctx.fillStyle = isPlayed ? grad : (isHovered ? pal.hover : pal.idle);
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, midY - upH, barW, upH, [r, r, 0, 0]);
      else ctx.rect(x, midY - upH, barW, upH);
      ctx.fill();

      // Mirror reflection below center axis
      ctx.save();
      ctx.globalAlpha = isPlayed ? 0.38 : (isHovered ? 0.24 : 0.16);
      ctx.fillStyle = isPlayed ? grad : (isHovered ? pal.hover : pal.idle);
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, midY + 1 * dpr, barW, downH, [0, 0, r, r]);
      else ctx.rect(x, midY + 1 * dpr, barW, downH);
      ctx.fill();
      ctx.restore();

      // Luminous peak cap on bars right near the active playhead
      if (isPlaying && Math.abs(i - headIdx) < 4.5) {
        const capAlpha = Math.max(0, 1 - Math.abs(i - headIdx) / 4.5);
        ctx.save();
        ctx.globalAlpha = capAlpha * 0.95;
        ctx.fillStyle = pal.beam;
        ctx.fillRect(x, midY - upH - 2 * dpr, barW, 2 * dpr);
        ctx.restore();
      }
    }

    // Playhead laser beam
    if (progress > 0 && progress < 1) {
      const px = Math.min(w - 2 * dpr, Math.max(1 * dpr, w * progress));
      ctx.save();
      ctx.shadowColor = pal.glow;
      ctx.shadowBlur = (isPlaying ? 12 : 4) * dpr;
      ctx.fillStyle = pal.beam;
      ctx.fillRect(px - 0.9 * dpr, 4 * dpr, 1.8 * dpr, h - 8 * dpr);
      // Glowing node dot on center axis
      ctx.beginPath();
      ctx.arc(px, midY, (isPlaying ? 3.8 : 2.6) * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Hover seek line
    if (hoverFrac !== null) {
      ctx.fillStyle = 'rgba(248,250,252,0.45)';
      ctx.fillRect(w * hoverFrac, 3 * dpr, 1 * dpr, h - 6 * dpr);
    }
  }

  function startAnimLoop() {
    if (rafId !== null) return;
    const tick = now => {
      if (!activeController || activeController.audio.paused) {
        rafId = null;
        return;
      }
      if (activeController.analyser && activeController.freqData) {
        activeController.analyser.getByteFrequencyData(activeController.freqData);
      }
      activeController.redraw(now);
      updateDock();
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function stopAnimLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function stopAll(hideDock = true) {
    chainState = null;
    stopAnimLoop();
    cardControllers.forEach(cc => {
      cc.setCompareRunning(false);
      cc.allTracks().forEach(tc => tc.stop());
    });
    activeController = null;
    if (hideDock) dock.classList.remove('show');
  }

  function updateDock() {
    if (!activeController) {
      dock.classList.remove('show');
      return;
    }
    const tc = activeController;
    const cc = tc.cardCtrl;
    const pal = PALETTES[tc.getTheme()] || PALETTES.a;
    dock.classList.add('show');
    dockPlay.innerHTML = tc.audio.paused ? ICON_PLAY : ICON_PAUSE;
    dockTrack.textContent = tc.getDisplayName();
    dockTrack.style.color = pal.dock;
    dockText.textContent = cc.sample.text;
    const dur = tc.audio.duration || tc.data.duration;
    const frac = dur ? Math.min(1, tc.audio.currentTime / dur) : 0;
    dockFill.style.width = `${(frac * 100).toFixed(2)}%`;
    dockTime.textContent = `${fmt(tc.audio.currentTime)} / ${fmt(dur)}`;
    dockSwitch.style.display = tc.isRef ? 'none' : '';
  }

  function createTrackController(cc, data, kind, origIdx) {
    const isRef = kind === 'ref';
    const box = document.createElement('div');
    box.className = 'track';
    const dlName = isRef ? 'reference.wav' : (origIdx === 1 ? 'grpo.wav' : 'base.wav');
    box.innerHTML = `
      <div class="track-top">
        <div class="track-label">
          <span class="track-tag"></span>
          <span class="track-name"></span>
          <span class="live-bars" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
        </div>
        <span class="dur-badge">${data.duration.toFixed(1)}s</span>
      </div>
      <div class="wave-box">
        <canvas class="wave" aria-label="Dynamic audio waveform"></canvas>
        <div class="wave-tip">0:00</div>
      </div>
      <div class="controls">
        <button class="play" type="button" aria-label="Play audio">${ICON_PLAY}</button>
        <span class="time">0:00 / ${fmt(data.duration)}</span>
        <div class="progress-rail" role="slider" aria-label="Seek audio">
          <div class="progress-fill"></div>
        </div>
        <a class="download" href="${esc(data.url)}" download="${dlName}" title="Download WAV">↓ WAV</a>
      </div>
      <div class="status" aria-live="polite"></div>
    `;

    const audio = new Audio();
    audio.preload = 'none';
    audio.src = data.url;

    const canvas = box.querySelector('.wave');
    const tip = box.querySelector('.wave-tip');
    const playBtn = box.querySelector('.play');
    const timeEl = box.querySelector('.time');
    const rail = box.querySelector('.progress-rail');
    const fill = box.querySelector('.progress-fill');
    const statusEl = box.querySelector('.status');
    const tagEl = box.querySelector('.track-tag');
    const nameEl = box.querySelector('.track-name');

    let hoverFrac = null;
    let pendingFrac = null;

    const tc = {
      isRef,
      origIdx,
      slotPos: origIdx,
      data,
      el: box,
      audio,
      cardCtrl: cc,
      analyser: null,
      freqData: null,
      analyserFailed: false,
      getTheme() {
        if (isRef) return 'ref';
        if (blindMode && !cc.revealed) return 'blind';
        return origIdx === 1 ? 'b' : 'a';
      },
      getDisplayName() {
        if (isRef) return 'Reference Audio';
        if (blindMode && !cc.revealed) return `Candidate ${tc.slotPos + 1}`;
        return origIdx === 1 ? 'Qwen3-TTS + GRPO' : 'Qwen3-TTS Base';
      },
      applyVisualMode() {
        const theme = tc.getTheme();
        box.classList.remove('role-ref', 'role-a', 'role-b', 'blind-track');
        if (theme === 'ref') {
          box.classList.add('role-ref');
          tagEl.textContent = 'REF';
          nameEl.textContent = 'Reference Audio';
        } else if (theme === 'blind') {
          box.classList.add('blind-track');
          tagEl.textContent = `C${tc.slotPos + 1}`;
          nameEl.textContent = `Candidate ${tc.slotPos + 1}`;
        } else if (origIdx === 1) {
          box.classList.add('role-b');
          tagEl.textContent = 'GRPO';
          nameEl.textContent = 'Qwen3-TTS + GRPO';
        } else {
          box.classList.add('role-a');
          tagEl.textContent = 'BASE';
          nameEl.textContent = 'Qwen3-TTS Base';
        }
        tc.redraw(performance.now());
        if (activeController === tc) updateDock();
      },
      redraw(nowMs = performance.now()) {
        const dur = audio.duration || data.duration;
        const frac = dur ? Math.min(1, audio.currentTime / dur) : 0;
        const playing = !audio.paused && activeController === tc;
        drawWave(canvas, data.peaks, frac, hoverFrac, tc.getTheme(), playing, tc.freqData, nowMs);
        fill.style.width = `${(frac * 100).toFixed(2)}%`;
        timeEl.textContent = `${fmt(audio.currentTime)} / ${fmt(dur)}`;
      },
      async play(fromStart = false) {
        if (activeController && activeController !== tc) {
          activeController.pause();
        }
        if (fromStart && audio.readyState) audio.currentTime = 0;
        activeController = tc;
        audio.playbackRate = playbackRate;
        attachAnalyser(tc);
        playBtn.classList.add('loading');
        statusEl.textContent = '';
        try {
          await audio.play();
          startAnimLoop();
        } catch {
          playBtn.classList.remove('loading');
          statusEl.textContent = 'Unable to play audio. Try downloading the WAV.';
        }
      },
      pause() {
        audio.pause();
        if (activeController === tc) stopAnimLoop();
      },
      stop() {
        audio.pause();
        if (audio.readyState) audio.currentTime = 0;
        box.classList.remove('playing');
        cc.card.classList.remove('active-card');
        playBtn.classList.remove('loading');
        playBtn.innerHTML = ICON_PLAY;
        tc.redraw(performance.now());
      },
      seek(frac) {
        frac = Math.max(0, Math.min(1, frac));
        if (audio.readyState) audio.currentTime = frac * (audio.duration || data.duration);
        else { pendingFrac = frac; audio.load(); }
        fill.style.width = `${(frac * 100).toFixed(2)}%`;
        timeEl.textContent = `${fmt(frac * data.duration)} / ${fmt(data.duration)}`;
        drawWave(canvas, data.peaks, frac, hoverFrac, tc.getTheme(), !audio.paused, tc.freqData, performance.now());
        if (activeController === tc) updateDock();
      }
    };

    audio.addEventListener('loadedmetadata', () => {
      if (pendingFrac !== null) {
        audio.currentTime = pendingFrac * audio.duration;
        pendingFrac = null;
      }
      tc.redraw(performance.now());
    });
    audio.addEventListener('playing', () => {
      playBtn.classList.remove('loading');
      playBtn.innerHTML = ICON_PAUSE;
      box.classList.add('playing');
      cardControllers.forEach(x => x.card.classList.toggle('active-card', x === cc));
      startAnimLoop();
      updateDock();
    });
    audio.addEventListener('pause', () => {
      playBtn.classList.remove('loading');
      playBtn.innerHTML = ICON_PLAY;
      box.classList.remove('playing');
      tc.redraw(performance.now());
      if (activeController === tc) {
        stopAnimLoop();
        updateDock();
      }
    });
    audio.addEventListener('ended', () => {
      audio.currentTime = 0;
      box.classList.remove('playing');
      playBtn.innerHTML = ICON_PLAY;
      tc.redraw(performance.now());
      if (chainState && chainState.cardCtrl === cc && chainState.nextSlot !== null) {
        const nextTc = cc.tracks.find(t => t.slotPos === chainState.nextSlot);
        chainState.nextSlot = null;
        if (nextTc) { nextTc.play(true); return; }
      }
      if (chainState && chainState.cardCtrl === cc) {
        chainState = null;
        cc.setCompareRunning(false);
      }
      if (activeController === tc) {
        stopAnimLoop();
        updateDock();
      }
    });

    playBtn.onclick = () => {
      chainState = null;
      cardControllers.forEach(x => x.setCompareRunning(false));
      if (!audio.paused) tc.pause();
      else tc.play();
    };

    canvas.onmousemove = e => {
      const r = canvas.getBoundingClientRect();
      hoverFrac = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      tip.style.left = `${(hoverFrac * 100).toFixed(2)}%`;
      tip.textContent = fmt(hoverFrac * (audio.duration || data.duration));
      tip.classList.add('visible');
      tc.redraw(performance.now());
    };
    canvas.onmouseleave = () => {
      hoverFrac = null;
      tip.classList.remove('visible');
      tc.redraw(performance.now());
    };
    canvas.onclick = e => {
      const r = canvas.getBoundingClientRect();
      const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      tc.seek(f);
      if (audio.paused) tc.play();
    };
    rail.onclick = e => {
      const r = rail.getBoundingClientRect();
      tc.seek((e.clientX - r.left) / r.width);
    };

    return tc;
  }

  function buildGallery() {
    stopAll(true);
    gallery.innerHTML = '';
    cardControllers = [];

    order.forEach(sampleIdx => {
      const sample = SAMPLES[sampleIdx];
      const isLong = sample.text.length > 160;
      const card = document.createElement('article');
      card.className = 'sample';
      card.dataset.text = sample.text.toLowerCase();

      card.innerHTML = `
        <div class="sample-head">
          <div class="head-left">
            <span class="transcript-label">Target Text</span>
            <div class="transcript ${isLong ? 'collapsed' : ''}">${esc(sample.text)}</div>
            ${isLong ? '<button class="expand-btn" type="button">Expand full text ↓</button>' : ''}
          </div>
          <div class="head-actions">
            <button class="reveal-btn" type="button">Reveal</button>
            <button class="compare-btn" type="button" title="Play Base then automatically play GRPO">Compare Base → GRPO</button>
          </div>
        </div>
        <div class="ref-strip"></div>
        <div class="pair"></div>
      `;
      gallery.append(card);

      const refStripEl = card.querySelector('.ref-strip');
      const pairEl = card.querySelector('.pair');
      const compareBtn = card.querySelector('.compare-btn');
      const revealBtn = card.querySelector('.reveal-btn');
      const expandBtn = card.querySelector('.expand-btn');
      const transcriptEl = card.querySelector('.transcript');

      if (expandBtn) {
        expandBtn.onclick = () => {
          const collapsed = transcriptEl.classList.toggle('collapsed');
          expandBtn.textContent = collapsed ? 'Expand full text ↓' : 'Collapse ↑';
        };
      }

      const cc = {
        sample,
        card,
        swapped: Math.random() < 0.5,
        revealed: false,
        refTrack: null,
        tracks: [],
        allTracks() {
          return cc.refTrack ? [cc.refTrack, ...cc.tracks] : cc.tracks;
        },
        setCompareRunning(on) {
          compareBtn.classList.toggle('running', on);
          compareBtn.textContent = on
            ? 'Comparing…'
            : (blindMode && !cc.revealed ? 'Compare 1 → 2' : 'Compare Base → GRPO');
        },
        refreshMode() {
          card.classList.toggle('revealed', cc.revealed);
          if (cc.refTrack) cc.refTrack.applyVisualMode();
          const slotOrder = (blindMode && !cc.revealed && cc.swapped) ? [1, 0] : [0, 1];
          slotOrder.forEach((origIdx, slotPos) => {
            const tc = cc.tracks.find(t => t.origIdx === origIdx);
            tc.slotPos = slotPos;
            pairEl.append(tc.el);
            tc.applyVisualMode();
          });
          cc.setCompareRunning(Boolean(chainState && chainState.cardCtrl === cc));
        }
      };

      // Reference audio track
      if (sample.ref) {
        const refTc = createTrackController(cc, sample.ref, 'ref', -1);
        refStripEl.append(refTc.el);
        cc.refTrack = refTc;
      } else {
        refStripEl.style.display = 'none';
      }

      // Base & GRPO comparison tracks
      [0, 1].forEach(origIdx => {
        const tc = createTrackController(cc, sample.tracks[origIdx], 'pair', origIdx);
        pairEl.append(tc.el);
        cc.tracks.push(tc);
      });

      compareBtn.onclick = () => {
        if (chainState && chainState.cardCtrl === cc) { stopAll(false); return; }
        stopAll(false);
        chainState = { cardCtrl: cc, nextSlot: 1 };
        cc.setCompareRunning(true);
        const firstTc = cc.tracks.find(t => t.slotPos === 0);
        if (firstTc) firstTc.play(true);
      };

      revealBtn.onclick = () => {
        cc.revealed = true;
        cc.refreshMode();
      };

      cc.refreshMode();
      cardControllers.push(cc);
    });

    applyFilter();
  }

  function applyFilter() {
    const q = searchEl.value.trim().toLowerCase();
    searchClearEl.classList.toggle('show', q.length > 0);
    let shown = 0;
    cardControllers.forEach(cc => {
      const match = !q || cc.card.dataset.text.includes(q);
      cc.card.classList.toggle('hidden', !match);
      if (match) shown++;
    });
    countEl.textContent = `Showing ${shown} of ${SAMPLES.length} matched cases`;
    emptyEl.classList.toggle('show', shown === 0);
  }

  searchEl.oninput = applyFilter;
  searchClearEl.onclick = () => { searchEl.value = ''; applyFilter(); searchEl.focus(); };

  document.querySelectorAll('#speed-seg button').forEach(btn => {
    btn.onclick = () => {
      playbackRate = parseFloat(btn.dataset.rate);
      document.querySelectorAll('#speed-seg button').forEach(b => b.classList.toggle('active', b === btn));
      cardControllers.forEach(cc => cc.allTracks().forEach(tc => { tc.audio.playbackRate = playbackRate; }));
    };
  });

  blindToggle.onclick = () => {
    blindMode = !blindMode;
    document.body.classList.toggle('blind-mode', blindMode);
    blindToggle.classList.toggle('on', blindMode);
    blindToggle.setAttribute('aria-pressed', String(blindMode));
    blindToggle.textContent = blindMode ? 'Blind A/B: ON' : 'Blind A/B';
    legendEl.innerHTML = blindMode
      ? '<span><i class="dot ref"></i>Reference Audio</span><span><i class="dot" style="background:var(--violet)"></i>Candidates randomized — click Reveal on any card</span>'
      : '<span><i class="dot ref"></i>Reference Audio</span><span><i class="dot"></i>Qwen3-TTS Base</span><span><i class="dot b"></i>Qwen3-TTS + GRPO</span>';
    cardControllers.forEach(cc => {
      cc.revealed = false;
      if (blindMode) cc.swapped = Math.random() < 0.5;
      cc.refreshMode();
    });
  };

  shuffleBtn.onclick = () => {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    buildGallery();
  };

  stopBtn.onclick = () => stopAll(true);
  dockPlay.onclick = () => {
    if (!activeController) return;
    if (activeController.audio.paused) activeController.play();
    else activeController.pause();
  };
  dockSwitch.onclick = () => {
    if (!activeController || activeController.isRef) return;
    const cc = activeController.cardCtrl;
    const other = cc.tracks.find(t => t !== activeController);
    if (other) {
      chainState = null;
      cc.setCompareRunning(false);
      other.play(true);
    }
  };
  dockBar.onclick = e => {
    if (!activeController) return;
    const r = dockBar.getBoundingClientRect();
    activeController.seek((e.clientX - r.left) / r.width);
  };
  dockClose.onclick = () => stopAll(true);

  window.addEventListener('keydown', e => {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.code === 'Space' && activeController) {
      e.preventDefault();
      if (activeController.audio.paused) activeController.play();
      else activeController.pause();
    } else if (e.key === 'Escape') {
      stopAll(true);
    } else if ((e.key === 's' || e.key === 'S') && activeController && !activeController.isRef) {
      e.preventDefault();
      dockSwitch.click();
    }
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      cardControllers.forEach(cc => cc.allTracks().forEach(tc => tc.redraw(performance.now())));
    }, 120);
  });

  window.addEventListener('scroll', () => {
    const h = document.documentElement;
    const max = h.scrollHeight - h.clientHeight;
    scrollBar.style.width = max > 0 ? `${(window.scrollY / max) * 100}%` : '0%';
  }, { passive: true });

  buildGallery();
})();
