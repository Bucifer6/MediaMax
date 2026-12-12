package tv.mediamax.car

import android.content.Context
import android.content.pm.ApplicationInfo
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaSession

/**
 * Which controllers may browse the user's library through [MediaMaxCarService].
 *
 * The service is exported (Android Auto must bind to it), so any installed app could otherwise read
 * the user's whole library: titles, playlists, listening history. Allowed:
 * * trusted controllers ([MediaSession.ControllerInfo.isTrusted]: this app, the system uid, and apps
 *   holding MEDIA_CONTENT_CONTROL or STATUS_BAR_SERVICE or with an enabled notification listener);
 * * the media hosts in [KNOWN_PACKAGES] (Android Auto, Android Automotive, Assistant, Wear OS,
 *   Bluetooth AVRCP browsing, System UI);
 * * in debuggable builds only, Google's media controller test apps ([DEBUG_PACKAGES]).
 *
 * Everyone else still connects (Media3's guidance is that an unknown package alone is no reason to
 * refuse a connection, and UAMP's PackageValidator pattern answers unknown callers with an empty root
 * rather than no root, so they keep basic transport control), but gets an empty library: an empty
 * root, no children, no items, no search, and of the app's own buttons only seeking (no speed, Mix it
 * up, Start radio or Report damaged). Package names come from the binder's calling uid, so an app
 * cannot pose as another installed package.
 */
@OptIn(UnstableApi::class)
internal object CarControllers {
  private const val TAG = "MediaMaxCar"

  /**
   * Sources: UAMP's allowed_media_browser_callers.xml (Android Auto, Android Auto simulator, Wear OS,
   * Google app, Assistant on Android Automotive OS) and the Android Automotive / AOSP media apps
   * (car media centre, car launcher media card, Bluetooth, System UI).
   */
  val KNOWN_PACKAGES: Set<String> = setOf(
    "com.google.android.projection.gearhead", // Android Auto (phone projection and its in-car Assistant)
    "com.google.android.autosimulator", // Android Auto simulator
    "com.android.car.media", // Android Automotive OS media centre (AOSP)
    "com.google.android.car.media", // Android Automotive OS media centre (Google builds)
    "com.android.car.carlauncher", // Android Automotive OS launcher media card
    "com.google.android.carassistant", // Google Assistant on Android Automotive OS
    "com.google.android.googlequicksearchbox", // Google app: Assistant / Gemini voice requests
    "com.google.android.apps.bard", // Gemini app
    "com.google.android.wearable.app", // Wear OS companion: watch media controls
    "com.google.android.apps.wear.companion", // Wear OS companion (Pixel Watch / newer Wear OS app)
    "com.google.android.bluetooth", // Bluetooth AVRCP on Google builds (Pixel; mainline Bluetooth module)
    "com.android.bluetooth", // Bluetooth AVRCP (car stereos and headsets that browse)
    "com.android.systemui", // media controls, lock screen, playback resumption
  )

  /** Debuggable builds only: Media3's controller test app and Google's Media Controller Test. */
  val DEBUG_PACKAGES: Set<String> = setOf(
    "androidx.media3.testapp.controller",
    "com.example.android.mediacontroller",
  )

  private val refused = HashSet<String>()

  fun isAllowed(context: Context, controller: MediaSession.ControllerInfo): Boolean {
    val pkg = controller.packageName
    if (controller.isTrusted || pkg == context.packageName || pkg in KNOWN_PACKAGES) return true
    return pkg in DEBUG_PACKAGES && (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
  }

  /** Logs a refused package once per process. */
  fun logRefused(controller: MediaSession.ControllerInfo) {
    val pkg = controller.packageName
    val first = synchronized(refused) { refused.add(pkg) }
    if (first) {
      Log.w(TAG, "Not sharing the media library with $pkg (uid ${controller.uid}): not a trusted or known media controller")
    }
  }
}
