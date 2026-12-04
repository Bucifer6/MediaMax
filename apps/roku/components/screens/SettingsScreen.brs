' Playback settings (saved on this Roku and in the account: PATCH /auth/me { preferences }), the interface language and
' theme (account preferences, the theme when the server lets users pick one), profile, server and sign-out.
sub init()
    m.list = m.top.findNode("list")
    m.about = m.top.findNode("about")
    m.top.findNode("heading").text = i18n("nav.settings", "Settings")
    m.bitrates = [0, 40000, 20000, 12000, 8000, 4000, 2000]
    m.bitrateLabels = [i18n("web.abr.original", "Original"), "40 Mbps (4K)", "20 Mbps (1080p)", "12 Mbps (1080p)", "8 Mbps (1080p)", "4 Mbps (720p)", "2 Mbps (480p)"]
    m.subModes = ["off", "auto", "default", "forced", "always"]
    m.subLabels = [
        i18n("settings.subtitles.off", "None"),
        i18n("settings.subtitles.auto", "Smart (your subtitle language, else English)"),
        i18n("settings.subtitles.default", "Default (as the file sets them)"),
        i18n("settings.subtitles.forced", "Only forced"),
        i18n("settings.subtitles.always", "Always")
    ]
    ' Languages as they call themselves (shared/src/i18n.ts LOCALES).
    m.languages = [
        { code: "", name: i18n("settings.automatic", "Automatic") },
        { code: "en", name: "English" },
        { code: "ro", name: "Română" },
        { code: "es", name: "Español" },
        { code: "fr", name: "Français" },
        { code: "it", name: "Italiano" }
    ]
    screenInit(m.list)
    m.list.observeField("itemSelected", "onSelected")
    build()
    renderAbout()
end sub

function indexOf(list as object, value as dynamic) as integer
    for i = 0 to list.Count() - 1
        if list[i] = value then return i
    end for
    return 0
end function

function prefs() as object
    return getOr(m.global.user, "preferences", {})
end function

function languageName() as string
    code = getOr(prefs(), "uiLanguage", "")
    if not isNonEmptyString(code) then code = ""
    for each l in m.languages
        if l.code = code then return l.name
    end for
    return m.languages[0].name
end function

function themeName() as string
    wanted = getOr(prefs(), "themeId", "")
    for each t in m.global.themeChoices
        if t.id = wanted then return t.name
    end for
    return i18n("item.default", "Default")
end function

sub build()
    s = m.global.settings
    m.actions = ["bitrate", "subtitles", "autoplay", "language"]
    labels = [
        i18n("settings.streamingQuality", "Streaming quality") + ": " + m.bitrateLabels[indexOf(m.bitrates, s.maxBitrate)],
        i18n("settings.subtitles", "Subtitles") + ": " + m.subLabels[indexOf(m.subModes, s.subtitleMode)],
        i18n("settings.autoplayNextEpisode", "Autoplay next episode") + ": " + onOff(s.autoplayNext),
        i18n("settings.language", "Language") + ": " + languageName()
    ]
    if m.global.allowUserThemes = true and m.global.themeChoices.Count() > 1
        m.actions.Push("theme")
        labels.Push(i18n("settings.theme", "Theme") + ": " + themeName())
    end if
    user = m.global.user
    if toInt(getOr(user, "profileCount", 0)) > 0 or isNonEmptyString(getOr(user, "parentUserId", invalid))
        m.actions.Push("profile")
        labels.Push(i18n("settings.profiles.switchProfile", "Switch profile"))
    end if
    m.actions.Push("server")
    labels.Push(i18n("app.login.changeServer", "Change server"))
    m.actions.Push("signout")
    labels.Push(i18n("settings.signOut", "Sign out"))
    root = CreateObject("roSGNode", "ContentNode")
    for each l in labels
        n = root.createChild("ContentNode")
        n.title = l
    end for
    focused = m.list.itemFocused
    m.list.content = root
    if focused > 0 and focused < labels.Count() then m.list.jumpToItem = focused
end sub

function onOff(v as boolean) as string
    if v then return i18n("settings.security.on", "On")
    return i18n("settings.off", "Off")
end function

sub renderAbout()
    p = m.global.deviceProfile
    di = CreateObject("roDeviceInfo")
    hdr = []
    vr = getOr(p, "videoRange", {})
    if getOr(vr, "dolbyVision", false) = true then hdr.Push("Dolby Vision")
    if getOr(vr, "hdr10Plus", false) = true then hdr.Push("HDR10+")
    if getOr(vr, "hdr10", false) = true then hdr.Push("HDR10")
    if getOr(vr, "hlg", false) = true then hdr.Push("HLG")
    if hdr.Count() = 0 then hdr.Push("SDR")
    lines = [
        i18n("group.server", "Server") + ": " + m.global.serverName,
        m.global.serverUrl,
        i18n("settings.signedInAs", "Signed in as") + ": " + getOr(m.global.user, "displayName", ""),
        "",
        i18n("admin.devices.device", "Device") + ": " + m.global.deviceName + " (" + di.GetModelDisplayName() + ", " + di.GetModel() + ")",
        "Vibe for Roku " + m.global.appVersion,
        "",
        "Plays: " + UCase(p.videoCodecs.Join(", ")) + " up to " + toInt(p.maxHeight).ToStr() + "p",
        i18n("player.stat.range", "Dynamic range") + ": " + hdr.Join(", "),
        i18n("item.audio", "Audio") + ": " + UCase(p.audioCodecs.Join(", ")),
        "Passthrough: " + passthroughText(p),
        i18n("settings.audio.speakers", "Speakers") + ": " + toInt(p.maxAudioChannels).ToStr()
    ]
    m.about.text = lines.Join(Chr(10))
