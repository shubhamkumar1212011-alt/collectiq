package com.collectiq.app;

import android.content.Intent;
import android.net.Uri;
import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import android.util.Base64;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.EdgeToEdge;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.io.File;
import java.io.FileOutputStream;

public class MainActivity extends BridgeActivity {

    public class AndroidExportBridge {
        @JavascriptInterface
        public void saveAndShareBase64(String base64Data, String filename, String mimeType) {
            String safeName = new java.io.File(filename == null ? "export.bin" : filename).getName().replaceAll("[^a-zA-Z0-9._-]", "_");
            if (safeName.isEmpty() || safeName.startsWith(".")) safeName = "export_" + System.currentTimeMillis();
            try {
                byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);
                File exportFile = new File(getCacheDir(), safeName);
                try (FileOutputStream fos = new FileOutputStream(exportFile)) {
                    fos.write(bytes);
                }
                Uri contentUri = FileProvider.getUriForFile(
                    MainActivity.this,
                    getPackageName() + ".fileprovider",
                    exportFile
                );
                Intent shareIntent = new Intent(Intent.ACTION_SEND);
                shareIntent.setType(mimeType);
                shareIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivity(Intent.createChooser(shareIntent, "Save or Share " + filename).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Exception e) {
                runOnUiThread(() ->
                    Toast.makeText(MainActivity.this, "Export error: " + e.getMessage(), Toast.LENGTH_LONG).show()
                );
            }
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // EdgeToEdge disabled for clean full-screen WebView
        super.onCreate(savedInstanceState);
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.RECORD_AUDIO}, 1001);
        }
        getWindow().getDecorView().setBackgroundColor(android.graphics.Color.parseColor("#121318"));

        WebView webView = getBridge().getWebView();
        webView.getSettings().setDomStorageEnabled(true);
        webView.getSettings().setDatabaseEnabled(true);
        webView.getSettings().setMediaPlaybackRequiresUserGesture(false);
        webView.setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> request.grant(request.getResources()));
            }
        });
        webView.addJavascriptInterface(new AndroidExportBridge(), "CollectIQAndroid");

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimeType, long contentLength) {
                String filename = URLUtil.guessFileName(url, contentDisposition, mimeType);
                if (url.startsWith("data:")) {
                    int commaIdx = url.indexOf(",");
                    if (commaIdx > 0) {
                        new AndroidExportBridge().saveAndShareBase64(url.substring(commaIdx + 1), filename, mimeType);
                    }
                } else if (url.startsWith("blob:")) {
                    String js = "fetch('" + url + "').then(r=>r.blob()).then(b=>{const rd=new FileReader();rd.onloadend=()=>{window.CollectIQAndroid.saveAndShareBase64(rd.result.split(',')[1],'" + filename + "','" + mimeType + "');};rd.readAsDataURL(b);});";
                    webView.evaluateJavascript(js, null);
                }
            }
        });
    }
}
