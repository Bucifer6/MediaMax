import Foundation

/// Localised strings for the CarPlay screens that native code fills itself (`Strings/<lang>.lproj/
/// Localizable.strings`, shipped as the pod's `MediaMaxCarStrings` resource bundle). Some of them show
/// before React Native runs (CarPlay-first launch), so they cannot come from src/i18n.
///
/// Language: the app's own setting (src/i18n), which JS passes with `setLanguage` on start and whenever
/// it changes. It is remembered in UserDefaults, so the next CarPlay-first launch uses it before JS
/// runs. Without one, the user's preferred languages for the app (`Locale.preferredLanguages`, which
/// follows iOS's per-app language setting) pick among the bundle's languages, else English.
final class CarStrings: @unchecked Sendable {
  static let shared = CarStrings()

  /// Languages with a `.lproj` in the bundle. Mirrors LOCALES in src/i18n/core.ts.
  static let supported = ["en", "ro", "es", "fr", "it"]

  private static let defaultsKey = "MediaMaxCar.language"
  private static let bundleName = "MediaMaxCarStrings"

  private let lock = NSLock()
  private var language: String?
  private var cache: (code: String, bundle: Bundle)?
  private let resourceBundle: Bundle?

  private init() {
    language = Self.normalize(UserDefaults.standard.string(forKey: Self.defaultsKey))
    // Static framework: the resource bundle is copied into the app, next to the main bundle's
    // resources. With `use_frameworks!` it sits inside the pod's framework instead.
    resourceBundle = [Bundle(for: CarStrings.self), Bundle.main].lazy
      .compactMap { $0.url(forResource: Self.bundleName, withExtension: "bundle") }
      .compactMap { Bundle(url: $0) }
      .first
  }

  /// "fr", "fr-FR" or "fr_FR" → "fr"; nil for languages the bundle does not have.
  static func normalize(_ code: String?) -> String? {
    guard let code else { return nil }
    let base = code.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      .split(whereSeparator: { $0 == "-" || $0 == "_" })
      .first
      .map(String.init)
    guard let base, supported.contains(base) else { return nil }
    return base
  }

  /// From JS (any thread). Returns true when the language changed.
  func setLanguage(_ code: String?) -> Bool {
    let next = Self.normalize(code)
    lock.lock()
    defer { lock.unlock() }
    guard next != language else { return false }
    language = next
    if let next {
      UserDefaults.standard.set(next, forKey: Self.defaultsKey)
    } else {
      UserDefaults.standard.removeObject(forKey: Self.defaultsKey)
    }
    return true
  }

  /// The translation of `key`, or `english` when the bundle or the key is missing.
  func text(_ key: String, _ english: String) -> String {
    guard let bundle = languageBundle() else { return english }
    return bundle.localizedString(forKey: key, value: english, table: "Localizable")
  }

  private func languageBundle() -> Bundle? {
    guard let base = resourceBundle else { return nil }
    lock.lock()
    defer { lock.unlock() }
    let code = language
      ?? Bundle.preferredLocalizations(from: base.localizations, forPreferences: Locale.preferredLanguages)
        .compactMap { Self.normalize($0) }
        .first
      ?? "en"
    if let cached = cache, cached.code == code { return cached.bundle }
    guard let path = base.path(forResource: code, ofType: "lproj"), let bundle = Bundle(path: path) else {
      return nil
    }
    cache = (code, bundle)
    return bundle
  }
}

/// The CarPlay strings native code shows (keys in `Strings/*.lproj/Localizable.strings`).
enum CarText {
  static var mix: String { CarStrings.shared.text("car.mix", "Mix it up") }
  static var radio: String { CarStrings.shared.text("car.radio", "Start radio") }
  static var like: String { CarStrings.shared.text("car.like", "Like") }
  static var unlike: String { CarStrings.shared.text("car.unlike", "Remove like") }
  static var report: String { CarStrings.shared.text("car.report", "Report damaged") }
  static var undoReport: String { CarStrings.shared.text("car.undoReport", "Undo report") }
  static var upNext: String { CarStrings.shared.text("car.upNext", "Up Next") }
  static var starting: String { CarStrings.shared.text("car.starting", "Vibe is starting…") }
  static var loading: String { CarStrings.shared.text("car.loading", "Loading…") }
  static var nothingHere: String { CarStrings.shared.text("car.nothingHere", "Nothing here yet") }
  static var nothingToPlay: String { CarStrings.shared.text("car.nothingToPlay", "Nothing to play yet") }
  static var search: String { CarStrings.shared.text("car.search", "Search") }
  static var somethingWentWrong: String { CarStrings.shared.text("car.somethingWentWrong", "Something went wrong") }
  static var timeout: String { CarStrings.shared.text("car.timeout", "Couldn’t reach your media server") }
  static var disconnected: String { CarStrings.shared.text("car.disconnected", "Disconnected") }
}
