package tv.mediamax.player

import android.content.Context
import android.net.Uri
import android.view.View
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView

/**
 * Media3 engine: the default. Hardware decoders first with software fallback (DefaultRenderersFactory's extension
 * mode picks up the FFmpeg audio decoder when the app bundles it), request headers on every HTTP request, WebVTT / SRT
 * sidecars side-loaded. Frame-rate switching is left to MediaMaxMedia's DisplayMatch, as with expo-video.
 */
@OptIn(UnstableApi::class)
internal class ExoEngine(context: Context, private val listener: EngineListener) : PlayerEngine {
  override val name = "exo"

  private val playerView = PlayerView(context).apply {
    useController = false
    resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
    setKeepContentOnPlayerReset(true)
  }
  override val view: View get() = playerView

  private val http = DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true).setUserAgent("Vibe")
  private val dataSource = androidx.media3.datasource.DefaultDataSource.Factory(context, http)
  private val player: ExoPlayer = ExoPlayer.Builder(context)
    .setRenderersFactory(DefaultRenderersFactory(context).setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON).setEnableDecoderFallback(true))
    .setMediaSourceFactory(DefaultMediaSourceFactory(context).setDataSourceFactory(dataSource))
    .setVideoChangeFrameRateStrategy(C.VIDEO_CHANGE_FRAME_RATE_STRATEGY_ONLY_IF_SEAMLESS)
    // A film: take audio focus, so other apps' audio pauses or ducks, and pause on headphone unplug.
    .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
    .setHandleAudioBecomingNoisy(true)
    .build()

  private var unsupportedReported = false

  private val playerListener = object : Player.Listener {
    override fun onPlaybackStateChanged(state: Int) {
      report()
      if (state == Player.STATE_ENDED) listener.ended()
    }

    override fun onIsPlayingChanged(isPlaying: Boolean) = report()

    override fun onPlayerError(error: PlaybackException) {
      // Decoder / format problems are what another engine may handle; network errors aren't.
      // Media3 groups its codes: 3xxx parsing (container / manifest), 4xxx decoding; 2xxx is I/O.
      val recoverable = error.errorCode in 3000..3999 || error.errorCode in 4000..4999
      listener.failed(error.message ?: "Playback failed (${error.errorCodeName})", recoverable)
    }

    override fun onTracksChanged(tracks: Tracks) {
      // Media3 silently deselects tracks no renderer can decode (VC-1, WMV, MPEG-2 on many devices…), which plays as
      // a black picture or silence instead of an error. Treat a video / audio type with no playable track as a
      // decoding failure so "auto" moves to mpv (or the screen offers the standard player).
      if (unsupportedReported) return
      val missing = listOf(C.TRACK_TYPE_VIDEO to "video", C.TRACK_TYPE_AUDIO to "audio")
        .firstOrNull { (type, _) -> tracks.containsType(type) && !tracks.isTypeSupported(type) } ?: return
      unsupportedReported = true
      listener.failed("This device can't decode the ${missing.second} of this file", true)
    }
  }

  init {
    playerView.player = player
    player.addListener(playerListener)
  }

  private fun report() {
    val state = when (player.playbackState) {
      Player.STATE_IDLE -> "idle"
      Player.STATE_BUFFERING -> if (player.playWhenReady) "loading" else "paused"
      Player.STATE_ENDED -> "ended"
      else -> if (player.isPlaying) "playing" else "paused"
    }
    listener.statusChanged(PlayerStatus(state, positionMs(), durationMs(), player.playbackState == Player.STATE_BUFFERING))
  }

  override fun load(source: PlayerSource) {
    http.setDefaultRequestProperties(source.headers)
    // Only text tracks, from the server's WebVTT / SRT url (never the raw ASS file, which isn't WebVTT).
    val subs = source.subtitles.filter { !it.image }.map { s ->
      MediaItem.SubtitleConfiguration.Builder(Uri.parse(s.uri))
        .setMimeType(s.mimeType ?: if (s.uri.contains(".srt")) MimeTypes.APPLICATION_SUBRIP else MimeTypes.TEXT_VTT)
        .setLanguage(s.language)
        .setLabel(s.title)
        .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
        .build()
    }
    unsupportedReported = false
    val item = MediaItem.Builder().setUri(source.uri).setSubtitleConfigurations(subs).build()
    player.setMediaItem(item, source.startMs.coerceAtLeast(0))
    player.prepare()
    player.playWhenReady = true
  }

  override fun setPaused(paused: Boolean) {
    player.playWhenReady = !paused
  }

  override fun seekTo(ms: Long) = player.seekTo(ms.coerceAtLeast(0))

  override fun setRate(rate: Double) {
    player.setPlaybackSpeed(rate.toFloat().coerceIn(0.25f, 4f))
  }

  override fun setVolume(volume: Double) {
    player.volume = volume.toFloat().coerceIn(0f, 1f)
  }

  override fun setSubtitlesVisible(visible: Boolean) {
    player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !visible).build()
  }

  override fun positionMs(): Long = player.currentPosition.coerceAtLeast(0)

  override fun durationMs(): Long = player.duration.takeIf { it != C.TIME_UNSET }?.coerceAtLeast(0) ?: 0

  override fun release() {
    player.removeListener(playerListener)
    playerView.player = null
    player.release()
  }
}
