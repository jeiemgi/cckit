// The "Copy" button of a code block. The buttons arrive hidden and this shows them. A press puts the block's
// exact text on the clipboard; where the browser refuses, it selects the text so the person can copy it.
(() => {
  const show = () => {
    for (const button of document.querySelectorAll('button.copy')) button.hidden = false;
  };
  document.addEventListener('DOMContentLoaded', show);
  // An answer saved through htmx can bring new blocks.
  document.addEventListener('htmx:afterSwap', show);
  document.addEventListener('click', async (e) => {
    const button = e.target.closest?.('button.copy');
    if (!button) return;
    const code = button.parentElement.querySelector('code');
    try {
      await navigator.clipboard.writeText(code.textContent);
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    button.dataset.lCopy ??= button.textContent;
    button.textContent = button.dataset.lCopied;
    clearTimeout(button.restore);
    button.restore = setTimeout(() => (button.textContent = button.dataset.lCopy), 2000);
  });
})();
