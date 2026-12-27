package com.smartledger.app;

import android.app.Notification;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 纯本地支付通知监听服务（默认关闭，需用户在轻账设置中手动开启并授予系统通知使用权）。
 * 仅过滤常见支付/银行/短信动账通知并暂存在设备本地 SharedPreferences，绝不上传任何云端。
 */
public class PaymentNotificationService extends NotificationListenerService {

    public static final String PREFS_NAME = "smart_ledger_auto_prefs";
    public static final String KEY_ENABLED = "notification_capture_enabled";
    public static final String KEY_QUEUE = "pending_payment_notifications_v1";
    private static final int MAX_QUEUE_SIZE = 100;

    private static final Set<String> WATCHED_PACKAGES = new HashSet<>(Arrays.asList(
        "com.tencent.mm",                  // 微信
        "com.eg.android.AlipayGphone",     // 支付宝
        "com.unionpay",                    // 云闪付
        "com.sankuai.meituan",             // 美团
        "cmb.pb",                          // 招商银行
        "com.icbc",                        // 工商银行
        "com.chinamworld.main",            // 建设银行
        "com.android.bankabc",             // 农业银行
        "com.chinamworld.bocmbci",         // 中国银行
        "com.bankcomm.Bankcomm",           // 交通银行
        "com.yitong.mbank.psbc",           // 邮储银行
        "cn.com.spdb.mobilebank.per",      // 浦发银行
        "com.cib.cibmb",                   // 兴业银行
        "com.ecitic.bank.mobile",          // 中信银行
        "com.cebbank.mobile.cemb",         // 光大银行
        "cn.com.cmbc.newmbank",            // 民生银行
        "com.pingan.paces.ccms",           // 平安口袋银行
        "com.cgbchina.xpt",                // 广发银行
        "com.android.mms",                 // 系统短信
        "com.google.android.apps.messaging",
        "com.samsung.android.messaging",
        "com.huawei.mms",
        "com.hihonor.mms",
        "com.miui.mms",
        "com.oppo.mms",
        "com.vivo.mms"
    ));

    private static final Pattern PAYMENT_HINT_RE = Pattern.compile(
        "(支付|付款|支出|消费|扣款|收款|入账|转入|转出|到账|红包|动账|交易金额|余额|尾号|花呗|微信支付|支付宝)"
    );
    private static final Pattern AMOUNT_RE = Pattern.compile(
        "([¥￥]|人民币|RMB|CNY)?\\s*\\d{1,7}(?:,\\d{3})*(?:\\.\\d{1,2})?\\s*元|[¥￥]\\s*\\d{1,7}(?:,\\d{3})*(?:\\.\\d{1,2})?"
    );
    private static final Pattern IGNORE_RE = Pattern.compile(
        "(验证码|动态密码|校验码|登录确认|安全提醒|红包雨|优惠券|满减|立减金|免费领|抽奖|广告)"
    );

    private String lastDedupKey = "";
    private long lastDedupTime = 0L;

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null) return;
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (!prefs.getBoolean(KEY_ENABLED, false)) {
            return;
        }

        String pkg = sbn.getPackageName();
        if (pkg == null || pkg.equals(getPackageName())) return;

        Notification notification = sbn.getNotification();
        if (notification == null || notification.extras == null) return;

        Bundle extras = notification.extras;
        CharSequence titleCs = extras.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence textCs = extras.getCharSequence(Notification.EXTRA_TEXT);
        CharSequence bigTextCs = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);

        String title = titleCs != null ? titleCs.toString().trim() : "";
        String text = bigTextCs != null && bigTextCs.length() > 0
            ? bigTextCs.toString().trim()
            : (textCs != null ? textCs.toString().trim() : "");

        if (title.isEmpty() && text.isEmpty()) return;

        String combined = title + " " + text;
        if (IGNORE_RE.matcher(combined).find()) return;

        boolean knownPkg = WATCHED_PACKAGES.contains(pkg)
            || pkg.toLowerCase().contains("bank")
            || pkg.toLowerCase().contains("mms")
            || pkg.toLowerCase().contains("messaging");

        if (!knownPkg) return;
        if (!PAYMENT_HINT_RE.matcher(combined).find()) return;
        if (!AMOUNT_RE.matcher(combined).find()) return;

        long now = sbn.getPostTime() > 0 ? sbn.getPostTime() : System.currentTimeMillis();
        String dedupKey = pkg + "|" + title + "|" + text;
        if (dedupKey.equals(lastDedupKey) && Math.abs(now - lastDedupTime) < 6000L) {
            return;
        }
        lastDedupKey = dedupKey;
        lastDedupTime = now;

        try {
            JSONObject item = new JSONObject();
            item.put("id", "notif_" + now + "_" + Math.abs(dedupKey.hashCode()));
            item.put("packageName", pkg);
            item.put("title", title);
            item.put("text", text);
            item.put("timestamp", now);

            enqueueNotification(prefs, item);
            AutoLedgerPlugin.notifyNewPaymentNotification(item);
        } catch (Exception ignored) {
            // 静默忽略异常，不影响系统通知栏
        }
    }

    private synchronized void enqueueNotification(SharedPreferences prefs, JSONObject item) {
        try {
            String raw = prefs.getString(KEY_QUEUE, "[]");
            JSONArray arr = new JSONArray(raw);
            arr.put(item);
            if (arr.length() > MAX_QUEUE_SIZE) {
                JSONArray trimmed = new JSONArray();
                for (int i = arr.length() - MAX_QUEUE_SIZE; i < arr.length(); i++) {
                    trimmed.put(arr.get(i));
                }
                arr = trimmed;
            }
            prefs.edit().putString(KEY_QUEUE, arr.toString()).apply();
        } catch (Exception ignored) {
        }
    }
}
