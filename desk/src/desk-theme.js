// The desk's own daisyUI themes: every colour, radius and size the components read. They load after
// daisyUI's themes.css (see src/worker.js), so a value changed here wins over daisyUI's. The values start as
// daisyUI 5.8.3's light and dark themes, unchanged; the desk's look is set here, in one place.
// `:root` makes the light theme the default when JavaScript is off and no data-theme is set.
export const DESK_THEMES = `:root,[data-theme=light]{
  color-scheme:light;
  --color-base-100:oklch(100% 0 0);
  --color-base-200:oklch(98% 0 0);
  --color-base-300:oklch(95% 0 0);
  --color-base-content:oklch(21% .006 285.885);
  --color-primary:oklch(45% .24 277.023);
  --color-primary-content:oklch(93% .034 272.788);
  --color-secondary:oklch(65% .241 354.308);
  --color-secondary-content:oklch(94% .028 342.258);
  --color-accent:oklch(77% .152 181.912);
  --color-accent-content:oklch(38% .063 188.416);
  --color-neutral:oklch(14% .005 285.823);
  --color-neutral-content:oklch(92% .004 286.32);
  --color-info:oklch(74% .16 232.661);
  --color-info-content:oklch(29% .066 243.157);
  --color-success:oklch(76% .177 163.223);
  --color-success-content:oklch(37% .077 168.94);
  --color-warning:oklch(82% .189 84.429);
  --color-warning-content:oklch(41% .112 45.904);
  --color-error:oklch(71% .194 13.428);
  --color-error-content:oklch(27% .105 12.094);
  --radius-selector:.5rem;
  --radius-field:.25rem;
  --radius-box:.5rem;
  --size-selector:.25rem;
  --size-field:.25rem;
  --border:1px;
  --depth:1;
  --noise:0;
}
[data-theme=dark]{
  color-scheme:dark;
  --color-base-100:oklch(25.33% .016 252.42);
  --color-base-200:oklch(23.26% .014 253.1);
  --color-base-300:oklch(21.15% .012 254.09);
  --color-base-content:oklch(97.807% .029 256.847);
  --color-primary:oklch(58% .233 277.117);
  --color-primary-content:oklch(96% .018 272.314);
  --color-secondary:oklch(65% .241 354.308);
  --color-secondary-content:oklch(94% .028 342.258);
  --color-accent:oklch(77% .152 181.912);
  --color-accent-content:oklch(38% .063 188.416);
  --color-neutral:oklch(14% .005 285.823);
  --color-neutral-content:oklch(92% .004 286.32);
  --color-info:oklch(74% .16 232.661);
  --color-info-content:oklch(29% .066 243.157);
  --color-success:oklch(76% .177 163.223);
  --color-success-content:oklch(37% .077 168.94);
  --color-warning:oklch(82% .189 84.429);
  --color-warning-content:oklch(41% .112 45.904);
  --color-error:oklch(71% .194 13.428);
  --color-error-content:oklch(27% .105 12.094);
  --radius-selector:.5rem;
  --radius-field:.25rem;
  --radius-box:.5rem;
  --size-selector:.25rem;
  --size-field:.25rem;
  --border:1px;
  --depth:1;
  --noise:0;
}
`;
