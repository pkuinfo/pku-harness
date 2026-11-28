package org.pkuinfo.harness.phone.core

enum class PhoneEffect { WRITE, PUBLIC, MONEY }
enum class PhoneFailure { ENDED, BUSY, APP_SCOPE, LOCKED, STALE, INVALID, HANDOFF, ACCESSIBILITY_OFF }

class PhoneException(val code: PhoneFailure, message: String) : IllegalStateException(message)

data class PhoneTarget(val ref: String, val element: DeviceElement)
data class PhoneObservation(
    val sessionId: String,
    val snapshotId: String,
    val packageName: String?,
    val width: Int,
    val height: Int,
    val protected: Boolean,
    val unstable: Boolean,
    val targets: List<PhoneTarget>,
    val needsUser: Boolean = false,
)

/** A concrete observed target for the host's approval sheet, never a model-supplied summary. */
data class PhoneAssessment(
    val effect: PhoneEffect,
    val label: String,
    val packageName: String?,
    val snapshotId: String,
    val ref: String,
    val submit: Boolean = false,
)

data class PhoneExecution(val outcome: DeviceOutcome, val observation: PhoneObservation)
/** A screenshot for the model (opt-in vision fallback) and the observation it belongs to. */
data class PhoneLook(val observation: PhoneObservation, val image: DevicePreview)
/** [handedOver]: the user has control. [onUser]: the app is on the user's screen and Copilot acts on it there. */
data class PhoneSessionState(val id: String, val packages: Set<String>, val handedOver: Boolean, val paused: Boolean = false, val onUser: Boolean = false)

fun interface ActionPolicy {
    fun assess(frame: DeviceFrame, target: DeviceElement): PhoneEffect
    fun submit(frame: DeviceFrame, target: DeviceElement): PhoneEffect =
        if (assess(frame, target) == PhoneEffect.MONEY) PhoneEffect.MONEY else PhoneEffect.PUBLIC
    /**
     * A point picked from a screenshot ([x]/[y] in display pixels). There is no observed element
     * to judge, so it is at least WRITE; an element the tree does show under the point is judged
     * like a tap on it.
     */
    fun assessPoint(frame: DeviceFrame, x: Int, y: Int): PhoneEffect =
        elementAt(frame, x, y)?.let { assess(frame, it) } ?: PhoneEffect.WRITE
}

/** A clickable element larger than this (0–999 × 0–999, a tenth of the screen) is a container, not a button. */
const val CONTAINER_AREA = 100_000L

/**
 * The observed element (bounds normalized to 0–999) a tap at a display-pixel point lands on: the
 * smallest clickable one containing it, unless that one is a container (a web page or mini program
 * reports one clickable list around a whole menu of texts that aren't clickable); then the smallest
 * element under the point, so the tap is judged by what is at the point and not by everything in
 * the list.
 */
fun elementAt(frame: DeviceFrame, x: Int, y: Int): DeviceElement? {
    fun norm(p: Int, size: Int) = if (size <= 1) 0 else (p * 999.0 / (size - 1)).toInt().coerceIn(0, 999)
    val nx = norm(x, frame.width)
    val ny = norm(y, frame.height)
    val under = frame.elements.filter { it.bounds.size == 4 && nx in it.bounds[0]..it.bounds[2] && ny in it.bounds[1]..it.bounds[3] }
    fun area(e: DeviceElement) = (e.bounds[2] - e.bounds[0]).toLong() * (e.bounds[3] - e.bounds[1])
    return under.filter { it.clickable }.minByOrNull(::area)?.takeIf { area(it) <= CONTAINER_AREA } ?: under.minByOrNull(::area)
}
