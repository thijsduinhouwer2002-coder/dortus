(() => {
  'use strict';
  const player = document.getElementById('home-player');
  if (!player || !window.matchMedia || !window.IntersectionObserver) return;
  const controls = document.querySelector('.home-controls');
  const play = controls.querySelector('.home-play');
  const modes = controls.querySelectorAll('[data-mode]');
  const pro = document.getElementById('home-pro-summary');
  const free = document.getElementById('home-free-summary');
  const media = {
    pro: [player.getAttribute('src'), '/assets/home-joints.jpg', pro],
    free: ['/click-joints/film.mp4', '/click-joints/press/click-joints-arm-joint-1920.jpg', free]
  };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let visible = false;
  let wantsPlay = false;
  const reflect = () => {
    play.textContent = player.paused ? 'Play' : 'Pause';
    play.classList.toggle('playing', !player.paused);
  };
  const sync = () => {
    if (wantsPlay && visible && !document.hidden) {
      // Autoplay may be blocked or the user may change clips before this resolves.
      player.play().catch(reflect);
    } else {
      player.pause();
    }
  };
  player.addEventListener('play', reflect);
  player.addEventListener('pause', reflect);
  player.addEventListener('error', () => {
    play.hidden = true;
    player.controls = true;
  });
  play.addEventListener('click', () => {
    wantsPlay = player.paused;
    sync();
  });
  modes.forEach(button => button.addEventListener('click', () => {
    if (button.getAttribute('aria-pressed') === 'true') {
      wantsPlay = true;
      sync();
      return;
    }
    wantsPlay = !reduce.matches;
    const mode = button.dataset.mode;
    const [src, poster, description] = media[mode];
    modes.forEach(el => el.setAttribute('aria-pressed', String(el === button)));
    pro.hidden = mode !== 'pro';
    free.hidden = mode !== 'free';
    player.pause();
    player.controls = false;
    play.hidden = false;
    player.setAttribute('aria-label', 'Click Joints ' + button.textContent + ' in Blender');
    player.setAttribute('aria-describedby', description.id);
    player.poster = poster;
    player.src = src;
    player.load();
    reflect();
    sync();
  }));
  const preferenceChanged = () => {
    if (reduce.matches) {
      wantsPlay = false;
      sync();
    }
  };
  if (reduce.addEventListener) reduce.addEventListener('change', preferenceChanged);
  else reduce.addListener(preferenceChanged);
  document.addEventListener('visibilitychange', sync);
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  observer.observe(player);
  controls.hidden = false;
  player.controls = false;
})();
