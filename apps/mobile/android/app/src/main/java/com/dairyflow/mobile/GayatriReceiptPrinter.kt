package com.dairyflow.mobile

import android.content.Context
import android.net.Uri
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.os.Handler
import android.os.Looper
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentAdapterLayoutCallback
import android.print.PrintDocumentAdapterWriteCallback
import android.print.PrintDocumentInfo
import android.print.PrintManager
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.File
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.uimanager.ViewManager

class GayatriReceiptPrinter(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "GayatriReceiptPrinter"

  // Android WebView must finish layout before its print adapter writes the PDF.
  @ReactMethod
  fun renderBillPdf(html: String, promise: Promise) {
    if (html.length > 20_000_000 || html.isBlank()) {
      promise.reject("BILL_PDF_FAILED", "Invalid bill document.")
      return
    }
    UiThreadUtil.runOnUiThread {
      val handler = Handler(Looper.getMainLooper())
      var view: WebView? = null
      var output: File? = null
      var finished = false
      lateinit var timeout: Runnable
      fun finish(error: String?, pages: Int = 0) {
        if (finished) return
        finished = true
        handler.removeCallbacks(timeout)
        view?.destroy()
        if (error != null || pages < 1 || (output?.length() ?: 0) == 0L) {
          output?.delete()
          promise.reject("BILL_PDF_FAILED", error ?: "The bill PDF is empty.")
        } else {
          val result = com.facebook.react.bridge.Arguments.createMap()
          result.putString("uri", Uri.fromFile(output).toString())
          result.putInt("pages", pages)
          promise.resolve(result)
        }
      }
      timeout = Runnable { finish("Bill PDF creation timed out.") }
      handler.postDelayed(timeout, 90_000)
      try {
        output = File.createTempFile("gayatri-bills-", ".pdf", context.cacheDir)
        val web = WebView(context)
        view = web
        web.settings.javaScriptEnabled = false
        web.settings.allowFileAccess = false
        web.settings.allowContentAccess = false
        web.settings.blockNetworkLoads = true
        web.webViewClient = object : WebViewClient() {
          private var started = false
          override fun onPageFinished(view: WebView, url: String) {
            if (started || finished) return
            started = true
            try {
              val adapter = view.createPrintDocumentAdapter("Gayatri 10-day bills")
              val attributes = PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                .setResolution(PrintAttributes.Resolution("bill", "Bill", 300, 300))
                .setMinMargins(PrintAttributes.Margins.NO_MARGINS).build()
              adapter.onStart()
              adapter.onLayout(null, attributes, null, object : PrintDocumentAdapterLayoutCallback() {
                override fun onLayoutFinished(info: PrintDocumentInfo, changed: Boolean) {
                  if (finished) return
                  try {
                    val descriptor = ParcelFileDescriptor.open(output!!, ParcelFileDescriptor.MODE_READ_WRITE or ParcelFileDescriptor.MODE_TRUNCATE)
                    adapter.onWrite(arrayOf(PageRange.ALL_PAGES), descriptor, CancellationSignal(),
                      object : PrintDocumentAdapterWriteCallback() {
                        override fun onWriteFinished(pages: Array<out PageRange>) {
                          descriptor.close()
                          adapter.onFinish()
                          finish(null, info.pageCount)
                        }
                        override fun onWriteFailed(error: CharSequence?) {
                          descriptor.close()
                          adapter.onFinish()
                          finish(error?.toString() ?: "Bill PDF write failed.")
                        }
                        override fun onWriteCancelled() {
                          descriptor.close()
                          adapter.onFinish()
                          finish("Bill PDF creation cancelled.")
                        }
                      })
                  } catch (error: Exception) { adapter.onFinish(); finish(error.message ?: "Bill PDF write failed.") }
                }
                override fun onLayoutFailed(error: CharSequence?) { adapter.onFinish(); finish(error?.toString() ?: "Bill layout failed.") }
                override fun onLayoutCancelled() { adapter.onFinish(); finish("Bill layout cancelled.") }
              }, null)
            } catch (error: Exception) { finish(error.message ?: "Bill layout failed.") }
          }
        }
        web.loadDataWithBaseURL("https://gayatri.invalid/", html, "text/html", "UTF-8", null)
      } catch (error: Exception) { finish(error.message ?: "Bill PDF creation failed.") }
    }
  }

  @ReactMethod
  fun printBillPdf(uriString: String, pages: Int, promise: Promise) {
    openPdfPrint(uriString, pages, false, promise)
  }

  @ReactMethod
  fun printPdf(uriString: String, promise: Promise) {
    openPdfPrint(uriString, 1, true, promise)
  }

  private fun openPdfPrint(uriString: String, pages: Int, receipt: Boolean, promise: Promise) {
    try {
      val uri = Uri.parse(uriString)
      require(uri.scheme == "file" || uri.scheme == "content") { "A local receipt PDF is required." }
      UiThreadUtil.runOnUiThread {
        try {
          val activity = context.currentActivity ?: error("The print screen is not available.")
          val manager = activity.getSystemService(Context.PRINT_SERVICE) as PrintManager
          val adapter = object : PrintDocumentAdapter() {
            override fun onLayout(oldAttributes: PrintAttributes?, newAttributes: PrintAttributes?, cancellationSignal: CancellationSignal, callback: LayoutResultCallback, extras: android.os.Bundle?) {
              if (cancellationSignal.isCanceled) { callback.onLayoutCancelled(); return }
              callback.onLayoutFinished(PrintDocumentInfo.Builder(if (receipt) "Gayatri-Receipt-75x90.pdf" else "Gayatri-10-Day-Bills.pdf")
                .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).setPageCount(pages).build(), true)
            }

            override fun onWrite(pages: Array<out PageRange>, destination: ParcelFileDescriptor, cancellationSignal: CancellationSignal, callback: WriteResultCallback) {
              try {
                context.contentResolver.openInputStream(uri).use { source ->
                  requireNotNull(source) { "The receipt PDF could not be opened." }
                  ParcelFileDescriptor.AutoCloseOutputStream(destination).use { output -> source.copyTo(output) }
                }
                callback.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
              } catch (error: Exception) {
                callback.onWriteFailed(error.message ?: "The receipt PDF could not be printed.")
              }
            }
          }
          val paper = if (receipt) PrintAttributes.MediaSize("GAYATRI_75X90", "75 x 90 mm receipt", 2953, 3543) else PrintAttributes.MediaSize.ISO_A4
          val attributes = PrintAttributes.Builder().setMediaSize(paper)
            .setMinMargins(PrintAttributes.Margins.NO_MARGINS).build()
          manager.print(if (receipt) "Gayatri receipt 75 x 90 mm" else "Gayatri 10-day bills", adapter, attributes)
          promise.resolve(null)
        } catch (error: Exception) {
          promise.reject("RECEIPT_PRINT_FAILED", error.message, error)
        }
      }
    } catch (error: Exception) {
      promise.reject("RECEIPT_PRINT_FAILED", error.message, error)
    }
  }
}

class GayatriReceiptPrinterPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext) = listOf(GayatriReceiptPrinter(reactContext))
  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
