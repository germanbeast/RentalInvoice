package com.beckhome.tvwelcome;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.os.Build;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * Apps, die der Gastgeber im Admin als APK hochgeladen hat (Einstellungen → TV-Box), laden und installieren.
 * Der Auftrag kommt mit dem Sync ("apkInstall"), der Stand geht mit dem nächsten Sync zurück ("apkJob").
 * Als Geräte-Eigentümer installiert Android ohne Rückfrage, sonst fragt es einmal auf dem Fernseher.
 */
final class ApkInstaller {

    static final String EXTRA_JOB = "apk_job";
    private static final String PREF = "apk_job_state";
    private static final long STUCK_MS = 15 * 60 * 1000L;
    private static volatile boolean running = false;

    private ApkInstaller() {
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences("WelcomeSettings", Context.MODE_PRIVATE);
    }

    /** Letzter Stand für den Server: { id, tries, state, pkg, error } oder null. */
    static JSONObject report(SharedPreferences p) {
        try {
            String s = p.getString(PREF, "");
            return s.isEmpty() ? null : new JSONObject(s);
        } catch (Exception e) {
            return null;
        }
    }

    static void setState(Context ctx, String id, int tries, String state, String pkg, String error) {
        try {
            JSONObject o = new JSONObject();
            o.put("id", id);
            o.put("tries", tries);
            o.put("state", state);
            o.put("pkg", pkg == null ? "" : pkg);
            o.put("error", error == null ? "" : error);
            o.put("at", System.currentTimeMillis());
            prefs(ctx).edit().putString(PREF, o.toString()).commit();
        } catch (Exception ignored) {
        }
    }

    static void runAsync(final Context ctx, final JSONObject job, final String server, final String auth) {
        final String id = job.optString("id", "");
        final int tries = job.optInt("tries", 0);
        if (!id.matches("[a-f0-9]{24}") || running) return;
        JSONObject cur = report(prefs(ctx));
        if (cur != null && id.equals(cur.optString("id")) && tries == cur.optInt("tries", -1)) {
            String st = cur.optString("state");
            if ("installed".equals(st) || "failed".equals(st)) return;
            // Wartet auf das Ergebnis von Android; nur wenn nach 15 Minuten nichts kam, neu versuchen
            if ("installing".equals(st) && System.currentTimeMillis() - cur.optLong("at", 0) < STUCK_MS) return;
        }
        running = true;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    install(ctx.getApplicationContext(), job, id, tries, server, auth);
                } catch (Exception e) {
                    setState(ctx, id, tries, "failed", null, e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
                } finally {
                    running = false;
                }
            }
        }, "apk-install").start();
    }

    private static void install(Context ctx, JSONObject job, String id, int tries, String server, String auth) throws Exception {
        String sha = job.optString("sha256", "").toLowerCase();
        long size = job.optLong("size", 0);
        if (sha.length() != 64) throw new Exception("Auftrag ohne Prüfsumme");
        setState(ctx, id, tries, "downloading", null, null);

        File apk = new File(ctx.getCacheDir(), "install-" + id + ".apk");
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(server + "/api/tv-box/apk/" + id).openConnection();
            c.setRequestProperty("X-Tvbox-Auth", auth);
            c.setConnectTimeout(20000);
            c.setReadTimeout(60000);
            try {
                if (c.getResponseCode() != 200) throw new Exception("Download: HTTP " + c.getResponseCode());
                try (InputStream in = c.getInputStream(); OutputStream os = new FileOutputStream(apk)) {
                    byte[] buf = new byte[65536];
                    int n;
                    long total = 0;
                    while ((n = in.read(buf)) > 0) {
                        os.write(buf, 0, n);
                        total += n;
                        if (total > 310L * 1024 * 1024) throw new Exception("APK zu groß");
                    }
                }
            } finally {
                c.disconnect();
            }
            if (size > 0 && apk.length() != size) throw new Exception("Download unvollständig");
            if (!sha.equals(sha256(apk))) throw new Exception("Prüfsumme stimmt nicht");

            String pkg = null;
            try {
                PackageInfo pi = ctx.getPackageManager().getPackageArchiveInfo(apk.getPath(), 0);
                if (pi != null) pkg = pi.packageName;
            } catch (Exception ignored) {
            }
            if (pkg == null) throw new Exception("Keine gültige Android-App (APK beschädigt?)");
            if (pkg.equals(ctx.getPackageName())) throw new Exception("Die Welcome-App selbst bitte über „Update freigeben“ aktualisieren");
            setState(ctx, id, tries, "installing", pkg, null);

            PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams params =
                    new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(pkg);
            if (Build.VERSION.SDK_INT >= 31) {
                params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            }
            int sid = installer.createSession(params);
            try (PackageInstaller.Session session = installer.openSession(sid)) {
                try (InputStream in = new FileInputStream(apk);
                     OutputStream out = session.openWrite("app.apk", 0, apk.length())) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    session.fsync(out);
                }
                Intent cb = new Intent(ctx, InstallReceiver.class);
                cb.putExtra(EXTRA_JOB, id);
                cb.putExtra("apk_tries", tries);
                cb.putExtra("apk_pkg", pkg);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
                PendingIntent pi = PendingIntent.getBroadcast(ctx, sid, cb, flags);
                session.commit(pi.getIntentSender());
            }
        } finally {
            apk.delete(); // Android hat die Daten in der Sitzung, die Datei wird nicht mehr gebraucht
        }
    }

    /** Ergebnis von Android (InstallReceiver). */
    static void onResult(Context ctx, Intent intent, int status) {
        String id = intent.getStringExtra(EXTRA_JOB);
        int tries = intent.getIntExtra("apk_tries", 0);
        String pkg = intent.getStringExtra(PackageInstaller.EXTRA_PACKAGE_NAME);
        if (pkg == null) pkg = intent.getStringExtra("apk_pkg");
        if (status == PackageInstaller.STATUS_SUCCESS) {
            setState(ctx, id, tries, "installed", pkg, null);
        } else if (status != PackageInstaller.STATUS_PENDING_USER_ACTION) {
            String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            setState(ctx, id, tries, "failed", pkg, describe(status, msg));
        }
        RemoteControl.syncAsync(ctx, true); // Ergebnis gleich melden
    }

    private static String describe(int status, String msg) {
        String what;
        switch (status) {
            case PackageInstaller.STATUS_FAILURE_ABORTED:
                what = "Abgebrochen";
                break;
            case PackageInstaller.STATUS_FAILURE_BLOCKED:
                what = "Von Android blockiert";
                break;
            case PackageInstaller.STATUS_FAILURE_CONFLICT:
                what = "Andere Version mit anderem Schlüssel installiert (erst deinstallieren)";
                break;
            case PackageInstaller.STATUS_FAILURE_INCOMPATIBLE:
                what = "Passt nicht zu dieser Box (Android-Version oder Prozessor)";
                break;
            case PackageInstaller.STATUS_FAILURE_INVALID:
                what = "Ungültige APK";
                break;
            case PackageInstaller.STATUS_FAILURE_STORAGE:
                what = "Zu wenig Speicher auf der Box";
                break;
            default:
                what = "Installation fehlgeschlagen";
        }
        return msg == null || msg.isEmpty() ? what : what + " (" + msg + ")";
    }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : md.digest()) sb.append(String.format("%02x", b));
        return sb.toString();
    }
}
