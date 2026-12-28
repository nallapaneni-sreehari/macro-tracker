package in.iamsreehari.macrotracker.widget;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

/**
 * The app's side of the home screen widgets (src/app/services/milo-widget.plugin.ts):
 * it sends today's snapshot, takes water added offline, and hears which widget button
 * opened it ("action" events, kept until the app listens, so a cold start isn't missed).
 */
@CapacitorPlugin(name = "MiloWidget")
public class MiloWidgetPlugin extends Plugin {

    private static java.lang.ref.WeakReference<MiloWidgetPlugin> current = new java.lang.ref.WeakReference<>(null);

    @Override
    public void load() {
        current = new java.lang.ref.WeakReference<>(this);
        if (getActivity() != null) deliver(getActivity().getIntent());
    }

    /** A widget was just added from the app's invitation: tell the app ("pinned"), if it's running. */
    static void onPinned() {
        MiloWidgetPlugin p = current.get();
        if (p != null) p.notifyListeners("pinned", new JSObject());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        deliver(intent);
    }

    private void deliver(Intent i) {
        if (i == null || !Widgets.ACTION_OPEN.equals(i.getAction())) return;
        String action = i.getStringExtra(Widgets.EXTRA_ACTION);
        if (action == null) return;
        JSObject data = new JSObject();
        data.put("action", action);
        String meal = i.getStringExtra(Widgets.EXTRA_MEAL);
        if (meal != null) data.put("meal", meal);
        i.removeExtra(Widgets.EXTRA_ACTION); // once only
        notifyListeners("action", data, true);
    }

    @PluginMethod
    public void update(PluginCall call) {
        String json = call.getString("json");
        if (json == null) {
            call.reject("json is required");
            return;
        }
        WidgetStore.saveSnapshot(getContext(), json);
        Widgets.refreshAll(getContext());
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        WidgetStore.clear(getContext());
        Widgets.refreshAll(getContext());
        call.resolve();
    }

    /** How many of each widget are on the home screen, and whether Android can add one from the app. */
    @PluginMethod
    public void status(PluginCall call) {
        AppWidgetManager m = AppWidgetManager.getInstance(getContext());
        JSObject r = new JSObject();
        r.put("pinSupported", Build.VERSION.SDK_INT >= 26 && m.isRequestPinAppWidgetSupported());
        r.put("miloDay", m.getAppWidgetIds(new ComponentName(getContext(), MiloDayWidget.class)).length);
        r.put("logBar", m.getAppWidgetIds(new ComponentName(getContext(), LogBarWidget.class)).length);
        call.resolve(r);
    }

    /**
     * Android's own "Add to home screen" dialog for a widget ("milo" or "logbar"), previewing
     * it with today's real numbers. Resolves { requested: false } where the launcher can't.
     */
    @PluginMethod
    public void requestPin(PluginCall call) {
        JSObject r = new JSObject();
        AppWidgetManager m = AppWidgetManager.getInstance(getContext());
        if (Build.VERSION.SDK_INT < 26 || !m.isRequestPinAppWidgetSupported()) {
            r.put("requested", false);
            call.resolve(r);
            return;
        }
        boolean logBar = "logbar".equals(call.getString("kind", "milo"));
        WidgetDay day = WidgetDay.load(getContext());
        Bundle extras = new Bundle();
        extras.putParcelable(AppWidgetManager.EXTRA_APPWIDGET_PREVIEW,
            logBar ? LogBarWidget.views(getContext(), day) : MiloDayWidget.preview(getContext(), day));
        ComponentName provider = new ComponentName(getContext(), logBar ? LogBarWidget.class : MiloDayWidget.class);
        // Android calls this back once the widget is on the home screen (see onPinned).
        android.app.PendingIntent done = android.app.PendingIntent.getBroadcast(getContext(), 12,
            new Intent(getContext(), MiloDayWidget.class).setAction(MiloDayWidget.ACTION_PINNED),
            android.app.PendingIntent.FLAG_UPDATE_CURRENT | android.app.PendingIntent.FLAG_IMMUTABLE);
        r.put("requested", m.requestPinAppWidget(provider, extras, done));
        call.resolve(r);
    }

    @PluginMethod
    public void takePendingWater(PluginCall call) {
        JSONObject p = WidgetStore.takePending(getContext());
        JSObject r = new JSObject();
        r.put("glasses", p.optInt("glasses", 0));
        if (p.has("date")) r.put("date", p.optString("date"));
        call.resolve(r);
    }
}
