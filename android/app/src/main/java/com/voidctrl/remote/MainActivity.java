package com.voidctrl.remote;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class MainActivity extends Activity {
    private static final String PREFS = "voidctrl";
    private static final String KEY_URL = "server_url";
    private static final String KEY_MODE = "mode";
    private static final String MODE_PC = "pc";
    private static final String MODE_STANDALONE = "standalone";
    private static final String STANDALONE_URL = "http://voidctrl.local/index.html?standalone=1";
    private static final int DISCOVERY_PORT = 4311;
    private static final int REQ_SCAN = 2001;

    private static final int BG = Color.parseColor("#040506");
    private static final int PANEL = Color.parseColor("#0e1a15");
    private static final int LINE = Color.parseColor("#1b2a23");
    private static final int ACCENT = Color.parseColor("#b388ff");
    private static final int TEXT = Color.parseColor("#e8ecf2");
    private static final int MUTED = Color.parseColor("#8a94a3");
    private static final int DANGER = Color.parseColor("#ff8066");

    private final Object oscLock = new Object();
    private DatagramSocket oscSocket;
    private WebView webView;
    private LinearLayout setup;
    private ScrollView setupScroller;
    private EditText addressInput;
    private TextView statusText;
    private Button findButton;
    private SharedPreferences prefs;
    private volatile boolean discovering = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        setContentView(root);

        webView = new WebView(this);
        webView.setBackgroundColor(BG);
        webView.setVisibility(View.GONE);
        configureWebView();
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        setup = buildSetup();
        setupScroller = new ScrollView(this);
        setupScroller.setBackgroundColor(BG);
        setupScroller.setFillViewport(true);
        setupScroller.addView(setup, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));
        // This view sits on top of the WebView, so it must be hidden when the WebView shows.
        root.addView(setupScroller, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        String mode = prefs.getString(KEY_MODE, "");
        String saved = prefs.getString(KEY_URL, "");
        if (MODE_STANDALONE.equals(mode)) {
            openStandalone(false);
        } else if (MODE_PC.equals(mode) && !saved.isEmpty()) {
            connectTo(saved, false);
        } else {
            showChooser("");
        }
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    private GradientDrawable rounded(int fill, int stroke, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(fill);
        shape.setCornerRadius(radius);
        shape.setStroke(dp(1), stroke);
        return shape;
    }

    private Button makeButton(String label, int background, int foreground) {
        Button button = new Button(this);
        button.setText(label);
        button.setTextColor(foreground);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        button.setAllCaps(false);
        button.setTypeface(Typeface.DEFAULT_BOLD);
        button.setBackground(rounded(background, background, dp(12)));
        button.setPadding(dp(14), 0, dp(14), 0);
        return button;
    }

    private LinearLayout buildSetup() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(dp(28), dp(28), dp(28), dp(28));
        box.setBackgroundColor(BG);
        box.setClickable(true);
        box.setFocusable(true);

        TextView title = new TextView(this);
        title.setText("VOIDCTRL");
        title.setTextColor(TEXT);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 34);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setLetterSpacing(0.12f);
        title.setGravity(Gravity.CENTER);
        box.addView(title);

        TextView subtitle = new TextView(this);
        subtitle.setText("Choose how to use VoidCTRL");
        subtitle.setTextColor(MUTED);
        subtitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        subtitle.setGravity(Gravity.CENTER);
        subtitle.setPadding(0, dp(6), 0, dp(18));
        box.addView(subtitle);

        Button standaloneButton = makeButton("Use standalone on this phone", ACCENT, BG);
        standaloneButton.setOnClickListener(v -> openStandalone(true));
        LinearLayout.LayoutParams standaloneParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(52));
        standaloneParams.bottomMargin = dp(8);
        box.addView(standaloneButton, standaloneParams);

        TextView standaloneHint = new TextView(this);
        standaloneHint.setText("No PC app needed. This phone sends OSC to MadMapper or Resolume on your PC over Wi-Fi.");
        standaloneHint.setTextColor(MUTED);
        standaloneHint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        standaloneHint.setGravity(Gravity.CENTER);
        standaloneHint.setPadding(0, 0, 0, dp(20));
        box.addView(standaloneHint);

        TextView divider = new TextView(this);
        divider.setText("OR LINK TO PC");
        divider.setTextColor(Color.parseColor("#5a6472"));
        divider.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        divider.setTypeface(Typeface.DEFAULT_BOLD);
        divider.setLetterSpacing(0.16f);
        divider.setGravity(Gravity.CENTER);
        divider.setPadding(0, 0, 0, dp(12));
        box.addView(divider);

        TextView hint = new TextView(this);
        hint.setText("Keep this phone and your PC on the same Wi-Fi. Use the VoidCTRL app on your PC. Scan the QR code, or tap Find.");
        hint.setTextColor(MUTED);
        hint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        hint.setGravity(Gravity.CENTER);
        hint.setPadding(0, 0, 0, dp(14));
        box.addView(hint);

        Button scanButton = makeButton("Scan QR code from PC", PANEL, TEXT);
        scanButton.setBackground(rounded(PANEL, LINE, dp(12)));
        scanButton.setOnClickListener(v -> openScanner());
        LinearLayout.LayoutParams scanParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(48));
        scanParams.bottomMargin = dp(8);
        box.addView(scanButton, scanParams);

        findButton = makeButton("Find VoidCTRL on Wi-Fi", PANEL, TEXT);
        findButton.setBackground(rounded(PANEL, LINE, dp(12)));
        findButton.setOnClickListener(v -> startDiscovery());
        LinearLayout.LayoutParams findParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(48));
        findParams.bottomMargin = dp(10);
        box.addView(findButton, findParams);

        addressInput = new EditText(this);
        addressInput.setHint("Or enter the PC address, for example 192.168.1.20");
        addressInput.setHintTextColor(Color.parseColor("#5a6472"));
        addressInput.setTextColor(TEXT);
        addressInput.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        addressInput.setSingleLine(true);
        addressInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        addressInput.setImeOptions(EditorInfo.IME_ACTION_GO);
        addressInput.setPadding(dp(14), dp(12), dp(14), dp(12));
        addressInput.setBackground(rounded(PANEL, LINE, dp(12)));
        addressInput.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_GO) {
                submitAddress();
                return true;
            }
            return false;
        });
        box.addView(addressInput, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(48)));

        Button connect = makeButton("Connect to PC", PANEL, TEXT);
        connect.setBackground(rounded(PANEL, LINE, dp(12)));
        connect.setOnClickListener(v -> submitAddress());
        LinearLayout.LayoutParams connectParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(48));
        connectParams.topMargin = dp(10);
        box.addView(connect, connectParams);

        statusText = new TextView(this);
        statusText.setTextColor(DANGER);
        statusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        statusText.setGravity(Gravity.CENTER);
        statusText.setPadding(0, dp(14), 0, 0);
        statusText.setVisibility(View.GONE);
        box.addView(statusText);

        return box;
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        webView.addJavascriptInterface(new NativeBridge(), "VoidCTRLNative");
        webView.setWebChromeClient(new WebChromeClient());
        // The WebView cannot show an APK or EXE file, so hand every download to the browser.
        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                openExternally(Uri.parse(url));
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                if (setup.getVisibility() == View.VISIBLE) return;
                webView.setVisibility(View.VISIBLE);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && setup.getVisibility() != View.VISIBLE) {
                    showChooser("Could not reach the PC. Check the address and Wi-Fi.");
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                if (request.isForMainFrame() && setup.getVisibility() != View.VISIBLE) {
                    showChooser("Page load failed (HTTP " + errorResponse.getStatusCode() + ") for "
                            + request.getUrl().getPath() + ". Send this text to the developer.");
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri target = request.getUrl();
                if (isDownloadFile(target)) {
                    if (openExternally(target)) return true;
                }
                String targetHost = target.getHost();
                String current = webView.getUrl();
                String currentHost = current != null ? Uri.parse(current).getHost() : null;
                if (targetHost != null && currentHost != null && !targetHost.equalsIgnoreCase(currentHost)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, target));
                        return true;
                    } catch (Exception ignored) {
                        // Fall back to loading in the WebView.
                    }
                }
                return false;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri != null && "voidctrl.local".equalsIgnoreCase(uri.getHost())) {
                    return serveAsset(uri.getPath());
                }
                return null;
            }
        });
    }

    /** True for the APK and EXE download links; the WebView would show a black page for them. */
    private static boolean isDownloadFile(Uri uri) {
        if (uri == null) return false;
        String path = uri.getPath();
        if (path == null) return false;
        String lower = path.toLowerCase();
        return lower.endsWith(".apk") || lower.endsWith(".exe");
    }

    /** Opens a link in the phone browser. Returns false when no browser can open it. */
    private boolean openExternally(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private WebResourceResponse serveAsset(String path) {
        String clean = path == null ? "" : path;
        while (clean.startsWith("/")) clean = clean.substring(1);
        if (clean.isEmpty()) clean = "index.html";
        if (clean.contains("..")) return assetNotFound();
        try {
            InputStream stream = getAssets().open("www/" + clean);
            String mime = mimeFor(clean);
            boolean text = mime.startsWith("text/")
                    || mime.contains("javascript")
                    || mime.contains("json");
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            return new WebResourceResponse(mime, text ? "utf-8" : null, 200, "OK", headers, stream);
        } catch (IOException error) {
            return assetNotFound();
        }
    }

    private WebResourceResponse assetNotFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                new HashMap<>(), new ByteArrayInputStream(new byte[0]));
    }

    private static String mimeFor(String path) {
        String lower = path.toLowerCase();
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".js")) return "application/javascript";
        if (lower.endsWith(".json") || lower.endsWith(".webmanifest")) return "application/json";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    private String normalizeUrl(String raw) {
        String value = raw == null ? "" : raw.trim();
        if (value.isEmpty()) return null;
        if (!value.contains("://")) value = "http://" + value;
        try {
            Uri uri = Uri.parse(value);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || host == null || host.isEmpty()) return null;
            if (!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https")) return null;
            if (uri.getPort() == -1) {
                int schemeEnd = value.indexOf("://");
                int authStart = schemeEnd + 3;
                int authEnd = value.length();
                for (int i = authStart; i < value.length(); i++) {
                    char c = value.charAt(i);
                    if (c == '/' || c == '?' || c == '#') {
                        authEnd = i;
                        break;
                    }
                }
                String authority = value.substring(authStart, authEnd);
                if (!authority.contains(":")) {
                    value = value.substring(0, authEnd) + ":4310" + value.substring(authEnd);
                }
            }
            return value;
        } catch (Exception error) {
            return null;
        }
    }

    private void openScanner() {
        cancelDiscovery();
        statusText.setVisibility(View.GONE);
        Intent intent = new Intent(this, ScanActivity.class);
        startActivityForResult(intent, REQ_SCAN);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_SCAN) return;
        if (resultCode == RESULT_OK && data != null) {
            String raw = data.getStringExtra(ScanActivity.EXTRA_URL);
            String url = normalizeUrl(raw);
            if (url != null) {
                connectTo(url, true);
            } else {
                showStatus("That QR code is not a VoidCTRL link.");
            }
            return;
        }
        if (data != null) {
            String error = data.getStringExtra(ScanActivity.EXTRA_ERROR);
            if (error != null && !error.isEmpty()) showStatus(error);
        }
    }

    private void startDiscovery() {
        if (discovering) return;
        discovering = true;
        if (findButton != null) {
            findButton.setEnabled(false);
            findButton.setText("Searching...");
        }
        showStatus("Looking for VoidCTRL on your Wi-Fi...", false);
        Thread thread = new Thread(() -> {
            String found = findServerUrl();
            runOnUiThread(() -> {
                if (!discovering) return;
                discovering = false;
                if (findButton != null) {
                    findButton.setEnabled(true);
                    findButton.setText("Find VoidCTRL on Wi-Fi");
                }
                if (found != null) {
                    connectTo(found, true);
                } else {
                    showStatus("Not found. Check that the PC app is open and both devices use the same Wi-Fi.", true);
                }
            });
        }, "voidctrl-discovery");
        thread.start();
    }

    private void cancelDiscovery() {
        if (!discovering) return;
        discovering = false;
        if (findButton != null) {
            findButton.setEnabled(true);
            findButton.setText("Find VoidCTRL on Wi-Fi");
        }
    }

    private String findServerUrl() {
        DatagramSocket socket = null;
        try {
            socket = new DatagramSocket();
            socket.setBroadcast(true);
            socket.setSoTimeout(350);
            byte[] request = "VOIDCTRL_DISCOVER".getBytes(StandardCharsets.UTF_8);
            List<InetAddress> targets = new ArrayList<>();
            targets.add(InetAddress.getByName("255.255.255.255"));
            try {
                Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
                while (interfaces.hasMoreElements()) {
                    NetworkInterface item = interfaces.nextElement();
                    if (!item.isUp() || item.isLoopback()) continue;
                    for (InterfaceAddress address : item.getInterfaceAddresses()) {
                        InetAddress broadcast = address.getBroadcast();
                        if (broadcast != null) targets.add(broadcast);
                    }
                }
            } catch (Exception ignored) {
                // The global broadcast address still works on most networks.
            }
            long deadline = System.currentTimeMillis() + 3500;
            while (System.currentTimeMillis() < deadline && discovering) {
                for (InetAddress target : targets) {
                    try {
                        socket.send(new DatagramPacket(request, request.length, target, DISCOVERY_PORT));
                    } catch (IOException ignored) {
                        // Try the next broadcast address.
                    }
                }
                long waitUntil = Math.min(deadline, System.currentTimeMillis() + 500);
                while (System.currentTimeMillis() < waitUntil && discovering) {
                    try {
                        byte[] buffer = new byte[2048];
                        DatagramPacket response = new DatagramPacket(buffer, buffer.length);
                        socket.receive(response);
                        String text = new String(response.getData(), 0, response.getLength(), StandardCharsets.UTF_8);
                        JSONObject json = new JSONObject(text);
                        if ("voidctrl".equals(json.optString("app"))) {
                            String url = normalizeUrl(json.optString("url"));
                            if (url != null) return url;
                        }
                    } catch (SocketTimeoutException timeout) {
                        break;
                    } catch (Exception ignored) {
                        // Ignore bad packets and keep looking.
                    }
                }
            }
        } catch (Exception ignored) {
            // Fall through and report not found.
        } finally {
            if (socket != null) socket.close();
        }
        return null;
    }

    private void submitAddress() {
        String raw = addressInput.getText().toString().trim();
        if (raw.isEmpty()) {
            showStatus("Enter the address shown in VoidCTRL.");
            return;
        }
        String url = normalizeUrl(raw);
        if (url == null) {
            showStatus("That address is not valid. Example: http://192.168.1.20:4310");
            return;
        }
        connectTo(url, true);
    }

    private void connectTo(String url, boolean save) {
        cancelDiscovery();
        if (save) {
            prefs.edit().putString(KEY_URL, url).putString(KEY_MODE, MODE_PC).apply();
        }
        addressInput.setText(url);
        statusText.setVisibility(View.GONE);
        addressInput.clearFocus();
        setup.setVisibility(View.GONE);
        setupScroller.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        webView.loadUrl(url);
    }

    private void openStandalone(boolean save) {
        cancelDiscovery();
        if (save) {
            prefs.edit().putString(KEY_MODE, MODE_STANDALONE).apply();
        }
        statusText.setVisibility(View.GONE);
        addressInput.clearFocus();
        setup.setVisibility(View.GONE);
        setupScroller.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        String current = webView.getUrl();
        if (current == null || !current.startsWith("http://voidctrl.local/")) {
            webView.loadUrl(STANDALONE_URL);
        }
    }

    private void showStatus(String message) {
        showStatus(message, true);
    }

    private void showStatus(String message, boolean error) {
        statusText.setTextColor(error ? DANGER : MUTED);
        statusText.setText(message);
        statusText.setVisibility(View.VISIBLE);
    }

    private void showChooser(String message) {
        cancelDiscovery();
        if (webView != null) webView.setVisibility(View.GONE);
        if (setupScroller != null) setupScroller.setVisibility(View.VISIBLE);
        setup.setVisibility(View.VISIBLE);
        if (message != null && !message.isEmpty()) showStatus(message);
        else if (statusText != null) statusText.setVisibility(View.GONE);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (setup.getVisibility() == View.VISIBLE) {
            super.onBackPressed();
            return;
        }
        showChooser("");
    }

    @Override
    protected void onDestroy() {
        synchronized (oscLock) {
            if (oscSocket != null) {
                oscSocket.close();
                oscSocket = null;
            }
        }
        super.onDestroy();
    }

    // -------------------------------------------------------------------------
    // JavaScript bridge for standalone mode (OSC sending over UDP)
    // -------------------------------------------------------------------------

    private class NativeBridge {
        @JavascriptInterface
        public String oscSend(String address, String type, double value, String host, double portValue) {
            return oscSendInternal(address, type, value, host, portValue);
        }

        @JavascriptInterface
        public void openChooser() {
            runOnUiThread(() -> showChooser(""));
        }

        /** Called by the web page when a script error stops the app from starting. */
        @JavascriptInterface
        public void reportError(String message) {
            String text = message == null ? "Unknown error" : message;
            runOnUiThread(() -> showChooser("App error: " + text));
        }
    }

    private String oscSendInternal(String address, String type, double value, String host, double portValue) {
        JSONObject result = new JSONObject();
        try {
            String cleanHost = host == null ? "" : host.trim();
            if (cleanHost.isEmpty()) {
                throw new IllegalArgumentException("Set the OSC host to the IP address of your PC in Setup.");
            }
            int port = (int) Math.round(portValue);
            if (port < 1 || port > 65535) {
                throw new IllegalArgumentException("Choose an OSC port from 1 to 65535.");
            }
            if (address == null || address.isEmpty()) {
                throw new IllegalArgumentException("OSC address is missing.");
            }
            boolean isInt = "i".equals(type);
            byte[] packet = encodeOsc(address, value, isInt);
            InetAddress target = InetAddress.getByName(cleanHost);
            synchronized (oscLock) {
                if (oscSocket == null || oscSocket.isClosed()) {
                    oscSocket = new DatagramSocket();
                }
                oscSocket.send(new DatagramPacket(packet, packet.length, target, port));
            }
            result.put("ok", true);
        } catch (IllegalArgumentException error) {
            try {
                result.put("ok", false);
                result.put("error", error.getMessage());
            } catch (Exception ignored) {
                // JSONObject.put never fails for string values.
            }
        } catch (Exception error) {
            String message = error.getMessage();
            if (message == null || message.isEmpty()) message = error.getClass().getSimpleName();
            try {
                result.put("ok", false);
                result.put("error", "Could not send OSC to " + (host == null ? "" : host) + ": " + message);
            } catch (Exception ignored) {
                // JSONObject.put never fails for string values.
            }
        }
        return result.toString();
    }

    private static byte[] encodeOsc(String address, double value, boolean isInt) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        writeOscString(out, address);
        writeOscString(out, isInt ? ",i" : ",f");
        int bits = isInt ? (int) Math.round(value) : Float.floatToIntBits((float) value);
        out.write((bits >>> 24) & 0xFF);
        out.write((bits >>> 16) & 0xFF);
        out.write((bits >>> 8) & 0xFF);
        out.write(bits & 0xFF);
        return out.toByteArray();
    }

    private static void writeOscString(ByteArrayOutputStream out, String value) {
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
        out.write(bytes, 0, bytes.length);
        int zeros = 4 - (bytes.length % 4);
        for (int i = 0; i < zeros; i++) out.write(0);
    }
}
