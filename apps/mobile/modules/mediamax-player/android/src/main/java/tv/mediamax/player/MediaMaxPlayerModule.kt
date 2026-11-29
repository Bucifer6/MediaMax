package tv.mediamax.player

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Expo module: the MediaMaxPlayerView and whether this build has the mpv engine. */
class MediaMaxPlayerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("MediaMaxPlayer")

    Function("mpvAvailable") { MpvSupport.available }

    // Home / another app in front: stop playback straight away (see MediaMaxPlayerView.pauseForBackground).
    OnActivityEntersBackground {
      android.os.Handler(android.os.Looper.getMainLooper()).post {
        MediaMaxPlayerView.live.toList().forEach { it.pauseForBackground() }
      }
    }

    View(MediaMaxPlayerView::class) {
      Events("onStatus", "onError", "onEngine", "onEnd")

      Prop("source") { view: MediaMaxPlayerView, source: Map<String, Any?>? -> view.setSource(source) }
      Prop("engine") { view: MediaMaxPlayerView, engine: String? -> view.setEngine(engine) }
      Prop("hwdec") { view: MediaMaxPlayerView, hwdec: String? -> view.setHwdec(hwdec) }
      Prop("autoSwitch") { view: MediaMaxPlayerView, on: Boolean -> view.setAutoSwitch(on) }
      Prop("paused") { view: MediaMaxPlayerView, paused: Boolean -> view.setPaused(paused) }
      Prop("rate") { view: MediaMaxPlayerView, rate: Double -> view.setRate(rate) }
      Prop("subtitlesVisible") { view: MediaMaxPlayerView, on: Boolean -> view.setSubtitlesVisible(on) }
      Prop("volume") { view: MediaMaxPlayerView, volume: Double -> view.setVolume(volume) }

      AsyncFunction("seekTo") { view: MediaMaxPlayerView, ms: Double -> view.seekTo(ms.toLong()) }

      OnViewDestroys { view: MediaMaxPlayerView -> view.release() }
    }
  }
}
