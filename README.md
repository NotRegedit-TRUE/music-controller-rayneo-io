# music-controller-rayneo-io

A RayNeo Park glasses app with an Android companion for controlling the phone's active
music session.

## What it controls

The Android companion reads the active media session using Android's `NotificationListenerService`
and sends play/pause, previous/next, and music-volume commands to the current player. The glasses
app displays its track title and artist. Players can choose which commands they support.

The companion requires the user to enable Android Notification Access. It binds its bridge to
`127.0.0.1` and pairs with a six-digit code; it does not upload track information.

## Build the RayNeo RAPP

Install Node.js 22.18+ on the 22.x line, or 24.11+, then from the repository root run:

```sh
npm install
npm run check
npm run build
```

`npm run build` creates the development-signed RAPP at
`build/music-controller-rayneo-io.rpk`. Import this `.rpk` into RayNeo AI App to install it
on the paired iO glasses. For live development with a connected Host, run `npm run dev`.

## Build and install the Android companion

Open `android-companion/` in Android Studio with Android SDK Platform 35 installed. To build
from a terminal, install Gradle 8.11.1, then run these commands from `android-companion/`:

```sh
gradle wrapper --gradle-version 8.11.1
./gradlew :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Install the companion on the Android phone running RayNeo AI App.

## Test music controls

1. In the companion, enable **Notification Access** and start music in a player.
2. Enter the displayed six-digit code in the glasses app and select **Connect**.
3. On first connection, click the temple touchpad to dismiss the gesture guide.
4. Slide forward for the next track, slide back for the previous track, and click to play or pause.
5. Long-press the touchpad to start one voice-recognition session, then say a command such as
   **"Next"**, **"Previous"**, **"Pause"**, or **"Volume up"**. Voice input is not always on;
   microphone permission is required, and recognition starts only after a long press.

See [`android-companion/README.md`](android-companion/README.md) for companion setup details.
The Android companion requires Android 8.0 (API 26) or later. This integration is Android-only;
iOS does not provide equivalent generic access to other apps' media sessions.
