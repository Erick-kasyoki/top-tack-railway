(() => {
  const isEditable = target => target instanceof Element &&
    target.closest('input, textarea, select, [contenteditable="true"]');

  document.addEventListener('contextmenu', event => {
    if (event.target instanceof HTMLImageElement) event.preventDefault();
  });

  document.addEventListener('copy', event => {
    if (!isEditable(event.target)) event.preventDefault();
  });

  document.addEventListener('dragstart', event => {
    if (event.target instanceof HTMLImageElement) event.preventDefault();
  });
})();
