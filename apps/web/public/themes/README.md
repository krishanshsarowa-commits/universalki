# UNI theme assets

Scenic video and architectural video/still are the owner's exact background sources from the UNI style 1 and 2 attachments. Only the main VISION clip is used for style 2. The accompanying `sources.json` records original URLs and checksums. The architectural PNG was encoded as WebP; the scenic WebP is a still extracted from the scenic clip. Media is decorative, muted, local and restricted to empty Chat/Agent home screens.

The architectural clip is transcoded from HEVC Main 10 to H.264 Main / 8-bit YUV 4:2:0 for reliable Linux desktop playback. Its original 1920×1080 resolution, 24 fps and 193 frames are retained. `sources.json` records both original and delivered checksums; the original clip is preserved in the local pre-desktop backup. The scenic clip was already H.264 and is unchanged. FFmpeg is used only to prepare this asset; it is not an added application dependency.

Chakra Petch Bold and Instrument Serif Italic come from Google Fonts, under the included SIL Open Font License files. Their faces use `font-display: swap` and load only when used. Original Inter/JetBrains font loading is unchanged.

Style 3 uses a static black background following its explicit no-video instruction. No foreign branding, logos, marketing claims or reference-page scripts are included.

Noto Serif Display Bold is the Orange Galaxy Build home heading (UniversalKi 0.16.0). It is copied unchanged from Ubuntu's `fonts-noto-core` package, under the included SIL Open Font License file, and loads only when Build home shows the heading.
