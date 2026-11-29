package tv.mediamax.media

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.Build
import androidx.tvprovider.media.tv.TvContractCompat
import androidx.tvprovider.media.tv.WatchNextProgram

/**
 * Android TV / Google TV home screen "Play Next" (Watch Next) row: Continue watching and Next up from Vibe, each
 * opening the player by deep link. Programs are keyed by the item id (internal provider id), updated in place, and
 * removed when the app sends a list without them (finished, or removed from Continue watching).
 * Needs the Watch Next permission the TV provider grants to every app on Android TV (API 26+).
 */
internal object WatchNext {
  data class Entry(
    val itemId: String,
    val title: String,
    val episodeTitle: String?,
    val season: Int?,
    val episode: Int?,
    val posterUri: String?,
    val positionMs: Long,
    val durationMs: Long,
    val lastWatched: Long,
    /** "continue" (part-watched) or "next" (the next episode). */
    val kind: String,
    val deepLink: String,
  )

  private val supported get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O

  @SuppressLint("RestrictedApi")
  fun sync(context: Context, entries: List<Entry>): Int {
    if (!supported) return 0
    val resolver = context.contentResolver
    val existing = mutableMapOf<String, Long>()
    /** Programs the viewer removed from the row (browsable = 0): never put back. */
    val removed = mutableSetOf<String>()
    try {
      resolver.query(TvContractCompat.WatchNextPrograms.CONTENT_URI, arrayOf(TvContractCompat.BaseTvColumns._ID, TvContractCompat.WatchNextPrograms.COLUMN_INTERNAL_PROVIDER_ID, TvContractCompat.WatchNextPrograms.COLUMN_BROWSABLE), null, null, null)?.use { c ->
        while (c.moveToNext()) {
          val id = c.getLong(0)
          val key = c.getString(1) ?: continue
          // Kept out of `existing` so they are never deleted below: the row is what remembers the removal, and
          // deleting it (signed out, or the item left Vibe's lists for a while) would let the program come back.
          if (c.getInt(2) == 0) removed.add(key) else existing[key] = id
        }
      }
    } catch (_: Exception) {
      return 0 // no TV provider (some Fire TV builds) or no access
    }
    var written = 0
    for (e in entries.take(30)) {
      if (e.itemId in removed) continue
      val builder = WatchNextProgram.Builder()
        .setType(if (e.season != null) TvContractCompat.WatchNextPrograms.TYPE_TV_EPISODE else TvContractCompat.WatchNextPrograms.TYPE_MOVIE)
        .setWatchNextType(if (e.kind == "next") TvContractCompat.WatchNextPrograms.WATCH_NEXT_TYPE_NEXT else TvContractCompat.WatchNextPrograms.WATCH_NEXT_TYPE_CONTINUE)
        .setLastEngagementTimeUtcMillis(e.lastWatched)
        .setTitle(e.title)
        .setInternalProviderId(e.itemId)
        .setIntentUri(Uri.parse(e.deepLink))
      e.episodeTitle?.let { builder.setEpisodeTitle(it) }
      e.season?.let { builder.setSeasonNumber(it) }
      e.episode?.let { builder.setEpisodeNumber(it) }
      e.posterUri?.let { builder.setPosterArtUri(Uri.parse(it)) }
      if (e.durationMs > 0) {
        builder.setDurationMillis(e.durationMs.coerceAtMost(Int.MAX_VALUE.toLong()).toInt())
        builder.setLastPlaybackPositionMillis(e.positionMs.coerceIn(0, e.durationMs).coerceAtMost(Int.MAX_VALUE.toLong()).toInt())
      }
      val values = builder.build().toContentValues()
      val known = existing.remove(e.itemId)
      try {
        if (known != null) resolver.update(TvContractCompat.buildWatchNextProgramUri(known), values, null, null)
        else resolver.insert(TvContractCompat.WatchNextPrograms.CONTENT_URI, values)
        written++
      } catch (_: Exception) {
        return written // not an Android TV launcher that offers Watch Next
      }
    }
    // Gone from Vibe's lists: off the home screen too.
    for (id in existing.values) {
      try {
        resolver.delete(TvContractCompat.buildWatchNextProgramUri(id), null, null)
      } catch (_: Exception) {
        break
      }
    }
    return written
  }

  /** Takes every Vibe program off the row; programs the viewer removed stay (hidden) so they are never put back. */
  fun clear(context: Context) = sync(context, emptyList())
}
