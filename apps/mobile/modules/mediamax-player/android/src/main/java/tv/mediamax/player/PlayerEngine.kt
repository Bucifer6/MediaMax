package tv.mediamax.player

import android.view.View

/** What the view needs from an engine (ExoPlayer or libmpv). All calls happen on the main thread. */
internal interface PlayerEngine {
  val name: String
  /** The view the engine draws into (added to the player view by the caller). */
  val view: View
  fun load(source: PlayerSource)
  fun setPaused(paused: Boolean)
  fun seekTo(ms: Long)
  fun setRate(rate: Double)
  fun setVolume(volume: Double)
  /** Show / hide the side-loaded subtitles without reloading the stream. */
  fun setSubtitlesVisible(visible: Boolean)
  fun positionMs(): Long
  fun durationMs(): Long
  fun release()
}

/** Status reported to JS (onStatus). */
internal data class PlayerStatus(
  val state: String, // idle | loading | playing | paused | ended
  val positionMs: Long,
  val durationMs: Long,
  val buffering: Boolean,
)

internal interface EngineListener {
  fun statusChanged(status: PlayerStatus)
  fun failed(message: String, recoverable: Boolean)
  fun ended()
}

/**
 * A stream: URL, request headers, where to start, and sidecar subtitle files. ExoPlayer side-loads `uri` (the server's
 * WebVTT / SRT, skipped for bitmap tracks); mpv loads `rawUri` (the original format: ASS, PGS …) when there is one.
 */
internal data class PlayerSource(
  val uri: String,
  val headers: Map<String, String>,
  val startMs: Long,
  val title: String?,
  val subtitles: List<SubtitleSource>,
)

internal data class SubtitleSource(
  val uri: String,
  val language: String?,
  val title: String?,
  val mimeType: String?,
  val rawUri: String? = null,
  val image: Boolean = false,
)

/** Hardware decoding: auto-safe (MediaCodec where known-good), hw-copy, hw-direct (zero-copy), sw (software only). */
internal enum class HwDec(val mpv: String) {
  AUTO_SAFE("auto-safe"), HW_COPY("mediacodec-copy"), HW_DIRECT("mediacodec"), SW("no");

  companion object {
    fun of(v: String?): HwDec = when (v) {
      "hw-copy" -> HW_COPY
      "hw-direct" -> HW_DIRECT
      "sw" -> SW
      else -> AUTO_SAFE
    }
  }
}
