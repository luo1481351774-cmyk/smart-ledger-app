package com.smartledger.app;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;

public class MainActivity extends BridgeActivity {

    private static final int MAX_SHARED_FILE_BYTES = 16 * 1024 * 1024; // 16 MB 安全上限

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(AutoLedgerPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        handleIncomingIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (action == null) return;

        Uri uri = null;
        if (Intent.ACTION_SEND.equals(action)) {
            uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        } else if (Intent.ACTION_VIEW.equals(action)) {
            uri = intent.getData();
        }
        if (uri == null) return;

        final Uri targetUri = uri;
        final String fallbackMime = intent.getType() != null ? intent.getType() : "";

        new Thread(() -> readAndEnqueueSharedUri(targetUri, fallbackMime)).start();
    }

    private void readAndEnqueueSharedUri(Uri uri, String fallbackMime) {
        try {
            ContentResolver resolver = getContentResolver();
            String mimeType = resolver.getType(uri);
            if (mimeType == null || mimeType.isEmpty()) {
                mimeType = fallbackMime;
            }
            String fileName = queryDisplayName(resolver, uri);
            if (fileName == null || fileName.isEmpty()) {
                fileName = mimeType.startsWith("image/") ? "shared_screenshot.jpg" : "shared_bill.csv";
            }

            try (InputStream is = resolver.openInputStream(uri)) {
                if (is == null) return;
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int read;
                int total = 0;
                while ((read = is.read(buf)) != -1) {
                    total += read;
                    if (total > MAX_SHARED_FILE_BYTES) {
                        return;
                    }
                    bos.write(buf, 0, read);
                }
                String base64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
                boolean isImage = mimeType.startsWith("image/")
                    || fileName.toLowerCase().matches(".*\\.(png|jpe?g|webp|gif|bmp|heic)$");

                JSObject payload = new JSObject();
                payload.put("fileName", fileName);
                payload.put("mimeType", mimeType);
                payload.put("base64", base64);
                payload.put("isImage", isImage);
                AutoLedgerPlugin.enqueueSharedPayload(payload);
            }
        } catch (Exception ignored) {
            // 忽略非法或已失效的共享 URI
        }
    }

    private String queryDisplayName(ContentResolver resolver, Uri uri) {
        Cursor cursor = null;
        try {
            cursor = resolver.query(uri, null, null, null, null);
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    return cursor.getString(idx);
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) cursor.close();
        }
        String lastSeg = uri.getLastPathSegment();
        return lastSeg != null ? lastSeg : "";
    }
}
