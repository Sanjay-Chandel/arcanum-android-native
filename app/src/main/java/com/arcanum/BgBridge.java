package com.arcanum;

import android.app.Activity;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.Locale;

/*
 * Buttons for the page that answer one question: "is Android really letting this app check for news
 * while it is closed?" It reports when the background check last ran, can run a check right now
 * (so you can see real notifications arrive), and opens the phone settings that decide whether
 * Android may keep the app working in the background.
 */
public final class BgBridge {

    private static final String PREFS = "arcanum_watch";
    private static final int JOB_ID = 1001;

    private final Activity activity;

    BgBridge(Activity activity) {
        this.activity = activity;
    }

    private SharedPreferences prefs() {
        return activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /* {"lastRun": <ms, 0 = never>, "scheduled": true/false, "summary": "..."} */
    @JavascriptInterface
    public String backgroundStatus() {
        SharedPreferences p = prefs();
        boolean scheduled = false;
        try {
            JobScheduler js = (JobScheduler) activity.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (js != null) {
                for (JobInfo j : js.getAllPendingJobs()) {
                    if (j.getId() == JOB_ID) scheduled = true;
                }
            }
        } catch (Exception ignored) {
        }
        return "{\"lastRun\":" + p.getLong("lastRun", 0)
                + ",\"scheduled\":" + scheduled
                + ",\"summary\":" + JSONObject.quote(p.getString("lastSummary", "")) + "}";
    }

    /* Runs the same checks as the background job, right now, and makes recent items produce
       notifications (by forgetting what was "already seen"). The result is read back with backgroundStatus(). */
    @JavascriptInterface
    public void runCheckNow() {
        final Context ctx = activity.getApplicationContext();

        new Thread(new Runnable() {
            @Override
            public void run() {
                SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);

                JSONArray symbols = new JSONArray();
                JSONObject on = new JSONObject();
                try {
                    symbols = new JSONArray(p.getString("symbols", "[]"));
                } catch (Exception ignored) {
                }
                try {
                    on = new JSONObject(p.getString("alerts", "{}"));
                } catch (Exception ignored) {
                }

                String[][] tabs = {{"deals", "Deals"}, {"results", "Results"}, {"actions", "Actions"}, {"ipo", "IPO"}};

                SharedPreferences.Editor e = p.edit();
                int stockCount = 0;
                for (int i = 0; i < symbols.length() && i < 20; i++) {
                    String s = symbols.optString(i, "").trim().toUpperCase(Locale.ROOT);
                    if (s.isEmpty()) continue;
                    e.putStringSet("seen_" + s, new HashSet<String>());
                    stockCount++;
                }
                for (String[] t : tabs) {
                    if (on.optBoolean(t[0], false)) e.putStringSet("tabseen_" + t[0], new HashSet<String>());
                }
                e.apply();

                try {
                    WatchChecker.run(ctx);
                } catch (Throwable ignored) {
                }
                try {
                    TabChecker.run(ctx);
                } catch (Throwable ignored) {
                }

                StringBuilder sb = new StringBuilder();
                boolean any = false;

                for (String[] t : tabs) {
                    if (!on.optBoolean(t[0], false)) continue;
                    any = true;
                    java.util.Set<String> found = p.getStringSet("tabseen_" + t[0], null);
                    sb.append(t[1]).append(": ").append(found == null ? 0 : found.size()).append(" found. ");
                }

                if (stockCount > 0) {
                    any = true;
                    int total = 0;
                    for (int i = 0; i < symbols.length() && i < 20; i++) {
                        String s = symbols.optString(i, "").trim().toUpperCase(Locale.ROOT);
                        java.util.Set<String> found = p.getStringSet("seen_" + s, null);
                        if (found != null) total += found.size();
                    }
                    sb.append("Watchlist: ").append(total).append(" found. ");
                }

                String summary = any
                        ? "Check done. " + sb + "(\"0 found\" means no connection, or nothing matched.)"
                        : "Nothing to check yet: add a stock to the watchlist or switch Notify me on for a tab.";

                p.edit().putLong("lastRun", System.currentTimeMillis()).putString("lastSummary", summary).apply();
            }
        }).start();
    }

    @JavascriptInterface
    public void openAppSettings() {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    Intent i = new Intent("android.settings.APPLICATION_DETAILS_SETTINGS");
                    i.setData(Uri.parse("package:" + activity.getPackageName()));
                    activity.startActivity(i);
                } catch (Exception ignored) {
                }
            }
        });
    }

    @JavascriptInterface
    public void openBatterySettings() {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    activity.startActivity(new Intent("android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS"));
                } catch (Exception first) {
                    try {
                        Intent i = new Intent("android.settings.APPLICATION_DETAILS_SETTINGS");
                        i.setData(Uri.parse("package:" + activity.getPackageName()));
                        activity.startActivity(i);
                    } catch (Exception ignored) {
                    }
                }
            }
        });
    }

    /* Cancels and schedules the 15-minute background job again. */
    @JavascriptInterface
    public void rescheduleJob() {
        try {
            JobScheduler js = (JobScheduler) activity.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (js == null) return;
            js.cancel(JOB_ID);
            JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(activity, WatchJobService.class))
                    .setPeriodic(15L * 60L * 1000L)
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPersisted(true)
                    .build();
            js.schedule(job);
        } catch (Exception ignored) {
        }
    }
}