' Interface strings. The catalogues are the server / web ones (shared/src/locales/*.ts), copied as JSON into
' pkg:/locales/<code>.json by build.mjs with only the keys this channel uses. MainScene loads the user's language
' (UserPreferences.uiLanguage, else the Roku's language, else English) into m.global.strings.
'
'   i18n("nav.search", "Search")
'   i18n("home.row.because", "Because you watched {title}", { title: "Alien" })
'   i18n("common.items", "{count} items", { count: 3 })      ' plural catalogue entries pick their form by {count}
'
' The English text next to the key is the fallback for a key the catalogue lacks (also when the build had no catalogues).

function i18n(key as string, fallback = "" as string, vars = invalid as dynamic) as string
    strings = i18nStrings()
    text = invalid
    if strings <> invalid and key <> "" then text = strings.Lookup(key)
    if text <> invalid and GetInterface(text, "ifAssociativeArray") <> invalid then text = pluralText(text, vars)
    if not isNonEmptyString(text) then text = fallback
    if vars <> invalid then text = fillVars(text, vars)
    return text
end function

' The catalogue, cached per component (node field reads copy the whole AA); refreshed when the language changes.
function i18nStrings() as dynamic
    version = m.global.stringsVersion
    if m.i18nCache = invalid or m.i18nVersion <> version
        m.i18nCache = m.global.strings
        m.i18nVersion = version
    end if
    return m.i18nCache
end function

function i18nLang() as string
    lang = m.global.uiLanguage
    if not isNonEmptyString(lang) then return "en"
    return lang
end function

' Plural forms keyed by CLDR category (one / few / other), chosen by vars.count.
function pluralText(forms as object, vars as dynamic) as dynamic
    n = 0
    if vars <> invalid then n = toInt(getOr(vars, "count", 0))
    category = pluralCategory(i18nLang(), n)
    text = forms.Lookup(category)
    if text = invalid then text = forms.Lookup("other")
    return text
end function

' The plural rules of the languages Vibe ships (shared/src/i18n.ts basicPlural).
function pluralCategory(lang as string, n as integer) as string
    if n = 1 or (n = 0 and Left(lang, 2) = "fr") then return "one"
    if Left(lang, 2) = "ro" and (n = 0 or ((n mod 100) >= 1 and (n mod 100) <= 19)) then return "few"
    return "other"
end function

' Replace {name} placeholders with values from vars (numbers become text; unknown placeholders stay as they are).
function fillVars(text as string, vars as object) as string
    if Instr(1, text, "{") = 0 then return text
    re = CreateObject("roRegex", "\{(\w+)\}", "")
    out = text
    for each match in re.MatchAll(text)
        name = match[1]
        v = vars.Lookup(name)
        if v <> invalid
            s = ""
            if GetInterface(v, "ifString") <> invalid
                s = v
            else if isNumber(v)
                s = toInt(v).ToStr()
            end if
            out = out.Replace("{" + name + "}", s)
        end if
    end for
    return out
end function

' Load a catalogue: { code, strings } for the first of `code`, "en" that has a file.
function loadCatalog(code as string) as object
    for each c in [code, "en"]
        if isNonEmptyString(c)
            text = ReadAsciiFile("pkg:/locales/" + c + ".json")
            if text <> invalid and text <> ""
                data = ParseJson(text)
                if data <> invalid and GetInterface(data, "ifAssociativeArray") <> invalid then return { code: c, strings: data }
            end if
        end if
    end for
    return { code: "en", strings: {} }
end function

' The language to show: the user's choice, else the Roku's ("fr_CA" → "fr"), else English.
function resolveUiLanguage(choice as dynamic) as string
    supported = ["en", "ro", "es", "fr", "it"]
    if isNonEmptyString(choice)
        for each s in supported
            if s = LCase(choice) then return s
        end for
    end if
    device = LCase(Left(CreateObject("roDeviceInfo").GetCurrentLocale(), 2))
    for each s in supported
        if s = device then return s
    end for
    return "en"
end function
