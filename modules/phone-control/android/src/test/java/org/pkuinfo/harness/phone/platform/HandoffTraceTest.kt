package org.pkuinfo.harness.phone.platform

import org.junit.Assert.assertEquals
import org.junit.Test
import org.pkuinfo.harness.phone.platform.accessibility.HandoffTrace

class HandoffTraceTest {
    @Test fun keepsTheUsersTapsUntilThePayButton() {
        HandoffTrace.start()
        for (label in listOf("中杯", "去冰", "确认支付", "收银台")) HandoffTrace.add(label)
        assertEquals(listOf("中杯", "去冰"), HandoffTrace.take())
    }

    @Test fun recordsNothingOutsideAHandover() {
        HandoffTrace.take()
        HandoffTrace.add("大杯")
        assertEquals(emptyList<String>(), HandoffTrace.take())
    }

    @Test fun keepsAtMostThirty() {
        HandoffTrace.start()
        repeat(40) { HandoffTrace.add("选项$it") }
        assertEquals(30, HandoffTrace.take().size)
    }
}
