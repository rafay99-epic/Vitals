package com.margelo.nitro.vitalstailnet

import android.content.Context
import android.net.ConnectivityManager
import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip
import com.margelo.nitro.NitroModules
import com.margelo.nitro.core.Promise
import dev.vitals.tailnet.Tailnet
import java.io.File

/** Embedded Tailscale node (tsnet) that tunnels the app's Wi-Fi route to the Mac from anywhere. */
@DoNotStrip
@Keep
class HybridVitalsTailnet : HybridVitalsTailnetSpec() {
  private val context: Context
    get() = NitroModules.applicationContext ?: throw Error("No Android context")

  private fun stateDir() = File(context.filesDir, "tailnet")

  /** The default network's interface (wlan0, rmnet_data0, ...), or "" when offline. */
  private fun defaultInterface(): String {
    val connectivity = context.getSystemService(ConnectivityManager::class.java) ?: return ""
    return connectivity.getLinkProperties(connectivity.activeNetwork)?.interfaceName ?: ""
  }

  override fun start(hostname: String): Promise<Unit> = Promise.async {
    val dir = stateDir().apply { mkdirs() }
    Tailnet.start(dir.absolutePath, hostname)
    Tailnet.networkChanged(defaultInterface())
  }

  override fun state(): Promise<String> = Promise.async { Tailnet.state() }

  override fun login(): Promise<Unit> = Promise.async { Tailnet.login() }

  override fun networkChanged(): Promise<Unit> = Promise.async { Tailnet.networkChanged(defaultInterface()) }

  override fun forward(target: String): Promise<Double> = Promise.async { Tailnet.forward(target).toDouble() }

  override fun stop(): Promise<Unit> = Promise.async { Tailnet.stop() }

  override fun signOut(): Promise<Unit> = Promise.async { Tailnet.signOut(stateDir().absolutePath) }
}
