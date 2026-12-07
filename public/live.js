// Live updates: the server says "something changed" over one open connection (/events) and every page re-reads what it is showing.
// Nothing here needs a refresh. Pages listen for the "tt:live" event on window. If the connection drops it reconnects by itself,
// and a slow safety poll covers networks that block event streams.
(() => {
  let es = null, timer = null, wasOpen = false, lastMsg = Date.now();
  const fire = () => { clearTimeout(timer); timer = setTimeout(() => { if (!document.hidden) window.dispatchEvent(new CustomEvent('tt:live')); }, 200); };
  window.ttLive = fire; // a page can ask for an immediate refresh of itself
  function open() {
    if (!window.EventSource) return;
    es = new EventSource('/events');
    es.onopen = () => { if (wasOpen) fire(); wasOpen = true; lastMsg = Date.now(); }; // after a reconnect, catch up on anything missed
    es.onmessage = () => { lastMsg = Date.now(); fire(); };
    es.onerror = () => { /* the browser reconnects on its own */ };
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { fire(); if (es && es.readyState === 2) open(); } });
  window.addEventListener('online', () => { fire(); if (!es || es.readyState === 2) open(); });
  setInterval(() => { if (!document.hidden && (!es || es.readyState !== 1)) fire(); }, 15000);
  open();
})();
