package com.voidctrl.remote;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.hardware.Camera;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.NotFoundException;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.common.HybridBinarizer;

import java.util.Collections;
import java.util.EnumMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@SuppressWarnings("deprecation")
public class ScanActivity extends Activity implements SurfaceHolder.Callback {
    public static final String EXTRA_URL = "url";
    public static final String EXTRA_ERROR = "error";

    private static final int REQ_CAMERA = 3001;
    private static final int BG = Color.parseColor("#040506");
    private static final int TEXT = Color.parseColor("#e8ecf2");
    private static final int ACCENT = Color.parseColor("#b388ff");

    private SurfaceView surfaceView;
    private TextView hintText;
    private Camera camera;
    private boolean surfaceReady = false;
    private int previewWidth = 1280;
    private int previewHeight = 720;
    private final AtomicBoolean decoding = new AtomicBoolean(false);
    private ExecutorService decoder;
    private MultiFormatReader reader;
    private volatile long lastRejectedAt = 0;

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        surfaceView = new SurfaceView(this);
        root.addView(surfaceView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
        surfaceView.getHolder().addCallback(this);

        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(dp(18), dp(14), dp(18), dp(14));
        top.setBackgroundColor(Color.parseColor("#CC040506"));

        TextView title = new TextView(this);
        title.setText("Scan QR code");
        title.setTextColor(TEXT);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        top.addView(title, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView cancel = new TextView(this);
        cancel.setText("Cancel");
        cancel.setTextColor(ACCENT);
        cancel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        cancel.setPadding(dp(12), dp(8), dp(4), dp(8));
        cancel.setOnClickListener(v -> {
            setResult(RESULT_CANCELED);
            finish();
        });
        top.addView(cancel);

        root.addView(top, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP));

        View frame = new View(this);
        GradientDrawable frameShape = new GradientDrawable();
        frameShape.setColor(Color.TRANSPARENT);
        frameShape.setStroke(dp(3), Color.WHITE);
        frameShape.setCornerRadius(dp(20));
        frame.setBackground(frameShape);
        int frameSize = dp(236);
        root.addView(frame, new FrameLayout.LayoutParams(frameSize, frameSize, Gravity.CENTER));

        hintText = new TextView(this);
        hintText.setText("Point the phone at the QR code on the computer screen.");
        hintText.setTextColor(TEXT);
        hintText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        hintText.setGravity(Gravity.CENTER);
        hintText.setPadding(dp(16), dp(10), dp(16), dp(10));
        GradientDrawable hintShape = new GradientDrawable();
        hintShape.setColor(Color.parseColor("#B3040506"));
        hintShape.setCornerRadius(dp(12));
        hintText.setBackground(hintShape);
        FrameLayout.LayoutParams hintParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM);
        hintParams.leftMargin = dp(22);
        hintParams.rightMargin = dp(22);
        hintParams.bottomMargin = dp(34);
        root.addView(hintText, hintParams);

        setContentView(root);

        reader = new MultiFormatReader();
        Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
        hints.put(DecodeHintType.POSSIBLE_FORMATS, Collections.singletonList(BarcodeFormat.QR_CODE));
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        hints.put(DecodeHintType.CHARACTER_SET, "UTF-8");
        reader.setHints(hints);
        decoder = Executors.newSingleThreadExecutor();

