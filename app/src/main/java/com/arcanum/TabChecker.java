package com.arcanum;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Xml;

import org.json.JSONArray;
import org.json.JSONObject;
import org.xmlpull.v1.XmlPullParser;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.StringReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/*
 * Background alerts for the tabs you switched "Notify me" on (Deals, Results, Actions, IPO).
 * Runs from WatchJobService about every 15 minutes, also when the app is closed. The first check
 * after a tab is switched on only remembers what already exists; after that you are told about
 * new items only, and never about the same item twice. Same quality rules as the app: sites that
 * need a login are skipped, junk and "previous season" results are dropped, one entry per story.
 */
final class TabChecker {

    private TabChecker() {}

    private static final String PREFS = "arcanum_watch";
    private static final TimeZone IST = TimeZone.getTimeZone("Asia/Kolkata");
    private static final String UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

    /* Official deals below this value (rupees) are not worth a phone notification. */
    private static final double MIN_DEAL_VALUE = 5e7; /* Rs 5 crore */

    private static final String[] PAYWALLED = {
            "kalkine", "business standard", "businessline", "bloomberg", "financial times",
            "wall street journal", "wsj", "barron", "the economist", "seeking alpha", "equitymaster",
            "value research", "morningstar", "marketscreener", "trendlyne", "stockedge", "et prime",
            "etprime", "moneycontrol pro"
    };

    private static final int CI = Pattern.CASE_INSENSITIVE;
    private static final Pattern PREVIEW = Pattern.compile("\\b(preview|what to expect|what to watch|to announce (?:its )?(?:q[1-4] )?results|board meeting|results calendar|earnings calendar|to consider)\\b", CI);
    private static final Pattern MACRO = Pattern.compile("\\b(gdp|inflation|cpi|wpi|iip|pmi|trade deficit|fiscal deficit|current account)\\b", CI);
    private static final Pattern RESULTS = Pattern.compile("\\b(results?|net profit|net loss|profit after tax|earnings|quarterly|consolidated profit|standalone profit)\\b|\\bQ[1-4]\\b|\\bQ[1-4]\\s?FY\\s?\\d{2}\\b|\\b[HF][12]\\s?FY\\s?\\d{2}\\b", CI);
    private static final Pattern JUNK1 = Pattern.compile("\\bundefined\\b", CI);
    private static final Pattern JUNK2 = Pattern.compile("\\bshare price live today\\b", CI);
    private static final Pattern JUNK3 = Pattern.compile("\\b(ltd\\.?|limited)\\s+(share|stock)\\s+price\\b", CI);

    private static final Pattern A_DIVIDEND = Pattern.compile("\\bdividends?\\b|\\bex-dividend\\b", CI);
    private static final Pattern A_BONUS = Pattern.compile("\\bbonus (issue|share|debenture)s?\\b|\\b\\d{1,2}\\s?:\\s?\\d{1,2}\\s+bonus\\b|\\bbonus\\s+\\d{1,2}\\s?:\\s?\\d{1,2}\\b|\\bbonus\\b(?=.*\\b(record date|ex-date|ratio)\\b)", CI);
    private static final Pattern A_SPLIT = Pattern.compile("\\b(stock|share|face[- ]value)\\s+splits?\\b|\\bsub-?division\\b", CI);
    private static final Pattern A_BUYBACK = Pattern.compile("\\bbuy-?\\s?backs?\\b", CI);
    private static final Pattern A_RIGHTS = Pattern.compile("\\brights issue\\b|\\brights entitlement\\b|^rights\\b", CI);
    private static final Pattern A_OTHER = Pattern.compile("\\b(demerger|merger|amalgamation|spin-?off|delisting|capital reduction|scheme of arrangement)\\b", CI);

