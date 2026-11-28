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
  private var switched = false
  private val main = Handler(Looper.getMainLooper())
  private val ticker = object : Runnable {
    override fun run() {
      engine?.let { e -> if (!paused) onStatus(mapOf("state" to "tick", "positionMs" to e.positionMs(), "durationMs" to e.durationMs(), "buffering" to false)) }
      main.postDelayed(this, 500)
    }
  }

  init {
    addView(host, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    main.removeCallbacks(ticker)
    main.post(ticker)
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
      (s["uri"] as? String)?.let { SubtitleSource(it, s["language"] as? String, s["title"] as? String, s["mimeType"] as? String) }
    }
    val next = PlayerSource(uri, headers, (map["startMs"] as? Number)?.toLong() ?: 0L, map["title"] as? String, subs)
    if (next == source) return
    source = next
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
  }

  fun setRate(v: Double) {
    rate = v
    engine?.setRate(v)
  }

  fun setVolume(v: Double) {
    volume = v
    engine?.setVolume(v)
  }

  fun seekTo(ms: Long) {
    engine?.seekTo(ms)
  }

  fun release() {
    main.removeCallbacks(ticker)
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
    if (paused) e.setPaused(true)
    onEngine(mapOf("engine" to e.name, "mpvAvailable" to MpvSupport.available))
  }

  // ----- engine events -----
  private val listener = object : EngineListener {
    override fun statusChanged(status: PlayerStatus) {
      onStatus(mapOf("state" to status.state, "positionMs" to status.positionMs, "durationMs" to status.durationMs, "buffering" to status.buffering))
    }

    override fun failed(message: String, recoverable: Boolean) {
      val e = engine
      val s = source
      // ExoPlayer can't decode or parse this file: try mpv once, from where we were.
      if (recoverable && autoSwitch && !switched && e?.name == "exo" && MpvSupport.available && s != null) {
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
