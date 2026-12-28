package in.iamsreehari.macrotracker.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.view.View;
import android.widget.RemoteViews;

import in.iamsreehari.macrotracker.R;

/**
 * Log bar (widget design W3, slim): like a search bar on the home screen.
 * Milo (with today's mood), "What did you eat?" to type, Scan and Speak.
 */
public class LogBarWidget extends AppWidgetProvider {
    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        Widgets.refreshAll(c);
    }

    static RemoteViews views(Context c, WidgetDay d) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_log_bar);
        v.setImageViewResource(R.id.face, Widgets.moodDrawable(d.mood));
        if (!d.signedIn) {
            v.setTextViewText(R.id.hint, "Sign in to MacroTracker");
            v.setViewVisibility(R.id.btn_cam, View.GONE);
            v.setViewVisibility(R.id.btn_mic, View.GONE);
            v.setOnClickPendingIntent(R.id.root, Widgets.open(c, "today", null));
            return v;
        }
        v.setOnClickPendingIntent(R.id.root, Widgets.open(c, "type", null));
        v.setOnClickPendingIntent(R.id.face, Widgets.open(c, "today", null));
        v.setOnClickPendingIntent(R.id.btn_cam, Widgets.open(c, "scan", null));
        v.setOnClickPendingIntent(R.id.btn_mic, Widgets.open(c, "voice", null));
        return v;
    }
}
