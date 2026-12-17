package local.voxfix.debug

/**
 * 电脑端心跳的判定结果（纯数据，JVM 单测可直接覆盖）。
 *
 * 电脑端伴生工具每 5 秒发一次 `PC_STATE`；15 秒没心跳就当断开——拔线、换网、电脑休眠都会让
 * 心跳自己停，不需要手机去猜。这里只做「时间戳 → 可显示状态」的换算，不碰 Android API。
 */
data class PcSyncStatus(
    val connected: Boolean,
    val transport: String,
    val clipboardReady: Boolean,
    val addresses: String,
    /** 距最近一次心跳的毫秒数；从未收到心跳时为 -1。 */
    val ageMs: Long
) {
    val transportLabel: String
        get() = when (transport) {
            "usb" -> "USB"
            "wired" -> "有线网络"
            "wifi" -> "Wi-Fi"
            else -> "—"
        }

    /** 「3 秒前 / 42 秒前 / 从未连接」——状态页直接用。 */
    val ageLabel: String
        get() = when {
            ageMs < 0 -> "从未连接"
            ageMs < 1_000 -> "刚刚"
            ageMs < 60_000 -> "${ageMs / 1_000} 秒前"
            else -> "${ageMs / 60_000} 分钟前"
        }

    /** 传输方式后缀；未知时省略，避免把空值显示成「Wi-Fi」。 */
    private val transportSuffix: String
        get() = if (transportLabel == "—") "" else " · $transportLabel"

    /**
     * 设置页胶囊与电脑同步页状态胶囊共用的一句状态：接收关闭优先于连接状态，
     * 连接时把传输方式并进来，页面里不再单独重复一行「连接方式」。
     */
    fun summaryLabel(receiving: Boolean): String = when {
        !receiving -> "已关闭接收"
        connected -> "已连接$transportSuffix"
        else -> "未连接"
    }

    /** 弧柄展开面板底部的一行状态；开关关闭时明确说「已关闭接收」，不让人误以为同步还在收。 */
    fun companionLabel(receiving: Boolean): String = when {
        !connected -> "电脑未连"
        !receiving -> "电脑已连 · 已关闭接收"
        clipboardReady -> "电脑已连$transportSuffix"
        else -> "电脑已连$transportSuffix · 剪贴板未启"
    }

    companion object {
        const val TIMEOUT_MS = 15_000L
        /** 同一条「电脑同步已连接」提示的最短间隔：无线 adb 抖动重连不反复弹。 */
        const val NOTICE_COOLDOWN_MS = 120_000L

        fun of(now: Long, beat: Long, transport: String, clip: String, addresses: String): PcSyncStatus {
            // 重启后 elapsedRealtime 归零，持久化的旧心跳会大于当前 now：不能当成「刚刚」，
            // 否则页面会一直显示已连接，首次心跳也弹不出连接提示。
            val age = if (beat <= 0L || now < beat) -1L else now - beat
            return PcSyncStatus(
                connected = age in 0L..TIMEOUT_MS,
                transport = transport.trim().lowercase(),
                clipboardReady = clip.trim() == "1",
                addresses = addresses.trim(),
                ageMs = age
            )
        }

        /**
         * 是否弹「电脑同步已连接」提示：只在从断开变为已连接时弹一次；
         * 开关关闭不弹；冷却时间内（[NOTICE_COOLDOWN_MS]，按墙上时钟，跨重启可用）不重复弹。
         * 已连接状态下的 USB ↔ Wi-Fi 切换不再重复弹提示，连接方式以状态页/弧柄为准。
         */
        fun shouldAnnounce(
            now: Long,
            previousBeat: Long,
            enabled: Boolean,
            lastNoticeWall: Long,
            nowWall: Long
        ): Boolean {
            if (!enabled) return false
            if (of(now, previousBeat, "", "", "").connected) return false
            if (lastNoticeWall <= 0L || nowWall < lastNoticeWall) return true
            return nowWall - lastNoticeWall >= NOTICE_COOLDOWN_MS
        }
    }
}
