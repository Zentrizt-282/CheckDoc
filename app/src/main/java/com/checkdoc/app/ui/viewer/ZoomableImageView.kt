package com.checkdoc.app.ui.viewer

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import android.graphics.RectF
import android.graphics.drawable.Drawable
import android.util.AttributeSet
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.ViewParent
import androidx.appcompat.widget.AppCompatImageView
import kotlin.math.min

/**
 * ImageView с масштабированием (pinch-to-zoom), панорамированием и двойным тапом.
 * Страница изначально вписывается в размеры View (fit center); при увеличении
 * родителю сообщается о зуме, чтобы ViewPager2 не перехватывал горизонтальные жесты.
 */
class ZoomableImageView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : AppCompatImageView(context, attrs, defStyleAttr) {

    var onZoomChangeListener: ((Boolean) -> Unit)? = null

    private val drawMatrix = Matrix()
    private val baseMatrix = Matrix()
    private val suppMatrix = Matrix()
    private val imageRect = RectF()
    private val viewRect = RectF()

    private var currentScale = 1f
    private var isZoomed = false
    private var hasDrawable = false

    private val scaleDetector = ScaleGestureDetector(
        context,
        object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScaleBegin(detector: ScaleGestureDetector): Boolean {
                parent?.requestDisallowInterceptTouchEvent(true)
                return true
            }

            override fun onScale(detector: ScaleGestureDetector): Boolean {
                if (!hasDrawable) return false
                val desired = (currentScale * detector.scaleFactor).coerceIn(MIN_SCALE, MAX_SCALE)
                val factor = desired / currentScale
                if (factor != 1f) {
                    suppMatrix.postScale(factor, factor, detector.focusX, detector.focusY)
                    currentScale = desired
                    constrainAndApply()
                }
                return true
            }

            override fun onScaleEnd(detector: ScaleGestureDetector) {
                notifyZoomIfChanged()
            }
        }
    )

    private val gestureDetector = GestureDetector(
        context,
        object : GestureDetector.SimpleOnGestureListener() {
            override fun onScroll(
                e1: MotionEvent?,
                e2: MotionEvent,
                distanceX: Float,
                distanceY: Float
            ): Boolean {
                if (!hasDrawable || currentScale <= 1.001f || scaleDetector.isInProgress) return false
                suppMatrix.postTranslate(-distanceX, -distanceY)
                constrainAndApply()
                return true
            }

            override fun onDoubleTap(e: MotionEvent): Boolean {
                if (!hasDrawable) return false
                if (currentScale > 1.05f) {
                    resetZoomState()
                } else {
                    zoomTo(DOUBLE_TAP_SCALE, e.x, e.y)
                }
                return true
            }
        }
    )

    init {
        scaleType = ScaleType.MATRIX
        isClickable = true
    }

    override fun setImageBitmap(bm: Bitmap?) {
        super.setImageBitmap(bm)
        hasDrawable = bm != null
        if (hasDrawable) resetZoomState() else clearZoomState()
    }

    override fun setImageDrawable(drawable: Drawable?) {
        super.setImageDrawable(drawable)
        hasDrawable = drawable != null && drawable.intrinsicWidth > 0 && drawable.intrinsicHeight > 0
        if (hasDrawable) resetZoomState() else clearZoomState()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (hasDrawable && w > 0 && h > 0) {
            resetZoomState()
        }
    }

    private fun clearZoomState() {
        baseMatrix.reset()
        suppMatrix.reset()
        drawMatrix.reset()
        imageMatrix = drawMatrix
        currentScale = MIN_SCALE
        if (isZoomed) {
            isZoomed = false
            onZoomChangeListener?.invoke(false)
        }
    }

    /** Сбрасывает масштаб и заново вписывает изображение в View. */
    private fun resetZoomState() {
        val d = drawable
        if (d == null || width == 0 || height == 0) {
            clearZoomState()
            return
        }
        val dw = d.intrinsicWidth.toFloat()
        val dh = d.intrinsicHeight.toFloat()
        if (dw <= 0f || dh <= 0f) {
            clearZoomState()
            return
        }

        val availW = (width - paddingLeft - paddingRight).coerceAtLeast(1).toFloat()
        val availH = (height - paddingTop - paddingBottom).coerceAtLeast(1).toFloat()
        val scale = min(availW / dw, availH / dh)

        // ImageView сам сдвигает canvas на paddingLeft/paddingTop, поэтому координаты
        // матрицы отсчитываются от начала области содержимого (без добавления padding).
        baseMatrix.reset()
        baseMatrix.postScale(scale, scale)
        val dx = (availW - dw * scale) / 2f
        val dy = (availH - dh * scale) / 2f
        baseMatrix.postTranslate(dx, dy)

        suppMatrix.reset()
        currentScale = MIN_SCALE
        applyMatrix()
        notifyZoomIfChanged()
    }

    private fun zoomTo(scale: Float, focusX: Float, focusY: Float) {
        if (!hasDrawable) return
        val target = scale.coerceIn(MIN_SCALE, MAX_SCALE)
        val factor = target / currentScale
        suppMatrix.postScale(factor, factor, focusX, focusY)
        currentScale = target
        constrainAndApply()
        notifyZoomIfChanged()
    }

    /** Ограничивает панорамирование так, чтобы страница не «уезжала» за края View. */
    private fun constrainAndApply() {
        val d = drawable ?: return
        val dw = d.intrinsicWidth.toFloat()
        val dh = d.intrinsicHeight.toFloat()
        if (dw <= 0f || dh <= 0f) return

        imageRect.set(0f, 0f, dw, dh)
        drawMatrix.set(baseMatrix)
        drawMatrix.postConcat(suppMatrix)
        drawMatrix.mapRect(imageRect)

        // Координаты матрицы отсчитываются от области содержимого внутри padding.
        viewRect.set(
            0f,
            0f,
            (width - paddingLeft - paddingRight).coerceAtLeast(1).toFloat(),
            (height - paddingTop - paddingBottom).coerceAtLeast(1).toFloat()
        )

        var dx = 0f
        var dy = 0f
        if (imageRect.width() <= viewRect.width()) {
            dx = viewRect.centerX() - imageRect.centerX()
        } else {
            if (imageRect.left > viewRect.left) dx = viewRect.left - imageRect.left
            if (imageRect.right < viewRect.right) dx = viewRect.right - imageRect.right
        }
        if (imageRect.height() <= viewRect.height()) {
            dy = viewRect.centerY() - imageRect.centerY()
        } else {
            if (imageRect.top > viewRect.top) dy = viewRect.top - imageRect.top
            if (imageRect.bottom < viewRect.bottom) dy = viewRect.bottom - imageRect.bottom
        }
        if (dx != 0f || dy != 0f) {
            suppMatrix.postTranslate(dx, dy)
        }
        applyMatrix()
    }

    private fun applyMatrix() {
        drawMatrix.set(baseMatrix)
        drawMatrix.postConcat(suppMatrix)
        imageMatrix = drawMatrix
    }

    private fun notifyZoomIfChanged() {
        val zoomed = currentScale > 1.02f
        if (zoomed != isZoomed) {
            isZoomed = zoomed
            onZoomChangeListener?.invoke(zoomed)
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (!hasDrawable) return super.onTouchEvent(event)
        val parent: ViewParent? = parent
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> parent?.requestDisallowInterceptTouchEvent(isZoomed)
            MotionEvent.ACTION_POINTER_DOWN -> parent?.requestDisallowInterceptTouchEvent(true)
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> parent?.requestDisallowInterceptTouchEvent(isZoomed)
        }
        scaleDetector.onTouchEvent(event)
        gestureDetector.onTouchEvent(event)
        return true
    }

    companion object {
        private const val MIN_SCALE = 1f
        private const val MAX_SCALE = 5f
        private const val DOUBLE_TAP_SCALE = 2.5f
    }
}
