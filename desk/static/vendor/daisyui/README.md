# daisyUI subset

daisyUI 5.8.3 (MIT, see LICENSE), from https://registry.npmjs.org/daisyui/-/daisyui-5.8.3.tgz: `package/themes.css` and
`package/components/<name>.css`, unmodified. The Worker serves them joined as `/static/daisyui.css`: themes
first, then the desk's own themes (`src/desk-theme.js`), then the components. No Tailwind and no build step.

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
| navbar.css | `0dbc0765e91c0c39d876e4f2e730826bd5de5af086cfc95ba25abcf02878bc3d` |
| dock.css | `485499634401b452a866ad57342b0d9de8883bf32d9121b117eb0eef3ba58695` |
| menu.css | `1fd72fdef8a3f7f780c5f99e4ae2fef3073a14ae5e4d85a84cdd5a48ceb91784` |
| collapse.css | `3cdca4c463e745c4cfc545f7d952b5715068e2da1180e4111bd0ea0b4a3323ea` |
| list.css | `3d136cc000d4811479d34f9ae32a483b46a600bb4a47aa6bb7595cbfffe9e451` |
| fieldset.css | `c9c077b06a035aed8c1e653e07fc5c79b110650b328230b48185f4e56be6020d` |
| label.css | `09e1a100b5562ae49463f972786816716ef64d3ef076e15576ed07f42fba01a5` |
| input.css | `135bdfc5dff80630f2f97776171d18170159115d96423aafe5ab3ed741494e44` |
| select.css | `579ca679f3fcb89e0f7f3ba50f30ea84b26714d6cae4c558a26a8c7d27841acc` |
| checkbox.css | `a39ee29cb79d6e50544ea6342a12942cb435ab2b17cc52123cb9e65e79ca4757` |
| toggle.css | `a7b9f268cd76fdc0b9075fb423fab0ee6cefb4612612d7d080f2f5f52981be41` |
| loading.css | `5d706d471c20018dea4088bc00c5204e552163337734aa61bda39ace0112d18a` |
| divider.css | `f07a74b1e28d0d11d47747ce18af0a8b2fba30d368c44243a049341bcff00ce1` |
| status.css | `c09025a680c70391ba68f37d87ba3db633c7173971a6f102987a95ada555bf37` |
| link.css | `2bf7243d9dd47bcddbb2dc15265b5903879a0559cad263a91853a7e5488bb1c6` |
| skeleton.css | `beae2118a6d3ef5d054e7bc31ad5b8ed9cfc76f3fcb300c4eaa469b5047ec09b` |
| dropdown.css | `fc4686ceb1a8da89f2b650c413a5f4bf70020c9051d4871914c82679040e8d69` |
