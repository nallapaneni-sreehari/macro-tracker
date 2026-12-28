package in.iamsreehari.macrotracker.widget;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Iterator;

/**
 * What the widgets draw from, kept in this app's private preferences:
 *  - the snapshot the app sends (src/app/models/widget-snapshot.ts), including the
 *    session that + Glass uses to save water;
 *  - glasses added with + Glass: "pending" until a save starts, "inflight" while it runs.
 *    The app takes the pending ones (offline) when it opens; inflight ones are never
 *    handed over, so a glass is never counted twice.
 */
final class WidgetStore {
    private static final String PREFS = "mt_widget";
    private static final String SNAPSHOT = "snapshot";
    private static final String PENDING = "pending";
    private static final String INFLIGHT = "inflight";

    private WidgetStore() {}

    private static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static synchronized JSONObject snapshot(Context c) {
        String s = prefs(c).getString(SNAPSHOT, null);
        if (s == null) return null;
        try {
            return new JSONObject(s);
        } catch (JSONException e) {
            return null;
        }
    }

    static synchronized void saveSnapshot(Context c, String json) {
        prefs(c).edit().putString(SNAPSHOT, json).commit();
    }

    /** Signed out: forget the snapshot, the session in it and any queued water. */
    static synchronized void clear(Context c) {
        prefs(c).edit().clear().commit();
    }

    private static JSONObject map(Context c, String key) {
        try {
            return new JSONObject(prefs(c).getString(key, "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    private static void putMap(Context c, String key, JSONObject m) {
        prefs(c).edit().putString(key, m.toString()).commit();
    }

    /** Glasses added from the widget for a day that the snapshot doesn't include yet. */
    static synchronized int unsaved(Context c, String date) {
        return map(c, PENDING).optInt(date, 0) + map(c, INFLIGHT).optInt(date, 0);
    }

    static synchronized void addPending(Context c, String date, int glasses) {
        JSONObject m = map(c, PENDING);
        try {
            m.put(date, m.optInt(date, 0) + glasses);
        } catch (JSONException ignored) {}
        putMap(c, PENDING, m);
    }

    /** Start saving a day's pending glasses: they move to inflight. Returns how many. */
    static synchronized int beginSave(Context c, String date) {
        JSONObject p = map(c, PENDING), f = map(c, INFLIGHT);
        int n = p.optInt(date, 0);
        if (n <= 0) return 0;
        p.remove(date);
        try {
            f.put(date, f.optInt(date, 0) + n);
        } catch (JSONException ignored) {}
        putMap(c, PENDING, p);
        putMap(c, INFLIGHT, f);
        return n;
    }

    /**
     * A save finished. Saved: the glasses are in the server's total (newTotalL), which becomes
     * the snapshot's water for that day. Failed: they go back to pending, for the app to take.
     */
    static synchronized void endSave(Context c, String date, int n, boolean saved, double newTotalL) {
        JSONObject p = map(c, PENDING), f = map(c, INFLIGHT);
        int left = f.optInt(date, 0) - n;
        try {
            if (left > 0) f.put(date, left);
            else f.remove(date);
            if (!saved) p.put(date, p.optInt(date, 0) + n);
        } catch (JSONException ignored) {}
        putMap(c, PENDING, p);
        putMap(c, INFLIGHT, f);
        if (saved) {
            JSONObject s = snapshot(c);
            if (s != null && date.equals(s.optString("date"))) {
                try {
                    s.put("waterL", newTotalL);
                    saveSnapshot(c, s.toString());
                } catch (JSONException ignored) {}
            }
        }
    }

    /** Days that still have pending glasses. */
    static synchronized String[] pendingDays(Context c) {
        JSONObject p = map(c, PENDING);
        String[] out = new String[p.length()];
        Iterator<String> it = p.keys();
        for (int i = 0; it.hasNext(); i++) out[i] = it.next();
        return out;
    }

    /** For the app: one day's pending glasses, which are then forgotten here. */
    static synchronized JSONObject takePending(Context c) {
        JSONObject p = map(c, PENDING);
        JSONObject out = new JSONObject();
        try {
            out.put("glasses", 0);
            Iterator<String> it = p.keys();
            if (it.hasNext()) {
                String date = it.next();
                out.put("date", date);
                out.put("glasses", p.optInt(date, 0));
                p.remove(date);
                putMap(c, PENDING, p);
            }
        } catch (JSONException ignored) {}
        return out;
    }
}
