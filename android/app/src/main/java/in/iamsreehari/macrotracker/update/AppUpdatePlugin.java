package in.iamsreehari.macrotracker.update;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * In-app updates (src/app/services/app-update.plugin.ts). The app downloads the new APK
 * itself into its own cache (resuming after a dropped connection, with "progress" events),
 * checks it (size, SHA-256, same package, newer version, same signing key) and hands it to
 * Android's installer, which shows its own "Do you want to update this app?" dialog.
 * Nothing opens a browser. Files: cache/updates/macrotracker-<versionCode>.apk(.part).
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    private static final String APK_TYPE = "application/vnd.android.package-archive";
    private static final int MAX_REDIRECTS = 6;
    private static final long PROGRESS_EVERY_MS = 150;

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean cancelled = new AtomicBoolean(false);
    private final AtomicBoolean running = new AtomicBoolean(false);

    /** This app's versionCode and versionName, and whether it may install updates right now. */
    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        r.put("versionCode", installedVersionCode());
        r.put("versionName", installedVersionName());
        r.put("canInstall", canInstall());
        call.resolve(r);
    }

    /**
     * Download (or resume) the APK for versionCode. Resolves once the file is complete and
     * checked; rejects with a code: network, http, size, checksum, bad-file, not-newer,
     * signature, storage, cancelled, busy.
     */
    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url");
        final Integer code = call.getInt("versionCode");
        final long size = call.getLong("size", 0L);
        final String sha256 = call.getString("sha256");
        if (url == null || code == null) {
            call.reject("url and versionCode are required", "bad-args");
            return;
        }
        if (!running.compareAndSet(false, true)) {
            call.reject("A download is already running", "busy");
            return;
        }
        cancelled.set(false);
        worker.execute(() -> {
            try {
                File apk = apkFile(code);
                if (!apk.exists()) fetch(url, partFile(code), size);
                if (!apk.exists()) {
                    if (!partFile(code).renameTo(apk)) throw new UpdateError("storage", "Couldn't save the update");
                }
                verify(apk, code, size, sha256);
                progress(apk.length(), apk.length());
                JSObject r = new JSObject();
                r.put("bytes", apk.length());
                call.resolve(r);
            } catch (UpdateError e) {
                call.reject(e.getMessage(), e.code);
            } catch (IOException e) {
                call.reject(e.getMessage() == null ? "Network error" : e.getMessage(), isNoSpace(e) ? "storage" : "network");
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Update failed" : e.getMessage(), "bad-file");
            } finally {
                running.set(false);
            }
        });
    }

    /** Stop a running download; what's already downloaded is kept for the next try. */
    @PluginMethod
    public void cancel(PluginCall call) {
        cancelled.set(true);
        call.resolve();
    }

    /** Whether a checked APK for versionCode is already on the phone. */
    @PluginMethod
    public void downloaded(PluginCall call) {
        Integer code = call.getInt("versionCode");
        JSObject r = new JSObject();
        r.put("ready", code != null && apkFile(code).exists());
        call.resolve(r);
    }

    /** Whether Android lets this app install updates (Android 8+ asks once per app). */
    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject r = new JSObject();
        r.put("allowed", canInstall());
        call.resolve(r);
    }

    /** Opens Android's "Install unknown apps" switch for MacroTracker; resolves when the person is back. */
    @PluginMethod
    public void allowInstall(PluginCall call) {
        if (canInstall() || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            JSObject r = new JSObject();
            r.put("allowed", canInstall());
            call.resolve(r);
            return;
        }
        Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
        try {
            startActivityForResult(call, i, "onAllowResult");
        } catch (Exception e) {
            call.reject("Couldn't open the setting", "settings");
        }
    }

    @ActivityCallback
    private void onAllowResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        r.put("allowed", canInstall());
        call.resolve(r);
    }

    /** Hands the checked APK to Android's installer ("Do you want to update this app?"). */
    @PluginMethod
    public void install(PluginCall call) {
        Integer code = call.getInt("versionCode");
        File apk = code == null ? null : apkFile(code);
        if (apk == null || !apk.exists()) {
            call.reject("The update isn't downloaded", "missing");
            return;
        }
        try {
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, APK_TYPE);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (getActivity() != null) getActivity().startActivity(i);
            else getContext().startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "Couldn't start the installer" : e.getMessage(), "installer");
        }
    }

    /** Deletes downloads that are no longer needed: anything not newer than this app, except keep. */
    @PluginMethod
    public void cleanup(PluginCall call) {
        Integer keep = call.getInt("keep");
        long installed = installedVersionCode();
        File[] files = dir().listFiles();
        int removed = 0;
        if (files != null) {
            for (File f : files) {
                long code = codeOf(f.getName());
                boolean wanted = code > installed && (keep == null || code == keep);
                if (!wanted && f.delete()) removed++;
            }
        }
        JSObject r = new JSObject();
        r.put("removed", removed);
        call.resolve(r);
    }

    // ── download ────────────────────────────────────────────────────

    private void fetch(String startUrl, File part, long expected) throws IOException, UpdateError {
        long have = part.exists() ? part.length() : 0;
        if (expected > 0 && have > expected) {
            part.delete();
            have = 0;
        }
        HttpURLConnection c = open(startUrl, have);
        try {
            int status = c.getResponseCode();
            if (status == 416 && expected > 0 && have == expected) return; // already complete
            if (status == 416) {
                c.disconnect();
                part.delete();
                have = 0;
                c = open(startUrl, 0);
                status = c.getResponseCode();
            }
            boolean append = status == HttpURLConnection.HTTP_PARTIAL && have > 0;
            if (status != HttpURLConnection.HTTP_OK && !append) {
                throw new UpdateError("http", "The server answered " + status);
            }
            if (!append) have = 0;
            long length = c.getContentLengthLong();
            long total = length > 0 ? have + length : expected;
            byte[] buf = new byte[64 * 1024];
            long done = have;
            long last = 0;
            try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part, append)) {
                int n;
                while ((n = in.read(buf)) != -1) {
                    if (cancelled.get()) throw new UpdateError("cancelled", "Download cancelled");
                    out.write(buf, 0, n);
                    done += n;
                    long now = System.currentTimeMillis();
                    if (now - last >= PROGRESS_EVERY_MS) {
                        last = now;
                        progress(done, total);
                    }
                }
            }
            progress(done, total);
        } finally {
            c.disconnect();
        }
    }

    /** GET with a Range from `from`, following redirects ourselves (GitHub sends one to its file host). */
    private HttpURLConnection open(String url, long from) throws IOException, UpdateError {
        String next = url;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            URL u = new URL(next);
            if (!"https".equals(u.getProtocol())) throw new UpdateError("http", "Updates only download over HTTPS");
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "MacroTracker-Android");
            c.setRequestProperty("Accept", "application/octet-stream");
            c.setRequestProperty("Accept-Encoding", "identity");
            if (from > 0) c.setRequestProperty("Range", "bytes=" + from + "-");
            int status = c.getResponseCode();
            if (status >= 300 && status < 400 && status != 304) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new UpdateError("http", "Redirect without a location");
                next = new URL(u, loc).toString();
                continue;
            }
            return c;
        }
        throw new UpdateError("http", "Too many redirects");
    }

    private void progress(long done, long total) {
        JSObject p = new JSObject();
        p.put("downloaded", done);
        p.put("total", total);
        notifyListeners("progress", p);
    }

    // ── checks ──────────────────────────────────────────────────────

    private void verify(File apk, int code, long size, String sha256) throws Exception {
        if (size > 0 && apk.length() != size) {
            apk.delete();
            throw new UpdateError("size", "The download was incomplete");
        }
        if (sha256 != null && !sha256.isEmpty() && !sha256.equalsIgnoreCase(sha256Of(apk))) {
            apk.delete();
            throw new UpdateError("checksum", "The download was damaged");
        }
        PackageManager pm = getContext().getPackageManager();
        PackageInfo archive = archiveInfo(pm, apk);
        if (archive == null || !getContext().getPackageName().equals(archive.packageName)) {
            apk.delete();
            throw new UpdateError("bad-file", "This file isn't a MacroTracker update");
        }
        long archiveCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? archive.getLongVersionCode() : archive.versionCode;
        if (archiveCode <= installedVersionCode() || archiveCode != code) {
            apk.delete();
            throw new UpdateError("not-newer", "This update isn't newer than the app");
        }
        Set<String> theirs = signers(archive);
        Set<String> ours = signers(installedInfo(pm));
        // Android refuses an update signed with another key anyway; this just says so earlier.
        if (!theirs.isEmpty() && !ours.isEmpty()) {
            Set<String> common = new HashSet<>(theirs);
            common.retainAll(ours);
            if (common.isEmpty()) {
                apk.delete();
                throw new UpdateError("signature", "This file isn't signed by MacroTracker");
            }
        }
    }

    @SuppressWarnings("deprecation")
    private PackageInfo archiveInfo(PackageManager pm, File apk) {
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        return pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
    }

    @SuppressWarnings("deprecation")
    private PackageInfo installedInfo(PackageManager pm) {
        try {
            int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
            return pm.getPackageInfo(getContext().getPackageName(), flags);
        } catch (PackageManager.NameNotFoundException e) {
            return null;
        }
    }

    @SuppressWarnings("deprecation")
    private static Set<String> signers(PackageInfo info) {
        Set<String> out = new HashSet<>();
        if (info == null) return out;
        Signature[] sigs = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            if (info.signingInfo != null) {
                sigs = info.signingInfo.hasMultipleSigners() ? info.signingInfo.getApkContentsSigners() : info.signingInfo.getSigningCertificateHistory();
            }
        } else {
            sigs = info.signatures;
        }
        if (sigs == null) return out;
        for (Signature s : sigs) {
            try {
                out.add(hex(MessageDigest.getInstance("SHA-256").digest(s.toByteArray())));
            } catch (Exception ignored) {
                // no SHA-256 on this phone: skip the early check
            }
        }
        return out;
    }

    private static String sha256Of(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] buf = new byte[64 * 1024];
        try (InputStream in = new FileInputStream(f)) {
            int n;
            while ((n = in.read(buf)) != -1) md.update(buf, 0, n);
        }
        return hex(md.digest());
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte x : b) sb.append(String.format("%02x", x));
        return sb.toString();
    }

    // ── helpers ─────────────────────────────────────────────────────

    private boolean canInstall() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true; // the installer asks itself
        return getContext().getPackageManager().canRequestPackageInstalls();
    }

    @SuppressWarnings("deprecation")
    private long installedVersionCode() {
        PackageInfo p = installedInfo(getContext().getPackageManager());
        if (p == null) return 0;
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? p.getLongVersionCode() : p.versionCode;
    }

    private String installedVersionName() {
        PackageInfo p = installedInfo(getContext().getPackageManager());
        return p == null || p.versionName == null ? "" : p.versionName;
    }

    private File dir() {
        File d = new File(getContext().getCacheDir(), "updates");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private File apkFile(int code) {
        return new File(dir(), "macrotracker-" + code + ".apk");
    }

    private File partFile(int code) {
        return new File(dir(), "macrotracker-" + code + ".apk.part");
    }

    /** versionCode from "macrotracker-<code>.apk[.part]", or -1. */
    private static long codeOf(String name) {
        if (!name.startsWith("macrotracker-")) return -1;
        String rest = name.substring("macrotracker-".length());
        int dot = rest.indexOf('.');
        try {
            return Long.parseLong(dot < 0 ? rest : rest.substring(0, dot));
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    private static boolean isNoSpace(IOException e) {
        String m = e.getMessage();
        return m != null && (m.contains("ENOSPC") || m.toLowerCase().contains("no space"));
    }

    private static final class UpdateError extends Exception {
        final String code;

        UpdateError(String code, String message) {
            super(message);
            this.code = code;
        }
    }
}
