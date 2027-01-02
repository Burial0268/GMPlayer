package com.gbclstudio.gmplayer

import android.Manifest
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.view.RoundedCorner
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.BackEventCompat
import androidx.activity.enableEdgeToEdge
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.util.Locale
import kotlin.math.sqrt

class MainActivity : TauriActivity() {

    companion object {
        /** 崩溃恢复配额的观察窗口。 */
        private const val RENDER_GUARD_WINDOW_MS = 60_000L
        /** 窗口内最多自愈几次，超出则交回系统。 */
        private const val RENDER_GUARD_MAX_RECOVERIES = 3

        @Volatile
        private var renderRecoveryCount = 0

        @Volatile
        private var renderRecoveryWindowStart = 0L

        private const val UI_PREFS = "gmplayer_ui"
        private const val PREF_DARK = "dark"
        // Mirrors --app-shell-bg in components/Provider/index.vue.
        private const val SHELL_DARK = 0xFF121216.toInt()
        private const val SHELL_LIGHT = 0xFFF2F2F4.toInt()

        // Mirrors SAFE_AREA_VARS in src/composables/useSafeAreaVars.ts, in payload order.
        private val SAFE_AREA_VARS = listOf(
            "--app-safe-area-top",
            "--app-safe-area-right",
            "--app-safe-area-bottom",
            "--app-safe-area-left",
            "--app-corner-inset-top-left",
            "--app-corner-inset-top-right",
            "--app-corner-inset-bottom-right",
            "--app-corner-inset-bottom-left",
        )
    }

    private var webView: WebView? = null
    private var lastInsetsCss: String? = null
    private var backRequestPending = false
    private var backPreviewing = false
    private var backFromRight = false
    private var backStartX = 0f
    private var backStartY = 0f
    private var layerBackCallback: OnBackPressedCallback? = null
    private var fullscreenContainer: FrameLayout? = null
    private var fullscreenCallback: WebChromeClient.CustomViewCallback? = null
    private var immersiveFullscreen = false

    private val isFullscreenActive: Boolean
        get() = fullscreenContainer != null || immersiveFullscreen

