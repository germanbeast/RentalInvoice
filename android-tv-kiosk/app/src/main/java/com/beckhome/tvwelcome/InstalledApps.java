package com.beckhome.tvwelcome;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Startbare Apps auf der Box für die eigenen Kacheln im Admin (Einstellungen → TV-Box). Die Liste geht
 * mit dem Sync an den Server, aber nur, wenn sich der Prüfwert geändert hat (neue/entfernte App).
 */
final class InstalledApps {

    private static final int ICON_PX = 96;

    static final class App {
        final String pkg;
        final String label;
        final boolean tv;
        final ResolveInfo info;

        App(String pkg, String label, boolean tv, ResolveInfo info) {
            this.pkg = pkg;
            this.label = label;
            this.tv = tv;
            this.info = info;
        }
    }

    private InstalledApps() {
    }

    /** Alle Apps mit Startsymbol (TV-Startbildschirm oder normaler Launcher), ohne diese App selbst. */
    static List<App> list(Context ctx) {
        PackageManager pm = ctx.getPackageManager();
        Map<String, App> map = new LinkedHashMap<>();
        String[] categories = {"android.intent.category.LEANBACK_LAUNCHER", Intent.CATEGORY_LAUNCHER};
        for (int c = 0; c < categories.length; c++) {
            Intent q = new Intent(Intent.ACTION_MAIN);
            q.addCategory(categories[c]);
            List<ResolveInfo> found;
            try {
                found = pm.queryIntentActivities(q, 0);
            } catch (Exception e) {
                continue;
            }
            for (ResolveInfo ri : found) {
                String p = ri.activityInfo.packageName;
                if (p.equals(ctx.getPackageName()) || map.containsKey(p)) continue;
                CharSequence l = ri.loadLabel(pm);
                map.put(p, new App(p, l == null ? p : l.toString().trim(), c == 0, ri));
            }
        }
        List<App> out = new ArrayList<>(map.values());
        Collections.sort(out, new Comparator<App>() {
            @Override
            public int compare(App a, App b) {
                return a.pkg.compareTo(b.pkg);
            }
        });
        return out;
    }

    /** Prüfwert über Paketnamen und Namen: ändert sich, wenn Apps dazukommen oder wegfallen. */
    static String hash(List<App> apps) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            for (App a : apps) {
                md.update((a.pkg + "|" + a.label + "|" + (a.tv ? 1 : 0) + "\n").getBytes("UTF-8"));
            }
            byte[] d = md.digest();
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 16; i++) sb.append(String.format("%02x", d[i]));
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    /** Liste mit Symbolen (PNG, 96 px, Base64) für den Server. */
    static JSONArray toJson(Context ctx, List<App> apps) {
        PackageManager pm = ctx.getPackageManager();
        JSONArray arr = new JSONArray();
        for (App a : apps) {
            try {
                JSONObject o = new JSONObject();
                o.put("pkg", a.pkg);
                o.put("label", a.label);
                o.put("tv", a.tv);
                String icon = iconBase64(a.info.loadIcon(pm));
                if (icon != null) o.put("icon", icon);
                arr.put(o);
            } catch (Exception ignored) {
            }
        }
        return arr;
    }

    /** Symbol einer App als PNG-Base64 (für den Offline-Welcome-Screen), null wenn nicht installiert. */
    static String iconOf(Context ctx, String pkg) {
        try {
            return iconBase64(ctx.getPackageManager().getApplicationIcon(pkg));
        } catch (Exception e) {
            return null;
        }
    }

    private static String iconBase64(Drawable d) {
        if (d == null) return null;
        try {
            Bitmap bmp = Bitmap.createBitmap(ICON_PX, ICON_PX, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bmp);
            d.setBounds(0, 0, ICON_PX, ICON_PX);
            d.draw(canvas);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.PNG, 100, out);
            bmp.recycle();
            return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            return null;
        }
    }
}
