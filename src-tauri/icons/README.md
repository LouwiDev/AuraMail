# Desktop app icons

Platform application icons are generated from the AuraMail brand mark in `public/aura-logo.png` and committed alongside the desktop shell. Regenerate them after changing the brand asset with:

```sh
npm run tauri -- icon public/aura-logo.png --output src-tauri/icons
```

The 256 × 256 source PNG is the project's current icon artwork; replace it with a higher-resolution asset if one becomes available.
