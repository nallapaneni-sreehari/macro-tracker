package in.iamsreehari.macrotracker.widget;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;

import in.iamsreehari.macrotracker.MainActivity;
import in.iamsreehari.macrotracker.R;

/** What both widgets share: taps that open the app, redrawing, the next timed redraw, Milo's ring. */
final class Widgets {
    /** Opens the app; extras say what for (read by MiloWidgetPlugin). */
    static final String ACTION_OPEN = "in.iamsreehari.macrotracker.WIDGET";
    static final String EXTRA_ACTION = "mt_widget";
    static final String EXTRA_MEAL = "mt_meal";

    private Widgets() {}

    /** today, voice, scan, type, or log (with a meal). */
    static PendingIntent open(Context c, String action, String meal) {
        Intent i = new Intent(c, MainActivity.class)
            .setAction(ACTION_OPEN)
            .putExtra(EXTRA_ACTION, action)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (meal != null) i.putExtra(EXTRA_MEAL, meal);
        int code;
        switch (action) {
            case "voice": code = 2; break;
            case "scan": code = 3; break;
            case "type": code = 4; break;
            case "log": code = 5; break;
            default: code = 1;
        }
        return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static PendingIntent addWater(Context c) {
        Intent i = new Intent(c, MiloDayWidget.class).setAction(MiloDayWidget.ACTION_ADD_WATER);
        return PendingIntent.getBroadcast(c, 10, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent refresh(Context c) {
        Intent i = new Intent(c, MiloDayWidget.class).setAction(MiloDayWidget.ACTION_REFRESH);
        return PendingIntent.getBroadcast(c, 11, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Redraw every widget on the home screen. */
    static void refreshAll(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        WidgetDay day = WidgetDay.load(c);
        int[] milo = m.getAppWidgetIds(new ComponentName(c, MiloDayWidget.class));
        for (int id : milo) m.updateAppWidget(id, MiloDayWidget.views(c, m, id, day));
        for (int id : m.getAppWidgetIds(new ComponentName(c, LogBarWidget.class))) m.updateAppWidget(id, LogBarWidget.views(c, day));
        schedule(c, day, milo.length > 0);
    }

    /** Redraw again when Milo's mood may change (a meal window, water pace, midnight). Inexact is fine. */
    static void schedule(Context c, WidgetDay day, boolean any) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        if (!any || !day.signedIn) {
            am.cancel(refresh(c));
            return;
        }
        am.set(AlarmManager.RTC, Math.max(System.currentTimeMillis() + 60_000L, day.nextChangeAt), refresh(c));
    }

    static int moodDrawable(String mood) {
        switch (mood) {
            case "hungry": return R.drawable.milo_hungry;
            case "thirsty": return R.drawable.milo_thirsty;
            case "proud": return R.drawable.milo_proud;
            default: return R.drawable.milo_happy;
        }
    }

    /**
     * Milo inside a ring that fills with the day (calories; water when he's thirsty).
     * One bitmap, shared by every size of the widget, kept small for the home screen.
     */
    static Bitmap ring(Context c, WidgetDay d) {
        float density = c.getResources().getDisplayMetrics().density;
        int size = Math.min(256, Math.round(104 * density));
        Bitmap b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(b);

        float pct;
        int color;
        switch (d.mood) {
            case "hungry": color = 0xFFF59E0B; pct = frac(d.kcal, d.kcalGoal); break;
            case "thirsty": color = 0xFF38BDF8; pct = frac(d.glasses(), d.goalGlasses()); break;
            case "proud": color = 0xFFA3E635; pct = 1f; break;
            default: color = d.over() ? 0xFFF59E0B : 0xFF059669; pct = frac(d.kcal, d.kcalGoal);
        }
        if (!d.signedIn) pct = 0f;

        float stroke = size * 0.085f;
        RectF r = new RectF(stroke / 2, stroke / 2, size - stroke / 2, size - stroke / 2);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeWidth(stroke);
        p.setStrokeCap(Paint.Cap.ROUND);
        p.setColor(color);
        p.setAlpha(46);
        cv.drawArc(r, 0, 360, false, p);
        if (pct > 0) {
            p.setAlpha(255);
            cv.drawArc(r, -90, 360 * Math.min(1f, pct), false, p);
        }

        Drawable milo = c.getDrawable(moodDrawable(d.mood));
        if (milo != null) {
            int h = Math.round(size * 0.6f), w = Math.round(h * 84f / 88f);
            int left = (size - w) / 2, top = (size - h) / 2;
            milo.setBounds(left, top, left + w, top + h);
            milo.draw(cv);
        }
        return b;
    }

    private static float frac(int v, int goal) {
        return goal > 0 ? Math.max(0f, (float) v / goal) : 0f;
    }
}
