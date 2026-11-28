package org.pkuinfo.harness.phone.platform.display

import android.accessibilityservice.AccessibilityService
import android.annotation.SuppressLint
import android.graphics.PixelFormat
import android.view.Gravity
import android.view.MotionEvent
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.WindowManager
import org.pkuinfo.harness.phone.ipc.IPhoneController
import java.util.concurrent.Executors

/**
 * Copilot's display shown full screen on the user's, live, with the user's touches sent to it:
 * how a page that starts over when moved (a WeChat mini program, see StartsOver) is handed over.
 * Moving it to the user's screen recreates it (Copilot's display has no HDR or wide colour and no
 * touchscreen, and the mini program handles neither change) and it comes back on its first page;
 * shown in place, the user gets the exact page Copilot left.
 *
 * The display's output is switched from Copilot's ImageReader to this window's surface and back,
 * at the same size, so the display's configuration never changes. Main thread only.
 */
class DisplayMirror(
    private val service: AccessibilityService,
    private val shell: IPhoneController,
    private val agent: AgentDisplay,
) {
    private val manager = service.getSystemService(WindowManager::class.java)
    /** Touches go to the helper in order, off the main thread. */
    private val touches = Executors.newSingleThreadExecutor { Thread(it, "copilot-mirror-touch").apply { isDaemon = true } }
    private var view: SurfaceView? = null

    val showing: Boolean get() = view != null

    @SuppressLint("ClickableViewAccessibility")
    fun show(): Boolean {
        if (view != null) return true
        val surfaceView = SurfaceView(service).apply {
            holder.setFixedSize(agent.pixelWidth, agent.pixelHeight)
            holder.addCallback(object : SurfaceHolder.Callback {
                override fun surfaceCreated(holder: SurfaceHolder) = Unit
                override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) { agent.showOn(holder.surface) }
                override fun surfaceDestroyed(holder: SurfaceHolder) { agent.showOn(null) }
            })
            setOnTouchListener { v, e -> forward(e, v.width, v.height); true }
        }
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.OPAQUE,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
            fitInsetsTypes = 0
            title = "Copilot handover"
        }
        if (runCatching { manager.addView(surfaceView, params) }.isFailure) return false
        view = surfaceView
        return true
    }

    /** Back to Copilot: the display draws into its own reader again. Safe to call when not showing. */
    fun hide() {
        val v = view ?: return
        view = null
        runCatching { manager.removeViewImmediate(v) }
        agent.showOn(null)
    }

    fun release() {
        hide()
        touches.shutdown()
    }

    private fun forward(e: MotionEvent, viewWidth: Int, viewHeight: Int) {
        val action = when (e.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE, MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> e.actionMasked
            else -> return // one finger: a second finger's events are dropped
        }
        if (viewWidth <= 0 || viewHeight <= 0) return
        val x = (e.x * agent.pixelWidth / viewWidth).toInt()
        val y = (e.y * agent.pixelHeight / viewHeight).toInt()
        val down = e.downTime
        val id = agent.displayId
        if (!touches.isShutdown) touches.execute { runCatching { shell.injectTouch(id, action, x, y, down) } }
    }
}
