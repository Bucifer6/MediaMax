sub init()
    m.screens = m.top.findNode("screens")
    m.stack = []
    m.toastGroup = m.top.findNode("toastGroup")
    m.toastLabel = m.top.findNode("toastLabel")
    m.toastTimer = m.top.findNode("toastTimer")
    m.toastTimer.observeField("fire", "onToastTimer")
    m.spinner = m.top.findNode("spinner")
    m.spinner.poster.uri = "pkg:/images/spinner.png"
    m.spinner.poster.width = 96
    m.spinner.poster.height = 96
    m.pendingDeepLink = invalid
    m.branding = invalid

    initGlobals()
    applyLanguage(invalid)
    applyThemeToScene()
    startup()
end sub

' Global node fields read by every component and task thread.
sub initGlobals()
    di = CreateObject("roDeviceInfo")
    app = CreateObject("roAppInfo")
    name = di.GetFriendlyName()
    if not isNonEmptyString(name) then name = "Roku " + di.GetModelDisplayName()
    settings = loadSettings()
    m.global.addFields({
        ' The scene itself, for components whose init() runs before they are attached (getScene() is invalid there).
        scene: m.top,
        serverUrl: regRead("serverUrl"),
        serverName: regRead("serverName", "Vibe"),
        token: regRead("token"),
        user: {},
        features: {},
        deviceId: di.GetChannelClientId(),
        deviceName: name,
        appVersion: app.GetVersion(),
        settings: settings,
        deviceProfile: buildDeviceProfile(settings),
        ' Branding (GET /branding): theme colours (Theme.brs), logos, feature flags and themes the user may pick.
        theme: vibeTheme(),
        brandLogo: "pkg:/images/logo.png",
        brandLogoWide: "",
        allowUserThemes: false,
        themeChoices: [],
        ' Interface language (I18n.brs).
        uiLanguage: "en",
        strings: {},
        stringsVersion: 0
    })
end sub

function loadSettings() as object
    return {
        maxBitrate: toInt(regRead("maxBitrate", "0")),
        subtitleMode: regRead("subtitleMode", "auto"),
        autoplayNext: regRead("autoplayNext", "true") = "true"
    }
end function

' Launch: no server → address screen; a saved token → check it (GET /auth/me) and continue; otherwise sign in.
sub startup()
    if not isNonEmptyString(m.global.serverUrl)
        showScreen("ServerScreen", {}, true)
        return
    end if
    m.top.loading = true
    apiCall("GET", "/system/info", invalid, "onStartupInfo")
end sub

sub onStartupInfo(event as object)
    res = apiResult(event)
    if not res.ok
        m.top.loading = false
        showScreen("ServerScreen", { error: i18n("roku.cantReach", "Couldn't reach {server}.", { server: m.global.serverUrl }) + " " + res.error }, true)
        return
    end if
    m.global.features = getOr(res.data, "features", {})
    m.global.serverName = getOr(res.data, "name", "Vibe")
    regWrite("serverName", m.global.serverName)
    ' Branding is public: the sign-in screens already show the server's colours and logo.
    apiCall("GET", "/branding", invalid, "onStartupBranding")
end sub

sub onStartupBranding(event as object)
    res = apiResult(event)
    if res.ok and res.data <> invalid and GetInterface(res.data, "ifAssociativeArray") <> invalid then setBranding(res.data)
    if not isNonEmptyString(m.global.token)
        m.top.loading = false
        showScreen("SignInScreen", {}, true)
        return
    end if
    apiCall("GET", "/auth/me", invalid, "onStartupMe")
end sub

sub onStartupMe(event as object)
    res = apiResult(event)
    m.top.loading = false
    if res.ok
        setUser(res.data)
        afterSignIn(true)
    else if res.status = 401 or res.status = 403
        clearToken()
        showScreen("SignInScreen", { error: i18n("roku.sessionEnded", "Your session has ended. Please sign in again.") }, true)
    else
        showScreen("ServerScreen", { error: res.error }, true)
    end if