        if (!hasCameraPermission()) {
            requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA);
        }
    }

    private boolean hasCameraPermission() {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_CAMERA) return;
        if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            maybeStartPreview();
        } else {
            Intent data = new Intent();
            data.putExtra(EXTRA_ERROR, "Camera permission is needed to scan the QR code.");
            setResult(RESULT_CANCELED, data);
            finish();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        maybeStartPreview();
    }

    @Override
    protected void onPause() {
        releaseCamera();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        releaseCamera();
        if (decoder != null) decoder.shutdownNow();
        super.onDestroy();
    }

    @Override
    public void surfaceCreated(SurfaceHolder holder) {
        surfaceReady = true;
        maybeStartPreview();
    }

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
        // The preview runs at the camera size chosen in maybeStartPreview.
    }

    @Override
    public void surfaceDestroyed(SurfaceHolder holder) {
        surfaceReady = false;
        releaseCamera();
    }

    private void releaseCamera() {
        if (camera != null) {
            try {
                camera.setPreviewCallback(null);
                camera.stopPreview();
                camera.release();
            } catch (Exception ignored) {
                // The camera may already be closed.
            }
            camera = null;
        }
    }

    private Camera.Size choosePreviewSize(List<Camera.Size> sizes) {
        if (sizes == null || sizes.isEmpty()) return null;
        Camera.Size best = sizes.get(0);
        long target = 1280L * 720L;
        long bestScore = Long.MAX_VALUE;
        for (Camera.Size size : sizes) {
            long area = (long) size.width * size.height;
            if (area > 1920L * 1080L) continue;
            long score = Math.abs(area - target);
            if (score < bestScore) {
                bestScore = score;
                best = size;
            }
        }
        return best;
    }

    private void maybeStartPreview() {
        if (camera != null || !surfaceReady || !hasCameraPermission()) return;
        try {
            camera = Camera.open();
            Camera.Parameters params = camera.getParameters();
            Camera.Size chosen = choosePreviewSize(params.getSupportedPreviewSizes());
            if (chosen != null) params.setPreviewSize(chosen.width, chosen.height);
            List<String> focusModes = params.getSupportedFocusModes();
            if (focusModes != null) {
                if (focusModes.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE)) {
                    params.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
                } else if (focusModes.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_VIDEO)) {
                    params.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_VIDEO);
                } else if (focusModes.contains(Camera.Parameters.FOCUS_MODE_AUTO)) {
                    params.setFocusMode(Camera.Parameters.FOCUS_MODE_AUTO);
                }
            }
            try {
                camera.setParameters(params);
            } catch (RuntimeException ignored) {
                // Use the default camera settings if this device rejects the choices.
            }
            Camera.Parameters active = camera.getParameters();
            previewWidth = active.getPreviewSize().width;
            previewHeight = active.getPreviewSize().height;
            camera.setDisplayOrientation(90);
            camera.setPreviewDisplay(surfaceView.getHolder());
            camera.setPreviewCallback((data, source) -> onPreviewFrame(data));
            camera.startPreview();
        } catch (Exception error) {
            releaseCamera();
            Intent data = new Intent();
            data.putExtra(EXTRA_ERROR, "Could not open the camera.");
            setResult(RESULT_CANCELED, data);
            finish();
        }
    }

    private void onPreviewFrame(byte[] data) {
        if (data == null || !decoding.compareAndSet(false, true)) return;
        final byte[] frame = data.clone();
        final int width = previewWidth;
        final int height = previewHeight;
        try {
            decoder.execute(() -> {
                try {
                    PlanarYUVLuminanceSource source =
                            new PlanarYUVLuminanceSource(frame, width, height, 0, 0, width, height, false);
                    BinaryBitmap bitmap = new BinaryBitmap(new HybridBinarizer(source));
                    Result result = reader.decodeWithState(bitmap);
                    reader.reset();
                    String text = result.getText() == null ? "" : result.getText().trim();
                    String lower = text.toLowerCase(Locale.US);
                    if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
                        reject("That QR code is not a VoidCTRL link.");
                    } else if (lower.contains("/voidctrl-android.apk") || lower.endsWith(".apk")) {
                        reject("That is the app download code. Scan the top QR code in Phone remote.");
                    } else {
                        Intent resultIntent = new Intent();
                        resultIntent.putExtra(EXTRA_URL, text);
                        runOnUiThread(() -> {
                            setResult(RESULT_OK, resultIntent);
                            finish();
                        });
                    }
                } catch (NotFoundException notFound) {
                    reader.reset();
                } catch (Exception ignored) {
                    reader.reset();
                } finally {
                    decoding.set(false);
                }
            });
        } catch (Exception ignored) {
            decoding.set(false);
        }
    }

    private void reject(String message) {
        long now = System.currentTimeMillis();
        if (now - lastRejectedAt < 2500) return;
        lastRejectedAt = now;
        runOnUiThread(() -> {
            if (!isFinishing() && hintText != null) hintText.setText(message);
        });
    }
}
