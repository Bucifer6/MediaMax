package tv.mediamax.media

import android.app.Activity
import android.hardware.Sensor
import android.hardware.SensorManager
import android.os.Build
import androidx.annotation.MainThread
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import androidx.window.layout.WindowMetricsCalculator
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import java.lang.ref.WeakReference

/**
 * Which way the fold of a foldable runs through the app's window (Jetpack WindowManager's FoldingFeature), for the fold
 * layout of the player and the sheets (src/player/playerLayout.ts foldLayout, modules/mediamax-media/fold.ts).
 * expo-hinge gives the hinge's state but not its orientation, and the window's aspect can't tell a Galaxy Z Fold5
 * (inner display 1812×2176, the fold splits the short side) from a Pixel Fold (2208×1840, it splits the long side).
 *
 * Observed the way expo-hinge's HingeObserver does it, on the devices it reports a hinge for (a hinge angle sensor,
 * Android 11+). The latest value is cached so `getFold()` answers synchronously; WindowManager reports a folding
 * feature only while the window spans the fold, so it is null on the outer display.
 */
internal class FoldObserver(private val sensorManager: SensorManager?) {
  @Volatile
  var fold: Map<String, Any>? = null
    private set

  private var activity: WeakReference<Activity>? = null
  private var windowLayoutJob: Job? = null

  @MainThread
  fun attach(activity: Activity, scope: CoroutineScope) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || (windowLayoutJob?.isActive == true && this.activity?.get() === activity)) {
      return
    }
    pause()
    if (sensorManager?.getDefaultSensor(Sensor.TYPE_HINGE_ANGLE) == null) {
      return
    }
    this.activity = WeakReference(activity)
    windowLayoutJob = scope.launch {
      WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity).collect { layoutInfo ->
        fold = layoutInfo.displayFeatures.filterIsInstance<FoldingFeature>().firstOrNull()?.let { describe(activity, it) }
      }
    }
  }

  /** Stops observing but keeps the last value, as expo-hinge does; attaching again reports the current one. */
  fun pause() {
    windowLayoutJob?.cancel()
    windowLayoutJob = null
    activity = null
  }

  fun detach() {
    pause()
    fold = null
  }

  /** fold.ts FoldFeature. The window's shape goes with it: after a quarter turn the fold runs the other way. */
  private fun describe(activity: Activity, feature: FoldingFeature): Map<String, Any> {
    val window = WindowMetricsCalculator.getOrCreate().computeCurrentWindowMetrics(activity).bounds
    val vertical = feature.orientation == FoldingFeature.Orientation.VERTICAL
    val centre = if (vertical) feature.bounds.exactCenterX() / window.width() else feature.bounds.exactCenterY() / window.height()
    return mapOf(
      "orientation" to if (vertical) "vertical" else "horizontal",
      "at" to centre.toDouble(),
      "portrait" to (window.height() > window.width()),
    )
  }
}
