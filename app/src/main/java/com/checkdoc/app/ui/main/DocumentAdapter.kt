package com.checkdoc.app.ui.main

import android.content.res.ColorStateList
import android.graphics.Color
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.ListAdapter
import androidx.recyclerview.widget.RecyclerView
import com.checkdoc.app.databinding.ItemDocumentBinding
import com.checkdoc.app.model.DocumentEntry
import com.checkdoc.app.util.DocumentTypes
import com.checkdoc.app.util.Formatters
import java.util.Locale

class DocumentAdapter(
    private val onClick: (DocumentEntry) -> Unit,
    private val onMenuClick: (DocumentEntry, View) -> Unit
) : ListAdapter<DocumentEntry, DocumentAdapter.DocumentViewHolder>(DIFF) {

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): DocumentViewHolder {
        val binding = ItemDocumentBinding.inflate(LayoutInflater.from(parent.context), parent, false)
        return DocumentViewHolder(binding)
    }

    override fun onBindViewHolder(holder: DocumentViewHolder, position: Int) {
        holder.bind(getItem(position))
    }

    inner class DocumentViewHolder(private val binding: ItemDocumentBinding) :
        RecyclerView.ViewHolder(binding.root) {

        fun bind(item: DocumentEntry) {
            val context = binding.root.context
            val kind = DocumentTypes.kindFor(item.extension)
            val badge = kind?.badge ?: item.extension.take(3).uppercase(Locale.ROOT).ifBlank { "FILE" }
            val badgeColor = try {
                Color.parseColor(kind?.colorHex ?: "#64748B")
            } catch (_: IllegalArgumentException) {
                Color.parseColor("#64748B")
            }

            binding.fileBadge.text = badge
            binding.fileBadge.backgroundTintList = ColorStateList.valueOf(badgeColor)
            binding.fileName.text = item.name
            binding.fileMeta.text = buildString {
                append(item.extension.uppercase(Locale.ROOT))
                append("  •  ")
                append(Formatters.formatSize(item.size))
                val date = Formatters.formatDate(item.lastOpenedAt)
                if (date.isNotEmpty()) {
                    append("  •  ")
                    append(date)
                }
            }
            binding.root.contentDescription = context.getString(
                com.checkdoc.app.R.string.doc_item_accessibility,
                item.name,
                item.extension.uppercase(Locale.ROOT),
                Formatters.formatSize(item.size)
            )
            binding.root.setOnClickListener { onClick(item) }
            binding.moreButton.setOnClickListener { onMenuClick(item, it) }
        }
    }

    companion object {
        private val DIFF = object : DiffUtil.ItemCallback<DocumentEntry>() {
            override fun areItemsTheSame(oldItem: DocumentEntry, newItem: DocumentEntry): Boolean =
                oldItem.id == newItem.id

            override fun areContentsTheSame(oldItem: DocumentEntry, newItem: DocumentEntry): Boolean =
                oldItem == newItem
        }
    }
}
