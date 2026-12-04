package com.margelo.nitro.vitalsshare

import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip
import com.margelo.nitro.NitroModules
import com.margelo.nitro.core.Promise

/** Folder listings, file reads and PDF pages, each on a background thread. */
@DoNotStrip
@Keep
class HybridVitalsFiles : HybridVitalsFilesSpec() {
  override fun list(path: String): Promise<NativeListing> = Promise.async { Files.list(path) }

  override fun readChunk(path: String, offset: Double, length: Double): Promise<NativeChunk> = Promise.async { Files.readChunk(path, offset, length.toInt()) }

  override fun pdfPages(path: String): Promise<DoubleArray> = Promise.async { Pdf.pages(path) }

  override fun pdfPage(path: String, index: Double, width: Double): Promise<String> = Promise.async {
    Pdf.page(NitroModules.applicationContext ?: throw Error("No Android context"), path, index.toInt(), width.toInt())
  }

  override fun pdfClose(): Promise<Unit> = Promise.async { Pdf.close() }
}
