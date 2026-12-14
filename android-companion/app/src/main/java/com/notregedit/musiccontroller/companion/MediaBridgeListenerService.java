package com.notregedit.musiccontroller.companion;

import android.content.ComponentName;
import android.content.Context;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.provider.Settings;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.text.TextUtils;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedWriter;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;

public final class MediaBridgeListenerService extends NotificationListenerService {
    static final String PREFERENCES = "music_companion";
    static final String PAIRING_PIN = "pairing_pin";
    private static final String TAG = "RayNeoMediaBridge";
    private static final int PORT = 38241;

    private MediaSessionManager sessionManager;
    private AudioManager audioManager;
    private BridgeServer bridgeServer;

    static boolean isListenerAccessEnabled(Context context) {
        String enabled = Settings.Secure.getString(
                context.getContentResolver(),
                "enabled_notification_listeners"
        );
        ComponentName component = new ComponentName(context, MediaBridgeListenerService.class);
        if (TextUtils.isEmpty(enabled)) return false;
        for (String item : enabled.split(":")) {
            if (component.equals(ComponentName.unflattenFromString(item))) return true;
        }
        return false;
    }

    @Override
    public void onListenerConnected() {
        super.onListenerConnected();
        sessionManager = (MediaSessionManager) getSystemService(Context.MEDIA_SESSION_SERVICE);
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (bridgeServer == null) {
            bridgeServer = new BridgeServer();
            bridgeServer.start();
        }
    }

    @Override
    public void onListenerDisconnected() {
        stopBridge();
        super.onListenerDisconnected();
    }

    @Override
    public void onDestroy() {
        stopBridge();
        super.onDestroy();
    }

    @Override
    public void onNotificationPosted(StatusBarNotification notification) {
        // Media sessions are queried on demand; notification content is not retained.
    }

    private void stopBridge() {
        BridgeServer server = bridgeServer;
        bridgeServer = null;
        if (server != null) server.close();
    }

    private MediaController currentController() {
        if (sessionManager == null) return null;
        try {
            List<MediaController> sessions = sessionManager.getActiveSessions(
                    new ComponentName(this, MediaBridgeListenerService.class)
            );
            MediaController fallback = null;
            for (MediaController controller : sessions) {
                PlaybackState state = controller.getPlaybackState();
                if (state == null) continue;
                if (state.getState() == PlaybackState.STATE_PLAYING
                        || state.getState() == PlaybackState.STATE_BUFFERING
                        || state.getState() == PlaybackState.STATE_CONNECTING) {
                    return controller;
                }
                if (fallback == null
                        && state.getState() != PlaybackState.STATE_NONE
                        && state.getState() != PlaybackState.STATE_STOPPED
                        && state.getState() != PlaybackState.STATE_ERROR) {
                    fallback = controller;
                }
            }
            return fallback;
        } catch (SecurityException exception) {
            Log.w(TAG, "Notification listener access was revoked", exception);
            return null;
        }
    }

    private JSONObject readState() throws JSONException {
        MediaController controller = currentController();
        JSONObject result = new JSONObject();
        result.put("type", "state");
        if (controller == null) {
            result.put("ok", false);
            result.put("error", "No active music session. Start playback in a music app.");
            return result;
        }

        MediaMetadata metadata = controller.getMetadata();
        CharSequence title = metadata == null
                ? null
                : metadata.getText(MediaMetadata.METADATA_KEY_TITLE);
        CharSequence artist = metadata == null
                ? null
                : metadata.getText(MediaMetadata.METADATA_KEY_ARTIST);
        if (artist == null) {
            artist = metadata == null
                    ? null
                    : metadata.getText(MediaMetadata.METADATA_KEY_ALBUM_ARTIST);
        }
        PlaybackState playbackState = controller.getPlaybackState();
        String packageName = controller.getPackageName();
        String applicationName = packageName;
        try {
            applicationName = getPackageManager()
                    .getApplicationLabel(getPackageManager().getApplicationInfo(packageName, 0))
                    .toString();
        } catch (Exception ignored) {
            // The package name remains a useful label if its app was removed.
        }

        result.put("ok", true);
        result.put("title", title == null ? "" : title.toString());
        result.put("artist", artist == null ? "" : artist.toString());
        result.put("app", applicationName);
        result.put("playing", playbackState != null
                && (playbackState.getState() == PlaybackState.STATE_PLAYING
                || playbackState.getState() == PlaybackState.STATE_BUFFERING));
        return result;
    }

    private JSONObject perform(String action) throws JSONException {
        if ("volumeUp".equals(action) || "volumeDown".equals(action)) {
            if (audioManager == null) {
                throw new IllegalStateException("Android audio service is unavailable");
            }
            int direction = "volumeUp".equals(action)
                    ? AudioManager.ADJUST_RAISE
                    : AudioManager.ADJUST_LOWER;
            audioManager.adjustStreamVolume(
                    AudioManager.STREAM_MUSIC,
                    direction,
                    AudioManager.FLAG_SHOW_UI
            );
            return new JSONObject().put("type", "command").put("ok", true);
        }

        MediaController controller = currentController();
        if (controller == null) {
            throw new IllegalStateException("No active media session");
        }
        MediaController.TransportControls controls = controller.getTransportControls();
        switch (action) {
            case "toggle":
                PlaybackState state = controller.getPlaybackState();
                if (state != null && (state.getState() == PlaybackState.STATE_PLAYING
                        || state.getState() == PlaybackState.STATE_BUFFERING)) {
                    controls.pause();
                } else {
                    controls.play();
                }
                break;
            case "next":
                controls.skipToNext();
                break;
            case "previous":
                controls.skipToPrevious();
                break;
            default:
                throw new IllegalArgumentException("Unsupported media command");
        }
        return new JSONObject().put("type", "command").put("ok", true);
    }

