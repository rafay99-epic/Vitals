package com.margelo.nitro.vitalstailnet

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip
import com.margelo.nitro.NitroModules
import com.margelo.nitro.core.Promise
import dev.vitals.tailnet.Tailnet

/** File transfers through the Go engine, with the live notification while they run. */
@DoNotStrip
@Keep
class HybridVitalsDrop : HybridVitalsDropSpec() {
  private val main = Handler(Looper.getMainLooper())

  private val context: Context
    get() = NitroModules.applicationContext ?: throw Error("No Android context")

  override val canInstallApps: Boolean
    get() = DropCenter.canInstallApps(context)

  override val uploadSlots: Double = 6.0

  override fun listen(
    onProgress: (job: String, done: Double, total: Double, route: TransferRoute) -> Unit,
    onDone: (job: String, sha256: String, uri: String?) -> Unit,
    onError: (job: String, message: String, retryable: Boolean) -> Unit,
    onActivityToken: (dropId: String, token: String) -> Unit,
  ) {
    // DropCenter reports as maps; this is the one place they become typed calls. No Live Activity tokens on Android.
    DropCenter.emit = { body ->
      val job = body["job"] as? String
      if (job != null) {
        when (body["type"]) {
          "progress" -> onProgress(job, number(body["done"]), number(body["total"]), if (body["route"] == "lan") TransferRoute.LAN else TransferRoute.TAILNET)
          "done" -> onDone(job, body["sha256"] as? String ?: "", body["uri"] as? String)
          "error" -> onError(job, body["message"] as? String ?: "Transfer failed", body["retryable"] as? Boolean ?: false)
        }
      }
    }
  }

  // The main looper runs summaries one at a time in order (paused then moving never swap), off the JS thread.
  override fun summarize(summary: DropSummary) {
    val context = context
    main.post { DropCenter.summarize(context, summary) }
  }

  override fun upload(job: String): Promise<Unit> = Promise.async { DropCenter.upload(context, job) }

  override fun download(job: String): Promise<Unit> = Promise.async { DropCenter.download(context, job) }

  override fun cancel(job: String): Promise<Unit> = Promise.async { Tailnet.dropCancel(job) }

  override fun installApk(uri: String): Promise<Unit> = Promise.async {
    view(Intent(Intent.ACTION_VIEW).setDataAndType(DropCenter.viewable(context, uri), "application/vnd.android.package-archive"))
  }

  override fun openFile(uri: String, mime: String?): Promise<Unit> = Promise.async {
    val target = DropCenter.viewable(context, uri)
    val type = mime ?: context.contentResolver.getType(target) ?: "*/*"
    view(Intent.createChooser(Intent(Intent.ACTION_VIEW).setDataAndType(target, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), null))
  }

  private fun view(intent: Intent) {
    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    val activity = NitroModules.applicationContext?.currentActivity
    if (activity != null) activity.startActivity(intent) else context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  private fun number(value: Any?): Double = (value as? Number)?.toDouble() ?: 0.0
}
