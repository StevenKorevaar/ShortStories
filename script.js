(function () {
  var root = document.documentElement;
  var media = window.matchMedia('(prefers-color-scheme: dark)');
  var themeToggle = document.getElementById('theme-toggle');

  function currentTheme() {
    return root.getAttribute('data-theme') || (media.matches ? 'dark' : 'light');
  }

  function syncThemeLabel() {
    var next = currentTheme() === 'dark' ? 'light' : 'dark';
    themeToggle.textContent = next === 'dark' ? 'Dark' : 'Light';
    themeToggle.setAttribute('aria-label', 'Switch to ' + next + ' mode');
  }

  themeToggle.addEventListener('click', function () {
    var next = currentTheme() === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('oss-theme', next); } catch (e) {}
    syncThemeLabel();
  });
  if (media.addEventListener) media.addEventListener('change', syncThemeLabel);
  syncThemeLabel();

  // Contents: on desktop the menu button shows/hides the sidebar (remembered
  // across pages); on phones it opens a full-screen menu (not remembered).
  var toc = document.getElementById('toc');
  var tocToggle = document.getElementById('toc-toggle');
  var current = toc.querySelector('[aria-current="page"]');
  var narrow = window.matchMedia('(max-width: 860px)');

  function scrollTocToCurrent() {
    if (current) toc.scrollTop = current.offsetTop - toc.clientHeight / 2;
  }

  function tocVisible() {
    return narrow.matches ? document.body.classList.contains('toc-open') : !root.classList.contains('toc-collapsed');
  }

  function syncTocToggle() {
    var open = tocVisible();
    tocToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    tocToggle.innerHTML = narrow.matches && open ? '&#10005;' : '&#9776;';
  }

  tocToggle.addEventListener('click', function () {
    if (narrow.matches) {
      document.body.classList.toggle('toc-open');
    } else {
      var hidden = root.classList.toggle('toc-collapsed');
      try { localStorage.setItem('oss-toc', hidden ? 'hidden' : 'shown'); } catch (e) {}
    }
    if (tocVisible()) scrollTocToCurrent();
    syncTocToggle();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && document.body.classList.contains('toc-open')) {
      document.body.classList.remove('toc-open');
      syncTocToggle();
    }
  });
  if (narrow.addEventListener) {
    narrow.addEventListener('change', function () {
      document.body.classList.remove('toc-open');
      syncTocToggle();
    });
  }
  syncTocToggle();
  scrollTocToCurrent();
})();

// "Last updated" in the header. publish.py writes the time into
// last-updated.js only when it publishes changes; shown in the reader's
// own time zone and date format.
(function () {
  var stamp = window.OSS_LAST_UPDATED;
  var el = document.getElementById('last-updated');
  var when = stamp ? new Date(stamp) : null;
  if (!el || !when || isNaN(when)) return;
  el.setAttribute('datetime', stamp);
  el.textContent = 'Last updated: ' + when.toLocaleString(undefined, {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit'
  });
})();