end sub

' Account with profiles → "Who's watching?" (at launch and after sign-in), otherwise Home.
sub afterSignIn(atLaunch as boolean)
    user = m.global.user
    hasProfiles = toInt(getOr(user, "profileCount", 0)) > 0 or isNonEmptyString(getOr(user, "parentUserId", invalid))
    if hasProfiles
        showScreen("ProfileScreen", { atLaunch: atLaunch }, true)
    else
        showScreen("HomeScreen", {}, true)
    end if
end sub

sub onSignedIn()
    data = m.top.signedIn
    if data = invalid or not isNonEmptyString(data.token) then return
    m.global.token = data.token
    regWrite("token", data.token)
    if data.user <> invalid then setUser(data.user)
    if getOr(data, "profileChosen", false) = true
        showScreen("HomeScreen", {}, true)
    else
        afterSignIn(false)
    end if
end sub

sub clearToken()
    audio = m.top.findNode("audioService")
    if audio <> invalid then audio.command = { action: "stop" }
    m.global.token = ""
    m.global.user = {}
    regDelete("token")
    applyUserLook()
end sub

' ------------------------------------------------------------------ user, branding, theme, language

' A signed-in user (GET /auth/me, sign-in, profile switch, PATCH /auth/me): their theme, language and the playback
' settings stored with the account (Settings writes them back with PATCH /auth/me).
sub setUser(user as object)
    m.global.user = user
    prefs = getOr(user, "preferences", {})
    s = m.global.settings
    changed = false
    if prefs.DoesExist("maxBitrate")
        mb = getOr(prefs, "maxBitrate", invalid)
        v = 0
        if isNumber(mb) then v = Int(mb)
        if v <> s.maxBitrate
            s.maxBitrate = v
            changed = true
        end if
    end if
    mode = getOr(prefs, "subtitleMode", "")
    if isNonEmptyString(mode) and mode <> s.subtitleMode
        s.subtitleMode = mode
        changed = true
    end if
    auto = getOr(prefs, "autoplayNext", invalid)
    if type(auto) = "Boolean" or type(auto) = "roBoolean"
        if auto <> s.autoplayNext
            s.autoplayNext = auto
            changed = true
        end if
    end if
    if changed
        regWrite("maxBitrate", toInt(s.maxBitrate).ToStr())
        regWrite("subtitleMode", s.subtitleMode)
        if s.autoplayNext then regWrite("autoplayNext", "true") else regWrite("autoplayNext", "false")
        m.global.settings = s
        m.global.deviceProfile = buildDeviceProfile(s)
    end if
    applyUserLook()
end sub

' Settings changed the user's theme or language: apply it and rebuild the screens (Home, then the screen asked for).
sub onUserUpdated()
    data = m.top.userUpdated
    if data = invalid or data.user = invalid then return
    before = getOr(m.global.theme, "id", "") + "|" + m.global.uiLanguage
    setUser(data.user)
    after = getOr(m.global.theme, "id", "") + "|" + m.global.uiLanguage
    if before <> after and isNonEmptyString(getOr(data, "reopen", ""))
        showScreen("HomeScreen", {}, true)
        showScreen(data.reopen, {}, false)
    end if
end sub

sub setBranding(b as object)
    m.branding = b
    if isNonEmptyString(getOr(b, "serverName", ""))
        m.global.serverName = b.serverName
        regWrite("serverName", b.serverName)
    end if
    features = getOr(b, "features", invalid)
    if features <> invalid and GetInterface(features, "ifAssociativeArray") <> invalid then m.global.features = features
    m.global.brandLogo = brandImage(getOr(b, "logoUrl", invalid), "pkg:/images/logo.png")
    m.global.brandLogoWide = brandImage(getOr(b, "logoWideUrl", invalid), "")
    m.global.allowUserThemes = getOr(b, "allowUserThemes", false) = true
    choices = []
    for each t in getOr(b, "themes", [])
        choices.Push({ id: getOr(t, "id", ""), name: getOr(t, "name", "") })
    end for
    m.global.themeChoices = choices
    applyUserLook()
