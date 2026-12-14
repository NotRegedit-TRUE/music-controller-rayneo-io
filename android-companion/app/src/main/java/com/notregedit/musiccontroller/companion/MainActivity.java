package com.notregedit.musiccontroller.companion;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.security.SecureRandom;
import java.util.Locale;

public final class MainActivity extends Activity {
    private TextView accessStatus;
    private TextView pinView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(createContent());
        rotatePairingPin();
        updateAccessStatus();
    }

    @Override
    protected void onResume() {
        super.onResume();
        updateAccessStatus();
    }

    private LinearLayout createContent() {
        int padding = dp(24);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setGravity(Gravity.CENTER_HORIZONTAL);
        content.setPadding(padding, padding, padding, padding);

        TextView title = new TextView(this);
        title.setText("RayNeo Music Companion");
        title.setTextSize(24);
        title.setGravity(Gravity.CENTER);
        content.addView(title, matchWrap());

        TextView explanation = new TextView(this);
        explanation.setText(
                "This companion reads the active Android media session and sends playback "
                        + "and volume commands only after you grant Notification Access. "
                        + "Track details and commands stay on this phone."
        );
        explanation.setTextSize(16);
        explanation.setGravity(Gravity.CENTER);
        explanation.setPadding(0, dp(18), 0, dp(18));
        content.addView(explanation, matchWrap());

        accessStatus = new TextView(this);
        accessStatus.setTextSize(16);
        accessStatus.setGravity(Gravity.CENTER);
        content.addView(accessStatus, matchWrap());

        Button accessButton = new Button(this);
        accessButton.setText("Open Notification Access settings");
        accessButton.setOnClickListener(view ->
                startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)));
        content.addView(accessButton, matchWrap());

        TextView pinCaption = new TextView(this);
        pinCaption.setText("Pairing code for the RayNeo glasses app");
        pinCaption.setTextSize(16);
        pinCaption.setGravity(Gravity.CENTER);
        pinCaption.setPadding(0, dp(24), 0, dp(4));
        content.addView(pinCaption, matchWrap());

        pinView = new TextView(this);
        pinView.setTextSize(36);
        pinView.setGravity(Gravity.CENTER);
        content.addView(pinView, matchWrap());

        Button refreshButton = new Button(this);
        refreshButton.setText("Generate a new code");
        refreshButton.setOnClickListener(view -> rotatePairingPin());
        content.addView(refreshButton, matchWrap());

        TextView directions = new TextView(this);
        directions.setText(
                "Keep this companion installed and Notification Access enabled. "
                        + "Enter the code above in Music Controller on the glasses, then tap Connect."
        );
        directions.setTextSize(14);
        directions.setGravity(Gravity.CENTER);
        directions.setPadding(0, dp(16), 0, 0);
        content.addView(directions, matchWrap());
        return content;
    }

    private void rotatePairingPin() {
        int value = new SecureRandom().nextInt(1_000_000);
        String pin = String.format(Locale.ROOT, "%06d", value);
        getSharedPreferences(MediaBridgeListenerService.PREFERENCES, MODE_PRIVATE)
                .edit()
                .putString(MediaBridgeListenerService.PAIRING_PIN, pin)
                .apply();
        if (pinView != null) pinView.setText(pin);
    }

    private void updateAccessStatus() {
        if (accessStatus == null) return;
        boolean enabled = MediaBridgeListenerService.isListenerAccessEnabled(this);
        accessStatus.setText(enabled
                ? "Notification Access is enabled"
                : "Notification Access is required to see and control music");
    }

    private LinearLayout.LayoutParams matchWrap() {
        return new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
