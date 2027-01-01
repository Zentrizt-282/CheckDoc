package com.checkdoc.app.ui.main

import android.app.Application
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.checkdoc.app.CheckDocApp
import com.checkdoc.app.data.DocumentRepository
import com.checkdoc.app.data.ImportException
import com.checkdoc.app.model.DocumentEntry
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class MainUiState(
    val documents: List<DocumentEntry> = emptyList(),
    val isLoading: Boolean = true,
    val isImporting: Boolean = false
)

sealed interface MainEvent {
    data class Open(val document: DocumentEntry) : MainEvent
    data class Message(val text: String) : MainEvent
}

class MainViewModel(application: Application) : AndroidViewModel(application) {

    private val repository: DocumentRepository = (application as CheckDocApp).repository

    private val _state = MutableStateFlow(MainUiState())
    val state: StateFlow<MainUiState> = _state.asStateFlow()

    // Channel, а не SharedFlow: события доставляются ровно один раз и ждут подписчика
    // (например, если файл пришёл через intent до создания фрагмента).
    private val _events = Channel<MainEvent>(Channel.BUFFERED)
    val events = _events.receiveAsFlow()

    init {
        refresh()
    }

    fun refresh() {
        viewModelScope.launch {
            val documents = withContext(Dispatchers.IO) { repository.list() }
            _state.update { it.copy(documents = documents, isLoading = false) }
        }
    }

    /** Импортирует файл из URI и открывает его (используется для SAF и входящих intent'ов). */
    fun importAndOpen(uri: Uri) {
        if (_state.value.isImporting) return
        viewModelScope.launch {
            _state.update { it.copy(isImporting = true) }
            val result = repository.import(uri)
            val documents = withContext(Dispatchers.IO) { repository.list() }
            _state.update { it.copy(documents = documents, isLoading = false, isImporting = false) }

            result.onSuccess { entry ->
                _events.send(MainEvent.Open(entry))
            }.onFailure { error ->
                _events.send(MainEvent.Message(importErrorMessage(error)))
            }
        }
    }

    fun open(document: DocumentEntry) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) { repository.touch(document.id) }
            val documents = withContext(Dispatchers.IO) { repository.list() }
            _state.update { it.copy(documents = documents) }
            _events.send(MainEvent.Open(document))
        }
    }

    fun delete(document: DocumentEntry) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) { repository.delete(document.id) }
            val documents = withContext(Dispatchers.IO) { repository.list() }
            _state.update { it.copy(documents = documents) }
            _events.send(MainEvent.Message("Документ «${document.name}» удалён"))
        }
    }

    private fun importErrorMessage(error: Throwable): String = when (error) {
        is ImportException -> error.message ?: "Не удалось открыть файл"
        is SecurityException -> "Нет доступа к выбранному файлу"
        else -> "Не удалось открыть файл"
    }
}
