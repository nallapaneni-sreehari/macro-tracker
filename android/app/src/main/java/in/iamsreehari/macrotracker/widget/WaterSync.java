package in.iamsreehari.macrotracker.widget;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * + Glass on the widget: 250 ml more water today, without opening the app.
 * The widget shows the glass at once; then today's log is read from the server, its
 * water raised and saved back (the same call the app makes). Offline, the glass waits
 * and the app adds it the next time it opens.
 */
final class WaterSync {
    private static final String TAG = "MiloWidget";
    /** One save at a time, so two quick taps can't both read the old total. */
    private static final ExecutorService ONE = Executors.newSingleThreadExecutor();

    private WaterSync() {}

    static void add(Context ctx, BroadcastReceiver.PendingResult done) {
        Context c = ctx.getApplicationContext();
        WidgetDay d = WidgetDay.load(c);
        if (!d.signedIn) {
            done.finish();
            return;
        }
        WidgetStore.addPending(c, d.date, 1);
        Widgets.refreshAll(c);
        ONE.execute(() -> {
            try {
                saveAll(c);
            } finally {
                Widgets.refreshAll(c);
                done.finish();
            }
        });
    }

    private static void saveAll(Context c) {
        JSONObject s = WidgetStore.snapshot(c);
        JSONObject api = s == null ? null : s.optJSONObject("api");
        if (api == null) return;
        for (String date : WidgetStore.pendingDays(c)) {
            int n = WidgetStore.beginSave(c, date);
            if (n <= 0) continue;
            try {
                double total = save(api, date, n);
                WidgetStore.endSave(c, date, n, true, total);
            } catch (Exception e) {
                Log.w(TAG, "water not saved yet, the app will add it: " + e.getMessage());
                WidgetStore.endSave(c, date, n, false, 0);
            }
        }
    }

    /** Adds the glasses to that day's log on the server; returns the new total in litres. */
    private static double save(JSONObject api, String date, int glasses) throws Exception {
        String url = api.getString("url") + "/storage/" + URLEncoder.encode(api.getString("email"), "UTF-8") + "/daily_log_" + date;
        String token = api.getString("token");
        JSONObject res = new JSONObject(http("GET", url, token, null));
        JSONObject log = res.optJSONObject("value");
        if (log == null) {
            log = new JSONObject();
            log.put("date", date);
            log.put("meals", new JSONArray());
            log.put("waterIntake", 0);
        }
        double total = Math.round((log.optDouble("waterIntake", 0) + glasses * WidgetDay.GLASS_L) * 100) / 100.0;
        log.put("waterIntake", total);
        JSONObject body = new JSONObject();
        body.put("value", log);
        http("PUT", url, token, body.toString());
        return total;
    }

    private static String http(String method, String url, String token, String body) throws IOException {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        try {
            h.setRequestMethod(method);
            h.setConnectTimeout(8000);
            h.setReadTimeout(8000);
            h.setRequestProperty("Authorization", "Bearer " + token);
            h.setRequestProperty("Accept", "application/json");
            if (body != null) {
                h.setDoOutput(true);
                h.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                try (OutputStream o = h.getOutputStream()) {
                    o.write(body.getBytes(StandardCharsets.UTF_8));
                }
            }
            int code = h.getResponseCode();
            if (code < 200 || code >= 300) throw new IOException("HTTP " + code);
            try (InputStream in = h.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                for (int r; (r = in.read(buf)) > 0; ) out.write(buf, 0, r);
                return out.toString("UTF-8");
            }
        } finally {
            h.disconnect();
        }
    }
}
