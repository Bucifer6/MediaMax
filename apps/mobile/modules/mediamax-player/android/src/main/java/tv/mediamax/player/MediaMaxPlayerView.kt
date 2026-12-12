package tv.mediamax.player

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.widget.FrameLayout
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

/**
 * The player view: hosts one engine at a time. With "auto" it starts on ExoPlayer and, when ExoPlayer can't decode
 * or parse the file and `autoSwitch` is on, switches to mpv at the same position (onEngine tells JS). Status is
 * reported a few times a second while playing.
 */
class MediaMaxPlayerView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onStatus by EventDispatcher()
  private val onError by EventDispatcher()
  private val onEngine by EventDispatcher()
  private val onEnd by EventDispatcher()

  private val host = FrameLayout(context)
  private var engine: PlayerEngine? = null
  private var source: PlayerSource? = null
  private var wantEngine = "auto"
  private var hwdec = HwDec.AUTO_SAFE
  private var autoSwitch = true
  private var paused = false
  private var rate = 1.0
  private var volume = 1.0
  private var subsVisible = true
  private var switched = false
  private val main = Handler(Looper.getMainLooper())
  /** Runs only while playing (tick): a video left paused for hours doesn't wake the main thread twice a second. */
  private val ticker = object : Runnable {
    override fun run() {
      if (paused) return
      engine?.let { e -> onStatus(mapOf("state" to "tick", "positionMs" to e.positionMs(), "durationMs" to e.durationMs(), "buffering" to false)) }
      main.postDelayed(this, 500)
    }
  }

  private fun tick(on: Boolean) {
    main.removeCallbacks(ticker)
    if (on && isAttachedToWindow) main.post(ticker)
  }

  init {
    addView(host, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    live.add(this)
  }

  /**
   * The app went to the background (Home on a TV remote): pause now. The JS side sets `paused` too, but with the
   * window hidden that prop change may only reach the view on return, and playback went on behind the home screen.
   */
  fun pauseForBackground() {
    paused = true
    engine?.setPaused(true)
    tick(false)
  }

  companion object {
    /** Views currently on screen, so the module can pause them all when the app goes to the background. */
    val live: MutableSet<MediaMaxPlayerView> = java.util.Collections.newSetFromMap(java.util.WeakHashMap())
  }

  /**
   * React Native lays out its own views only, so a player view added after the first layout (a new engine for a
   * subtitle change or an mpv switch) stayed 0×0: sound, black picture. Measure and lay out the children here.
   */
  private var layoutPending = false

  override fun requestLayout() {
    super.requestLayout()
    // One pass per frame at most (player views ask for layout often, e.g. on every subtitle cue).
    if (layoutPending) return
    layoutPending = true
    post {
      layoutPending = false
      measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY))
      layout(left, top, right, bottom)
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    tick(!paused)
  }

  override fun onDetachedFromWindow() {
    main.removeCallbacks(ticker)
    super.onDetachedFromWindow()
  }

  // ----- props (main thread) -----
  fun setSource(map: Map<String, Any?>?) {
    val uri = map?.get("uri") as? String ?: return
    @Suppress("UNCHECKED_CAST")
    val headers = (map["headers"] as? Map<String, Any?>).orEmpty().mapNotNull { (k, v) -> (v as? String)?.let { k to it } }.toMap()
    @Suppress("UNCHECKED_CAST")
    val subs = (map["subtitles"] as? List<Map<String, Any?>>).orEmpty().mapNotNull { s ->
      (s["uri"] as? String)?.let {
        SubtitleSource(it, s["language"] as? String, s["title"] as? String, s["mimeType"] as? String, s["rawUri"] as? String, s["image"] == true)
      }
    }
    val next = PlayerSource(uri, headers, (map["startMs"] as? Number)?.toLong() ?: 0L, map["title"] as? String, subs)
    val prev = source
    if (next == prev) return
    source = next
    val running = engine
    // The start position may differ too: the app sends where it is now, so a full reload also lands there.
    if (prev != null && running != null && next.copy(subtitles = prev.subtitles, startMs = prev.startMs) == prev) {
      // Only the subtitle files changed: reload them on the engine that's playing (keeping an mpv switch), from here.
      start(running.name, next.copy(startMs = running.positionMs().takeIf { it > 0 } ?: next.startMs))
      return
    }
    switched = false
    start(chooseEngine(), next)
  }

  fun setEngine(name: String?) {
    val n = name ?: "auto"
    if (n == wantEngine) return
    wantEngine = n
    val s = source ?: return
    val keep = engine?.positionMs() ?: s.startMs
    start(chooseEngine(), s.copy(startMs = keep))
  }

  fun setHwdec(v: String?) {
    hwdec = HwDec.of(v)
  }

  fun setAutoSwitch(v: Boolean) {
    autoSwitch = v
  }

  fun setPaused(v: Boolean) {
    paused = v
    engine?.setPaused(v)
    tick(!v)
  }

  fun setRate(v: Double) {
    rate = v
    engine?.setRate(v)
  }

  fun setVolume(v: Double) {
    volume = v
    engine?.setVolume(v)
  }

  fun setSubtitlesVisible(v: Boolean) {
    subsVisible = v
    engine?.setSubtitlesVisible(v)
  }

  fun seekTo(ms: Long) {
    engine?.seekTo(ms)
  }

  fun release() {
    live.remove(this)
    main.removeCallbacks(ticker)
    keepScreenOn = false
    engine?.release()
    engine = null
    host.removeAllViews()
  }

  // ----- engines -----
  private fun chooseEngine(): String = when (wantEngine) {
    "mpv" -> if (MpvSupport.available) "mpv" else "exo"
    else -> "exo"
  }

  private fun start(name: String, s: PlayerSource) {
    engine?.release()
    host.removeAllViews()
    val e = try {
      if (name == "mpv") createMpvEngine(context, listener, hwdec) else ExoEngine(context, listener)
    } catch (err: Throwable) {
      onError(mapOf("message" to (err.message ?: "The player could not start"), "engine" to name))
      if (name == "mpv") ExoEngine(context, listener) else return
    }
    engine = e
    host.addView(e.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    e.setRate(rate)
    e.setVolume(volume)
    e.load(s)
    e.setSubtitlesVisible(subsVisible)
    if (paused) e.setPaused(true)
    onEngine(mapOf("engine" to e.name, "mpvAvailable" to MpvSupport.available))
  }

  // ----- engine events -----
  private val listener = object : EngineListener {
    override fun statusChanged(status: PlayerStatus) {
      // Keep the TV's screensaver / the phone's screen timeout away while the video plays (main thread).
      keepScreenOn = status.state == "playing" || status.state == "loading"
      onStatus(mapOf("state" to status.state, "positionMs" to status.positionMs, "durationMs" to status.durationMs, "buffering" to status.buffering))
    }

    override fun failed(message: String, recoverable: Boolean) {
      val e = engine
      val s = source
      // ExoPlayer can't decode or parse this file: try mpv once, from where we were. Only when the viewer chose
      // "auto", and not for HTTPS when mpv has no CA bundle to verify the server with.
      val mpvCanPlay = s != null && MpvSupport.available && (!s.uri.startsWith("https:", ignoreCase = true) || MpvSupport.httpsReady(context))
      if (recoverable && autoSwitch && wantEngine == "auto" && !switched && e?.name == "exo" && mpvCanPlay && s != null) {
        switched = true
        val at = e.positionMs()
        main.post { start("mpv", s.copy(startMs = if (at > 0) at else s.startMs)) }
        return
      }
      onError(mapOf("message" to message, "engine" to (e?.name ?: "none")))
    }

    override fun ended() {
      onEnd(mapOf<String, Any>())
    }
  }
}
