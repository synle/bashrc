# Decky package assets

This folder holds approved repository ZIPs selected by [`software/metadata/decky-packages.json`](../../software/metadata/decky-packages.json). CachyOS setup and the Linux desktop opt-in installer use the shared Decky runtime documented in [`docs/cachyos-decky-installation.md`](../../docs/cachyos-decky-installation.md).

The `assets/steamos/decky_loader_plugins/` path remains part of the package inventory contract. Do not move or rename its ZIPs without updating the inventory and its consumers.

## Package inventory

Compact entries require `path`, `name`, `version`, `created_at`, and `updated_at`. The runtime derives archive hashes, native roots, package kinds, and theme IDs from committed bytes. Rich entries retain exact HTTPS URLs and SHA-256 pins. The generated `steamos-decky__bundle.zip` contains `metadata.json`, `decky_plugin/<name>_v<version>.zip`, and `decky_css_loader/<name>_v<version>.zip`; generated bundles are not committed.

The standard on-demand installer is `./run --files=software/scripts/decky-and-css-loader.standalone.js`. Reruns reapply selected files, restart Decky, and verify active state while preserving unrelated plugins, extra files, and settings. See the [installation and validation reference](../../docs/cachyos-decky-installation.md).

## Upstream attribution

These links preserve provenance. The JSON inventory remains the sole package-selection and version registry.

- [Centered Home](https://deckthemes.com/themes/view?themeId=865407ae-fb14-4db7-b123-61f6995ed757)
- [Clean Gameview](https://deckthemes.com/themes/view?themeId=a9776f60-2724-4ff0-824b-e1f82a04688e)
- [Faster Transition Animations](https://deckthemes.com/themes/view?themeId=921a7ec8-b355-4799-b23f-73f4b9c713b8)
- [Mini Carousel](https://deckthemes.com/themes/view?themeId=4788b3d9-f4f3-40f2-ae0e-a80afa9fce5b)
- [No Home Edge Fade](https://deckthemes.com/themes/view?themeId=2dab90ab-2cf3-480f-adce-f6c67caadd67)
- [No Home Recent Text](https://deckthemes.com/themes/view?themeId=95c4e310-0770-4e1f-9f9d-cbe444e9bb17)
- [No Home Text](https://deckthemes.com/themes/view?themeId=0e8a208f-136f-4f26-b0e1-344bcd186ed9)
- [Obsidian](https://deckthemes.com/themes/view?themeId=f16cf40d-7ccc-4981-95bf-77b28e8d101e)
- [Round](https://deckthemes.com/themes/view?themeId=c6844008-a809-41f6-b140-7aa76f2a62ad)
- [EmuDecky](https://github.com/EmuDeck/EmuDecky)
- [ProtonDB Badges](https://github.com/bschelst/protondb-decky) — the repository ZIP preserves the compiled [v1.4.1 release artifact](https://github.com/bschelst/protondb-decky/releases/download/v1.4.1/protondb-decky.zip) unchanged; SHA-256 `622d71d30075ffc46efed4cca096b5e3e8d7e38bcc721240de447499d5f34be4` matches GitHub's release-asset digest.
- [SteamGridDB](https://github.com/SteamGridDB/decky-steamgriddb)
- [HueSync](https://github.com/honjow/HueSync)
- [HLTB for Deck](https://github.com/morwy/hltb-for-deck)
- [AutoFlatpaks](https://github.com/jurassicplayer/decky-autoflatpaks)
- [Volume Boost](https://github.com/saumya-banthia/volume-boost)
- [CSS Loader](https://github.com/DeckThemes/SDH-CssLoader)
- [Decky LSFG-VK](https://github.com/xXJSONDeruloXx/decky-lsfg-vk)
- [Decky-Framegen](https://github.com/xXJSONDeruloXx/Decky-Framegen)
- [DeckyPlumber](https://github.com/aarron-lee/DeckyPlumber)

Decky-Framegen uses a verified upstream release URL and SHA-256 because its ZIP exceeds GitHub's 100 MiB normal-file limit. DeckyPlumber's repository ZIP preserves the compiled stable release tarball's file contents and permissions.

## Other bundled resource

| File                 | Contents                                                                             | Former destination             |
| -------------------- | ------------------------------------------------------------------------------------ | ------------------------------ |
| `sponsporblock.json` | SponsorBlock extension settings export, including server, categories, and bar colors | `~/Desktop/sponsporblock.json` |
