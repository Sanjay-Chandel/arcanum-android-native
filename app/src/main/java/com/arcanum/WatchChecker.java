package com.arcanum;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.util.Xml;

import org.json.JSONArray;
import org.json.JSONObject;
import org.xmlpull.v1.XmlPullParser;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.StringReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.regex.Pattern;

/*
 * Looks at every stock on the watchlist and notifies about anything new: news from sites that
 * can be read without a login, and NSE filings. Runs from WatchJobService about every 15 minutes,
 * also when the app is closed. What was already reported is remembered, so nothing repeats.
 */
final class WatchChecker {

    private WatchChecker() {}

    static final String CHANNEL_ID = "arcanum_watchlist";

    private static final String PREFS = "arcanum_watch";
    private static final Pattern SYMBOL = Pattern.compile("[A-Z0-9&\\-^]{1,20}");
    private static final TimeZone IST = TimeZone.getTimeZone("Asia/Kolkata");

    private static final String UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

    /* Sites that put articles behind a login or subscription - skipped. Same list as the app. */
    private static final String[] PAYWALLED = {
            "kalkine", "business standard", "businessline", "bloomberg", "financial times",
            "wall street journal", "wsj", "barron", "the economist", "seeking alpha", "equitymaster",
            "value research", "morningstar", "marketscreener", "trendlyne", "stockedge", "et prime",
            "etprime", "moneycontrol pro"
    };

    private static final Map<String, String> NAMES = new HashMap<String, String>();

    private static String nseCookie = null;
    private static long nseCookieAt = 0;

    static final class Item {
        String id = "";
        String title = "";
        String source = "";
        String link = "";
        long ts = 0;
    }

    /* ---------------------------------------------------------------- the periodic check */

    static void run(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);

        JSONArray symbols;
        try {
            symbols = new JSONArray(prefs.getString("symbols", "[]"));
        } catch (Exception e) {
            return;
        }

        int budget = 6; /* never flood the phone with more than a handful per check */
        long cutoff = System.currentTimeMillis() - 48L * 3600L * 1000L;

