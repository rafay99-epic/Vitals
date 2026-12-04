package com.margelo.nitro.vitalsterminal

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.ViewManager
import com.margelo.nitro.vitalsterminal.views.HybridVitalsTerminalManager

/** Autolinked by React Native: registers the terminal view and loads its Nitro library. */
class VitalsTerminalPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? = null

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider { HashMap() }

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = listOf(HybridVitalsTerminalManager())

  companion object {
    init {
      VitalsTerminalNitroOnLoad.initializeNative()
    }
  }
}