    // 申请通知权限（Android 13+ 必需）
    private val requestPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { isGranted: Boolean ->
        if (isGranted) {
            Log.d("MainActivity", "Notification permission granted")
        } else {
            Log.w("MainActivity", "Notification permission denied")
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // The theme's DayNight background follows the system, not the app's own theme, and
        // wry leaves the WebView at its stock white until the page paints. Both would flash.
        val dark = isAppDarkTheme()
        window.setBackgroundDrawable(ColorDrawable(if (dark) SHELL_DARK else SHELL_LIGHT))
        // 启用全屏设计
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        applySystemBarAppearance(dark)
        ScreenAwake.attach(this)

        val rootView = findViewById<View>(R.id.main) ?: findViewById<View>(android.R.id.content)

        // TauriActivity disables Wry's URL-based back handler. The visible app layer owns back.
        layerBackCallback = object : OnBackPressedCallback(true) {
            // Progress arrives on Android 14+ only; older versions go straight to pressed.
            override fun handleOnBackStarted(backEvent: BackEventCompat) {
                // Back closes these before it reaches the page, so there is nothing to preview.
                backPreviewing =
                    fullscreenContainer == null && !backRequestPending && !isImeVisible(rootView)
                if (!backPreviewing) return
                val fromRight = backEvent.swipeEdge == BackEventCompat.EDGE_RIGHT
                backFromRight = fromRight
                backStartX = backEvent.touchX
                backStartY = backEvent.touchY
                webView?.evaluateJavascript("window.__gmplayerBackPreview?.start($fromRight)", null)
            }

            override fun handleOnBackProgressed(backEvent: BackEventCompat) {
                if (!backPreviewing) return
                // Every value is sent at once and none waits for an answer: the page paints only the
                // newest per frame, so a busy page catches up in one frame instead of a round trip later.
                // `progress` is smoothed by the system and trails the finger, so the finger goes along.
                val density = resources.displayMetrics.density
                val dx = (backEvent.touchX - backStartX) / density * (if (backFromRight) -1 else 1)
                val dy = (backEvent.touchY - backStartY) / density
                val finger = if (dx.isFinite() && dy.isFinite()) ",$dx,$dy" else ""
                webView?.evaluateJavascript(
                    "window.__gmplayerBackPreview?.move(${backEvent.progress}$finger)",
                    null,
                )
            }

            override fun handleOnBackCancelled() {
                if (backPreviewing) {
                    webView?.evaluateJavascript("window.__gmplayerBackPreview?.cancel()", null)
                }
                backPreviewing = false
            }

            override fun handleOnBackPressed() {
                backPreviewing = false
                if (fullscreenContainer != null) {
                    hideFullscreenCustomView()
                    return
                }
                if (isImeVisible(rootView)) {
                    WindowInsetsControllerCompat(window, rootView).hide(WindowInsetsCompat.Type.ime())
                    return
                }
                requestLayerBack()
            }
        }.also { onBackPressedDispatcher.addCallback(this, it) }

        // Edge-to-edge 安全区处理。
        //
        // 这里必须把 inset 主动推给 WebView：Android WebView 的 env(safe-area-inset-*)
        // 只反映 display cutout（刘海/挖孔），从不包含状态栏与底部手势条。所以在
        // enableEdgeToEdge() 之下，底部手势条实际占着位置，而 CSS 侧
        // env(safe-area-inset-bottom) 仍然是 0 —— 这就是移动端底栏偏移量的来源。
        // 用 systemBars + displayCutout 的并集覆盖 --app-safe-area-*，让 CSS 拿到真值。
        ViewCompat.setOnApplyWindowInsetsListener(rootView) { v, insets ->
            publishSafeAreaInsets(insets)
            ViewCompat.onApplyWindowInsets(v, insets)
        }

        checkAndRequestPermissions()
    }

    override fun onWebViewCreate(webView: WebView) {
        this.webView = webView
        backRequestPending = false
        backPreviewing = false
        // The dispatcher runs only the newest enabled callback, and Tauri's AppPlugin registers
        // one after onCreate (Rust setup, posted back to this thread) that answers back with
        // webView.goBack(): history pops the layer *under* a GlassSheet, which has no entry.
        // The WebView is created after plugin setup, so re-adding here puts ours on top.
        layerBackCallback?.let {
            it.remove()
            onBackPressedDispatcher.addCallback(this, it)
        }
        webView.setBackgroundColor(shellColor())
        webView.addJavascriptInterface(ThemeBridge(), "AndroidTheme")
        webView.addJavascriptInterface(FullscreenBridge(), "AndroidFullscreen")
        // 拉取通道。推送依赖 document 已经存在，而首次 inset 回调可能早于文档解析完成，
        // 那一次推送会静默丢失。暴露一个同步 getter，让前端启动时能主动兜底读一次。
        webView.addJavascriptInterface(SafeAreaBridge(), "AndroidSafeArea")
        lastInsetsCss?.let { pushSafeAreaCss(it) }
    }

    override fun setContentView(view: View?) {
        super.setContentView(view)
        // wry (0.57.2 main_pipe.rs) invokes setWebView() -> onWebViewCreate() *before* calling
        // setWebViewClient(RustWebViewClient) and setWebChromeClient(RustWebChromeClient), then
        // calls setContentView(webview) right afterward. Installing the wrappers here ensures we
        // wrap wry's clients instead of seeing a null WebChromeClient or being overwritten.
        webView?.let {
            installRenderProcessGuard(it)
            installFullscreenChromeClient(it)
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && isFullscreenActive) {
            applyFullscreenSystemBars()
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (isFullscreenActive) {
            applyFullscreenSystemBars()
            window.decorView.post {
                if (isFullscreenActive) applyFullscreenSystemBars()
            }
        }
    }

    private fun isImeVisible(view: View): Boolean =
        ViewCompat.getRootWindowInsets(view)?.isVisible(WindowInsetsCompat.Type.ime()) == true

    private fun requestLayerBack() {
        if (backRequestPending) return
        val view = webView
        if (view == null) {
            moveTaskToBack(true)
            return
        }
        backRequestPending = true
        view.evaluateJavascript(
            "typeof window.__gmplayerBack === 'function' ? window.__gmplayerBack() : false"
        ) { consumed ->
            backRequestPending = false
            if (consumed == "false") moveTaskToBack(true)
        }
    }

    /**
     * 把 WebView 渲染进程崩溃从「杀掉整个进程」降级为「重建 Activity」。
     *
     * wry 没有覆盖 onRenderProcessGone，而 Android 对 targetSdk >= N 的默认行为是
     * 终止整个应用进程 —— 那会把 Rust 音频线程和前台服务一起带走，正在放的歌直接断。
     * 返回 true 表示我们自己处理，进程得以存活；随后 recreate() 沿 Tauri 正常的
     * Activity 路径重建 WebView，前端把它当作一次普通重载，会通过
     * audio_get_session 接管仍在播放的会话（见 NativeSessionAdopt.ts）。
     *
     * 【维护约定】RustWebViewClient 是 final 类，且位于被 gitignore 的 generated/
     * 目录（由 tauri 重新生成），所以包一层是唯一可用的挂载点。下面转发的是 wry
     * 当前覆盖的全部五个方法。**升级 tauri/wry 时必须核对这个列表**：若上游新增了
     * 覆盖而这里没跟上，该方法会静默退回 WebViewClient 的默认实现 —— 其中
     * shouldInterceptRequest 一旦丢失，资源加载会整个失效。
     */
    private fun installRenderProcessGuard(webView: WebView) {
        // getWebViewClient() 与 onRenderProcessGone 均为 API 26+；低版本无从挂载，
        // 但那里也不存在这个回调，行为与改动前一致。
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val delegate = try {
            webView.webViewClient
        } catch (e: Exception) {
            Log.w("MainActivity", "Cannot read WebViewClient, render guard not installed: ${e.message}")
            return
        }
        if (delegate is RenderProcessGuardClient) return
        webView.webViewClient = RenderProcessGuardClient(delegate) { detail ->
            if (!shouldRecoverFromRenderCrash()) {
                // 连续崩溃：如果渲染进程每次起来都立刻死（WebView 数据损坏之类），
                // 无限 recreate() 会变成一个既不出界面又耗电的死循环，比原先「崩一次」
                // 更糟。超过配额就交回系统 —— 即改动前的行为。
                Log.e("MainActivity", "Render process crash loop detected — giving up recovery")
                return@RenderProcessGuardClient false
            }
            Log.e(
                "MainActivity",
                "WebView render process gone (didCrash=${detail.didCrash()}) — recreating activity",
            )
            // post 到主循环：回调返回前不能碰这个已死的 WebView。
            window.decorView.post { recreate() }
            true
        }
    }

    /**
     * 崩溃恢复配额。Activity 会被 recreate()，实例字段随之重置，所以计数必须放在
     * companion object 里（进程级）。
     */
    private fun shouldRecoverFromRenderCrash(): Boolean {
        val now = SystemClock.elapsedRealtime()
        if (now - renderRecoveryWindowStart > RENDER_GUARD_WINDOW_MS) {
            renderRecoveryWindowStart = now
            renderRecoveryCount = 0
        }
        renderRecoveryCount++
        return renderRecoveryCount <= RENDER_GUARD_MAX_RECOVERIES
    }

    private class RenderProcessGuardClient(
        private val delegate: WebViewClient,
        /** 返回 true 表示已接管（进程存活）；false 表示放弃，交回系统默认行为。 */
        private val onGone: (RenderProcessGoneDetail) -> Boolean,
    ) : WebViewClient() {
        override fun shouldInterceptRequest(
            view: WebView,
            request: WebResourceRequest,
        ): WebResourceResponse? = delegate.shouldInterceptRequest(view, request)

        override fun shouldOverrideUrlLoading(
            view: WebView,
            request: WebResourceRequest,
        ): Boolean = delegate.shouldOverrideUrlLoading(view, request)

        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) =
            delegate.onPageStarted(view, url, favicon)

        override fun onPageFinished(view: WebView, url: String) =
            delegate.onPageFinished(view, url)

        override fun onReceivedError(
            view: WebView,
            request: WebResourceRequest,
            error: WebResourceError,
        ) = delegate.onReceivedError(view, request, error)

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            // true = 已处理，别杀进程；false = 退回系统默认（终止进程）。
            return onGone(detail)
        }
    }

