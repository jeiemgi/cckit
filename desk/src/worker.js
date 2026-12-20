// The Worker entry. It is the only module that imports the vendored htmx file: wrangler.jsonc turns
// *.min.js into a Text module, which Node cannot do, so tests build the handler with createHandler instead.

import htmx from '../vendor/htmx.min.js';
import { createHandler } from './index.js';

export default createHandler({ htmx });