end sub

' Roku Posters show PNG and JPEG only (no SVG / WebP): other logos fall back to the stock mark.
function brandImage(url as dynamic, fallback as string) as string
    if not isNonEmptyString(url) then return fallback
    path = LCase(url)
    q = Instr(1, path, "?")
    if q > 0 then path = Left(path, q - 1)
    if Right(path, 4) = ".png" or Right(path, 4) = ".jpg" or Right(path, 5) = ".jpeg" then return absUrl(url)
    return fallback
end function

' The user's theme when the server lets users pick one, else the server's current default (Vibe without branding);
' the user's interface language, else the Roku's.
sub applyUserLook()
    prefs = getOr(m.global.user, "preferences", {})
    applyLanguage(getOr(prefs, "uiLanguage", invalid))
    theme = invalid
    if m.branding <> invalid
        wanted = getOr(m.branding, "defaultThemeId", "")
        own = getOr(prefs, "themeId", "")
        if getOr(m.branding, "allowUserThemes", false) = true and isNonEmptyString(own) then wanted = own
        for each t in getOr(m.branding, "themes", [])
            if getOr(t, "id", "") = wanted then theme = t
        end for
        if theme = invalid
            for each t in getOr(m.branding, "themes", [])
                if getOr(t, "id", "") = getOr(m.branding, "defaultThemeId", "") then theme = t
            end for
        end if
    end if
    if theme = invalid then m.global.theme = vibeTheme() else m.global.theme = themeFromApi(theme)
    applyThemeToScene()
end sub

sub applyLanguage(choice as dynamic)
    code = resolveUiLanguage(choice)
    if code = m.global.uiLanguage and m.global.stringsVersion > 0 then return
    cat = loadCatalog(code)
    m.global.strings = cat.strings
    m.global.uiLanguage = cat.code
    m.global.stringsVersion = m.global.stringsVersion + 1
end sub

' Scene-level UI and the system dialogs / keyboards (RSGPalette) in the theme's colours.
sub applyThemeToScene()
    m.top.findNode("background").color = themeColor("background")
    m.top.backgroundColor = themeColor("background")
    m.top.findNode("toastBg").blendColor = themeColor("surfaceAlt", "F2")
    m.toastLabel.color = themeColor("text")
    m.spinner.poster.blendColor = themeColor("primary")
    palette = CreateObject("roSGNode", "RSGPalette")
    palette.colors = {
        DialogBackgroundColor: themeColor("surface"),
        DialogItemColor: themeColor("text"),
        DialogTextColor: themeColor("text"),
        DialogFocusColor: themeColor("text"),
        DialogFocusItemColor: themeColor("background"),
        DialogSecondaryTextColor: themeColor("textMuted"),
        DialogSecondaryItemColor: themeColor("primary"),
        DialogInputFieldColor: themeColor("surfaceAlt"),
        DialogKeyboardColor: themeColor("surfaceAlt"),
        DialogFootprintColor: themeColor("border")
    }
    m.top.palette = palette
end sub

sub onSignedOut()
    clearToken()
    showScreen("SignInScreen", {}, true)
end sub

' ------------------------------------------------------------------ navigation

sub onNavigate()
    nav = m.top.navigate
    if nav = invalid or not isNonEmptyString(nav.screen) then return
    params = nav.params
    if params = invalid then params = {}
    showScreen(nav.screen, params, false)
end sub

sub onResetTo()
    nav = m.top.resetTo
    if nav = invalid or not isNonEmptyString(nav.screen) then return
    params = nav.params
    if params = invalid then params = {}
    showScreen(nav.screen, params, true)
end sub