    private static final String PCT = "(?:\\d+(?:\\.\\d+)?%\\s+)?";
    private static final Pattern D_BLOCK = Pattern.compile("\\bblock deals?\\b", CI);
    private static final Pattern D_BULK = Pattern.compile("\\bbulk deals?\\b", CI);
    private static final Pattern D_STAKE = Pattern.compile("\\b(stake sale|sells? " + PCT + "stake|buys? " + PCT + "stake|picks? up " + PCT + "stake|acquires? " + PCT + "stake|raises? stake|cuts? stake|pares? stake|offloads?|exits?|divests?)\\b", CI);
    private static final Pattern D_STAKE_WORD = Pattern.compile("\\b(stake|shares?)\\b", CI);
    private static final Pattern D_INVEST = Pattern.compile("\\binvests? (?:rs\\.?|\u20b9|inr)\\s?[\\d,.]+\\s?(?:crore|cr|lakh crore|bn|billion)", CI);

    private static final Pattern IPO_WORD = Pattern.compile("\\b(IPO|public issue|FPO)\\b", CI);
    private static final Pattern IPO_ROUNDUP = Pattern.compile("\\bIPOs\\b|this week|next week|calendar|stocks to watch|top \\d+|list of|upcoming ipos", CI);
    private static final Pattern IPO_STAGE = Pattern.compile("\\b(opens?|open today|subscription|subscribed|price band|GMP|allotment|listing|lists?|listed|debut|anchor)\\b", CI);

    private static final String MONTHS = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
    private static final Pattern RANGE = Pattern.compile(MONTHS + "\\.?\\s*(\\d{1,2})\\s*(?:-|\u2013|to)\\s*(?:" + MONTHS + "\\.?\\s*)?(\\d{1,2})\\b", CI);
    private static final Pattern Q_NUM = Pattern.compile("\\bQ\\s?([1-4])\\b|\\bQ([1-4])\\s?FY", CI);
    private static final Pattern Q_WORD = Pattern.compile("\\b(first|second|third|fourth)[\\s-]quarter\\b", CI);
    private static final Pattern FY = Pattern.compile("\\bFY\\s?(\\d{2}|\\d{4})\\b", CI);

    private static final String[] RESULT_QUERIES = {
            "NSE India Q results net profit when:1d",
            "quarterly results BSE NSE India when:1d"
    };
    private static final String[] ACTION_QUERIES = {
            "NSE India dividend bonus buyback record date when:2d",
            "stock split rights issue NSE India when:2d"
    };
    private static final String[] DEAL_QUERIES = {
            "block deal bulk deal stake sale India NSE BSE when:1d",
            "buys stake picks up stake invests crore India listed company when:1d"
    };
    private static final String[] IPO_QUERIES = {
            "IPO opens today subscription status price band India when:2d",
            "IPO GMP today grey market premium when:2d",
            "IPO shares list premium discount debut NSE BSE when:2d"
    };

    static final class Item {
        String id = "";
        String title = "";
        String source = "";
        String link = "";
        long ts = 0;
        boolean dateOnly = false;
    }

    private static String nseCookie = null;
    private static long nseCookieAt = 0;

    /* ---------------------------------------------------------------- the periodic check */

    static void run(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);

        JSONObject on;
        try {
            on = new JSONObject(prefs.getString("alerts", "{}"));
        } catch (Exception e) {
            return;
        }

        String[][] tabs = {{"deals", "Deals"}, {"results", "Results"}, {"actions", "Actions"}, {"ipo", "IPO"}};
        int[] budget = {4}; /* never more than a few notifications per check */

