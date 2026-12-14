# Reaction Trainer

Phone web app for eye-hand reaction training (English, 한국어, Русский).
Design and evidence notes: [DESIGN.md](DESIGN.md).

```
npm install
npm run dev      # open the printed Network URL on your phone
npm run build    # outputs a single self-contained dist/index.html
```

Phases 1–2: onboarding, baseline check, eye warm-up, tutorials, seven games
(Target Tap, Stick Drop, Go / No-Go, Moving Gap, Side Flash, Track 3, Number Hunt),
strobe option, practice mode, level test with Reaction Index, trends.

## Hosting (installable web app)

`.github/workflows/deploy.yml` builds and publishes to GitHub Pages on every push to `main`.
One-time setup: repository Settings → Pages → Source: **GitHub Actions**.
Served over HTTPS, the app can be added to the home screen and works offline.

## Store apps (Capacitor)

The same build is wrapped as a native app. Before the first build, change `appId` in
`capacitor.config.json` from the placeholder to your own (e.g. `com.yourname.reactiontrainer`);
it cannot be changed after the app is published.

```
npx cap add android     # once; needs Android Studio
npm run app:android     # build, sync, open Android Studio

npx cap add ios         # once; needs a Mac with Xcode
npm run app:ios
```

Inside the native app, haptic feedback also works on iPhone (the web version cannot vibrate on iOS).
The `android/` and `ios/` folders are generated and not committed.

## Moving results between devices

Settings → Your data: copy the saved data as text and restore it in another browser or phone.
Results are stored only on the device; there is no server.
