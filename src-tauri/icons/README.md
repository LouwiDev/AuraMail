# AuraMail desktop icons

`light/` and `dark/` contain the platform-ready icon sets generated from the supplied artwork. The application bundle uses the light artwork as the default static launcher icon; the window icon and web app mark switch at runtime with the selected theme.

The SVG sources and runtime PNGs live under `public/icons/`. To regenerate the static launcher icon set after changing the light artwork:

```sh
npm run tauri -- icon public/icons/icon-light.png --output src-tauri/icons/light
```
