(() => {
  const isEditable = target => target instanceof Element &&
    target.closest('input, textarea, select, [contenteditable="true"]');

  document.addEventListener('contextmenu', event => {
    if (!isEditable(event.target)) event.preventDefault();
  });

  document.addEventListener('copy', event => {
    if (!isEditable(event.target)) event.preventDefault();
  });

  document.addEventListener('dragstart', event => {
    if (event.target instanceof HTMLImageElement) event.preventDefault();
  });

  // These browser-side restrictions only deter casual access; page source remains downloadable.
  document.addEventListener('keydown', event => {
    const key = event.key.toLowerCase();
    const source = (event.ctrlKey && !event.shiftKey && key === 'u') ||
      (event.metaKey && event.altKey && key === 'u');
    const devTools = event.key === 'F12' ||
      ((event.ctrlKey || event.metaKey) && event.shiftKey && ['i', 'j', 'c'].includes(key)) ||
      (event.metaKey && event.altKey && ['i', 'j', 'c'].includes(key));

    if (source || devTools) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
})();
