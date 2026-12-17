package local.voxfix.debug

import android.content.Context
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.drawable.Drawable
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.PopupWindow
import android.widget.TextView

/**
 * 「来自剪贴板」标签。官方小米版把它做成挂在 IME 窗口上的独立 popup 窗口，浮在键盘上沿之上：
 * K60 实测 window frame [0,1870][576,1971]、ty=APPLICATION_PANEL、fl=NOT_FOCUSABLE NOT_TOUCHABLE，
 * 可见标签 126.3×28.86 CSS、左贴屏幕边、底部贴着候选条上沿那条线。
 * 关键：它不占键盘高度。画在 WebView 里会把键盘撑高 29dp，宿主输入框随之被顶掉 29dp 空间。
 */
internal class ClipboardHintPopup(
    private val context: Context,
    private val anchor: () -> View?,
    private val keyboardHeightPx: () -> Int,
    private val canShow: () -> Boolean,
) {
    private var popup: PopupWindow? = null

    fun hide() {
        popup?.let { if (it.isShowing) it.dismiss() }
        popup = null
    }

    fun show(label: String) {
        val view = anchor()
        if (!canShow() || label.isEmpty() || view == null || !view.isShown) { hide(); return }
        popup?.takeIf { it.isShowing }?.let { existing ->
            if ((existing.contentView as? TextView)?.text?.toString() == label) { reposition(); return }
            hide()
        }
        val density = context.resources.displayMetrics.density
        val pillHeight = (PILL_HEIGHT_DP * density).toInt()
        val pill = TextView(context).apply {
            setTextColor(0xff000000.toInt())
            textSize = PILL_TEXT_SP
            gravity = Gravity.CENTER
            includeFontPadding = false
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            val horizontal = (PILL_PADDING_X_DP * density).toInt()
            setPadding(horizontal, 0, horizontal, 0)
            minWidth = (PILL_MIN_WIDTH_DP * density).toInt()
            maxWidth = ((screenWidthDp() - 24).coerceAtLeast(160) * density).toInt()
            text = label
            background = ClipHintBackground(4f * density, CLIP_HINT_FILL, CLIP_HINT_BORDER, density)
        }
        val popup = PopupWindow(pill, ViewGroup.LayoutParams.WRAP_CONTENT, pillHeight).apply {
            isFocusable = false
            isTouchable = false
            setBackgroundDrawable(null)
            elevation = 0f
            inputMethodMode = PopupWindow.INPUT_METHOD_NOT_NEEDED
        }
        this.popup = popup
        // 从 WebView 底边（= 屏幕底边）往上推「键盘高度 + 标签高度」：标签底边正好压在键盘上沿，
        // 与官方 window frame 一致（K60：标签 [0,1870][576,1971] px，键盘上沿 1971 px）。
        popup.showAsDropDown(view, 0, offset())
    }

    /** 另一侧：标签已弹出但键盘高度变了（面板切换、候选行增减）时，只挪位置不重建窗口。 */
    fun reposition() {
        val view = anchor() ?: return
        val popup = popup?.takeIf { it.isShowing } ?: return
        popup.update(view, 0, offset(), ViewGroup.LayoutParams.WRAP_CONTENT, popup.height)
    }

    /** 标签锚在 WebView 底边，向上偏移「键盘高度 + 标签高度」。 */
    private fun offset(): Int {
        val density = context.resources.displayMetrics.density
        val pillHeight = (PILL_HEIGHT_DP * density).toInt()
        val keyboard = keyboardHeightPx().let { if (it > 0) it else (anchor()?.height ?: 0) }
        return -(keyboard + pillHeight)
    }

    private fun screenWidthDp(): Int =
        (context.resources.displayMetrics.widthPixels / context.resources.displayMetrics.density).toInt()

    /** 只描上、左、右三边的圆角矩形：官方标签底边压在候选条上沿的 1px 线上，自己不带下边。 */
    private class ClipHintBackground(
        private val radius: Float,
        fillColor: Int,
        strokeColor: Int,
        strokeWidth: Float,
    ) : Drawable() {
        private val outline = Path()
        private val corner = RectF()
        private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = fillColor; style = Paint.Style.FILL }
        private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = strokeColor; style = Paint.Style.STROKE; this.strokeWidth = strokeWidth
        }

        override fun draw(canvas: Canvas) {
            // Drawable 没有 width/height，尺寸只从 bounds 里取；描边按半宽内缩，外沿正好落在 bounds 边上。
            val box = bounds
            val inset = stroke.strokeWidth / 2f
            val left = box.left + inset
            val top = box.top + inset
            val right = box.right - inset
            val bottom = box.bottom.toFloat()
            outline.reset()
            outline.moveTo(left, bottom)
            outline.lineTo(left, top + radius)
            corner.set(left, top, left + radius * 2, top + radius * 2)
            outline.arcTo(corner, 180f, 90f, false)
            outline.lineTo(right - radius, top)
            corner.set(right - radius * 2, top, right, top + radius * 2)
            outline.arcTo(corner, 270f, 90f, false)
            outline.lineTo(right, bottom)
            canvas.drawPath(outline, fill)
            canvas.drawPath(outline, stroke)
        }

        override fun setAlpha(alpha: Int) { fill.alpha = alpha; stroke.alpha = alpha }
        override fun setColorFilter(colorFilter: ColorFilter?) { fill.colorFilter = colorFilter; stroke.colorFilter = colorFilter }
        @Deprecated("Deprecated in Java") override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
    }

    companion object {
        /** K60 实测官方标签：可见 126.3×28.86 CSS。 */
        private const val PILL_HEIGHT_DP = 28.86f
        /** 19.4 是从官方墨迹反推的：官方 ink 宽 94.57、高 17.14 CSS，我们 20sp 量到 97.43/17.71，
         *  长宽两个方向都恰差 3%（= 720 基准的 34 单位 × 0.5714），所以官方字号是 19.4 而不是 20。 */
        private const val PILL_TEXT_SP = 19.4f
        /** 12.1 是「文字推进框」到边的距离——肉眼量的 15.71 是墨迹起点，已含 1px 描边
         *  和汉字两侧各 ~2.6px 的字面留白，照抄 15.71 会让标签胖 7dp。 */
        private const val PILL_PADDING_X_DP = 12.1f
        private const val PILL_MIN_WIDTH_DP = 126.3f
        private const val CLIP_HINT_FILL = 0xfff4f6f9.toInt()
        private const val CLIP_HINT_BORDER = 0xffdddee2.toInt()
    }
}
