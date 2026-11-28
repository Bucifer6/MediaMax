package tv.mediamax.media

import android.app.Activity
import android.os.Build
import android.view.Display
import kotlin.math.abs

/**
 * Android TV / Fire TV display matching: switch the HDMI output to a refresh rate that is the content's frame rate
 * (or a whole multiple of it) via WindowManager.LayoutParams.preferredDisplayModeId. This is the API Fire OS honours
 * when "Match original frame rate" is on; Google TV / Android TV boxes switch directly. Media3's own
 * VIDEO_CHANGE_FRAME_RATE_STRATEGY_ONLY_IF_SEAMLESS stays on for seamless (VRR / same-rate) changes.
 *
 * Optional resolution matching: also pick the mode whose size is closest to the video's (never smaller than it), so
 * the TV's own upscaler handles e.g. 1080p content on a 4K panel. Off by default: some TVs blank for a few seconds
 * on every resolution change.
 */
internal object DisplayMatch {
  /** Picks the mode; null when the display has none that fits (then nothing changes). */
  fun pick(display: Display, fps: Double, videoWidth: Int = 0, videoHeight: Int = 0, matchResolution: Boolean = false): Display.Mode? {
    if (fps < 10 || fps > 120 || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return null
    val current = display.mode
    val modes = display.supportedModes.toList()
    return pickFrom(
      modes.map { ModeInfo(it.modeId, it.physicalWidth, it.physicalHeight, it.refreshRate.toDouble()) },
      ModeInfo(current.modeId, current.physicalWidth, current.physicalHeight, current.refreshRate.toDouble()),
      fps, videoWidth, videoHeight, matchResolution,
    )?.let { m -> modes.firstOrNull { it.modeId == m.id } }
  }

  /** Plain data so the choice can be unit-tested without a Display. */
  data class ModeInfo(val id: Int, val width: Int, val height: Int, val refresh: Double)

  fun pickFrom(modes: List<ModeInfo>, current: ModeInfo, fps: Double, videoWidth: Int, videoHeight: Int, matchResolution: Boolean): ModeInfo? {
    val sizes = if (matchResolution && videoWidth > 0 && videoHeight > 0) {
      // The smallest mode that still holds the whole picture (a 1080p film → 1080p, a 4K film → 2160p), else the current size.
      val fit = modes.filter { it.width >= videoWidth * 0.95 && it.height >= videoHeight * 0.95 }
        .minByOrNull { it.width.toLong() * it.height }
      listOfNotNull(fit?.let { it.width to it.height }, current.width to current.height).distinct()
    } else listOf(current.width to current.height)
    for ((w, h) in sizes) {
      val sameSize = modes.filter { it.width == w && it.height == h }
      // Strict pass (23.976 ≠ 24), then loose (24 Hz for 23.976 beats 3:2 pulldown at 60 Hz).
      for (tolerance in doubleArrayOf(0.0005, 0.002)) {
        for (multiple in 1..5) {
          val target = fps * multiple
          if (target > 125) break
          sameSize.firstOrNull { abs(it.refresh - target) / target <= tolerance }?.let { return it }
        }
      }
    }
    return null
  }

  /** The mode from before playback changed it, for "start and stop" switching. */
  private var before: Int = 0

  fun match(activity: Activity, fps: Double, videoWidth: Int = 0, videoHeight: Int = 0, matchResolution: Boolean = false): Display.Mode? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return null
    val display = display(activity) ?: return null
    val mode = pick(display, fps, videoWidth, videoHeight, matchResolution) ?: return null
    activity.runOnUiThread {
      val window = activity.window ?: return@runOnUiThread
      val lp = window.attributes
      if (before == 0) before = lp.preferredDisplayModeId
      if (lp.preferredDisplayModeId != mode.modeId) {
        lp.preferredDisplayModeId = mode.modeId
        window.attributes = lp
      }
    }
    return mode
  }

  /**
   * Playback ended. "start" mode keeps the switched mode (no second blank screen when the next episode starts);
   * "start-stop" puts the display back the way it was.
   */
  fun reset(activity: Activity, keep: Boolean = false) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
    val restore = before
    before = 0
    if (keep) return
    activity.runOnUiThread {
      val window = activity.window ?: return@runOnUiThread
      val lp = window.attributes
      if (lp.preferredDisplayModeId != restore) {
        lp.preferredDisplayModeId = restore
        window.attributes = lp
      }
    }
  }

  @Suppress("DEPRECATION")
  private fun display(activity: Activity): Display? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) activity.display else activity.windowManager.defaultDisplay
}