end sub

function passthroughText(p as object) as string
    list = getOr(p, "audioPassthrough", [])
    if list.Count() = 0 then return "none"
    return UCase(list.Join(", "))
end function

sub onSelected()
    action = m.actions[m.list.itemSelected]
    if action = "bitrate"
        showChoiceDialog(i18n("settings.streamingQuality", "Streaming quality"), m.bitrateLabels, "onBitrate")
    else if action = "subtitles"
        showChoiceDialog(i18n("settings.subtitles", "Subtitles"), m.subLabels, "onSubMode")
    else if action = "autoplay"
        s = m.global.settings
        s.autoplayNext = not s.autoplayNext
        saveSettings(s)
    else if action = "language"
        labels = []
        for each l in m.languages
            labels.Push(l.name)
        end for
        showChoiceDialog(i18n("settings.language", "Language"), labels, "onLanguage")
    else if action = "theme"
        labels = []
        for each t in m.global.themeChoices
            labels.Push(t.name)
        end for
        showChoiceDialog(i18n("settings.theme", "Theme"), labels, "onTheme")
    else if action = "profile"
        navigate("ProfileScreen")
    else if action = "server"
        m.scene.resetTo = { screen: "ServerScreen", params: {} }
    else if action = "signout"
        title = i18n("settings.signOutNamed", "Sign out {name}?", { name: m.global.serverName })
        showChoiceDialog(title, [i18n("settings.signOut", "Sign out"), i18n("player.cancel", "Cancel")], "onSignOutConfirm")
    end if
end sub

sub onBitrate(event as object)
    i = event.getData()
    closeDialog()
    if i < 0 or i >= m.bitrates.Count() then return
    s = m.global.settings
    s.maxBitrate = m.bitrates[i]
    saveSettings(s)
end sub

sub onSubMode(event as object)
    i = event.getData()
    closeDialog()
    if i < 0 or i >= m.subModes.Count() then return
    s = m.global.settings
    s.subtitleMode = m.subModes[i]
    saveSettings(s)
end sub

sub onLanguage(event as object)
    i = event.getData()
    closeDialog()
    if i < 0 or i >= m.languages.Count() then return
    code = invalid
    if m.languages[i].code <> "" then code = m.languages[i].code
    savePreferences({ uiLanguage: code })
end sub

sub onTheme(event as object)
    i = event.getData()
    closeDialog()
    choices = m.global.themeChoices
    if i < 0 or i >= choices.Count() then return
    savePreferences({ themeId: choices[i].id })
end sub

' Saved on this Roku straight away and in the account, so the other apps follow (the server keeps preferences it isn't
' sent). 0 = no bitrate cap is null on the server.
sub saveSettings(s as object)
    regWrite("maxBitrate", toInt(s.maxBitrate).ToStr())
    regWrite("subtitleMode", s.subtitleMode)
    if s.autoplayNext then regWrite("autoplayNext", "true") else regWrite("autoplayNext", "false")
    ' Node fields hold copies: write the whole AA back, and rebuild the profile for the new bitrate cap.
    m.global.settings = s
    m.global.deviceProfile = buildDeviceProfile(s)
    build()
    mb = invalid
    if s.maxBitrate > 0 then mb = s.maxBitrate
    savePreferences({ maxBitrate: mb, subtitleMode: s.subtitleMode, autoplayNext: s.autoplayNext })
end sub

sub savePreferences(p as object)
    apiCall("PATCH", "/auth/me", { preferences: p }, "onPreferencesSaved")
end sub

' The account answers with the updated user: MainScene re-applies the language and theme (rebuilding the screens when
' either changed, then reopening Settings).
sub onPreferencesSaved(event as object)
    res = apiResult(event)
    if not res.ok
        showToast(i18n("roku.notSaved", "Couldn't save to your account: {error}", { error: res.error }))
        return
    end if
    if res.data <> invalid and GetInterface(res.data, "ifAssociativeArray") <> invalid
        m.scene.userUpdated = { user: res.data, reopen: "SettingsScreen" }
        build()
    end if
end sub

sub onSignOutConfirm(event as object)
    i = event.getData()
    closeDialog()
    if i <> 0 then return
    ' Revoke the token on the server (best effort), then forget it locally.
    m.scene.backgroundRequest = { method: "POST", path: "/auth/logout", body: {} }
    m.scene.signedOut = true
end sub
