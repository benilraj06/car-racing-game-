# Turbo Rush 🏎️

A 3D arcade racing game for Android. Race against AI opponents on four different
maps, steering with the **gyroscope (tilt)** or with **on-screen buttons**.

## Features

- **Real-time 3D graphics** (WebGL / three.js): reflective car paint, dynamic shadows,
  sky, fog, 3D terrain, mountains, sea, a night city with lit windows and street lights,
  tyre smoke and dust, nitro flames and speed lines.
- **4 maps**
  - 🌅 **Sunset Coast**: flowing seaside curves, palms and the ocean at golden hour
  - 🏔️ **Alpine Pass**: snowy climbs, pine forests and hairpins
  - 🌃 **Neon City**: a night street circuit between neon skyscrapers
  - 🏜️ **Desert Canyon**: long straights between red mesas and cacti
- **Up to 7 AI bots** with Easy / Normal / Hard difficulty. They brake for corners,
  overtake and get a little rubber-banding to keep races close.
- **Controls** (pick in Race Setup or Settings)
  - *Slide*: put your left thumb anywhere on the pad and slide it left/right for smooth analog steering.
  - *Tilt (Gyro)*: hold the phone like a steering wheel. Uses the gyroscope-fused gravity sensor
    at 100 Hz, with sensitivity, invert, calibration and a precision curve near center.
  - *Buttons*: large ◀ ▶ buttons. Taps give small corrections, holding gives full lock.
  - GAS, BRAKE (hold to reverse) and NITRO on the right. Optional **auto-accelerate** works in every mode.
  - Brake while turning at speed to drift.
  - Keyboard when played in a desktop browser: arrows/WASD, Space = nitro, C = camera, Esc = pause.
- Laps (1–5), race positions, lap timer, best-lap records, minimap, 3 camera views,
  synthesized engine/skid/crash sounds and vibration on impacts.
- Graphics quality setting (Low / Medium / High) for slower phones.

## Get the APK

Every push to `main` builds the app with GitHub Actions:

- **Releases → `latest`**: download `TurboRush.apk` on your phone and install it
  (allow "install unknown apps" for your browser/file manager).
- Or open **Actions → Build APK → latest run → Artifacts**.

## Build it yourself

Requirements: Android Studio (or JDK 17 + Android SDK 35).

```bash
./gradlew assembleDebug
# APK: app/build/outputs/apk/debug/app-debug.apk
```

Or open the project in Android Studio and press ▶ Run.

## Project layout

```
app/src/main/java/com/benil/racing/MainActivity.kt   Fullscreen WebView host, tilt sensor bridge, vibration
app/src/main/assets/game/                            The game (HTML/CSS/JS, three.js)
  js/main.js        game loop, race logic, HUD, menus
  js/track.js       track geometry, terrain, scenery, sky
  js/trackdata.js   track layouts (add your own here!)
  js/themes.js      per-map visual themes
  js/car.js         car model + arcade physics
  js/ai.js          bot drivers
  js/input.js       touch / keyboard / tilt input
  js/audio.js       synthesized sound
```

You can also play-test the game in a desktop browser:

```bash
cd app/src/main/assets/game && python3 -m http.server 8000
# open http://localhost:8000
```

### Adding a track

Add an entry to `js/trackdata.js` with a closed list of `[x, z, elevation]` control points
(in meters) and pick a theme from `js/themes.js`. Keep corner radii above ~30 m, and keep
separate parts of the track at least ~60 m apart.
