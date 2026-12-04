package com.margelo.nitro.vitalsdiscovery

import android.Manifest
import android.content.pm.PackageManager
import android.net.nsd.NsdManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip
import com.facebook.react.modules.core.PermissionAwareActivity
import com.margelo.nitro.NitroModules
import com.margelo.nitro.core.Promise

@DoNotStrip
@Keep
class HybridVitalsDiscovery : HybridVitalsDiscoverySpec() {
  private val main = Handler(Looper.getMainLooper())

  override fun start(onFound: (mac: FoundMac) -> Unit, onLost: (name: String) -> Unit, onFailed: (reason: String) -> Unit) {
    val nsd = NitroModules.applicationContext?.getSystemService(NsdManager::class.java) ?: throw Error("No Android context")
    main.post {
      // A browser left by a JS runtime that reloaded still holds that runtime's callbacks: replace it.
      browser?.stop()
      browser = NsdBrowser(nsd, main, "_vitals._tcp", onFound, onLost, onFailed).also { it.start() }
    }
  }

  override fun stop() {
    main.post {
      browser?.stop()
      browser = null
    }
  }

  /** Android 17 gates LAN access behind a runtime permission; older releases allow it implicitly. */
  override fun requestLocalNetwork(): Promise<LocalNetworkPermission> {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.CINNAMON_BUN) return Promise.resolved(LocalNetworkPermission.GRANTED)
    val permission = Manifest.permission.ACCESS_LOCAL_NETWORK
    val context = NitroModules.applicationContext ?: return Promise.resolved(LocalNetworkPermission.UNSUPPORTED)
    if (context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED) return Promise.resolved(LocalNetworkPermission.GRANTED)
    val activity = context.currentActivity as? PermissionAwareActivity ?: return Promise.resolved(LocalNetworkPermission.DENIED)
    val promise = Promise<LocalNetworkPermission>()
    main.post {
      activity.requestPermissions(arrayOf(permission), REQUEST) { code, _, results ->
        if (code != REQUEST) return@requestPermissions false
        promise.resolve(if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED) LocalNetworkPermission.GRANTED else LocalNetworkPermission.DENIED)
        true
      }
    }
    return promise
  }

  private companion object {
    const val REQUEST = 4781

    /** Main thread only. Static, so a reloaded JS runtime's hybrid object finds and stops the old one. */
    var browser: NsdBrowser? = null
  }
}