        for (String[] t : tabs) {
            if (!on.optBoolean(t[0], false)) continue;
            try {
                List<Item> items = fetchTab(t[0]);
                handle(ctx, prefs, t[0], t[1], items, budget);
            } catch (Exception ignored) {
                /* network trouble: leave this tab's record alone and try again next time */
            }
        }
    }

    /* New = not seen before and recent. The first check for a tab (seen == null) only remembers. */
    static List<Item> selectFresh(List<Item> items, Set<String> seen, long cutoff) {
        List<Item> fresh = new ArrayList<Item>();
        if (seen == null) return fresh;
        for (Item it : items) {
            if (!seen.contains(it.id) && it.ts >= cutoff) fresh.add(it);
        }
        return fresh;
    }

    private static void handle(Context ctx, SharedPreferences prefs, String tab, String label,
                               List<Item> items, int[] budget) {
        Set<String> saved = prefs.getStringSet("tabseen_" + tab, null);
        Set<String> seen = saved == null ? null : new HashSet<String>(saved);

        long maxAge = "deals".equals(tab) ? 72L * 3600000L : 36L * 3600000L;
        List<Item> fresh = selectFresh(items, seen, System.currentTimeMillis() - maxAge);

        if (!fresh.isEmpty() && budget[0] > 0) {
            announce(ctx, tab, label, fresh);
            budget[0]--;
        }

        Set<String> merged = new HashSet<String>();
        for (Item it : items) merged.add(it.id);
        if (seen != null && seen.size() < 300) merged.addAll(seen);

        prefs.edit().putStringSet("tabseen_" + tab, merged).apply();
    }

    private static void announce(Context ctx, String tab, String label, List<Item> fresh) {
        SimpleDateFormat withTime = new SimpleDateFormat("d MMM, h:mm a", Locale.ENGLISH);
        withTime.setTimeZone(IST);
        SimpleDateFormat dateOnly = new SimpleDateFormat("d MMM", Locale.ENGLISH);
        dateOnly.setTimeZone(IST);

        List<String> lines = new ArrayList<String>();
        for (int i = 0; i < fresh.size() && i < 4; i++) {
            Item it = fresh.get(i);
            String when = it.ts > 0 ? (it.dateOnly ? dateOnly : withTime).format(new Date(it.ts)) + " \u00b7 " : "";
            lines.add(when + it.title);
        }

        String title = label + " \u00b7 " + fresh.size() + " new";
        String url = fresh.size() == 1 ? fresh.get(0).link : null;

        WatchChecker.notifyUser(ctx, ("tab-" + tab).hashCode() & 0x7fffffff, title, lines.get(0), lines, url);
    }

    /* ---------------------------------------------------------------- what each tab looks at */

    private static List<Item> fetchTab(String tab) throws Exception {
        if ("deals".equals(tab)) {
            List<Item> out = new ArrayList<Item>();
            Exception last = null;
            boolean any = false;
            try {
                out.addAll(officialDeals());
                any = true;
            } catch (Exception e) {
                last = e; /* NSE is often blocked; the news reports below still work */
            }
            try {
                out.addAll(fetchNews(DEAL_QUERIES, "deals"));
                any = true;
            } catch (Exception e) {
                last = e;
            }
            if (!any) throw last;
            return out;
        }
        if ("results".equals(tab)) return fetchNews(RESULT_QUERIES, "results");
        if ("actions".equals(tab)) return fetchNews(ACTION_QUERIES, "actions");
        return fetchNews(IPO_QUERIES, "ipo");
    }

    /* Throws only if EVERY request failed, so a network error is never mistaken for "nothing new". */
    private static List<Item> fetchNews(String[] queries, String tab) throws Exception {
        List<Item> all = new ArrayList<Item>();
        Exception last = null;
        boolean any = false;

        for (String q : queries) {
            try {
                String xml = httpGet("https://news.google.com/rss/search?q="
                        + URLEncoder.encode(q, "UTF-8") + "&hl=en-IN&gl=IN&ceid=IN:en", null, null);
                all.addAll(parseRss(xml));
                any = true;
            } catch (Exception e) {
                last = e;
            }
        }
        if (!any) throw last == null ? new Exception("no queries") : last;

        Collections.sort(all, new Comparator<Item>() {
            @Override
            public int compare(Item a, Item b) {
                return a.ts == b.ts ? 0 : (a.ts < b.ts ? 1 : -1);
            }
        });

        List<Item> out = new ArrayList<Item>();
        Set<String> keys = new HashSet<String>();
        for (Item it : all) {
            if (!accept(tab, it)) continue;
            String key = it.title.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
            if (key.length() > 60) key = key.substring(0, 60);
            if (!keys.add(key)) continue; /* the same story from another site */
            out.add(it);
            if (out.size() >= 40) break;
        }
        return out;
    }

    /* ---------------------------------------------------------------- the quality rules */

    static boolean accept(String tab, Item it) {
        String h = it.title;
        if (isPaywalled(it.source) || isJunk(h)) return false;
        if (staleRoundup(h, it.ts)) return false;

        if ("ipo".equals(tab)) return isIpoStory(h);

        String kind = classify(h);
        if ("results".equals(tab)) return "results".equals(kind) && resultsQuarterOk(h, it.ts);
        if ("actions".equals(tab)) return "actions".equals(kind);
        return "deals".equals(kind);
    }

    static boolean isPaywalled(String source) {
        String s = source == null ? "" : source.toLowerCase(Locale.ROOT);
        for (String p : PAYWALLED) {
            if (s.contains(p)) return true;
        }
        return false;
    }

    static boolean isJunk(String h) {
        String t = h == null ? "" : h;
        return JUNK1.matcher(t).find() || JUNK2.matcher(t).find() || JUNK3.matcher(t).find();
    }

    /* Results > Actions > Deals > News, the same order the app uses. */
    static String classify(String h) {
        if (PREVIEW.matcher(h).find()) return "news";
        if (MACRO.matcher(h).find()) return "news";
        if (RESULTS.matcher(h).find()) return "results";
        if (!actionKinds(h).isEmpty()) return "actions";
        if (dealKind(h) != null) return "deals";
        return "news";
    }

    static List<String> actionKinds(String h) {
        List<String> k = new ArrayList<String>();
        if (A_DIVIDEND.matcher(h).find()) k.add("dividend");
        if (A_BONUS.matcher(h).find()) k.add("bonus");
        if (A_SPLIT.matcher(h).find()) k.add("split");
        if (A_BUYBACK.matcher(h).find()) k.add("buyback");
        if (A_RIGHTS.matcher(h).find()) k.add("rights");
        if (A_OTHER.matcher(h).find()) k.add("other");
        if (k.size() >= 3) {
            k.clear();
            k.add("roundup");
        }
        return k;
    }

    static String dealKind(String h) {
        if (D_BLOCK.matcher(h).find()) return "block";
        if (D_BULK.matcher(h).find()) return "bulk";
        if (D_STAKE.matcher(h).find() && D_STAKE_WORD.matcher(h).find()) return "stake";
        if (D_INVEST.matcher(h).find()) return "stake";
        return null;
    }

    static boolean isIpoStory(String h) {
        return IPO_WORD.matcher(h).find() && !IPO_ROUNDUP.matcher(h).find() && IPO_STAGE.matcher(h).find();
    }

    /* Results belong to the reporting season of the day they are published: Oct-Dec = Q2, Jan-Mar = Q3,
       Apr-Jun = Q4, Jul-Sep = Q1. A headline naming another quarter or an older year is last season's. */
    static boolean resultsQuarterOk(String h, long ts) {
        if (ts <= 0) return true;
        int q = 0;
        Matcher m = Q_NUM.matcher(h);
        if (m.find()) {
            q = Integer.parseInt(m.group(1) != null ? m.group(1) : m.group(2));
        } else {
            Matcher w = Q_WORD.matcher(h);
            if (w.find()) {
                String s = w.group(1).toLowerCase(Locale.ROOT);
                q = s.equals("first") ? 1 : s.equals("second") ? 2 : s.equals("third") ? 3 : 4;
            }
        }
        if (q == 0) return true; /* no quarter named: cannot tell, keep it */

        Calendar c = Calendar.getInstance(IST);
        c.setTimeInMillis(ts);
        int month = c.get(Calendar.MONTH);
        int year = c.get(Calendar.YEAR);
        int expectedQ;
        int expectedFye;
        if (month <= 2) { expectedQ = 3; expectedFye = year; }
        else if (month <= 5) { expectedQ = 4; expectedFye = year; }
        else if (month <= 8) { expectedQ = 1; expectedFye = year + 1; }
        else { expectedQ = 2; expectedFye = year + 1; }

        if (q != expectedQ) return false;

        Matcher f = FY.matcher(h);
        if (f.find()) {
            int fye = Integer.parseInt(f.group(1));
            if (fye < 100) fye += 2000;
            if (fye != expectedFye) return false;
        }
        return true;
    }

    private static int monthIndex(String name) {
        String[] m = {"jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"};
        String s = name.substring(0, 3).toLowerCase(Locale.ROOT);
        for (int i = 0; i < m.length; i++) if (m[i].equals(s)) return i;
        return -1;
    }

    /* A weekly roundup ("From June 29-July 3: ...") republished months later with a fresh timestamp. */
    static boolean staleRoundup(String h, long ts) {
        if (ts <= 0) return false;
        Matcher m = RANGE.matcher(h);
        if (!m.find()) return false;
        int endMon = monthIndex(m.group(3) != null ? m.group(3) : m.group(1));
        int day = Integer.parseInt(m.group(4));
        if (endMon < 0 || day < 1 || day > 31) return false;

        Calendar ref = Calendar.getInstance(IST);
        ref.setTimeInMillis(ts);
        int refYear = ref.get(Calendar.YEAR);

        long best = -1;
        for (int y = refYear - 1; y <= refYear + 1; y++) {
            Calendar c = Calendar.getInstance(IST);
            c.clear();
            c.set(y, endMon, day, 0, 0, 0);
            long t = c.getTimeInMillis();
            if (best < 0 || Math.abs(t - ts) < Math.abs(best - ts)) best = t;
        }
        return best > 0 && best < ts - 14L * 86400000L;
    }

    /* ---------------------------------------------------------------- official NSE deals */

    private static List<Item> officialDeals() throws Exception {
        String body = httpGet("https://www.nseindia.com/api/snapshot-capital-market-largedeal",
                nseSession(), "https://www.nseindia.com/");
        return parseDealsJson(body);
    }

    private static String fmtQty(double n) {
        if (n >= 1e7) return trim(n / 1e7) + " crore";
        if (n >= 1e5) return trim(n / 1e5) + " lakh";
        return String.format(Locale.US, "%,d", Math.round(n));
    }

    private static String trim(double v) {
        String s = String.format(Locale.US, "%.2f", v);
        s = s.replaceAll("0+$", "").replaceAll("\\.$", "");
        return s;
    }

    private static String fmtValue(double rupees) {
        double cr = rupees / 1e7;
        if (cr >= 100) return "\u20b9" + String.format(Locale.US, "%,.1f", cr).replaceAll("\\.0$", "") + " Cr";
        if (cr >= 1) return "\u20b9" + trim(cr) + " Cr";
        return "\u20b9" + String.format(Locale.US, "%.1f", rupees / 1e5).replaceAll("\\.0$", "") + " lakh";
    }

    private static double num(String s) {
        try {
            return Double.parseDouble(s == null ? "0" : s.replace(",", "").trim());
        } catch (Exception e) {
            return 0;
        }
    }

    /* One entry per client, side and kind per day (quantities added up), big deals only. */
    static List<Item> parseDealsJson(String body) throws Exception {
        JSONObject root = new JSONObject(body);
        Map<String, double[]> sums = new HashMap<String, double[]>();   /* qty, value */
        Map<String, String[]> info = new HashMap<String, String[]>();   /* date, symbol, company, client, side, kind */

        Iterator<String> keys = root.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            JSONArray rows = root.optJSONArray(key);
            if (rows == null || key.toLowerCase(Locale.ROOT).contains("short")) continue;
            String kind = key.toLowerCase(Locale.ROOT).contains("block") ? "block" : "bulk";

            for (int i = 0; i < rows.length(); i++) {
                JSONObject r = rows.optJSONObject(i);
                if (r == null) continue;
                String symbol = r.optString("symbol", "").trim();
                String client = r.optString("clientName", "").trim();
                String date = r.optString("date", "").trim();
                String bs = r.optString("buySell", "").trim().toUpperCase(Locale.ROOT);
                String side = bs.startsWith("B") ? "BUY" : bs.startsWith("S") ? "SELL" : "";
                double qty = num(r.optString("qty", "0"));
                double price = num(r.optString("watp", "0"));
                if (symbol.isEmpty() || client.isEmpty() || date.isEmpty() || side.isEmpty() || qty <= 0) continue;

                String k = date + "|" + symbol + "|" + client.toLowerCase(Locale.ROOT) + "|" + side + "|" + kind;
                double[] s = sums.get(k);
                if (s == null) {
                    s = new double[2];
                    sums.put(k, s);
                    String company = r.optString("name", "").trim();
                    info.put(k, new String[]{date, symbol, company.isEmpty() ? symbol : company, client, side, kind});
                }
                s[0] += qty;
                s[1] += qty * price;
            }
        }

        SimpleDateFormat parse = new SimpleDateFormat("dd-MMM-yyyy", Locale.ENGLISH);
        parse.setTimeZone(IST);

        List<Item> out = new ArrayList<Item>();
        for (Map.Entry<String, double[]> e : sums.entrySet()) {
            double qty = e.getValue()[0];
            double value = e.getValue()[1];
            if (value < MIN_DEAL_VALUE) continue;
            String[] f = info.get(e.getKey());

            Item it = new Item();
            it.id = "deal-" + f[0] + "-" + f[1] + "-" + f[3].toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "") + "-" + f[4] + "-" + f[5];
            it.title = f[3] + (f[4].equals("BUY") ? " buys " : " sells ") + fmtQty(qty) + " shares of " + f[2] + " (" + fmtValue(value) + ")";
            it.source = "NSE";
            it.link = "https://www.nseindia.com/get-quotes/equity?symbol=" + URLEncoder.encode(f[1], "UTF-8");
            it.dateOnly = true;
            try {
                it.ts = parse.parse(f[0]).getTime();
            } catch (Exception ex) {
                it.ts = 0;
            }
            out.add(it);
        }

        Collections.sort(out, new Comparator<Item>() {
            @Override
            public int compare(Item a, Item b) {
                return a.ts == b.ts ? a.id.compareTo(b.id) : (a.ts < b.ts ? 1 : -1);
            }
        });
        return out;
    }

    /* ---------------------------------------------------------------- RSS + plain HTTP */

    static List<Item> parseRss(String xml) throws Exception {
        List<Item> items = new ArrayList<Item>();

        XmlPullParser parser = Xml.newPullParser();
        parser.setInput(new StringReader(xml));

        SimpleDateFormat pub = new SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", Locale.ENGLISH);

        boolean inItem = false;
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
                    inItem = true;
                    title.setLength(0);
                    link.setLength(0);
                    date.setLength(0);
                    source.setLength(0);
                }
            } else if (event == XmlPullParser.TEXT && inItem && tag != null) {
                String text = parser.getText();
                if ("title".equals(tag)) title.append(text);
                else if ("link".equals(tag)) link.append(text);
                else if ("pubDate".equals(tag)) date.append(text);
                else if ("source".equals(tag)) source.append(text);
            } else if (event == XmlPullParser.END_TAG) {
                if ("item".equals(parser.getName()) && inItem) {
                    String headline = title.toString().trim();
                    String publisher = source.toString().trim();
                    if (!publisher.isEmpty() && headline.endsWith(" - " + publisher)) {
                        headline = headline.substring(0, headline.length() - publisher.length() - 3).trim();
                    }
                    if (!headline.isEmpty()) {
                        Item it = new Item();
                        it.title = headline;
                        it.source = publisher.isEmpty() ? "News" : publisher;
                        it.link = link.toString().trim();
                        try {
                            it.ts = pub.parse(date.toString().trim()).getTime();
                        } catch (Exception e) {
                            it.ts = 0;
                        }
                        String basis = it.link.isEmpty() ? headline : it.link;
                        it.id = "rss-" + Integer.toHexString(basis.hashCode());
                        items.add(it);
                    }
                    inItem = false;
                }
                tag = null;
            }
            event = parser.next();
        }
        return items;
    }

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

            BufferedReader reader = new BufferedReader(new InputStreamReader(connection.getInputStream(), "UTF-8"));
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