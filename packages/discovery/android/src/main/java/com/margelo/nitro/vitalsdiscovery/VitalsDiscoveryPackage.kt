package com.margelo.nitro.vitalsdiscovery

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfoProvider

/** Autolinked by React Native; loading it loads the Nitro library, which registers `VitalsDiscovery`. */
class VitalsDiscoveryPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? = null

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider { HashMap() }

  companion object {
    init {
      VitalsDiscoveryOnLoad.initializeNative()
    }
  }
}
