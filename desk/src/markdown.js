// The server's Markdown: the renderer (markdown-core.js) with the labels of the desk's language and the
// code highlighter.
import { highlight } from './highlight.js';
import { copy } from './lang.js';
import { renderMarkdownWith } from './markdown-core.js';

export { diagramWarnings, MAX_FLOW_STEPS } from './markdown-core.js';

export const renderMarkdown = (source) => renderMarkdownWith(source, copy, highlight);
