// The Copy button on a code block. It copies the block's exact text; where the browser refuses the
// clipboard, it selects the text so the person can copy it. Without JavaScript the button stays hidden.
// One listener on the document, so blocks that htmx swaps in work too.
(() => {
  const SHOWN_MS = 1500;
  document.documentElement.classList.add('can-copy');

  const select = (node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  };

  document.addEventListener('click', async (event) => {
    const button = event.target.closest?.('.copy-code');
    const code = button?.closest('.codeblock')?.querySelector('pre code');
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code.textContent);
    } catch {
      select(code);
      return;
    }
    button.dataset.label ??= button.textContent;
    button.textContent = button.dataset.lCopied;
    clearTimeout(Number(button.dataset.timer));
    button.dataset.timer = setTimeout(() => {
      button.textContent = button.dataset.label;
    }, SHOWN_MS);
  });
})();
