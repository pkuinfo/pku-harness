package org.pkuinfo.harness.phone.platform.accessibility

import android.accessibilityservice.AccessibilityService
import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo
import org.pkuinfo.harness.phone.policy.IrreversibleDetector
import org.pkuinfo.harness.phone.policy.types.IrrevAction

/**
 * What the user taps while a Copilot task is handed over to them (another size, another shop),
 * so the task's playbook learns their own choices (docs/SELF-EVOLVING.md §4.1.6). The live view
 * of Copilot's display (DisplayMirror) reports each tap; the label is the button under the finger
 * on that display, read just before the tap lands. Only the label is kept, never typed text or a
 * password field, and it stops at the first button that pays or places an order, so nothing about
 * paying is ever recorded.
 */
object HandoffTrace {
    private const val MAX = 30
    private const val MAX_LABEL = 40
    private val labels = mutableListOf<String>()
    @Volatile private var recording = false

    @Synchronized fun start() { labels.clear(); recording = true }

    /** The labels tapped since [start], in order; stops recording. */
    @Synchronized fun take(): List<String> { recording = false; return labels.toList().also { labels.clear() } }

    val active: Boolean get() = recording

    @Synchronized internal fun add(label: String) {
        if (!recording) return
        val clean = label.replace(Regex("\\s+"), " ").trim()
        if (clean.isEmpty() || clean.length > MAX_LABEL) return
        val action = IrreversibleDetector.matchName(clean)
        if (action == IrrevAction.pay || action == IrrevAction.order) { recording = false; return }
        if (labels.size < MAX) labels += clean
    }

    /** The label of the button at ([x], [y]) on [displayId], or null (nothing there, a password field). */
    fun labelAt(service: AccessibilityService, displayId: Int, x: Int, y: Int): String? {
        val windows = service.windowsOnAllDisplays[displayId].orEmpty()
        val bounds = Rect()
        for (window in windows) {
            val root = window.root ?: continue
            var hit: AccessibilityNodeInfo? = null
            fun visit(node: AccessibilityNodeInfo) {
                node.getBoundsInScreen(bounds)
                if (!bounds.contains(x, y) || !node.isVisibleToUser) return
                hit = node
                for (i in 0 until node.childCount) node.getChild(i)?.let(::visit)
            }
            visit(root)
            var node = hit ?: continue
            if (node.isPassword || node.isEditable) return null
            // The deepest node may be an icon inside the button: its text, else the clickable ancestor's.
            while (true) {
                val text = (node.text ?: node.contentDescription)?.toString()?.trim()
                if (!text.isNullOrEmpty()) return text
                node = node.parent ?: return null
            }
        }
        return null
    }

    /** A tap in the live view at ([x], [y]) on [displayId] (display pixels), read before it lands. */
    fun onTap(service: AccessibilityService, displayId: Int, x: Int, y: Int) {
        if (!recording) return
        runCatching { labelAt(service, displayId, x, y) }.getOrNull()?.let(::add)
    }
}
