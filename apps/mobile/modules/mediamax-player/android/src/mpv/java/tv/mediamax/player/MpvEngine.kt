package tv.mediamax.player

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.View
import dev.jdtech.mpv.MPVLib
import java.io.File

/** Built with libmpv (VIBE_MPV not 0); libmpv itself needs Android 8.0 (API 26) or newer. */
internal object MpvSupport {
  val available: Boolean get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O

  private const val BEGIN = "-----BEGIN CERTIFICATE-----"
  private const val END = "-----END CERTIFICATE-----"
  private var caTried = false
  private var ca: File? = null

  /**
   * libmpv's TLS stack has no access to Android's trust store, so with tls-verify on every HTTPS server fails unless
   * mpv gets a CA bundle file. Built once per process from the system CA certificates (one PEM per file; the
   * updatable Conscrypt copy on Android 14+, else /system). Null when they can't be read: HTTPS then stays on ExoPlayer.
   */
  @Synchronized
  fun caFile(context: Context): File? {
    if (caTried) return ca
    caTried = true
    ca = try {
      val certs = listOf("/apex/com.android.conscrypt/cacerts", "/system/etc/security/cacerts")
        .firstNotNullOfOrNull { d -> File(d).listFiles()?.filter { it.isFile }?.takeIf { it.isNotEmpty() } }
      if (certs == null) null else {
        val out = File(context.cacheDir, "mpv-cacert.pem")
        var n = 0
        out.bufferedWriter().use { w ->
          for (f in certs) {
            val t = try { f.readText() } catch (ignored: Throwable) { continue }
            val b = t.indexOf(BEGIN)
            val e = if (b >= 0) t.indexOf(END, b) else -1
            if (e < 0) continue
            w.write(t, b, e + END.length - b)
            w.newLine()
            n++
          }
        }
        if (n > 0) out else null
      }
    } catch (ignored: Throwable) {
      null
    }
    return ca
  }

  /** mpv can verify HTTPS servers (a CA bundle is available). */
  fun httpsReady(context: Context): Boolean = available && caFile(context) != null
}

/**
 * libmpv engine: plays what Media3 can't (or the viewer prefers mpv for): every container FFmpeg reads, ASS/SSA with
 * full libass styling and fonts, PGS / VobSub / DVB bitmap subtitles, all drawn by mpv itself, so the server never
 * has to burn subtitles in. Hardware decoding follows the viewer's choice (auto-safe, MediaCodec copy / direct,
 * software). mpv calls back on its own thread; everything here is posted to the main thread.
 */
internal class MpvEngine(context: Context, private val listener: EngineListener, private val hwdec: HwDec) : PlayerEngine, MPVLib.EventObserver {
  override val name = "mpv"

  private val main = Handler(Looper.getMainLooper())
  private val surface = SurfaceView(context)
  override val view: View get() = surface

  private val mpv: MPVLib = MPVLib.create(context.applicationContext) ?: throw IllegalStateException("libmpv could not start")
  private var pending: PlayerSource? = null
  private var attached = false
  private var released = false
  private var position = 0.0
  private var duration = 0.0
  private var paused = false
  private var buffering = true
  private var ended = false
  private var subsVisible = true
  /** Sidecar subtitles to add once the file is loaded (sub-add fails before that). */
  private var pendingSubs: List<SubtitleSource> = emptyList()

  private val holder = object : SurfaceHolder.Callback {
    override fun surfaceCreated(h: SurfaceHolder) {
      if (released) return
      mpv.attachSurface(h.surface)
      mpv.setOptionString("force-window", "yes")
      mpv.setOptionString("vo", "gpu")
      attached = true
      pending?.let { start(it) }
      pending = null
    }

    override fun surfaceChanged(h: SurfaceHolder, format: Int, width: Int, height: Int) {
      if (!released) mpv.setPropertyString("android-surface-size", "${width}x$height")
    }

    override fun surfaceDestroyed(h: SurfaceHolder) {
      if (released) return
      mpv.setPropertyString("vo", "null")
      mpv.setOptionString("force-window", "no")
      mpv.detachSurface()
      attached = false
    }
  }

  init {
    mpv.setOptionString("config", "no")
    mpv.setOptionString("gpu-context", "android")
    mpv.setOptionString("opengl-es", "yes")
    mpv.setOptionString("hwdec", hwdec.mpv)
    mpv.setOptionString("hwdec-codecs", "h264,hevc,mpeg4,mpeg2video,vp8,vp9,av1")
    mpv.setOptionString("ao", "audiotrack,opensles")
    mpv.setOptionString("tls-verify", "yes")
    MpvSupport.caFile(context)?.let { mpv.setOptionString("tls-ca-file", it.absolutePath) }
    mpv.setOptionString("input-default-bindings", "no")
    mpv.setOptionString("cache", "yes")
    mpv.setOptionString("demuxer-max-bytes", "${64 * 1024 * 1024}")
    mpv.setOptionString("demuxer-max-back-bytes", "${32 * 1024 * 1024}")
    mpv.setOptionString("sub-auto", "no")
    mpv.setOptionString("keep-open", "yes")
    mpv.init()
    mpv.addObserver(this)
    mpv.observeProperty("time-pos", MPVLib.MpvFormat.MPV_FORMAT_DOUBLE)
    mpv.observeProperty("duration", MPVLib.MpvFormat.MPV_FORMAT_DOUBLE)
    mpv.observeProperty("pause", MPVLib.MpvFormat.MPV_FORMAT_FLAG)
    mpv.observeProperty("paused-for-cache", MPVLib.MpvFormat.MPV_FORMAT_FLAG)
    mpv.observeProperty("eof-reached", MPVLib.MpvFormat.MPV_FORMAT_FLAG)
    surface.holder.addCallback(holder)
  }

