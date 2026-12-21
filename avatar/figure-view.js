(() => {
  const group = document.querySelector('.view-switch');
  if (!group) return;
  const buttons = [...group.querySelectorAll('button')];
  const panels = buttons.map(button => document.getElementById(button.getAttribute('aria-controls')));
  function show(selected) {
    panels.forEach((panel, i) => {
      const active = selected === i;
      buttons[i].setAttribute('aria-pressed', String(active));
      panel.hidden = !active;
      const video = panel.querySelector('video');
      if (!video) return;
      if (!active) video.pause();
      else if (!matchMedia('(prefers-reduced-motion: reduce)').matches) video.play().catch(() => {});
    });
  }
  buttons.forEach((button, i) => button.addEventListener('click', () => show(i)));
  show(0);
  group.hidden = false;
})();
