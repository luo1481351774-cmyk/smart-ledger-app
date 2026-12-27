package com.smartledger.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.provider.Settings;
import android.text.TextUtils;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "AutoLedger")
public class AutoLedgerPlugin extends Plugin {

    private static volatile AutoLedgerPlugin activeInstance;
    private static final List<JSObject> PENDING_SHARES = new ArrayList<>();

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static void enqueueSharedPayload(JSObject payload) {
        synchronized (PENDING_SHARES) {
            if (PENDING_SHARES.size() >= 10) {
                PENDING_SHARES.remove(0);
            }
            PENDING_SHARES.add(payload);
        }
        AutoLedgerPlugin inst = activeInstance;
        if (inst != null) {
            inst.notifyListeners("sharedFileReceived", payload);
        }
    }

    public static void notifyNewPaymentNotification(JSONObject item) {
        AutoLedgerPlugin inst = activeInstance;
        if (inst == null) return;
        try {
            JSObject js = JSObject.fromJSONObject(item);
            inst.notifyListeners("paymentNotification", js);
        } catch (Exception ignored) {
        }
    }

    private boolean isNotificationServiceGranted() {
        Context ctx = getContext();
        if (ctx == null) return false;
        String pkgName = ctx.getPackageName();
        String flat = Settings.Secure.getString(
            ctx.getContentResolver(),
            "enabled_notification_listeners"
        );
        if (TextUtils.isEmpty(flat)) return false;
        String[] names = flat.split(":");
        for (String name : names) {
            ComponentName cn = ComponentName.unflattenFromString(name);
            if (cn != null && TextUtils.equals(pkgName, cn.getPackageName())) {
                return true;
            }
        }
        return false;
    }

    @PluginMethod
    public void getNotificationListenerStatus(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(
            PaymentNotificationService.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        boolean granted = isNotificationServiceGranted();
        boolean enabled = prefs.getBoolean(PaymentNotificationService.KEY_ENABLED, false);
        int pendingCount = 0;
        try {
            JSONArray arr = new JSONArray(prefs.getString(PaymentNotificationService.KEY_QUEUE, "[]"));
            pendingCount = arr.length();
        } catch (Exception ignored) {
        }

        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("enabled", enabled);
        ret.put("pendingCount", pendingCount);
        call.resolve(ret);
    }

    @PluginMethod
    public void setNotificationCaptureEnabled(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled", false);
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(
            PaymentNotificationService.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        prefs.edit().putBoolean(PaymentNotificationService.KEY_ENABLED, Boolean.TRUE.equals(enabled)).apply();
        JSObject ret = new JSObject();
        ret.put("enabled", Boolean.TRUE.equals(enabled));
        ret.put("granted", isNotificationServiceGranted());
        call.resolve(ret);
    }

    @PluginMethod
    public void openNotificationListenerSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("无法打开系统通知使用权设置: " + e.getMessage());
        }
    }

    @PluginMethod
    public void consumePendingNotifications(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(
            PaymentNotificationService.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        JSArray out = new JSArray();
        try {
            String raw = prefs.getString(PaymentNotificationService.KEY_QUEUE, "[]");
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                out.put(arr.get(i));
            }
            prefs.edit().putString(PaymentNotificationService.KEY_QUEUE, "[]").apply();
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("items", out);
        call.resolve(ret);
    }

    @PluginMethod
    public void consumePendingShares(PluginCall call) {
        JSArray out = new JSArray();
        synchronized (PENDING_SHARES) {
            for (JSObject obj : PENDING_SHARES) {
                out.put(obj);
            }
            PENDING_SHARES.clear();
        }
        JSObject ret = new JSObject();
        ret.put("items", out);
        call.resolve(ret);
    }
}
