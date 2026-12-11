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
  const dockNum = document.getElementById('dock-num');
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

  const fmt = t => {
    if (!isFinite(t) || t < 0) t = 0;
    return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  };

  const esc = s => String(s).replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));

  function drawWave(canvas, peaks, progress, hoverFrac, theme) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(260, Math.round((rect.width || 460) * dpr));
    const h = Math.round(64 * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    const n = peaks.length;
    const gap = Math.max(1.5 * dpr, (w / n) * 0.28);
    const barW = Math.max(1.8 * dpr, (w - gap * (n - 1)) / n);

    const activeColor = theme === 'b' ? '#0f766e' : theme === 'blind' ? '#7c3aed' : '#1e293b';
    const idleColor = theme === 'b' ? 'rgba(20,184,166,0.28)' : theme === 'blind' ? 'rgba(124,58,237,0.24)' : 'rgba(100,116,139,0.28)';
    const hoverColor = theme === 'b' ? 'rgba(15,118,110,0.55)' : theme === 'blind' ? 'rgba(124,58,237,0.5)' : 'rgba(30,41,59,0.5)';

    for (let i = 0; i < n; i++) {
      const frac = (i + 0.5) / n;
      const amp = Math.pow(Math.min(1, Math.max(0.03, peaks[i])), 0.82);
      const barH = Math.max(4 * dpr, amp * (h - 10 * dpr));
      const x = i * (barW + gap);
      const y = (h - barH) / 2;

      if (frac <= progress) ctx.fillStyle = activeColor;
      else if (hoverFrac !== null && frac <= hoverFrac) ctx.fillStyle = hoverColor;
      else ctx.fillStyle = idleColor;

      const r = Math.min(barW / 2, barH / 2);
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, barW, barH, r);
      else ctx.rect(x, y, barW, barH);
      ctx.fill();
    }

    if (progress > 0 && progress < 1) {
      const px = Math.min(w - 2 * dpr, Math.max(0, w * progress));
      ctx.fillStyle = theme === 'b' ? '#0f766e' : '#0c1222';
      ctx.fillRect(px, 4 * dpr, 1.8 * dpr, h - 8 * dpr);
    }
    if (hoverFrac !== null) {
      ctx.fillStyle = 'rgba(12,18,34,0.35)';
      ctx.fillRect(w * hoverFrac, 2 * dpr, 1 * dpr, h - 4 * dpr);
    }
  }

  function stopAll(hideDock = true) {
    chainState = null;
    cardControllers.forEach(cc => {
      cc.setCompareRunning(false);
      cc.tracks.forEach(tc => tc.stop());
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
    dock.classList.add('show');
    dockPlay.innerHTML = tc.audio.paused ? ICON_PLAY : ICON_PAUSE;
    dockNum.textContent = `#${String(cc.displayIndex).padStart(2, '0')}`;
    dockTrack.textContent = tc.getDisplayName();
    dockTrack.style.color = tc.getTheme() === 'b' ? '#2dd4bf' : tc.getTheme() === 'blind' ? '#c4b5fd' : '#e2e8f0';
    dockText.textContent = cc.sample.text;
    const dur = tc.audio.duration || tc.data.duration;
    const frac = dur ? Math.min(1, tc.audio.currentTime / dur) : 0;
    dockFill.style.width = `${(frac * 100).toFixed(2)}%`;
    dockTime.textContent = `${fmt(tc.audio.currentTime)} / ${fmt(dur)}`;
  }

  function buildGallery() {
    stopAll(true);
    gallery.innerHTML = '';
    cardControllers = [];

    order.forEach((sampleIdx, pos) => {
      const sample = SAMPLES[sampleIdx];
      const displayIndex = pos + 1;
      const card = document.createElement('article');
      card.className = 'sample';
      card.dataset.text = sample.text.toLowerCase();

      card.innerHTML = `
        <div class="sample-head">
          <div class="head-left">
            <span class="num-pill">#${String(displayIndex).padStart(2, '0')}</span>
            <div class="transcript">${esc(sample.text)}</div>
          </div>
          <div class="head-actions">
            <button class="reveal-btn" type="button">Reveal</button>
            <button class="compare-btn" type="button" title="Play left track then automatically play right track">Compare A → B</button>
          </div>
        </div>
        <div class="pair"></div>
      `;
      gallery.append(card);

      const pairEl = card.querySelector('.pair');
      const compareBtn = card.querySelector('.compare-btn');
      const revealBtn = card.querySelector('.reveal-btn');

      const cc = {
        sample,
        displayIndex,
        card,
        swapped: Math.random() < 0.5,
        revealed: false,
        tracks: [],
        setCompareRunning(on) {
          compareBtn.classList.toggle('running', on);
          compareBtn.textContent = on ? 'Comparing…' : (blindMode && !cc.revealed ? 'Compare 1 → 2' : 'Compare A → B');
        },
        refreshMode() {
          card.classList.toggle('revealed', cc.revealed);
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

      [0, 1].forEach(origIdx => {
        const data = sample.tracks[origIdx];
        const box = document.createElement('div');
        box.className = 'track';
        box.innerHTML = `
          <div class="track-top">
            <div class="track-label">
              <span class="track-tag"></span>
              <span class="track-name"></span>
              <span class="live-bars" aria-hidden="true"><i></i><i></i><i></i></span>
            </div>
            <span class="dur-badge">${data.duration.toFixed(1)}s</span>
          </div>
          <div class="wave-box">
            <canvas class="wave" aria-label="Audio waveform"></canvas>
            <div class="wave-tip">0:00</div>
          </div>
          <div class="controls">
            <button class="play" type="button" aria-label="Play audio">${ICON_PLAY}</button>
            <span class="time">0:00 / ${fmt(data.duration)}</span>
            <div class="progress-rail" role="slider" aria-label="Seek audio">
              <div class="progress-fill"></div>
            </div>
            <a class="download" href="${esc(data.url)}" download="${origIdx ? 'qwen3tts_grpo' : 'qwen3tts_base'}_${String(displayIndex).padStart(2, '0')}.wav" title="Download 24 kHz WAV">↓ WAV</a>
          </div>
          <div class="status" aria-live="polite"></div>
        `;
        pairEl.append(box);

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
          origIdx,
          slotPos: origIdx,
          data,
          el: box,
          audio,
          cardCtrl: cc,
          getTheme() {
            if (blindMode && !cc.revealed) return 'blind';
            return origIdx === 1 ? 'b' : 'a';
          },
          getDisplayName() {
            if (blindMode && !cc.revealed) return `Track ${tc.slotPos + 1}`;
            return origIdx === 1 ? 'Qwen3-TTS + VoiceJudge GRPO' : 'Qwen3-TTS Base';
          },
          applyVisualMode() {
            const theme = tc.getTheme();
            box.classList.remove('role-a', 'role-b', 'blind-track');
            box.classList.add(theme === 'b' ? 'role-b' : theme === 'blind' ? 'blind-track' : 'role-a');
            if (theme === 'blind') {
              tagEl.textContent = String(tc.slotPos + 1);
              nameEl.textContent = `Track ${tc.slotPos + 1}`;
            } else if (origIdx === 1) {
              tagEl.textContent = 'B';
              nameEl.textContent = 'Qwen3-TTS + VoiceJudge GRPO';
            } else {
              tagEl.textContent = 'A';
              nameEl.textContent = 'Qwen3-TTS Base';
            }
            tc.redraw();
            if (activeController === tc) updateDock();
          },
          redraw() {
            const dur = audio.duration || data.duration;
            const frac = dur ? Math.min(1, audio.currentTime / dur) : 0;
            drawWave(canvas, data.peaks, frac, hoverFrac, tc.getTheme());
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
            playBtn.classList.add('loading');
            statusEl.textContent = '';
            try {
              await audio.play();
            } catch {
              playBtn.classList.remove('loading');
              statusEl.textContent = 'Unable to play audio. Try downloading the WAV.';
            }
          },
          pause() { audio.pause(); },
          stop() {
            audio.pause();
            if (audio.readyState) audio.currentTime = 0;
            box.classList.remove('playing');
            card.classList.remove('active-card');
            playBtn.classList.remove('loading');
            playBtn.innerHTML = ICON_PLAY;
            tc.redraw();
          },
          seek(frac) {
            frac = Math.max(0, Math.min(1, frac));
            if (audio.readyState) audio.currentTime = frac * (audio.duration || data.duration);
            else { pendingFrac = frac; audio.load(); }
            fill.style.width = `${(frac * 100).toFixed(2)}%`;
            timeEl.textContent = `${fmt(frac * data.duration)} / ${fmt(data.duration)}`;
            drawWave(canvas, data.peaks, frac, hoverFrac, tc.getTheme());
            if (activeController === tc) updateDock();
          }
        };

        audio.addEventListener('loadedmetadata', () => {
          if (pendingFrac !== null) {
            audio.currentTime = pendingFrac * audio.duration;
            pendingFrac = null;
          }
          tc.redraw();
        });
        audio.addEventListener('playing', () => {
          playBtn.classList.remove('loading');
          playBtn.innerHTML = ICON_PAUSE;
          box.classList.add('playing');
          cardControllers.forEach(x => x.card.classList.toggle('active-card', x === cc));
          updateDock();
        });
        audio.addEventListener('pause', () => {
          playBtn.classList.remove('loading');
          playBtn.innerHTML = ICON_PLAY;
          box.classList.remove('playing');
          if (activeController === tc) updateDock();
        });
        audio.addEventListener('timeupdate', () => {
          tc.redraw();
          if (activeController === tc) updateDock();
        });
        audio.addEventListener('ended', () => {
          audio.currentTime = 0;
          tc.redraw();
          if (chainState && chainState.cardCtrl === cc && chainState.nextSlot !== null) {
            const nextTc = cc.tracks.find(t => t.slotPos === chainState.nextSlot);
            chainState.nextSlot = null;
            if (nextTc) { nextTc.play(true); return; }
          }
          if (chainState && chainState.cardCtrl === cc) {
            chainState = null;
            cc.setCompareRunning(false);
          }
          if (activeController === tc) updateDock();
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
          tc.redraw();
        };
        canvas.onmouseleave = () => {
          hoverFrac = null;
          tip.classList.remove('visible');
          tc.redraw();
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
    countEl.textContent = `Showing ${shown} of ${SAMPLES.length} matched pairs`;
    emptyEl.classList.toggle('show', shown === 0);
  }

  searchEl.oninput = applyFilter;
  searchClearEl.onclick = () => { searchEl.value = ''; applyFilter(); searchEl.focus(); };

  document.querySelectorAll('#speed-seg button').forEach(btn => {
    btn.onclick = () => {
      playbackRate = parseFloat(btn.dataset.rate);
      document.querySelectorAll('#speed-seg button').forEach(b => b.classList.toggle('active', b === btn));
      cardControllers.forEach(cc => cc.tracks.forEach(tc => { tc.audio.playbackRate = playbackRate; }));
    };
  });

  blindToggle.onclick = () => {
    blindMode = !blindMode;
    document.body.classList.toggle('blind-mode', blindMode);
    blindToggle.classList.toggle('on', blindMode);
    blindToggle.setAttribute('aria-pressed', String(blindMode));
    blindToggle.textContent = blindMode ? 'Blind A/B: ON' : 'Blind A/B';
    legendEl.innerHTML = blindMode
      ? '<span><i class="dot" style="background:var(--violet)"></i>Tracks randomized — click Reveal on any card</span>'
      : '<span><i class="dot"></i>Qwen3-TTS Base</span><span><i class="dot b"></i>Qwen3-TTS + VoiceJudge GRPO</span>';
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
    if (!activeController) return;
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
    } else if ((e.key === 's' || e.key === 'S') && activeController) {
      e.preventDefault();
      dockSwitch.click();
    }
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      cardControllers.forEach(cc => cc.tracks.forEach(tc => tc.redraw()));
    }, 120);
  });

  window.addEventListener('scroll', () => {
    const h = document.documentElement;
    const max = h.scrollHeight - h.clientHeight;
    scrollBar.style.width = max > 0 ? `${(window.scrollY / max) * 100}%` : '0%';
  }, { passive: true });

  buildGallery();
})();
