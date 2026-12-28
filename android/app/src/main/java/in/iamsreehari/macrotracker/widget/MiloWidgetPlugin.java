package in.iamsreehari.macrotracker.widget;

import android.content.Intent;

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

    @Override
    public void load() {
        if (getActivity() != null) deliver(getActivity().getIntent());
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

    @PluginMethod
    public void takePendingWater(PluginCall call) {
        JSONObject p = WidgetStore.takePending(getContext());
        JSObject r = new JSObject();
        r.put("glasses", p.optInt("glasses", 0));
        if (p.has("date")) r.put("date", p.optString("date"));
        call.resolve(r);
    }
}
