package com.margelo.nitro.vitalsterminal

import android.os.Handler
import android.os.Looper
import android.view.View
import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip
import com.facebook.react.uimanager.ThemedReactContext

/**
 * The terminal view. React sets props on the main thread; methods arrive from JS, so they hop
 * to the main thread before touching the view.
 */
@DoNotStrip
@Keep
class HybridVitalsTerminal(context: ThemedReactContext) : HybridVitalsTerminalSpec() {
  private val terminal = VitalsTerminalView(context)
  private val main = Handler(Looper.getMainLooper())

  override val view: View = terminal

  override var fontSize: Double = 12.0
    set(value) {
      field = value
      terminal.fontSize = value.toFloat()
    }

  override var theme: TerminalTheme = TerminalTheme("#000000", "#ffffff", "#ffffff", emptyArray())
    set(value) {
      field = value
      terminal.setTheme(value.background, value.foreground, value.cursor, value.palette.toList())
    }

  override var onInput: (data: String) -> Unit = {}
    set(value) {
      field = value
      terminal.onInput = value
    }

  override var onResize: (cols: Double, rows: Double) -> Unit = { _, _ -> }
    set(value) {
      field = value
      terminal.onResize = value
    }

  override fun feed(data: String) {
    main.post { terminal.feed(data) }
  }

  override fun reset() {
    main.post { terminal.reset() }
  }

  override fun scrollToBottom() {
    main.post { terminal.scrollToBottom() }
  }

  override fun focus() {
    main.post { terminal.focusInput() }
  }

  override fun blur() {
    main.post { terminal.blurInput() }
  }

  override fun onDropView() {
    terminal.cleanup()
  }
}
