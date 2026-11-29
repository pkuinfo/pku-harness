package org.pkuinfo.harness.phone.platform.accessibility

import android.view.accessibility.AccessibilityEvent
import org.pkuinfo.harness.phone.policy.IrreversibleDetector
import org.pkuinfo.harness.phone.policy.types.IrrevAction

/**
 * What the user taps while a Copilot task is handed over to them (another size, another shop),
 * so the task's playbook learns their own choices (docs/SELF-EVOLVING.md §4.1.6). Only clicks in
 * the task's apps reach it (ScreenAccessibility drops other packages first); only the button's
 * label is kept, never typed text, never a password field; it stops at the first button that pays
 * or places an order, so nothing about paying is ever recorded.
 */
object HandoffTrace {
    private const val MAX = 30
    private const val MAX_LABEL = 40
    private val labels = mutableListOf<String>()
    @Volatile private var recording = false

    @Synchronized fun start() { labels.clear(); recording = true }

    /** The labels tapped since [start], in order; stops recording. */
    @Synchronized fun take(): List<String> { recording = false; return labels.toList().also { labels.clear() } }

    fun onEvent(event: AccessibilityEvent) {
        if (!recording || event.eventType != AccessibilityEvent.TYPE_VIEW_CLICKED || event.isPassword) return
        val label = (event.text.joinToString(" ").ifBlank { event.contentDescription?.toString().orEmpty() })
            .replace(Regex("\\s+"), " ").trim()
        if (label.isEmpty() || label.length > MAX_LABEL) return
        add(label)
    }

    @Synchronized internal fun add(label: String) {
        if (!recording) return
        val action = IrreversibleDetector.matchName(label)
        if (action == IrrevAction.pay || action == IrrevAction.order) { recording = false; return }
        if (labels.size < MAX) labels += label
    }
}
