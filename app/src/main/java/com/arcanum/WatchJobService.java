package com.arcanum;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.Context;

/* Runs the watchlist check about every 15 minutes, in the background, even when the app is closed. */
public class WatchJobService extends JobService {

    @Override
    public boolean onStartJob(final JobParameters params) {
        final Context ctx = getApplicationContext();

        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    WatchChecker.run(ctx);   /* your watchlist stocks */
                } catch (Throwable ignored) {
                }
                try {
                    TabChecker.run(ctx);     /* the tabs you switched "Notify me" on for */
                } catch (Throwable ignored) {
                } finally {
                    try {
                        /* remembered so the app can show "last background check: 12 min ago" */
                        ctx.getSharedPreferences("arcanum_watch", Context.MODE_PRIVATE).edit()
                                .putLong("lastRun", System.currentTimeMillis())
                                .putString("lastSummary", "Background check ran.")
                                .apply();
                    } catch (Throwable ignored) {
                    }
                    jobFinished(params, false);
                }
            }
        }).start();

        return true; /* work continues on the thread above */
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true; /* if Android stops the job early, run it again later */
    }
}