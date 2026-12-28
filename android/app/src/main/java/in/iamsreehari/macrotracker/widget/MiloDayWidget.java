package in.iamsreehari.macrotracker.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.text.style.StyleSpan;
import android.util.SizeF;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

import java.util.HashMap;
import java.util.Map;

import in.iamsreehari.macrotracker.R;

/**
 * Milo's day (widget design W1): Milo inside a ring that fills as you eat, with calories
 * and protein left. Resizable: wide 4x2 (with carbs, fat, Speak / Scan / + Glass), small
 * 2x2 and slim 4x1. His face shows the day: happy, hungry (a meal not logged), thirsty
 * (behind on water) or proud (goals hit).
 */
public class MiloDayWidget extends AppWidgetProvider {
    static final String ACTION_ADD_WATER = "in.iamsreehari.macrotracker.widget.ADD_WATER";
    static final String ACTION_REFRESH = "in.iamsreehari.macrotracker.widget.REFRESH";
    /** Android's callback after a widget was added from the app (requestPin). */
    static final String ACTION_PINNED = "in.iamsreehari.macrotracker.widget.PINNED";

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        Widgets.refreshAll(c);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, Bundle options) {
        m.updateAppWidget(id, views(c, m, id, WidgetDay.load(c)));
    }

    @Override
    public void onDisabled(Context c) {
        Widgets.schedule(c, WidgetDay.load(c), false);
    }

    @Override
    public void onReceive(Context c, Intent intent) {
        super.onReceive(c, intent);
        String a = intent.getAction();
        if (ACTION_ADD_WATER.equals(a)) WaterSync.add(c, goAsync());
        else if (ACTION_REFRESH.equals(a)) Widgets.refreshAll(c);
        else if (ACTION_PINNED.equals(a)) MiloWidgetPlugin.onPinned();
    }

    /** Every size at once on Android 12+ (the launcher picks); older launchers get the one that fits. */
    static RemoteViews views(Context c, AppWidgetManager m, int id, WidgetDay d) {
        Bitmap ring = Widgets.ring(c, d);
        if (Build.VERSION.SDK_INT >= 31) {
            Map<SizeF, RemoteViews> sizes = new HashMap<>();
            sizes.put(new SizeF(110f, 40f), slim(c, d));
            sizes.put(new SizeF(110f, 100f), small(c, d, ring));
            sizes.put(new SizeF(220f, 100f), wide(c, d, ring, false));
            sizes.put(new SizeF(220f, 125f), wide(c, d, ring, true));
            return new RemoteViews(sizes);
        }
        Bundle o = m.getAppWidgetOptions(id);
        int w = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250);
        int h = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 110);
        if (h > 0 && h < 100) return slim(c, d);
        if (w > 0 && w < 220) return small(c, d, ring);
        return wide(c, d, ring, h <= 0 || h >= 125);
    }

    /** The wide size with today's numbers, for the "Add to home screen" dialog. */
    static RemoteViews preview(Context c, WidgetDay d) {
        return wide(c, d, Widgets.ring(c, d), true);
    }

    // ── Sizes ──

    private static RemoteViews wide(Context c, WidgetDay d, Bitmap ring, boolean bars) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_milo_wide);
        v.setImageViewBitmap(R.id.ring, ring);
        if (!d.signedIn) {
            v.setTextViewText(R.id.label, "MACROTRACKER");
            v.setTextViewText(R.id.big, "Sign in");
            v.setTextViewText(R.id.big_unit, "");
            v.setTextViewText(R.id.sub, "Milo will show your day here");
            v.setViewVisibility(R.id.bars, View.GONE);
            v.setViewVisibility(R.id.actions, View.GONE);
            v.setOnClickPendingIntent(R.id.root, Widgets.open(c, "today", null));
            return v;
        }
        switch (d.mood) {
            case "hungry":
                label(c, v, d.meal.toUpperCase() + " NOT LOGGED", R.color.widget_hungry);
                break;
            case "thirsty":
                label(c, v, "WATER BEHIND", R.color.widget_thirsty);
                break;
            case "proud":
                label(c, v, "GOALS HIT", R.color.widget_proud);
                break;
            default:
                v.setTextViewText(R.id.label, "TODAY");
        }
        if ("proud".equals(d.mood)) {
            v.setTextViewText(R.id.big, WidgetDay.n(d.kcal));
            v.setTextViewText(R.id.big_unit, "of " + WidgetDay.n(d.kcalGoal));
            SpannableStringBuilder s = new SpannableStringBuilder(protein(c, d, ""));
            s.append(" · ").append(d.glasses() >= d.goalGlasses() ? "water done" : d.glasses() + " of " + d.goalGlasses() + " glasses");
            v.setTextViewText(R.id.sub, s);
        } else {
            v.setTextViewText(R.id.big, WidgetDay.n(Math.abs(d.kcalLeft())));
            v.setTextViewText(R.id.big_unit, d.kcalLeft() < 0 ? "kcal over" : "kcal left");
            v.setTextViewText(R.id.sub, protein(c, d, " to go"));
        }
        v.setViewVisibility(R.id.bars, bars ? View.VISIBLE : View.GONE);
        v.setProgressBar(R.id.carbs_bar, 100, pct(d.carbs, d.carbsGoal), false);
        v.setProgressBar(R.id.fat_bar, 100, pct(d.fat, d.fatGoal), false);
        v.setTextViewText(R.id.carbs_val, "C " + d.carbs + " g");
        v.setTextViewText(R.id.fat_val, "F " + d.fat + " g");
        v.setTextViewText(R.id.water_val, "+ " + d.glasses() + "/" + d.goalGlasses());

        v.setOnClickPendingIntent(R.id.root, "hungry".equals(d.mood) ? Widgets.open(c, "log", d.meal) : Widgets.open(c, "today", null));
        v.setOnClickPendingIntent(R.id.btn_mic, Widgets.open(c, "voice", null));
        v.setOnClickPendingIntent(R.id.btn_cam, Widgets.open(c, "scan", null));
        v.setOnClickPendingIntent(R.id.btn_water, Widgets.addWater(c));
        return v;
    }

    private static RemoteViews small(Context c, WidgetDay d, Bitmap ring) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_milo_small);
        v.setImageViewBitmap(R.id.ring, ring);
        if (!d.signedIn) {
            v.setTextViewText(R.id.big, "Sign in");
            v.setTextViewText(R.id.sub, "to see your day");
            v.setOnClickPendingIntent(R.id.root, Widgets.open(c, "today", null));
            return v;
        }
        switch (d.mood) {
            case "hungry":
                alert(c, v, d.meal + " not logged", R.color.widget_hungry, "Tap to add it");
                v.setOnClickPendingIntent(R.id.root, Widgets.open(c, "log", d.meal));
                return v;
            case "thirsty":
                alert(c, v, d.glasses() + " of " + d.goalGlasses() + " glasses", R.color.widget_thirsty, "Tap to add a glass");
                v.setOnClickPendingIntent(R.id.root, Widgets.addWater(c));
                return v;
            case "proud":
                alert(c, v, "Goals hit!", R.color.widget_proud, WidgetDay.n(d.kcal) + " kcal · " + d.protein + " g protein");
                break;
            default:
                v.setTextViewText(R.id.big, WidgetDay.n(Math.abs(d.kcalLeft())) + (d.kcalLeft() < 0 ? " kcal over" : " kcal"));
                v.setTextViewText(R.id.sub, protein(c, d, " left"));
        }
        v.setOnClickPendingIntent(R.id.root, Widgets.open(c, "today", null));
        return v;
    }

    private static RemoteViews slim(Context c, WidgetDay d) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_milo_slim);
        v.setImageViewResource(R.id.face, Widgets.moodDrawable(d.mood));
        if (!d.signedIn) {
            v.setTextViewText(R.id.big, "Sign in to MacroTracker");
            v.setTextViewText(R.id.sub, "Milo will show your day here");
            v.setViewVisibility(R.id.btn_mic, View.GONE);
            v.setOnClickPendingIntent(R.id.root, Widgets.open(c, "today", null));
            return v;
        }
        v.setOnClickPendingIntent(R.id.btn_mic, Widgets.open(c, "voice", null));
        switch (d.mood) {
            case "hungry":
                big(c, v, d.meal + " not logged", R.color.widget_hungry);
                v.setTextViewText(R.id.sub, "Tap to add it");
                v.setOnClickPendingIntent(R.id.root, Widgets.open(c, "log", d.meal));
                return v;
            case "thirsty":
                big(c, v, d.glasses() + " of " + d.goalGlasses() + " glasses", R.color.widget_thirsty);
                v.setTextViewText(R.id.sub, "Tap to add a glass");
                v.setOnClickPendingIntent(R.id.root, Widgets.addWater(c));
                return v;
            case "proud":
                big(c, v, "Goals hit!", R.color.widget_proud);
                v.setTextViewText(R.id.sub, WidgetDay.n(d.kcal) + " of " + WidgetDay.n(d.kcalGoal) + " kcal · protein done");
                break;
            default:
                v.setTextViewText(R.id.big, WidgetDay.n(Math.abs(d.kcalLeft())) + (d.kcalLeft() < 0 ? " kcal over" : " kcal left"));
                v.setTextViewText(R.id.sub, protein(c, d, " to go"));
        }
        v.setOnClickPendingIntent(R.id.root, Widgets.open(c, "today", null));
        return v;
    }

    // ── Bits ──

    /** "62 g protein" in the protein colour, then the tail; or "Protein goal hit". */
    private static CharSequence protein(Context c, WidgetDay d, String tail) {
        if (d.proteinGoal <= 0) return "";
        int left = d.proteinLeft();
        String head = left >= 5 ? left + " g protein" : "Protein goal hit";
        SpannableStringBuilder s = new SpannableStringBuilder(head);
        s.setSpan(new ForegroundColorSpan(c.getColor(R.color.widget_protein)), 0, head.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        s.setSpan(new StyleSpan(Typeface.BOLD), 0, head.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        if (left >= 5) s.append(tail);
        return s;
    }

    private static void label(Context c, RemoteViews v, String text, int color) {
        v.setTextViewText(R.id.label, text);
        v.setTextColor(R.id.label, c.getColor(color));
    }

    private static void big(Context c, RemoteViews v, String text, int color) {
        v.setTextViewText(R.id.big, text);
        v.setTextColor(R.id.big, c.getColor(color));
    }

    /** Small size: a short message in place of the numbers. */
    private static void alert(Context c, RemoteViews v, String text, int color, String sub) {
        big(c, v, text, color);
        v.setTextViewTextSize(R.id.big, TypedValue.COMPLEX_UNIT_SP, 14);
        v.setTextViewText(R.id.sub, sub);
    }

    private static int pct(int v, int goal) {
        return goal > 0 ? Math.min(100, Math.round(100f * v / goal)) : 0;
    }
}