sub showScreen(name as string, params as object, reset as boolean)
    if reset
        ' e.g. linked from a phone while the password keyboard is still open
        if m.top.dialog <> invalid then m.top.dialog.close = true
        while m.stack.Count() > 0
            closeTop()
        end while
    else if m.stack.Count() > 0
        top = m.stack.Peek()
        top.visible = false
    end if
    screen = CreateObject("roSGNode", name)
    if screen = invalid
        print "Vibe: unknown screen "; name
        return
    end if
    m.screens.appendChild(screen)
    m.stack.Push(screen)
    screen.params = params
    screen.setFocus(true)
    if name = "HomeScreen" and m.pendingDeepLink <> invalid then handleDeepLink()
end sub

sub closeTop()
    screen = m.stack.Pop()
    if screen = invalid then return
    screen.closing = true
    m.screens.removeChild(screen)
end sub

sub onGoBack()
    goBackOne()
end sub

function goBackOne() as boolean
    if m.stack.Count() <= 1 then return false
    closeTop()
    top = m.stack.Peek()
    top.visible = true
    top.setFocus(true)
    top.resumed = true
    return true
end function

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "back"
        if goBackOne() then return true
        ' Root screen: let the OS close the channel.
        m.top.exitChannel = true
        return true
    end if
    return false
end function

sub onBackgroundRequest()
    r = m.top.backgroundRequest
    if r = invalid or not isNonEmptyString(r.path) then return
    task = CreateObject("roSGNode", "ApiTask")
    if m.bgSeq = invalid then m.bgSeq = 0
    if m.bgTasks = invalid then m.bgTasks = {}
    m.bgSeq = m.bgSeq + 1
    id = "bg" + m.bgSeq.ToStr()
    ' The token and the server it belongs to travel together: the request may run after a sign-out or a server change.
    followUp = r.followUp
    if followUp <> invalid
        followUp["token"] = m.global.token
        followUp["baseUrl"] = m.global.serverUrl
    end if
    task.request = { id: id, method: r.method, path: r.path, body: r.body, followUp: followUp, token: m.global.token, baseUrl: m.global.serverUrl }
    task.observeField("response", "onBackgroundDone")
    m.bgTasks[id] = task
    task.control = "RUN"
end sub

sub onBackgroundDone(event as object)
    res = event.getData()
    if res <> invalid and res.id <> invalid and m.bgTasks <> invalid then m.bgTasks.Delete(res.id)
end sub

' ------------------------------------------------------------------ app-wide UI

sub onToast()
    if not isNonEmptyString(m.top.toast) then return
    m.toastLabel.text = m.top.toast
    m.toastGroup.visible = true
    m.toastTimer.control = "stop"
    m.toastTimer.control = "start"
end sub

sub onToastTimer()
    m.toastGroup.visible = false
end sub

sub onLoading()
    m.spinner.visible = m.top.loading
    if m.top.loading then m.spinner.control = "start" else m.spinner.control = "stop"
end sub

' ------------------------------------------------------------------ deep links

sub onDeepLink()
    m.pendingDeepLink = m.top.deepLink
    ' Signed in already (Home is on the stack): open it now; otherwise after Home is shown.
    if m.stack.Count() > 0 and m.stack[0].subtype() = "HomeScreen" then handleDeepLink()
end sub

sub handleDeepLink()
    link = m.pendingDeepLink
    m.pendingDeepLink = invalid
    if link = invalid or not isNonEmptyString(link.contentId) then return
    mediaType = LCase(getOr(link, "mediaType", ""))
    if mediaType = "live"
        showScreen("PlayerScreen", { channelId: link.contentId }, false)
    else if mediaType = "movie" or mediaType = "episode" or mediaType = "shortformvideo"
        showScreen("PlayerScreen", { itemId: link.contentId }, false)
    else
        showScreen("DetailScreen", { itemId: link.contentId }, false)
    end if
end sub
