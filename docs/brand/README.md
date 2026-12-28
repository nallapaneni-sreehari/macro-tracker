# MacroTracker brand: Sprout, with Milo as the helper

Chosen 2026-12-28. **Sprout** (a two-leaf sprout: small daily habits that grow) is the logo everywhere outside the app. **Milo**, a round green buddy with the same two leaves on his head, is the friendly voice: he is the picture in reminders, and he appears in ads and onboarding.

## Colours

| Name | Hex | Use |
|---|---|---|
| Deep green | `#065F46` | Icon tile, splash, buttons, wordmark on light |
| Emerald | `#059669` | Notification tint |
| Mint | `#6EE7B7` | Left leaf, Milo's face |
| Lime | `#A3E635` | Right leaf, highlights on dark |
| Pale mint | `#D1FAE5` | Backgrounds behind Milo |
| Ink | `#0B2A20` | Text, Milo's eyes |

Milo's mood colours: hungry `#FCD34D`, thirsty `#7DD3FC`, proud `#A3E635`, happy `#6EE7B7`.

## Type

Plus Jakarta Sans. The wordmark is lowercase: **macro** in ExtraBold (800) and tracker in Medium (500), letter-spacing about −0.03em. The app's name in stores and on the launcher stays "MacroTracker".

## Files

| File | What it is |
|---|---|
| `sprout-icon.svg` | App icon on its rounded tile (also `src/assets/icon/macrotracker_app_logo.svg`) |
| `sprout-mark.svg` | The sprout alone, for light backgrounds |
| `sprout-mono.svg` | One-colour sprout (white); the Android status-bar icon is the same shape |
| `milo/milo-{happy,hungry,thirsty,proud}.svg` | Milo's moods |
| `play-store-icon-512.png` | Play Store listing icon (full square; the store rounds it) |
| `feature-graphic-1024x500.png` | Play Store feature graphic |
| `social-1080x1080.png` | Square social post / ad |
| `story-1080x1920.png` | Story / reel cover |

Elsewhere in the repo:

- `assets/icon-only.svg`, `icon-foreground.svg`, `icon-background.svg`, `splash.svg`, `splash-dark.svg`: sources for the Android launcher icons and splash.
- `android/app/src/main/res/drawable/ic_stat_notify.xml`: the status-bar icon (sprout, white).
- `macros-tracker-server/views/brand/milo-*.png` (1024×512): the pictures reminders carry. Served at `https://macrostracker.iamsreehari.in/brand/milo-<mood>.png`; Android shows the middle square as the thumbnail and the whole picture when the notification is expanded. Missed meal → hungry, water → thirsty, test → happy, proud is for goal and streak messages.

## Changing the artwork

1. Edit the shapes in `source/gen_svgs.py`, then from the repo root run `python docs/brand/source/gen_svgs.py .`. It rewrites every SVG listed above and the status-bar icon.
2. Regenerate the Android icons and splash: `npx capacitor-assets generate --android`. It also reformats `AndroidManifest.xml`; undo that with `git checkout android/app/src/main/AndroidManifest.xml`.
3. The PNGs are screenshots of `source/art.html` at exact sizes, one artwork per `#id` (`milo-happy`, `milo-hungry`, `milo-thirsty`, `milo-proud`, `play-icon`, `favicon`, `feature`, `social`, `story`), for example:

   ```
   chrome --headless=new --hide-scrollbars --force-device-scale-factor=1 --window-size=1024,500 --screenshot=feature-graphic-1024x500.png "file:///<repo>/docs/brand/source/art.html#feature"
   ```

   For `favicon` add `--default-background-color=00000000` so the corners stay transparent.
