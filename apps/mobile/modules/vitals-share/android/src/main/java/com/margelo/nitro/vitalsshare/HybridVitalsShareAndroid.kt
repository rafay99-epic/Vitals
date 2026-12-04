package com.margelo.nitro.vitalsshare

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.annotation.Keep
import androidx.core.content.ContextCompat
import com.facebook.proguard.annotations.DoNotStrip
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.margelo.nitro.NitroModules
import com.margelo.nitro.core.Promise

/** Background serving, MediaStore recents, thumbnails and battery limits. */
@DoNotStrip
@Keep
class HybridVitalsShareAndroid : HybridVitalsShareAndroidSpec() {
  private val main = Handler(Looper.getMainLooper())

  /** Main thread only. */
  private var task: Int? = null

  private val context get() = NitroModules.applicationContext

  /** Runs `work` on the main thread, where Android wants services, activities and headless tasks touched. */
  private fun <T> onMain(work: () -> T): Promise<T> {
    val promise = Promise<T>()
    main.post {
      try {
        promise.resolve(work())
      } catch (error: Throwable) {
        promise.reject(error)
      }
    }
    return promise
  }

  override fun start(): Promise<Boolean> = onMain {
    val context = context ?: return@onMain false
    val started = runCatching { ContextCompat.startForegroundService(context, Intent(context, LinkService::class.java)) }.isSuccess
    if (started && task == null) {
      task = HeadlessJsTaskContext.getInstance(context).startTask(HeadlessJsTaskConfig(TASK, Arguments.createMap(), 0, true))
    }
    started
  }

  override fun stop(): Promise<Unit> = onMain {
    task = null
    context?.let { it.stopService(Intent(it, LinkService::class.java)) }
    Unit
  }

  override fun update(title: String, text: String) {
    context?.let { LinkService.update(it, title, text) }
  }

  override fun onLinkStopped(listener: () -> Unit) {
    LinkService.onStopped = {
      main.post { task = null }
      listener()
    }
  }

  override fun recent(kind: RecentKind, offset: Double, limit: Double): Promise<NativePage> = Promise.async {
    Recent.page(context ?: throw Error("No Android context"), kind.name.lowercase(), offset.toInt(), limit.toInt())
  }

  override fun thumbnail(path: String, px: Double): Promise<String?> = Promise.async { Recent.thumbnail(path, px.toInt()) }

  override fun toBack(): Promise<Boolean> = onMain { context?.currentActivity?.moveTaskToBack(true) ?: false }

  override fun fullStorage(): Boolean? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Environment.isExternalStorageManager() else null

  /** Opens Vitals' own All files access switch, or the list of apps where a phone has no such page. */
  override fun openFullStorage(): Promise<Boolean> = onMain {
    val context: Context = context?.currentActivity ?: context ?: return@onMain false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return@onMain false
    val own = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${context.packageName}"))
    val any = Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)
    listOf(own, any).any { intent ->
      if (context !is Activity) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      runCatching { context.startActivity(intent) }.isSuccess
    }
  }

  override fun unrestricted(): Boolean = context?.let { Power.unrestricted(it) } ?: false

  override fun askUnrestricted(): Promise<Boolean> = onMain {
    val context: Context = context?.currentActivity ?: context ?: return@onMain false
    Power.ask(context)
  }

  override fun stayAwake(ms: Double) {
    context?.let { Power.stayAwake(it, ms.toLong()) }
  }

  private companion object {
    const val TASK = "VitalsShare"
  }
}