        for (int i = 0; i < symbols.length() && i < 20; i++) {
            String symbol = symbols.optString(i, "").trim().toUpperCase(Locale.ROOT);
            if (!SYMBOL.matcher(symbol).matches()) continue;

            try {
                List<Item> items = fetchUpdates(symbol);

                Set<String> saved = prefs.getStringSet("seen_" + symbol, null);
                Set<String> seen = saved == null ? null : new HashSet<String>(saved);

                Set<String> current = new HashSet<String>();
                for (Item it : items) current.add(it.id);

                /* First time this stock is seen: remember what exists, say nothing. */
                List<Item> fresh = new ArrayList<Item>();
                if (seen != null) {
                    for (Item it : items) {
                        if (!seen.contains(it.id) && it.ts >= cutoff) fresh.add(it);
                    }
                }

                if (!fresh.isEmpty() && budget > 0) {
                    announce(ctx, symbol, fresh);
                    budget--;
                }

                Set<String> merged = new HashSet<String>(current);
                if (seen != null && seen.size() < 150) merged.addAll(seen);

                prefs.edit().putStringSet("seen_" + symbol, merged).apply();
            } catch (Exception ignored) {
                /* network trouble: leave this stock's record alone and try again next time */
            }
        }
    }

    private static void announce(Context ctx, String symbol, List<Item> fresh) {
        SimpleDateFormat f = new SimpleDateFormat("d MMM, h:mm a", Locale.ENGLISH);
        f.setTimeZone(IST);

        List<String> lines = new ArrayList<String>();
        for (int i = 0; i < fresh.size() && i < 4; i++) {
            Item it = fresh.get(i);
            String when = it.ts > 0 ? f.format(new Date(it.ts)) + " \u00b7 " : "";
            lines.add(when + it.title);
        }

        String title = symbol + " \u00b7 " + fresh.size() + " new update" + (fresh.size() == 1 ? "" : "s");
        String url = fresh.size() == 1 ? fresh.get(0).link : null;

        notifyUser(ctx, symbol.hashCode() & 0x7fffffff, title, lines.get(0), lines, url);
    }

    /* ---------------------------------------------------------------- notifications */

    static void notifyUser(Context ctx, int id, String title, String text,
                           List<String> lines, String url) {
        if (Build.VERSION.SDK_INT >= 33
                && ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                != PackageManager.PERMISSION_GRANTED) {
            return; /* notifications not allowed (yet) */
        }

        NotificationManager nm =
                (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Watchlist updates", NotificationManager.IMPORTANCE_DEFAULT); // API26
            channel.setDescription("News and filings for the stocks on your watchlist"); // API26
            nm.createNotificationChannel(channel); // API26
        }

        Intent open;
        if (url != null && !url.isEmpty()) {
            open = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        } else {
            open = new Intent(ctx, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        }

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;

        PendingIntent pending = (url != null && !url.isEmpty())
                ? PendingIntent.getActivity(ctx, id, open, flags)
                : PendingIntent.getActivity(ctx, 0, open, flags);

        Notification.Builder builder = new Notification.Builder(ctx);
        if (Build.VERSION.SDK_INT >= 26) {
            builder = new Notification.Builder(ctx, CHANNEL_ID); // API26
        }

        builder.setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title)
                .setContentText(text)
                .setAutoCancel(true)
                .setContentIntent(pending);

        if (lines != null && lines.size() > 1) {
            Notification.InboxStyle style = new Notification.InboxStyle();
            for (String line : lines) style.addLine(line);
            builder.setStyle(style);
        } else {
            builder.setStyle(new Notification.BigTextStyle().bigText(text));
        }

        nm.notify(id, builder.build());
    }

    /* ---------------------------------------------------------------- finding updates */

    /* Throws if the news request itself fails, so a network error is never mistaken for "nothing new". */
    private static List<Item> fetchUpdates(String symbol) throws Exception {
        String name = companyName(symbol);

        String terms = "\"" + symbol + "\"";
        if (name.length() > 2) terms += " OR \"" + name + "\"";
        String query = "(" + terms + ") (share OR stock OR results OR dividend OR order OR IPO) when:3d";

        String rss = httpGet("https://news.google.com/rss/search?q="
                + URLEncoder.encode(query, "UTF-8") + "&hl=en-IN&gl=IN&ceid=IN:en", null, null);

        List<Item> all = parseRss(rss);

        try {
            all.addAll(nseAnnouncements(symbol));
        } catch (Exception ignored) {
            /* NSE is often blocked for apps; the news alone is still useful */
        }

        Collections.sort(all, new Comparator<Item>() {
            @Override
            public int compare(Item a, Item b) {
                return a.ts == b.ts ? 0 : (a.ts < b.ts ? 1 : -1);
            }
        });

        List<Item> out = new ArrayList<Item>();
        Set<String> titleKeys = new HashSet<String>();
        for (Item it : all) {
            if (isPaywalled(it.source) || isJunk(it.title)) continue;
            if (!"NSE".equals(it.source) && !isAbout(it.title, symbol, name)) continue; /* the headline must name the stock */
            String key = it.title.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
            if (key.length() > 60) key = key.substring(0, 60);
            if (!titleKeys.add(key)) continue; /* the same story from another site */
            out.add(it);
            if (out.size() >= 10) break;
        }
        return out;
    }

    /* Lower-cased words of a text, padded with spaces, so a phrase matches as whole words only. */
    private static String normWords(String s) {
        String t = s == null ? "" : s.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", " ").trim();
        return " " + t + " ";
    }

    /* A headline belongs to a stock only if it names it: the symbol as a whole word, the company's
       full name, or the first two words of that name. Passing mentions are not shown. */
    static boolean isAbout(String headline, String symbol, String name) {
        String h = normWords(headline);
        String sym = normWords(symbol).trim();
        if ((sym.length() >= 3 || sym.contains(" ")) && h.contains(" " + sym + " ")) return true;

        String cleanName = normWords(name).trim();
        String[] words = cleanName.isEmpty() ? new String[0] : cleanName.split(" ");
        if (words.length >= 2) {
            if (h.contains(" " + cleanName + " ")) return true;
            if (h.contains(" " + words[0] + " " + words[1] + " ")) return true;
        } else if (words.length == 1 && words[0].length() >= 5) {
            if (h.contains(" " + words[0] + " ")) return true;
        }
        return false;
    }

    private static boolean isPaywalled(String source) {
        String s = source == null ? "" : source.toLowerCase(Locale.ROOT);
        for (String p : PAYWALLED) {
            if (s.contains(p)) return true;
        }
        return false;
    }

    private static boolean isJunk(String title) {
        String t = title == null ? "" : title;
        return Pattern.compile("\\bundefined\\b", Pattern.CASE_INSENSITIVE).matcher(t).find()
                || Pattern.compile("\\bshare price live today\\b", Pattern.CASE_INSENSITIVE).matcher(t).find()
                || Pattern.compile("\\b(ltd\\.?|limited)\\s+(share|stock)\\s+price\\b", Pattern.CASE_INSENSITIVE).matcher(t).find();
    }

    private static List<Item> parseRss(String xml) throws Exception {
        List<Item> items = new ArrayList<Item>();

        XmlPullParser parser = Xml.newPullParser();
        parser.setInput(new StringReader(xml));

        SimpleDateFormat pub = new SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", Locale.ENGLISH);

        Item current = null;
        String tag = null;
        StringBuilder title = new StringBuilder();
        StringBuilder link = new StringBuilder();
        StringBuilder date = new StringBuilder();
        StringBuilder source = new StringBuilder();

        int event = parser.getEventType();
        while (event != XmlPullParser.END_DOCUMENT) {
            if (event == XmlPullParser.START_TAG) {
                tag = parser.getName();
                if ("item".equals(tag)) {
                    current = new Item();
                    title.setLength(0);
                    link.setLength(0);
                    date.setLength(0);
                    source.setLength(0);
                }
            } else if (event == XmlPullParser.TEXT && current != null && tag != null) {
                String text = parser.getText();
                if ("title".equals(tag)) title.append(text);
                else if ("link".equals(tag)) link.append(text);
                else if ("pubDate".equals(tag)) date.append(text);
                else if ("source".equals(tag)) source.append(text);
            } else if (event == XmlPullParser.END_TAG) {
                if ("item".equals(parser.getName()) && current != null) {
                    String headline = title.toString().trim();
                    String publisher = source.toString().trim();

                    /* Google News appends " - Publisher" to every headline. */
                    if (!publisher.isEmpty() && headline.endsWith(" - " + publisher)) {
                        headline = headline.substring(0, headline.length() - publisher.length() - 3).trim();
                    }

                    if (!headline.isEmpty()) {
                        current.title = headline;
                        current.source = publisher.isEmpty() ? "News" : publisher;
                        current.link = link.toString().trim();
                        try {
                            current.ts = pub.parse(date.toString().trim()).getTime();
                        } catch (Exception e) {
                            current.ts = 0;
                        }
                        String basis = current.link.isEmpty() ? headline : current.link;
                        current.id = "rss-" + Integer.toHexString(basis.hashCode());
                        items.add(current);
                    }
                    current = null;
                }
                tag = null;
            }
            event = parser.next();
        }

        return items;
    }

    /* NSE announcements for one stock. Needs NSE's session cookie, so it can fail - that is fine. */
    private static List<Item> nseAnnouncements(String symbol) throws Exception {
        String body = httpGet(
                "https://www.nseindia.com/api/corporate-announcements?index=equities&symbol="
                        + URLEncoder.encode(symbol, "UTF-8"),
                nseSession(), "https://www.nseindia.com/");

        JSONArray rows = body.trim().startsWith("[")
                ? new JSONArray(body)
                : new JSONObject(body).optJSONArray("data");

        List<Item> items = new ArrayList<Item>();
        if (rows == null) return items;

        SimpleDateFormat when = new SimpleDateFormat("dd-MMM-yyyy HH:mm:ss", Locale.ENGLISH);
        when.setTimeZone(IST);

        for (int i = 0; i < rows.length() && i < 15; i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row == null) continue;

            String desc = row.optString("desc", "").trim();
            String stamp = row.optString("an_dt", "").trim();
            if (desc.isEmpty()) continue;

            Item it = new Item();
            it.title = desc;
            it.source = "NSE";
            it.link = row.optString("attchmntFile", "");
            if (it.link.isEmpty()) {
                it.link = "https://www.nseindia.com/get-quotes/equity?symbol="
                        + URLEncoder.encode(symbol, "UTF-8");
            }
            try {
                it.ts = when.parse(stamp).getTime();
            } catch (Exception e) {
                it.ts = 0;
            }
            it.id = "nse-" + Integer.toHexString((desc + "|" + stamp).hashCode());
            items.add(it);
        }

        return items;
    }

    /* "Kalyan Jewellers India" for KALYANKJIL: headlines use the name, not the ticker. */
    private static String companyName(String symbol) {
        synchronized (NAMES) {
            String cached = NAMES.get(symbol);
            if (cached != null) return cached;
        }

        String name = "";
        try {
            String body = httpGet("https://query2.finance.yahoo.com/v1/finance/search?q="
                    + URLEncoder.encode(symbol, "UTF-8") + "&quotesCount=6&newsCount=0", null, null);

            JSONArray quotes = new JSONObject(body).optJSONArray("quotes");
            if (quotes != null) {
                JSONObject hit = null;
                for (int i = 0; i < quotes.length() && hit == null; i++) {
                    JSONObject q = quotes.optJSONObject(i);
                    if (q != null && (symbol + ".NS").equals(q.optString("symbol"))) hit = q;
                }
                for (int i = 0; i < quotes.length() && hit == null; i++) {
                    JSONObject q = quotes.optJSONObject(i);
                    if (q != null && q.optString("symbol").startsWith(symbol + ".")) hit = q;
                }
                if (hit != null) {
                    String raw = hit.optString("longname", hit.optString("shortname", ""));
                    name = raw.replaceAll("(?i)\\b(limited|ltd\\.?|inc\\.?|corporation|corp\\.?)\\b", "")
                            .replaceAll("\\s+", " ").trim();
                }
            }
        } catch (Exception ignored) {
            /* the ticker alone is still searched */
        }

        synchronized (NAMES) {
            NAMES.put(symbol, name);
        }
        return name;
    }

    /* ---------------------------------------------------------------- plain HTTP */

    private static synchronized String nseSession() throws Exception {
        if (nseCookie != null && System.currentTimeMillis() - nseCookieAt < 4 * 60 * 1000) {
            return nseCookie;
        }

        HttpURLConnection c = (HttpURLConnection) new URL("https://www.nseindia.com/").openConnection();
        c.setRequestMethod("GET");
        c.setConnectTimeout(10000);
        c.setReadTimeout(10000);
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("User-Agent", UA);
        c.setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
        c.setRequestProperty("Accept-Language", "en-IN,en;q=0.9");
        c.getResponseCode();

        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
            if (e.getKey() != null && e.getKey().equalsIgnoreCase("Set-Cookie")) {
                for (String raw : e.getValue()) {
                    String pair = raw.split(";", 2)[0].trim();
                    if (!pair.isEmpty()) {
                        if (sb.length() > 0) sb.append("; ");
                        sb.append(pair);
                    }
                }
            }
        }
        c.disconnect();

        if (sb.length() == 0) throw new Exception("NSE gave no session cookie");

        nseCookie = sb.toString();
        nseCookieAt = System.currentTimeMillis();
        return nseCookie;
    }

    private static String httpGet(String urlStr, String cookie, String referer) throws Exception {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(urlStr).openConnection();
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(12000);
            connection.setInstanceFollowRedirects(true);
            connection.setRequestProperty("User-Agent", UA);
            connection.setRequestProperty("Accept", "application/json,text/xml,application/xml,text/plain,*/*");
            connection.setRequestProperty("Accept-Language", "en-IN,en;q=0.9");
            if (cookie != null && !cookie.isEmpty()) connection.setRequestProperty("Cookie", cookie);
            if (referer != null) connection.setRequestProperty("Referer", referer);

            int code = connection.getResponseCode();
            if (code < 200 || code >= 400) throw new Exception("HTTP " + code);

            InputStream stream = connection.getInputStream();
            BufferedReader reader = new BufferedReader(new InputStreamReader(stream, "UTF-8"));
            StringBuilder body = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) body.append(line).append('\n');
            reader.close();
            return body.toString();
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
}