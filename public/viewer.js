// Full-screen bill page viewer: swipe left/right (when not zoomed in) or use arrow keys to change page.
(() => {
  const go = (id) => {
    const link = document.getElementById(id);
    if (link) location.replace(link.href);
  };
  const zoomed = () => window.visualViewport && window.visualViewport.scale > 1.05;
  let start = null;

  document.addEventListener('touchstart', (e) => {
    start = e.touches.length === 1 && !zoomed() ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
  }, { passive: true });

  document.addEventListener('touchend', (e) => {
    if (!start || zoomed()) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    start = null;
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 'viewer-next' : 'viewer-prev');
  }, { passive: true });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') go('viewer-next');
    if (e.key === 'ArrowLeft') go('viewer-prev');
    if (e.key === 'Escape') location.assign(document.getElementById('viewer-close').href);
  });
})();
