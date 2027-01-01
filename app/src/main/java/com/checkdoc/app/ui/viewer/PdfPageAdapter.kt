package com.checkdoc.app.ui.viewer

import android.os.Handler
import android.os.Looper
import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.core.view.isVisible
import androidx.recyclerview.widget.RecyclerView
import com.checkdoc.app.databinding.ItemPdfPageBinding

/**
 * Адаптер страниц PDF для ViewPager2. Каждая страница рендерится в фоне;
 * при переиспользовании View старая задача игнорируется с помощью generation-счётчика.
 */
class PdfPageAdapter(
    private val renderer: PdfPageRenderer,
    private val targetWidth: Int,
    private val onFirstPageRendered: () -> Unit,
    private val onPageFailed: () -> Unit,
    private val onZoomChanged: (Boolean) -> Unit
) : RecyclerView.Adapter<PdfPageAdapter.PageViewHolder>() {

    private val mainHandler = Handler(Looper.getMainLooper())
    private var anyPageRendered = false

    override fun getItemCount(): Int = renderer.pageCount

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): PageViewHolder {
        val binding = ItemPdfPageBinding.inflate(LayoutInflater.from(parent.context), parent, false)
        binding.root.layoutParams = RecyclerView.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )
        return PageViewHolder(binding)
    }

    override fun onBindViewHolder(holder: PageViewHolder, position: Int) {
        holder.bind(position)
    }

    override fun onViewRecycled(holder: PageViewHolder) {
        holder.unbind()
    }

    inner class PageViewHolder(private val binding: ItemPdfPageBinding) :
        RecyclerView.ViewHolder(binding.root) {

        private var generation = 0

        fun bind(position: Int) {
            val gen = ++generation
            binding.zoomableImage.onZoomChangeListener = null
            binding.zoomableImage.setImageBitmap(null)
            binding.pageProgress.isVisible = true

            binding.zoomableImage.onZoomChangeListener = { zoomed ->
                if (gen == generation) onZoomChanged(zoomed)
            }

            renderer.renderPage(position, targetWidth) { bitmap ->
                mainHandler.post {
                    if (gen != generation) return@post
                    binding.pageProgress.isVisible = false
                    if (bitmap != null) {
                        binding.zoomableImage.setImageBitmap(bitmap)
                        if (!anyPageRendered) {
                            anyPageRendered = true
                            onFirstPageRendered()
                        }
                    } else {
                        onPageFailed()
                    }
                }
            }
        }

        fun unbind() {
            generation++
            binding.zoomableImage.onZoomChangeListener = null
            binding.zoomableImage.setImageBitmap(null)
        }
    }
}
