package com.margelo.nitro.vitalsupdate

import android.app.Activity
import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallErrorCode
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability
import com.margelo.nitro.NitroModules
import com.margelo.nitro.core.Promise

/**
 * Google Play in-app updates. A flexible update downloads while the app runs and waits:
 * Play installs it only when JS calls `complete`, so the user picks the moment.
 */
@DoNotStrip
@Keep
class HybridVitalsUpdate : HybridVitalsUpdateSpec() {
  private val manager: AppUpdateManager by lazy {
    AppUpdateManagerFactory.create(NitroModules.applicationContext ?: throw Error("No Android context"))
  }

  override fun check(): Promise<PlayFacts?> {
    val promise = Promise<PlayFacts?>()
    manager.appUpdateInfo
      .addOnSuccessListener { info -> promise.resolve(facts(info)) }
      .addOnFailureListener { promise.resolve(null) }
    return promise
  }

  override fun start(immediate: Boolean): Promise<PlayOutcome?> {
    val promise = Promise<PlayOutcome?>()
    val activity = NitroModules.applicationContext?.currentActivity ?: return Promise.resolved(null)
    val type = if (immediate) AppUpdateType.IMMEDIATE else AppUpdateType.FLEXIBLE
    manager.appUpdateInfo
      .addOnSuccessListener { info ->
        if (!startable(info) || !info.isUpdateTypeAllowed(type)) {
          promise.resolve(null)
          return@addOnSuccessListener
        }
        manager.startUpdateFlow(info, activity, AppUpdateOptions.defaultOptions(type))
          .addOnSuccessListener { code -> promise.resolve(outcome(code)) }
          .addOnFailureListener { promise.resolve(PlayOutcome.FAILED) }
      }
      .addOnFailureListener { promise.resolve(null) }
    return promise
  }

  override fun complete() {
    manager.completeUpdate()
  }

  override fun listen(onProgress: (progress: Double) -> Unit, onDownloaded: () -> Unit, onStopped: (reason: PlayStop) -> Unit) {
    unlisten()
    // Progress goes out once per whole percent, so a download never floods JS.
    var sentPercent = -1
    val next = InstallStateUpdatedListener { state ->
      when (state.installStatus()) {
        InstallStatus.DOWNLOADING -> {
          val total = state.totalBytesToDownload()
          val percent = if (total > 0) (state.bytesDownloaded() * 100 / total).toInt() else 0
          if (percent != sentPercent) {
            sentPercent = percent
            onProgress(percent / 100.0)
          }
        }
        InstallStatus.DOWNLOADED -> onDownloaded()
        // Low battery or storage; Play gives no finer reason.
        InstallStatus.FAILED -> onStopped(if (state.installErrorCode() == InstallErrorCode.ERROR_INSTALL_NOT_ALLOWED) PlayStop.BLOCKED else PlayStop.DOWNLOAD)
        InstallStatus.CANCELED -> onStopped(PlayStop.CANCELLED)
        else -> Unit
      }
      if (state.installStatus() != InstallStatus.DOWNLOADING) sentPercent = -1
    }
    manager.registerListener(next)
    registered = manager to next
  }

  override fun unlisten() {
    registered?.let { (owner, listener) -> owner.unregisterListener(listener) }
    registered = null
  }

  private fun startable(info: AppUpdateInfo) =
    info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE ||
      info.updateAvailability() == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS

  private fun facts(info: AppUpdateInfo) = PlayFacts(
    available = startable(info),
    version = info.availableVersionCode().toDouble(),
    immediate = info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE),
    flexible = info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE),
    download = when (info.installStatus()) {
      InstallStatus.DOWNLOADED -> PlayDownload.DOWNLOADED
      InstallStatus.PENDING, InstallStatus.DOWNLOADING, InstallStatus.INSTALLING -> PlayDownload.DOWNLOADING
      else -> PlayDownload.IDLE
    },
  )

  private fun outcome(code: Int) = when (code) {
    Activity.RESULT_OK -> PlayOutcome.ACCEPTED
    Activity.RESULT_CANCELED -> PlayOutcome.CANCELLED
    else -> PlayOutcome.FAILED
  }

  private companion object {
    /** Static, so after a JS reload the next `listen` unregisters the old runtime's listener. */
    @Volatile var registered: Pair<AppUpdateManager, InstallStateUpdatedListener>? = null
  }
}