  private fun start(source: PlayerSource) {
    // Request headers for every HTTP request mpv / FFmpeg makes (one "Key: value" per entry).
    mpv.setOptionString("http-header-fields", source.headers.entries.joinToString(",") { "${it.key}: ${it.value.replace(",", "\\,")}" })
    if (source.startMs > 0) mpv.setOptionString("start", "${source.startMs / 1000.0}")
    source.title?.let { mpv.setOptionString("force-media-title", it) }
    pendingSubs = source.subtitles
    mpv.command(arrayOf("loadfile", source.uri))
  }

  private fun addSubtitles() {
    val subs = pendingSubs
    pendingSubs = emptyList()
    for (s in subs) {
      // The original format (ASS with libass styling, PGS …) when the server has it; else its WebVTT / SRT.
      mpv.command(arrayOf("sub-add", s.rawUri ?: s.uri, "select", s.title ?: "", s.language ?: ""))
    }
    mpv.setPropertyBoolean("sub-visibility", subsVisible)
  }

  override fun load(source: PlayerSource) {
    ended = false
    buffering = true
    if (source.startMs > 0L) position = source.startMs / 1000.0
    if (attached) start(source) else pending = source
    report()
  }

  override fun setPaused(paused: Boolean) {
    if (!released) mpv.setPropertyBoolean("pause", paused)
  }

  override fun seekTo(ms: Long) {
    if (!released) mpv.command(arrayOf("seek", "${ms.coerceAtLeast(0) / 1000.0}", "absolute"))
  }

  override fun setRate(rate: Double) {
    if (!released) mpv.setPropertyDouble("speed", rate.coerceIn(0.25, 4.0))
  }

  override fun setVolume(volume: Double) {
    if (!released) mpv.setPropertyInt("volume", (volume.coerceIn(0.0, 1.0) * 100).toInt())
  }

  override fun setSubtitlesVisible(visible: Boolean) {
    subsVisible = visible
    if (!released) mpv.setPropertyBoolean("sub-visibility", visible)
  }

  override fun positionMs(): Long = (position * 1000).toLong()

  override fun durationMs(): Long = (duration * 1000).toLong()

  override fun release() {
    if (released) return
    released = true
    surface.holder.removeCallback(holder)
    mpv.removeObserver(this)
    if (attached) mpv.detachSurface()
    mpv.destroy()
  }

  private fun report() {
    val state = when {
      ended -> "ended"
      buffering && !paused -> "loading"
      paused -> "paused"
      else -> "playing"
    }
    listener.statusChanged(PlayerStatus(state, positionMs(), durationMs(), buffering))
  }

  // ----- mpv events (mpv's thread → main) -----
  override fun eventProperty(property: String) {}
  override fun eventProperty(property: String, value: Long) {}
  override fun eventProperty(property: String, value: String) {}

  override fun eventProperty(property: String, value: Double) {
    main.post {
      if (released) return@post
      when (property) {
        // mpv sends time-pos on every frame: tell JS once a second (a seek while paused shows too); the view's
        // ticker sends the exact position twice a second while playing.
        "time-pos" -> {
          val second = value.toLong() != position.toLong()
          position = value
          if (!second) return@post
        }
        "duration" -> duration = value
      }
      report()
    }
  }

  override fun eventProperty(property: String, value: Boolean) {
    main.post {
      if (released) return@post
      when (property) {
        "pause" -> paused = value
        "paused-for-cache" -> buffering = value
        "eof-reached" -> if (value && !ended) {
          ended = true
          report()
          listener.ended()
          return@post
        }
      }
      report()
    }
  }

  override fun event(eventId: Int) {
    main.post {
      if (released) return@post
      when (eventId) {
        MPVLib.MpvEvent.MPV_EVENT_PLAYBACK_RESTART, MPVLib.MpvEvent.MPV_EVENT_FILE_LOADED -> {
          if (eventId == MPVLib.MpvEvent.MPV_EVENT_FILE_LOADED) addSubtitles()
          buffering = false
          report()
        }
      }
    }
  }

  override fun eventEndFile(reason: Int, error: Int) {
    // reason 4 = error (MPV_END_FILE_REASON_ERROR): nothing could be played.
    if (reason == 4) main.post { if (!released) listener.failed("mpv could not play this file (error $error)", false) }
  }
}

internal fun createMpvEngine(context: Context, listener: EngineListener, hwdec: HwDec): PlayerEngine = MpvEngine(context, listener, hwdec)
