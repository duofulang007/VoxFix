package local.voxfix.debug

import android.content.ClipboardManager
import android.content.Context
import android.util.Log
import android.view.KeyEvent
import android.webkit.WebView
import org.json.JSONObject

/**
 * 实体键盘（含电脑投屏 / 多屏协同注入的按键）通道：输入法窗口虽然没有焦点，硬件按键仍会先送到
 * 输入法（Android 官方文档 Creating an Input Method 的 "Intercepting hardware key events"）。
 * 返回 true 就把这个键吞掉，不再落到宿主变成裸字母；字符类按键全部转给键盘前端，拼音、
 * 英文补全、标点、候选、学习都复用软键盘那一套。方向键、功能键、Ctrl/Alt 组合一律放行——
 * 宿主和系统比键盘更需要它们。
 */
internal class HardwareKeyRouter(
    private val context: Context,
    private val web: () -> WebView?,
    private val canAccept: () -> Boolean,
    private val status: () -> String,
) {
    /** 已被键盘接管、等待抬起时一并吞掉的键码。只在主线程读写。 */
    private val downKeys = mutableSetOf<Int>()

    /**
     * 实体键诊断：每轮输入只记前 [TRACE_LIMIT] 枚，只打键码/长度不打正文。
     * 投屏打不出中文时，先看这里有没有收到键、收到的是 keyCode 还是 characters。
     */
    private var trace = TRACE_LIMIT
    private var logged = false

    /** 每次开始输入重置诊断计数。 */
    fun resetTrace() { trace = TRACE_LIMIT }

    fun onKeyDown(event: KeyEvent): Boolean {
        traceKey(event)
        return keyDown(event)
    }

    /** 投屏通道把整段文字当「按键」送进来的老写法（`ACTION_MULTIPLE` + characters）。 */
    fun onKeyMultiple(event: KeyEvent): Boolean {
        traceKey(event)
        val text = event.characters
        return !text.isNullOrEmpty() && send("text", text)
    }

    fun onKeyUp(keyCode: Int): Boolean = downKeys.remove(keyCode)

    /** 电脑输入法组好的整段文字（投屏服务端用广播直推）。 */
    fun sendText(text: String): Boolean = send("text", text)

    private fun traceKey(event: KeyEvent) {
        if (trace <= 0) return
        trace--
        Log.d("VoxFix", "IME_HW_KEY act=${event.action} code=${event.keyCode} uni=${event.unicodeChar} " +
            "chars=${event.characters?.length ?: 0} meta=${event.metaState} ${status()}")
    }

    private fun keyDown(event: KeyEvent): Boolean {
        if (event.action != KeyEvent.ACTION_DOWN) return false
        if (!canAccept()) return false
        val code = event.keyCode
        // 电脑输入法的老习惯：Ctrl+空格 / Shift+空格 切中英。必须排在组合键放行之前。
        if (code == KeyEvent.KEYCODE_SPACE && (event.isCtrlPressed || event.isShiftPressed)) return send("language")
        // scrcpy / 多屏协同的「同步剪贴板并粘贴」：它们只把文字写进手机剪贴板，再发一个 PASTE 键。
        // Flutter 之类宿主不一定处理 PASTE，这里自己贴：有文字就整段上屏，没文字再放行给宿主。
        if (code == KeyEvent.KEYCODE_PASTE) {
            val text = context.getSystemService(ClipboardManager::class.java)?.primaryClip
                ?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString().orEmpty()
            if (text.isEmpty() || text.length > 10000) return false
            downKeys.add(code)
            Log.i("VoxFix", "IME_HARDWARE_PASTE chars=${text.length}")
            return send("text", text)
        }
        if (event.isCtrlPressed || event.isAltPressed || event.isMetaPressed) return false
        val kind = when (code) {
            KeyEvent.KEYCODE_DEL, KeyEvent.KEYCODE_FORWARD_DEL -> "delete"
            KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> "enter"
            KeyEvent.KEYCODE_SPACE -> "space"
            KeyEvent.KEYCODE_ESCAPE -> "escape"
            KeyEvent.KEYCODE_LANGUAGE_SWITCH -> "language"
            else -> null
        }
        if (kind != null) { downKeys.add(code); return send(kind) }
        // 有的投屏通道把文字塞进 characters（电脑输入法组好的中文只能这么送）：
        // 单字符 ASCII 仍按普通键走（字母还能拼拼音），成段或非 ASCII 直接上屏。
        val characters = event.characters
        if (!characters.isNullOrEmpty()) {
            val single = characters.length == 1 && characters[0].code in 32..126
            val sent = if (single) {
                val ch = characters[0]
                when {
                    ch in 'a'..'z' || ch in 'A'..'Z' -> send("letter", ch.toString())
                    ch in '0'..'9' -> send("digit", ch.toString())
                    else -> send("char", ch.toString())
                }
            } else send("text", characters)
            if (sent) downKeys.add(code)
            return sent
        }
        // 用 unicodeChar 而不是 keyCode 映射：外接键盘的布局（含 Shift 出来的符号）由系统算好再给我们。
        val char = event.unicodeChar.takeIf { it != 0 }?.toChar() ?: return false
        val sent = when {
            char in 'a'..'z' || char in 'A'..'Z' -> send("letter", char.toString())
            char in '0'..'9' -> send("digit", char.toString())
            !char.isWhitespace() && !char.isISOControl() -> send("char", char.toString())
            else -> false
        }
        if (sent) downKeys.add(code)
        return sent
    }

    /**
     * 把按键交给键盘前端：组合串、候选、语言状态都在前端，原生只当通道。这样电脑键盘和软键盘
     * 走的是同一套拼音/英文/标点逻辑，键盘上看到什么、电脑键盘打出来就是什么。
     */
    private fun send(kind: String, value: String = ""): Boolean {
        val view = web() ?: return false
        // 只记第一枚：装机后 `adb shell input keyevent KEYCODE_N` 能一眼看出硬件键有没有进到键盘。
        if (!logged) { logged = true; Log.i("VoxFix", "IME_HARDWARE_KEY kind=$kind") }
        view.evaluateJavascript("globalThis.voxfixHardwareKey?.(${JSONObject.quote(kind)},${JSONObject.quote(value)})", null)
        return true
    }

    companion object {
        /** 实体键诊断日志的每轮上限：只打键码/chars 长度，不打正文。 */
        private const val TRACE_LIMIT = 40
    }
}
