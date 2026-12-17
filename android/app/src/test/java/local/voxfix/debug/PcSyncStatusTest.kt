package local.voxfix.debug

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 电脑同步状态换算：心跳时间戳 → 可显示状态。
 *
 * 电脑端每 5 秒广播一次 PC_STATE，手机侧 15 秒没收到就当断开。边界值（从未连接、整 15 秒、
 * 超过 15 秒）都要固定下来，状态页与设置页胶囊读的是同一份结果。
 */
class PcSyncStatusTest {

    @Test
    fun `never connected keeps age negative`() {
        val status = PcSyncStatus.of(now = 100_000L, beat = 0L, transport = "", clip = "", addresses = "")
        assertFalse(status.connected)
        assertEquals(-1L, status.ageMs)
        assertEquals("从未连接", status.ageLabel)
        assertEquals("—", status.transportLabel)
    }

    @Test
    fun `heartbeat within fifteen seconds counts as connected`() {
        val status = PcSyncStatus.of(
            now = 100_000L, beat = 85_000L, transport = "usb", clip = "1", addresses = "192.168.1.4"
        )
        assertTrue(status.connected)
        assertEquals(15_000L, status.ageMs)
        assertEquals("USB", status.transportLabel)
        assertTrue(status.clipboardReady)
        assertEquals("192.168.1.4", status.addresses)
    }

    @Test
    fun `one millisecond past the timeout is disconnected`() {
        val status = PcSyncStatus.of(
            now = 100_001L, beat = 85_000L, transport = "wifi", clip = "0", addresses = ""
        )
        assertFalse(status.connected)
        assertEquals("Wi-Fi", status.transportLabel)
        assertFalse(status.clipboardReady)
        assertEquals("15 秒前", status.ageLabel)
    }

    @Test
    fun `transport and clip are normalised before display`() {
        val status = PcSyncStatus.of(
            now = 10_000L, beat = 9_000L, transport = " WIFI ", clip = " 1 ", addresses = " 10.0.0.2 "
        )
        assertEquals("wifi", status.transport)
        assertEquals("Wi-Fi", status.transportLabel)
        assertTrue(status.clipboardReady)
        assertEquals("10.0.0.2", status.addresses)
    }

    @Test
    fun `heartbeat from an earlier boot is treated as never connected`() {
        val status = PcSyncStatus.of(
            now = 5_000L, beat = 9_000_000L, transport = "wifi", clip = "1", addresses = ""
        )
        assertFalse(status.connected)
        assertEquals(-1L, status.ageMs)
        assertEquals("从未连接", status.ageLabel)
    }

    @Test
    fun `age label switches to minutes after sixty seconds`() {
        val status = PcSyncStatus.of(
            now = 200_000L, beat = 20_000L, transport = "usb", clip = "1", addresses = ""
        )
        assertFalse(status.connected)
        assertEquals("3 分钟前", status.ageLabel)
    }

    @Test
    fun `summary label merges transport and lets switch state win`() {
        val usb = PcSyncStatus.of(now = 100_000L, beat = 98_000L, transport = "usb", clip = "1", addresses = "")
        assertEquals("已连接 · USB", usb.summaryLabel(true))
        assertEquals("已关闭接收", usb.summaryLabel(false))
        val wired = PcSyncStatus.of(now = 100_000L, beat = 98_000L, transport = "wired", clip = "1", addresses = "")
        assertEquals("有线网络", wired.transportLabel)
        assertEquals("已连接 · 有线网络", wired.summaryLabel(true))
        val wifi = PcSyncStatus.of(now = 100_000L, beat = 98_000L, transport = "wifi", clip = "1", addresses = "")
        assertEquals("已连接 · Wi-Fi", wifi.summaryLabel(true))
        val unknown = PcSyncStatus.of(now = 100_000L, beat = 98_000L, transport = "", clip = "1", addresses = "")
        assertEquals("已连接", unknown.summaryLabel(true))
        val off = PcSyncStatus.of(now = 200_000L, beat = 20_000L, transport = "usb", clip = "1", addresses = "")
        assertEquals("未连接", off.summaryLabel(true))
    }

    @Test
    fun `companion label reports switch off and missing clip watcher`() {
        val usb = PcSyncStatus.of(now = 100_000L, beat = 98_000L, transport = "usb", clip = "1", addresses = "")
        assertEquals("电脑已连 · USB", usb.companionLabel(true))
        assertEquals("电脑已连 · 已关闭接收", usb.companionLabel(false))
        val wired = PcSyncStatus.of(now = 100_000L, beat = 98_000L, transport = "wired", clip = "1", addresses = "")
        assertEquals("电脑已连 · 有线网络", wired.companionLabel(true))
        val noClip = PcSyncStatus.of(now = 100_000L, beat = 98_000L, transport = "wifi", clip = "0", addresses = "")
        assertEquals("电脑已连 · Wi-Fi · 剪贴板未启", noClip.companionLabel(true))
        val off = PcSyncStatus.of(now = 200_000L, beat = 20_000L, transport = "usb", clip = "1", addresses = "")
        assertEquals("电脑未连", off.companionLabel(true))
    }

    @Test
    fun `announce only on a fresh connection and respects cooldown and switch`() {
        // 首次连接：弹。
        assertTrue(PcSyncStatus.shouldAnnounce(100_000L, 0L, enabled = true, lastNoticeWall = 0L, nowWall = 1_000L))
        // 开关关闭：不弹。
        assertFalse(PcSyncStatus.shouldAnnounce(100_000L, 0L, enabled = false, lastNoticeWall = 0L, nowWall = 1_000L))
        // 上一拍还在 15 秒内：已连接，不重复弹（USB/Wi-Fi 切换也不弹）。
        assertFalse(PcSyncStatus.shouldAnnounce(100_000L, 90_000L, enabled = true, lastNoticeWall = 0L, nowWall = 1_000L))
        // 断开后重连，但离上次提示不足 2 分钟：不弹。
        assertFalse(PcSyncStatus.shouldAnnounce(100_000L, 50_000L, enabled = true, lastNoticeWall = 1_000L, nowWall = 61_000L))
        // 超过冷却时间：再次弹。
        assertTrue(PcSyncStatus.shouldAnnounce(100_000L, 50_000L, enabled = true, lastNoticeWall = 1_000L, nowWall = 121_000L))
        // 重启后旧心跳时间戳大于当前值：视为断开，可弹。
        assertTrue(PcSyncStatus.shouldAnnounce(5_000L, 9_000_000L, enabled = true, lastNoticeWall = 0L, nowWall = 1_000L))
    }
}
