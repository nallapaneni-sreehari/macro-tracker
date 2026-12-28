package in.iamsreehari.macrotracker.widget;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/**
 * Today as the widgets see it, worked out at draw time from the app's snapshot, so
 * Milo's mood follows the clock without the app running. The rules mirror moodAt() in
 * src/app/models/widget-snapshot.ts (tested there); keep the two in step.
 */
final class WidgetDay {
    static final double GLASS_L = 0.25;

    boolean signedIn;
    String date;
    int kcal, kcalGoal, protein, proteinGoal, carbs, carbsGoal, fat, fatGoal;
    double waterL, waterGoalL;
    /** happy, hungry, thirsty or proud. */
    String mood = "happy";
    /** The meal Milo is hungry for. */
    String meal;
    /** When the mood may change next (epoch ms), for the next redraw. */
    long nextChangeAt;

    private WidgetDay() {}

    static String key(Calendar c) {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(c.getTime());
    }

    static WidgetDay load(Context ctx) {
        WidgetDay d = new WidgetDay();
        Calendar now = Calendar.getInstance();
        d.date = key(now);
        JSONObject s = WidgetStore.snapshot(ctx);
        if (s == null || s.optJSONObject("api") == null) return d; // signed out
        d.signedIn = true;

        Calendar y = (Calendar) now.clone();
        y.add(Calendar.DAY_OF_MONTH, -1);
        String snapDate = s.optString("date");
        boolean same = d.date.equals(snapDate);

        d.kcalGoal = s.optInt("kcalGoal");
        d.proteinGoal = s.optInt("proteinGoal");
        d.carbsGoal = s.optInt("carbsGoal");
        d.fatGoal = s.optInt("fatGoal");
        d.waterGoalL = s.optDouble("waterGoalL", 3);
        if (same) {
            d.kcal = s.optInt("kcal");
            d.protein = s.optInt("protein");
            d.carbs = s.optInt("carbs");
            d.fat = s.optInt("fat");
            d.waterL = s.optDouble("waterL", 0);
        }
        // + Glass taps that aren't in the snapshot yet
        d.waterL += WidgetStore.unsaved(ctx, d.date) * GLASS_L;

        // A new day since the app last sent numbers: nothing logged yet, tomorrow's windows.
        JSONArray hungry = same ? s.optJSONArray("hungry") : key(y).equals(snapDate) ? s.optJSONArray("hungryTomorrow") : null;
        JSONObject water = s.optJSONObject("water");

        int minute = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);
        int next = 24 * 60; // midnight: a new day
        d.mood = "happy";

        boolean proud = d.kcalGoal > 0 && d.proteinGoal > 0 && d.kcal >= d.kcalGoal * 0.9 && d.kcal <= d.kcalGoal * 1.1 && d.protein >= d.proteinGoal;
        if (proud) d.mood = "proud";

        if (hungry != null) {
            for (int i = 0; i < hungry.length(); i++) {
                JSONObject w = hungry.optJSONObject(i);
                if (w == null) continue;
                int from = w.optInt("from"), to = w.optInt("to");
                if (from > minute) next = Math.min(next, from);
                if (to > minute) next = Math.min(next, to);
                if (!proud && d.meal == null && minute >= from && minute < to) {
                    d.mood = "hungry";
                    d.meal = w.optString("meal");
                }
            }
        }

        if (water != null && d.waterGoalL > 0) {
            int from = water.optInt("from"), to = water.optInt("to");
            double behind = water.optDouble("behindL", 0.5);
            if (from > minute) next = Math.min(next, from);
            if (to >= minute) next = Math.min(next, to + 1);
            // The minute at which today's water falls `behind` litres short of the pace.
            int starts = (int) Math.ceil(from + (d.waterL + behind) * (to - from) / d.waterGoalL);
            if (starts > minute && starts <= to) next = Math.min(next, starts);
            if ("happy".equals(d.mood) && minute >= from && minute <= to && d.waterL < d.waterGoalL) {
                double pace = d.waterGoalL * (minute - from) / (to - from);
                if (d.waterL < pace - behind) d.mood = "thirsty";
            }
        }

        Calendar at = (Calendar) now.clone();
        at.set(Calendar.HOUR_OF_DAY, 0);
        at.set(Calendar.MINUTE, 0);
        at.set(Calendar.SECOND, 5);
        at.set(Calendar.MILLISECOND, 0);
        d.nextChangeAt = at.getTimeInMillis() + next * 60_000L;
        return d;
    }

    int kcalLeft() {
        return kcalGoal - kcal;
    }

    int proteinLeft() {
        return Math.max(0, proteinGoal - protein);
    }

    int glasses() {
        return (int) Math.round(waterL / GLASS_L);
    }

    int goalGlasses() {
        return Math.max(1, (int) Math.round(waterGoalL / GLASS_L));
    }

    boolean over() {
        return kcalGoal > 0 && kcal > kcalGoal * 1.1;
    }

    static String n(int v) {
        return String.format(Locale.getDefault(), "%,d", v);
    }

    /** For debugging only. */
    @Override
    public String toString() {
        return date + " " + mood + (meal != null ? "(" + meal + ")" : "") + " " + kcal + "/" + kcalGoal + " next " + new Date(nextChangeAt);
    }
}
