/* keep the current section visible in the scrollable nav on small screens */
new MutationObserver(() => {
  const a = document.querySelector('.top + .row a.chip[style*="--primary"], nav.tabs a.on');
  if (a && !a.dataset.seen) { a.dataset.seen = 1; a.scrollIntoView({ inline: 'center', block: 'nearest' }); }
}).observe(document.body, { childList: true, subtree: true });