    private fun installFullscreenChromeClient(webView: WebView) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val delegate = try {
            webView.webChromeClient
        } catch (e: Exception) {
            Log.w("MainActivity", "Cannot read WebChromeClient, fullscreen handler not installed: ${e.message}")
            return
        } ?: return
        if (delegate is FullscreenWebChromeClient) return
        webView.webChromeClient = FullscreenWebChromeClient(
            delegate = delegate,
            onShow = ::showFullscreenCustomView,
            onHide = ::hideFullscreenCustomView,
        )
    }

    private fun showFullscreenCustomView(view: View?, callback: WebChromeClient.CustomViewCallback?) {
        if (view == null) {
            callback?.onCustomViewHidden()
            return
        }
        if (fullscreenContainer != null) {
            detachFullscreenCustomView()
        }
        val decor = window.decorView as? ViewGroup
        if (decor == null) {
            callback?.onCustomViewHidden()
            return
        }
        (view.parent as? ViewGroup)?.removeView(view)
        val container = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            isClickable = true
            isFocusable = true
            addView(
                view,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                ),
            )
        }
        decor.addView(
            container,
            ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            ),
        )
        fullscreenContainer = container
        fullscreenCallback = callback
        applyFullscreenSystemBars()
        decor.post {
            if (isFullscreenActive) applyFullscreenSystemBars()
        }
    }

    private fun detachFullscreenCustomView() {
        val container = fullscreenContainer
        val callback = fullscreenCallback
        fullscreenContainer = null
        fullscreenCallback = null
        if (container != null) {
            (container.parent as? ViewGroup)?.removeView(container)
            container.removeAllViews()
        }
        callback?.onCustomViewHidden()
    }

    private fun hideFullscreenCustomView() {
        detachFullscreenCustomView()
        immersiveFullscreen = false
        applyFullscreenSystemBars()
    }

    private fun applyFullscreenSystemBars() {
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        if (isFullscreenActive) {
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
            applySystemBarAppearance(isAppDarkTheme())
        }
    }

    override fun onDestroy() {
        val wasFullscreen = isFullscreenActive
        immersiveFullscreen = false
        if (wasFullscreen) {
            hideFullscreenCustomView()
        }
        super.onDestroy()
    }

    /**
     * Wraps wry's RustWebChromeClient so HTML5 Fullscreen API (used by VideoView / Plyr) actually
     * attaches the fullscreen view instead of calling `callback.onCustomViewHidden()` immediately.
     * Forwards all other methods overridden by wry 0.57.2's RustWebChromeClient; re-check on wry
     * upgrades alongside RenderProcessGuardClient above.
     */
    private class FullscreenWebChromeClient(
        private val delegate: WebChromeClient,
        private val onShow: (View?, WebChromeClient.CustomViewCallback?) -> Unit,
        private val onHide: () -> Unit,
    ) : WebChromeClient() {
        override fun onShowCustomView(view: View?, callback: CustomViewCallback?) =
            onShow(view, callback)

        override fun onHideCustomView() = onHide()

        override fun onPermissionRequest(request: PermissionRequest?) {
            if (request != null) delegate.onPermissionRequest(request)
        }

        override fun getDefaultVideoPoster(): Bitmap? = delegate.defaultVideoPoster

        override fun onJsAlert(
            view: WebView?,
            url: String?,
            message: String?,
            result: JsResult?,
        ): Boolean = delegate.onJsAlert(view, url, message, result)

        override fun onJsConfirm(
            view: WebView?,
            url: String?,
            message: String?,
            result: JsResult?,
        ): Boolean = delegate.onJsConfirm(view, url, message, result)

        override fun onJsPrompt(
            view: WebView?,
            url: String?,
            message: String?,
            defaultValue: String?,
            result: JsPromptResult?,
        ): Boolean = delegate.onJsPrompt(view, url, message, defaultValue, result)

        override fun onGeolocationPermissionsShowPrompt(
            origin: String?,
            callback: GeolocationPermissions.Callback?,
        ) = delegate.onGeolocationPermissionsShowPrompt(origin, callback)

        override fun onShowFileChooser(
            webView: WebView?,
            filePathCallback: ValueCallback<Array<Uri>>?,
            fileChooserParams: FileChooserParams?,
        ): Boolean = delegate.onShowFileChooser(webView, filePathCallback, fileChooserParams)

        override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean =
            delegate.onConsoleMessage(consoleMessage)

        override fun onReceivedTitle(view: WebView?, title: String?) =
            delegate.onReceivedTitle(view, title)
    }

    private fun isAppDarkTheme(): Boolean {
        val systemDark = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK ==
            Configuration.UI_MODE_NIGHT_YES
        return getSharedPreferences(UI_PREFS, MODE_PRIVATE).getBoolean(PREF_DARK, systemDark)
    }

    /** The page's last theme, or the system's before the page has ever reported one. */
    private fun shellColor(): Int = if (isAppDarkTheme()) SHELL_DARK else SHELL_LIGHT

    private fun applySystemBarAppearance(dark: Boolean) {
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    private inner class ThemeBridge {
        /** Called by the page whenever its resolved theme changes; read at the next launch. */
        @JavascriptInterface
        fun set(dark: Boolean) {
            getSharedPreferences(UI_PREFS, MODE_PRIVATE).edit().putBoolean(PREF_DARK, dark).apply()
            val color = if (dark) SHELL_DARK else SHELL_LIGHT
            runOnUiThread {
                window.setBackgroundDrawable(ColorDrawable(color))
                webView?.setBackgroundColor(color)
                applySystemBarAppearance(dark)
            }
        }
    }

    private inner class FullscreenBridge {
        /**
         * Called by VideoView when entering/exiting fullscreen so system bars hide reliably across
         * orientation switches and CSS fallback fullscreen (where onShowCustomView does not run).
         */
        @JavascriptInterface
        fun set(active: Boolean) {
            runOnUiThread {
                immersiveFullscreen = active
                applyFullscreenSystemBars()
                if (active) {
                    window.decorView.post {
                        if (isFullscreenActive) applyFullscreenSystemBars()
                    }
                }
            }
        }
    }

    private inner class SafeAreaBridge {
        /** 顺序同 SAFE_AREA_VARS，单位 CSS px；尚无数据时返回空串。 */
        @JavascriptInterface
        fun get(): String = lastInsetsCss ?: ""
    }

    private fun publishSafeAreaInsets(insets: WindowInsetsCompat) {
        val bars = insets.getInsets(
            WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
        )
        val density = resources.displayMetrics.density.takeIf { it > 0f } ?: 1f
        // px -> CSS px。WebView 的 CSS 像素跟 density 挂钩，直接用原始 px 会在
        // 高 DPI 设备上放大好几倍。
        val values = floatArrayOf(
            bars.top.toFloat(),
            bars.right.toFloat(),
            bars.bottom.toFloat(),
            bars.left.toFloat(),
        ) + roundedCornerInsets(insets)
        val css = values.joinToString(",") { String.format(Locale.US, "%.2f", it / density) }
        if (css == lastInsetsCss) return
        lastInsetsCss = css
        pushSafeAreaCss(css)
    }

    /**
     * 每个屏幕圆角（左上、右上、右下、左下）要求控件离两条边各让出的距离，单位 px：
     * 圆角 45° 处的点，即官方指南
     * https://developer.android.com/develop/ui/views/layout/insets/rounded-corners 的做法。
     * 系统栏不覆盖圆角，隐藏时（视频全屏）更是什么也不挡。窗口没碰到的圆角为 null，记 0。
     */
    private fun roundedCornerInsets(insets: WindowInsetsCompat): FloatArray {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return FloatArray(4)
        val platform = insets.toWindowInsets() ?: return FloatArray(4)
        return intArrayOf(
            RoundedCorner.POSITION_TOP_LEFT,
            RoundedCorner.POSITION_TOP_RIGHT,
            RoundedCorner.POSITION_BOTTOM_RIGHT,
            RoundedCorner.POSITION_BOTTOM_LEFT,
        ).map { position ->
            (platform.getRoundedCorner(position)?.radius ?: 0) * (1f - sqrt(0.5f))
        }.toFloatArray()
    }

    private fun pushSafeAreaCss(css: String) {
        val view = webView ?: return
        val parts = css.split(",")
        if (parts.size != SAFE_AREA_VARS.size) return
        val script = SAFE_AREA_VARS.zip(parts).joinToString(
            separator = "",
            prefix = "(function(){var r=document.documentElement;if(!r)return;",
            postfix = "})();",
        ) { (name, value) -> "r.style.setProperty('$name','${value}px');" }
        view.post { view.evaluateJavascript(script, null) }
    }

    private fun checkAndRequestPermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.POST_NOTIFICATIONS
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                requestPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }
}
