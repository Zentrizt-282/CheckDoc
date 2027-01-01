package com.checkdoc.app.ui.main

import android.os.Bundle
import android.view.View
import android.widget.PopupMenu
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.isVisible
import androidx.core.widget.doAfterTextChanged
import androidx.fragment.app.Fragment
import androidx.fragment.app.activityViewModels
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.recyclerview.widget.DefaultItemAnimator
import androidx.recyclerview.widget.LinearLayoutManager
import com.checkdoc.app.R
import com.checkdoc.app.databinding.FragmentMainBinding
import com.checkdoc.app.model.DocumentEntry
import com.checkdoc.app.ui.viewer.ViewerActivity
import com.checkdoc.app.util.FileOpener
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.snackbar.Snackbar
import kotlinx.coroutines.launch
import java.util.Locale

class MainFragment : Fragment(R.layout.fragment_main) {

    private var _binding: FragmentMainBinding? = null
    private val binding get() = _binding!!

    private val viewModel: MainViewModel by activityViewModels()
    private lateinit var adapter: DocumentAdapter

    private var allDocuments: List<DocumentEntry> = emptyList()
    private var query: String = ""
    private var loadedOnce: Boolean = false

    private val openDocumentLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            viewModel.importAndOpen(uri)
        }
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        _binding = FragmentMainBinding.bind(view)

        adapter = DocumentAdapter(
            onClick = { document -> viewModel.open(document) },
            onMenuClick = { document, anchor -> showDocumentMenu(document, anchor) }
        )
        binding.recycler.layoutManager = LinearLayoutManager(requireContext())
        binding.recycler.adapter = adapter
        binding.recycler.itemAnimator = DefaultItemAnimator().apply {
            supportsChangeAnimations = false
        }

        binding.openFab.setOnClickListener { launchPicker() }
        binding.emptyOpenButton.setOnClickListener { launchPicker() }
        binding.infoButton.setOnClickListener { showFormatsDialog() }
        binding.searchInput.doAfterTextChanged { editable ->
            query = editable?.toString().orEmpty()
            if (loadedOnce) applyFilter()
        }

        viewLifecycleOwner.lifecycleScope.launch {
            viewLifecycleOwner.repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch {
                    viewModel.state.collect { state -> render(state) }
                }
                launch {
                    viewModel.events.collect { event -> handleEvent(event) }
                }
            }
        }
    }

    override fun onViewStateRestored(savedInstanceState: Bundle?) {
        super.onViewStateRestored(savedInstanceState)
        // После поворота экрана EditText восстанавливает текст — синхронизируем фильтр.
        query = binding.searchInput.text?.toString().orEmpty()
        if (loadedOnce) applyFilter()
    }

    override fun onResume() {
        super.onResume()
        // Обновляем порядок и время открытия после возвращения из просмотрщика.
        viewModel.refresh()
    }

    override fun onDestroyView() {
        binding.recycler.adapter = null
        _binding = null
        super.onDestroyView()
    }

    private fun launchPicker() {
        try {
            openDocumentLauncher.launch(arrayOf("*/*"))
        } catch (_: Exception) {
            showMessage(getString(R.string.picker_error))
        }
    }

    private fun render(state: MainUiState) {
        allDocuments = state.documents
        loadedOnce = !state.isLoading

        binding.loadingIndicator.isVisible = state.isLoading
        binding.importProgress.isVisible = state.isImporting
        binding.openFab.isEnabled = !state.isImporting
        binding.emptyOpenButton.isEnabled = !state.isImporting

        val hasDocuments = state.documents.isNotEmpty()
        binding.searchInputLayout.isVisible = !state.isLoading && hasDocuments
        binding.recentHeader.isVisible = !state.isLoading && hasDocuments
        binding.emptyState.isVisible = !state.isLoading && !hasDocuments

        if (state.isLoading) {
            binding.recycler.isVisible = false
            binding.searchEmpty.isVisible = false
            binding.openFab.isVisible = false
            adapter.submitList(emptyList())
            return
        }

        val filtered = filterDocuments()
        adapter.submitList(filtered)
        binding.recycler.isVisible = hasDocuments && filtered.isNotEmpty()
        binding.searchEmpty.isVisible = hasDocuments && filtered.isEmpty()
        binding.openFab.isVisible = hasDocuments && filtered.isNotEmpty()
        updateCount(filtered.size)
    }

    private fun applyFilter() {
        if (!loadedOnce) return
        val filtered = filterDocuments()
        val hasDocuments = allDocuments.isNotEmpty()
        adapter.submitList(filtered)
        binding.recycler.isVisible = hasDocuments && filtered.isNotEmpty()
        binding.searchEmpty.isVisible = hasDocuments && filtered.isEmpty()
        binding.openFab.isVisible = hasDocuments && filtered.isNotEmpty()
        updateCount(filtered.size)
    }

    /** Счётчик рядом с заголовком показывает число строк в текущем (отфильтрованном) списке. */
    private fun updateCount(count: Int) {
        binding.recentCount.text = count.toString()
        binding.recentCount.isVisible = count > 0
    }

    private fun filterDocuments(): List<DocumentEntry> {
        val normalized = query.trim().lowercase(Locale.getDefault())
        if (normalized.isEmpty()) return allDocuments
        return allDocuments.filter { document ->
            document.name.lowercase(Locale.getDefault()).contains(normalized) ||
                document.extension.lowercase(Locale.getDefault()).contains(normalized)
        }
    }

    private fun handleEvent(event: MainEvent) {
        when (event) {
            is MainEvent.Open -> ViewerActivity.start(requireContext(), event.document.id)
            is MainEvent.Message -> showMessage(event.text)
        }
    }

    private fun showMessage(text: String) {
        val b = _binding ?: return
        Snackbar.make(b.root, text, Snackbar.LENGTH_LONG)
            .setAnchorView(b.openFab)
            .show()
    }

    private fun showDocumentMenu(document: DocumentEntry, anchor: View) {
        val popup = PopupMenu(anchor.context, anchor)
        popup.menuInflater.inflate(R.menu.menu_document_item, popup.menu)
        popup.setOnMenuItemClickListener { item ->
            when (item.itemId) {
                R.id.action_open_external -> {
                    openExternally(document)
                    true
                }
                R.id.action_delete -> {
                    confirmDelete(document)
                    true
                }
                else -> false
            }
        }
        popup.show()
    }

    private fun openExternally(document: DocumentEntry) {
        val file = (requireActivity().application as com.checkdoc.app.CheckDocApp).repository.documentFile(document)
        val opened = file.isFile && FileOpener.openExternally(requireContext(), document, file)
        if (!opened) {
            showMessage(getString(R.string.no_app_to_open))
        }
    }

    private fun confirmDelete(document: DocumentEntry) {
        MaterialAlertDialogBuilder(requireContext())
            .setTitle(R.string.delete_dialog_title)
            .setMessage(getString(R.string.delete_dialog_message, document.name))
            .setNegativeButton(R.string.cancel, null)
            .setPositiveButton(R.string.delete) { _, _ -> viewModel.delete(document) }
            .show()
    }

    private fun showFormatsDialog() {
        MaterialAlertDialogBuilder(requireContext())
            .setTitle(R.string.info_title)
            .setMessage(R.string.info_message)
            .setPositiveButton(R.string.close, null)
            .show()
    }
}
