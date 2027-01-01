# Keep WebView JavaScript bridge methods if minification is enabled later.
-keepclassmembers class com.checkdoc.app.ui.viewer.ViewerActivity$DocBridge {
    @android.webkit.JavascriptInterface <methods>;
}