    private final class BridgeServer {
        private final Set<Socket> clients = ConcurrentHashMap.newKeySet();
        private final Semaphore clientSlots = new Semaphore(2);
        private volatile boolean running;
        private volatile ServerSocket serverSocket;
        private int failedAuthCount;
        private long authBlockedUntil;

        void start() {
            try {
                ServerSocket listeningSocket = new ServerSocket(
                        PORT,
                        4,
                        InetAddress.getByName("127.0.0.1")
                );
                serverSocket = listeningSocket;
                running = true;
                Thread acceptThread = new Thread(
                        () -> acceptLoop(listeningSocket),
                        "music-bridge-accept"
                );
                acceptThread.setDaemon(true);
                acceptThread.start();
            } catch (IOException exception) {
                Log.e(TAG, "Could not start loopback media bridge", exception);
                close();
            }
        }

        private void acceptLoop(ServerSocket listeningSocket) {
            while (running) {
                try {
                    Socket client = listeningSocket.accept();
                    if (!client.getInetAddress().isLoopbackAddress()) {
                        client.close();
                        continue;
                    }
                    if (!clientSlots.tryAcquire()) {
                        client.close();
                        continue;
                    }
                    clients.add(client);
                    Thread worker = new Thread(
                            () -> handleClient(client),
                            "music-bridge-client"
                    );
                    worker.setDaemon(true);
                    worker.start();
                } catch (IOException exception) {
                    if (running) Log.w(TAG, "Media bridge accept failed", exception);
                }
            }
        }

        private void handleClient(Socket client) {
            try (Socket connection = client;
                 BufferedWriter writer = new BufferedWriter(new OutputStreamWriter(
                         connection.getOutputStream(),
                         StandardCharsets.UTF_8
                 ))) {
                connection.setSoTimeout(15000);
                String firstLine = readLine(connection);
                if (firstLine == null) return;
                JSONObject auth = new JSONObject(firstLine);
                String suppliedPin = auth.optString("pin", "");
                if (!"auth".equals(auth.optString("type")) || !isValidPin(suppliedPin)) {
                    write(writer, new JSONObject()
                            .put("type", "auth")
                            .put("ok", false)
                            .put("error", "Pairing code rejected"));
                    return;
                }
                write(writer, new JSONObject().put("type", "auth").put("ok", true));

                while (running && !connection.isClosed()) {
                    String line = readLine(connection);
                    if (line == null) return;
                    handleMessage(line, writer);
                }
            } catch (IOException | JSONException | RuntimeException exception) {
                if (running) Log.d(TAG, "Media bridge client ended", exception);
            } finally {
                clients.remove(client);
                clientSlots.release();
            }
        }

        private void handleMessage(String line, BufferedWriter writer)
                throws JSONException, IOException {
            JSONObject message = new JSONObject(line);
            String type = message.optString("type");
            if ("state".equals(type)) {
                write(writer, readState());
                return;
            }
            if ("command".equals(type)) {
                try {
                    write(writer, perform(message.optString("action")));
                } catch (IllegalArgumentException | IllegalStateException | SecurityException exception) {
                    write(writer, new JSONObject()
                            .put("type", "error")
                            .put("error", exception.getMessage()));
                }
                return;
            }
            write(writer, new JSONObject()
                    .put("type", "error")
                    .put("error", "Unsupported request"));
        }

        private synchronized boolean isValidPin(String supplied) {
            long now = System.currentTimeMillis();
            if (now < authBlockedUntil) return false;
            String expected = getSharedPreferences(PREFERENCES, MODE_PRIVATE)
                    .getString(PAIRING_PIN, "");
            boolean valid = supplied.matches("\\d{6}")
                    && expected.matches("\\d{6}")
                    && MessageDigest.isEqual(
                    expected.getBytes(StandardCharsets.US_ASCII),
                    supplied.getBytes(StandardCharsets.US_ASCII)
            );
            if (valid) {
                failedAuthCount = 0;
                return true;
            }
            if (++failedAuthCount >= 5) {
                failedAuthCount = 0;
                authBlockedUntil = now + 30_000;
            }
            return false;
        }

        private String readLine(Socket connection) throws IOException {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            int value;
            while ((value = connection.getInputStream().read()) != -1) {
                if (value == '\n') {
                    return bytes.toString(StandardCharsets.UTF_8.name()).trim();
                }
                if (bytes.size() >= 4096) throw new IOException("Bridge message is too long");
                if (value != '\r') bytes.write(value);
            }
            return bytes.size() == 0 ? null : bytes.toString(StandardCharsets.UTF_8.name());
        }

        private void write(BufferedWriter writer, JSONObject response) throws IOException {
            writer.write(response.toString());
            writer.newLine();
            writer.flush();
        }

        void close() {
            running = false;
            if (serverSocket != null) {
                try {
                    serverSocket.close();
                } catch (IOException ignored) {
                    // Closing the server socket interrupts accept().
                }
                serverSocket = null;
            }
            for (Socket client : clients) {
                try {
                    client.close();
                } catch (IOException ignored) {
                    // The client is already disconnected.
                }
            }
            clients.clear();
        }
    }
}
