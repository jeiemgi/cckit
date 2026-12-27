// The desk's own daisyUI themes: every colour, radius and size the components read. They load after
// daisyUI's themes.css (see src/worker.js), so a value changed here wins over daisyUI's. The look is the
// phone-first redesign (cckit #820): neutral surfaces, one colour to act (`primary`, the forest green the
// maintainer picked) and `warning` only for "an agent is waiting". Text on every surface keeps 4.5:1 contrast.
// `:root` makes the light theme the default when JavaScript is off and no data-theme is set.
export const DESK_THEMES = `:root,[data-theme=light]{
  color-scheme:light;
  --color-base-100:#ffffff;
  --color-base-200:#f6f7f9;
  --color-base-300:#e4e7ec;
  --color-base-content:#16202e;
  --color-primary:#166534;
  --color-primary-content:#ffffff;
  --color-secondary:#556070;
  --color-secondary-content:#ffffff;
  --color-accent:#b45309;
  --color-accent-content:#ffffff;
  --color-neutral:#18181b;
  --color-neutral-content:#f4f4f5;
  --color-info:#1d4ed8;
  --color-info-content:#ffffff;
  --color-success:#15803d;
  --color-success-content:#ffffff;
  --color-warning:#b45309;
  --color-warning-content:#ffffff;
  --color-error:#b91c1c;
  --color-error-content:#ffffff;
  --radius-selector:999px;
  --radius-field:.625rem;
  --radius-box:.875rem;
  --size-selector:.25rem;
  --size-field:.25rem;
  --border:1px;
  --depth:0;
  --noise:0;
}
[data-theme=dark]{
  color-scheme:dark;
  --color-base-100:#161b22;
  --color-base-200:#0d1117;
  --color-base-300:#2a313c;
  --color-base-content:#e7ebf0;
  --color-primary:#4ade80;
  --color-primary-content:#052e16;
  --color-secondary:#9aa5b4;
  --color-secondary-content:#0d1117;
  --color-accent:#fbbf24;
  --color-accent-content:#1c1404;
  --color-neutral:#e7ebf0;
  --color-neutral-content:#0d1117;
  --color-info:#60a5fa;
  --color-info-content:#0b1b3a;
  --color-success:#4ade80;
  --color-success-content:#052e16;
  --color-warning:#fbbf24;
  --color-warning-content:#1c1404;
  --color-error:#f87171;
  --color-error-content:#2a0606;
  --radius-selector:999px;
  --radius-field:.625rem;
  --radius-box:.875rem;
  --size-selector:.25rem;
  --size-field:.25rem;
  --border:1px;
  --depth:0;
  --noise:0;
}
`;
