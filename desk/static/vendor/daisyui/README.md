# daisyUI subset

daisyUI 5.8.3 (MIT, see LICENSE), from https://registry.npmjs.org/daisyui/-/daisyui-5.8.3.tgz: `package/themes.css` and
`package/components/<name>.css`, unmodified. The Worker serves them joined as `/static/daisyui.css`, themes
first. No Tailwind and no build step.

To add a component or update: copy the files from the new tarball, list the component in `src/worker.js` and
`test/helpers.mjs`, and record the version and hashes here.

| File | sha256 |
| --- | --- |
| themes.css | `a7cfbc7fb1299b0e030da62301b1296f17b5417cef82d0261ea66c2b556d6502` |
| button.css | `efce738ac73fe0e2bffa38b0244e5be904e456fd0fe97824e8783d05624a0e31` |
| badge.css | `33272ca4a64fe62ea4b3d82de3f0399e6328524eb84d50d226b1767b0ec35b01` |
| alert.css | `cbd1c8ac464e78b2937763c216d1fe36549a1eb423e18193de7623c3604bb1b4` |
| textarea.css | `a917cc77086a32b717585afb342bcf02a60e91a2fac8d65d2bd869ade4488d96` |
| radio.css | `67cdacd7eac5ed3ae0e287ab72b19c9f94fdca6b8d9f5d5b2e5b09c6d4bf8168` |
| tab.css | `5118f9549a2ba19bd5331468de15c4fffb2c3e5727d32bd2c975c2ebdb6eba30` |
| card.css | `fc940f1f092316bf059354daef5352e35a2045cf6e7f4df7972f3abce491d3d6` |
