package local.voxfix.debug

import android.content.Context
import android.os.VibrationEffect
import android.os.Vibrator

/**
 * 按键触感配置与马达驱动。
 *
 * 2026-12-05：键盘设置和外壳「设置」页都要能改震动开关与强度，而键盘前端的数据在
 * WebView localStorage 里、外壳读不到。所以把这份配置放到原生 SharedPreferences，
 * 两侧改的是同一处；键盘每次按键都读这里，外壳改完立刻生效，不需要重载键盘。
 */
object HapticPrefs {
    private const val FILE = "voxfix-haptic"
    private const val ENABLED = "enabled"
    private const val STRENGTH = "strength"

    fun enabled(context: Context): Boolean = prefs(context).getBoolean(ENABLED, true)

    fun strength(context: Context): Int = prefs(context).getInt(STRENGTH, 55).coerceIn(0, 100)

    fun save(context: Context, enabled: Boolean, strength: Int) {
        prefs(context).edit()
            .putBoolean(ENABLED, enabled)
            .putInt(STRENGTH, strength.coerceIn(0, 100))
            .apply()
    }

    /**
     * 强度 0-100 → amplitude 20-255、时长 6-18ms。
     * 无幅值控制的机器退回固定幅值，只保留时长差异；两种都不会「完全没感觉」。
     */
    fun play(context: Context, strength: Int) {
        val level = strength.coerceIn(0, 100)
        if (level <= 0) return
        val vibrator = context.getSystemService(Vibrator::class.java) ?: return
        if (!vibrator.hasVibrator()) return
        val duration = (6L + level / 8L).coerceAtMost(20L)
        val amplitude = (20 + level * 2.35f).toInt().coerceIn(1, 255)
        runCatching {
            vibrator.vibrate(
                if (vibrator.hasAmplitudeControl())
                    VibrationEffect.createOneShot(duration, amplitude)
                else VibrationEffect.createOneShot(duration, VibrationEffect.DEFAULT_AMPLITUDE)
            )
        }
    }

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)
}
