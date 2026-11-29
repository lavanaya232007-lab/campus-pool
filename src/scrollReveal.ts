function initScrollReveal(): void {
  if (typeof window === 'undefined') return;

  const revealAll = () => {
    document.querySelectorAll('[data-reveal]').forEach((el) => {
      el.classList.add('is-visible');
    });
  };

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    revealAll();
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.08, rootMargin: '0px 0px -20px 0px' }
  );

  const scan = () => {
    document.querySelectorAll('[data-reveal]:not(.is-visible)').forEach((el) => {
      observer.observe(el);
    });
  };

  scan();

  const mutationObserver = new MutationObserver(() => {
    scan();
  });
  if (document.body) {
    mutationObserver.observe(document.body, { childList: true, subtree: true });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initScrollReveal);
} else {
  initScrollReveal();
}
