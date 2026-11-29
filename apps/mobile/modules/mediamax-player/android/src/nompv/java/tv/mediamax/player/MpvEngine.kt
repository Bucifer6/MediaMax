package tv.mediamax.player

import android.content.Context

/** Built without libmpv (VIBE_MPV=0): the mpv engine is unavailable and the view stays on ExoPlayer. */
internal object MpvSupport {
  val available: Boolean get() = false

  fun httpsReady(context: Context): Boolean = false
}

internal fun createMpvEngine(context: Context, listener: EngineListener, hwdec: HwDec): PlayerEngine =
  throw IllegalStateException("This build of the app has no mpv engine")