// Audiobook player (only on stories that have an mp3).
(function () {
  var player = document.getElementById('audio-player');
  if (!player) return;
  var audio = document.getElementById('audio');
  var toggle = document.getElementById('audio-toggle');
  var time = document.getElementById('audio-time');
  var volume = document.getElementById('audio-volume');
  var seek = document.getElementById('audio-seek');
  var buffered = document.getElementById('audio-buffered');
  // While the seek bar is being dragged: the time under the pointer, which
  // the bar and clock show until the drag ends and the audio jumps there.
  var scrubTime = null;

  function fmt(seconds) {
    if (!isFinite(seconds)) return '0:00';
    var s = Math.floor(seconds), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0');
  }

  function sync() {
    var duration = audio.duration;
    var known = isFinite(duration) && duration > 0;
    var shown = scrubTime === null ? audio.currentTime : scrubTime;
    toggle.textContent = audio.paused ? 'Play' : 'Pause';
    time.textContent = fmt(shown) + ' / ' + fmt(duration);

    seek.style.setProperty('--played', (known ? shown / duration * 100 : 0) + '%');
    seek.setAttribute('aria-valuemax', known ? Math.floor(duration) : 0);
    seek.setAttribute('aria-valuenow', Math.floor(shown));
    seek.setAttribute('aria-valuetext', fmt(shown) + ' of ' + fmt(duration));

    // One stretch per downloaded range of the file; skipping ahead leaves a gap.
    var stretches = [];
    for (var i = 0; known && i < audio.buffered.length; i++) {
      var stretch = document.createElement('span');
      stretch.style.left = audio.buffered.start(i) / duration * 100 + '%';
      stretch.style.width = (audio.buffered.end(i) - audio.buffered.start(i)) / duration * 100 + '%';
      stretches.push(stretch);
    }
    buffered.replaceChildren.apply(buffered, stretches);
  }

  function timeAt(evt) {
    var rect = seek.getBoundingClientRect();
    return Math.min(Math.max((evt.clientX - rect.left) / rect.width, 0), 1) * audio.duration;
  }

  document.getElementById('audio-open').addEventListener('click', function () {
    player.hidden = false;
    document.body.classList.add('audio-open');
    audio.play();
  });
  toggle.addEventListener('click', function () {
    if (audio.paused) audio.play(); else audio.pause();
  });
  player.querySelectorAll('[data-skip]').forEach(function (button) {
    button.addEventListener('click', function () {
      var target = Math.max(0, audio.currentTime + Number(button.dataset.skip));
      audio.currentTime = isFinite(audio.duration) ? Math.min(target, audio.duration) : target;
    });
  });
  document.getElementById('audio-close').addEventListener('click', function () {
    audio.pause();
    player.hidden = true;
    document.body.classList.remove('audio-open');
  });
  ['play', 'pause', 'timeupdate', 'loadedmetadata', 'durationchange', 'progress', 'ended'].forEach(function (name) {
    audio.addEventListener(name, sync);
  });

  // Click or tap the seek bar to jump there, or drag along it.
  seek.addEventListener('pointerdown', function (evt) {
    if (!isFinite(audio.duration) || evt.button !== 0) return;
    seek.setPointerCapture(evt.pointerId);
    scrubTime = timeAt(evt);
    sync();
  });
  seek.addEventListener('pointermove', function (evt) {
    if (scrubTime === null) return;
    scrubTime = timeAt(evt);
    sync();
  });
  seek.addEventListener('pointerup', function () {
    if (scrubTime === null) return;
    audio.currentTime = scrubTime;
    scrubTime = null;
    sync();
  });
  seek.addEventListener('pointercancel', function () {
    scrubTime = null;
    sync();
  });
  // Arrow keys step 5 seconds; Home and End go to the start and the end.
  seek.addEventListener('keydown', function (evt) {
    var duration = audio.duration;
    var now = audio.currentTime;
    var target = { ArrowLeft: now - 5, ArrowDown: now - 5, ArrowRight: now + 5, ArrowUp: now + 5, Home: 0, End: duration }[evt.key];
    if (target === undefined || !isFinite(duration)) return;
    evt.preventDefault();
    audio.currentTime = Math.min(Math.max(target, 0), duration);
  });

  // Keeps --audio-height (the page's bottom padding) matched to the player.
  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      document.body.style.setProperty('--audio-height', player.offsetHeight + 'px');
    }).observe(player);
  }

  try {
    var saved = parseFloat(localStorage.getItem('oss-volume'));
    if (saved >= 0 && saved <= 1) audio.volume = saved;
  } catch (e) {}
  volume.value = audio.volume;
  volume.addEventListener('input', function () {
    audio.volume = Number(volume.value);
    try { localStorage.setItem('oss-volume', volume.value); } catch (e) {}
  });

  // iPhones ignore volume set by the page (hardware buttons only), so hide
  // the slider where setting it has no effect.
  var current = audio.volume;
  audio.volume = current === 0.5 ? 0.4 : 0.5;
  if (audio.volume === current) document.getElementById('audio-volume-label').hidden = true;
  else audio.volume = current;

  sync();
})();
