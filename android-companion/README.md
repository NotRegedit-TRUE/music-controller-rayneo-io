# Android companion app

This companion exposes Android's active media session to the RayNeo Park app on the same
phone. Android's notification-listener access is required because the operating system
protects session metadata and playback controls from ordinary apps.

## Build and install

Open this directory in Android Studio with Android SDK Platform 35 installed, then build and
install the `app` configuration on the Android phone running RayNeo AI App. For terminal builds,
install Gradle 8.11.1, then run:

```sh
gradle wrapper --gradle-version 8.11.1
./gradlew :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

The project uses the Android Gradle Plugin 8.9.2 and Java 17. It has no third-party runtime
libraries.

## Pair and use

1. Open **RayNeo Music Companion** on the phone.
2. Tap **Open Notification Access settings**, enable access for **RayNeo Music Controller**,
   and return to the companion. Android requires this explicit user grant.
3. Start playback in a music app on the phone.
4. On the glasses, enter the six-digit pairing code shown in the companion and choose
   **Connect**.
5. Use Previous, Play/Pause, Next, and Volume controls. The app label and currently active
   track metadata are shown above the controls.

The companion binds its small TCP server to `127.0.0.1` only. It accepts a session only after
the current six-digit code is entered; the code can be rotated in the companion app. It does
not send media information to a server. Android apps may omit metadata or ignore transport
commands depending on their own media-session implementation.

The RayNeo app and companion must run on the same Android phone/Host. iOS does not provide a
generic third-party API for controlling other apps' playback sessions.
