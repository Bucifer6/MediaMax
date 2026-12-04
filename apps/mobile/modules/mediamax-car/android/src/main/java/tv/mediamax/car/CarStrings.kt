package tv.mediamax.car

import android.content.Context
import android.content.res.Configuration
import android.content.res.Resources
import androidx.annotation.StringRes
import java.util.Locale

/**
 * Localised native strings for Android Auto (`strings.xml` in this module's `res/values` and `res/values-ro|es|fr|it`).
 *
 * Language: the app's own language setting (src/i18n), which JS passes with `setLanguage` on start and
 * whenever it changes. It is remembered in SharedPreferences, so a process started only for Android
 * Auto (before React Native runs) still uses it. Without one, or for a language the module has no
 * strings for, Android's normal resource resolution applies (the system / per-app locale, else English).
 */
internal object CarStrings {
  /** Languages with a `values-xx` folder here (English is `values`). Mirrors LOCALES in src/i18n/core.ts. */
  val SUPPORTED = setOf("en", "ro", "es", "fr", "it")

  private const val PREFS = "tv.mediamax.car"
  private const val KEY_LANGUAGE = "language"

  @Volatile private var language: String? = null
  @Volatile private var loaded = false
  private var cached: Pair<String, Resources>? = null

  /** Normalises "fr", "fr-FR" or "fr_FR" to a supported code, or null. */
  fun normalize(code: String?): String? {
    val base = code?.trim()?.lowercase(Locale.ROOT)?.split('-', '_')?.firstOrNull()
    return base?.takeIf { it in SUPPORTED }
  }

  /** Called from JS (any thread). Returns true when the language changed. */
  fun setLanguage(context: Context, code: String?): Boolean {
    val next = normalize(code)
    load(context)
    if (next == language) return false
    language = next
    context.applicationContext
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .apply { if (next == null) remove(KEY_LANGUAGE) else putString(KEY_LANGUAGE, next) }
      .apply()
    return true
  }

  fun get(context: Context, @StringRes id: Int, vararg args: Any): String {
    val res = resources(context)
    return if (args.isEmpty()) res.getString(id) else res.getString(id, *args)
  }

  private fun load(context: Context) {
    if (loaded) return
    synchronized(this) {
      if (loaded) return
      language = normalize(
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_LANGUAGE, null),
      )
      loaded = true
    }
  }

  private fun resources(context: Context): Resources {
    load(context)
    val code = language ?: return context.resources
    synchronized(this) {
      cached?.let { (tag, res) -> if (tag == code) return res }
      val config = Configuration(context.resources.configuration)
      config.setLocale(Locale.forLanguageTag(code))
      val res = context.applicationContext.createConfigurationContext(config).resources
      cached = code to res
      return res
    }
  }
}
