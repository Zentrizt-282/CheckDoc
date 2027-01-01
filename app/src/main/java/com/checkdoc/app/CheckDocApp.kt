package com.checkdoc.app

import android.app.Application
import com.checkdoc.app.data.DocumentRepository

class CheckDocApp : Application() {
    val repository: DocumentRepository by lazy { DocumentRepository(this) }
}
