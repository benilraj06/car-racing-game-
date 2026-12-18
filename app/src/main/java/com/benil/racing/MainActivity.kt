package com.benil.racing

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.Surface
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import kotlin.math.atan2
import kotlin.math.sqrt

/**
 * Hosts the WebGL racing game (assets/game) in a fullscreen WebView and feeds it
 * tilt-steering data from the device's motion sensors (gyroscope-fused gravity
 * sensor when available, accelerometer otherwise).
 */
class MainActivity : Activity(), SensorEventListener {

    private lateinit var webView: WebView
    private lateinit var sensorManager: SensorManager
    private var tiltSensor: Sensor? = null
    private var usingRawAccelerometer = false

    // Gravity vector expressed in screen coordinates (low-pass filtered when raw accelerometer).
    private val grav = FloatArray(3)

    @Volatile
    private var tiltAngle = 0f // radians, positive = device rotated clockwise (steer right)

    @Volatile
    private var hasTilt = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        sensorManager = getSystemService(Context.SENSOR_SERVICE) as SensorManager
        // TYPE_GRAVITY is fused with the gyroscope on devices that have one: smooth and responsive.
        tiltSensor = sensorManager.getDefaultSensor(Sensor.TYPE_GRAVITY)
        if (tiltSensor == null) {
            tiltSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
            usingRawAccelerometer = true
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this)
        webView.setBackgroundColor(0xFF000000.toInt())
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            useWideViewPort = true
            loadWithOverviewMode = true
        }
        webView.isHapticFeedbackEnabled = false
        webView.isVerticalScrollBarEnabled = false
        webView.isHorizontalScrollBarEnabled = false
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)
        }
        webView.addJavascriptInterface(Bridge(), "AndroidBridge")
        setContentView(webView)
        hideSystemUi()

        webView.loadUrl("https://appassets.androidplatform.net/assets/game/index.html")
    }

    override fun onResume() {
        super.onResume()
        hideSystemUi()
        webView.onResume()
        tiltSensor?.let { sensorManager.registerListener(this, it, 10_000) } // 100 Hz for low-latency steering
    }

    override fun onPause() {
        super.onPause()
        sensorManager.unregisterListener(this)
        webView.evaluateJavascript("window.onAppPause && window.onAppPause();", null)
        webView.onPause()
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemUi()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        // Let the game decide (pause / go back a screen). It calls AndroidBridge.exitApp() on the main menu.
        webView.evaluateJavascript("window.onAppBack ? window.onAppBack() : false;", null)
    }

    private fun hideSystemUi() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
            window.insetsController?.let {
                it.hide(WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars())
                it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    or View.SYSTEM_UI_FLAG_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN)
        }
    }

    @Suppress("DEPRECATION")
    private fun displayRotation(): Int {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            display?.rotation ?: Surface.ROTATION_90
        } else {
            windowManager.defaultDisplay.rotation
        }
    }

    override fun onSensorChanged(event: SensorEvent) {
        val ax = event.values[0]
        val ay = event.values[1]
        // Map device axes to screen axes for the current orientation.
        val sx: Float
        val sy: Float
        when (displayRotation()) {
            Surface.ROTATION_90 -> { sx = -ay; sy = ax }
            Surface.ROTATION_180 -> { sx = -ax; sy = -ay }
            Surface.ROTATION_270 -> { sx = ay; sy = -ax }
            else -> { sx = ax; sy = ay }
        }
        val sz = event.values[2]
        val k = if (usingRawAccelerometer) 0.25f else 0.6f
        grav[0] += (sx - grav[0]) * k
        grav[1] += (sy - grav[1]) * k
        grav[2] += (sz - grav[2]) * k
        // Roll angle of the screen's horizontal axis relative to the ground. Unlike the
        // in-plane gravity angle it stays stable whether the phone is held upright, tilted
        // back or almost flat. Clockwise rotation (steer right) => positive.
        val rest = sqrt(grav[1] * grav[1] + grav[2] * grav[2])
        tiltAngle = -atan2(grav[0], rest)
        hasTilt = true
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    inner class Bridge {
        @JavascriptInterface
        fun getTilt(): Float = tiltAngle

        @JavascriptInterface
        fun hasTilt(): Boolean = tiltSensor != null && hasTilt

        @JavascriptInterface
        fun vibrate(ms: Int) {
            val duration = ms.toLong().coerceIn(1, 500)
            val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                (getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
            vibrator?.vibrate(VibrationEffect.createOneShot(duration, VibrationEffect.DEFAULT_AMPLITUDE))
        }

        @JavascriptInterface
        fun exitApp() {
            runOnUiThread { finish() }
        }
    }
}
