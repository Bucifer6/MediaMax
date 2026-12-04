sub init()
    m.grid = m.top.findNode("grid")
    m.error = m.top.findNode("error")
    m.top.findNode("heading").text = i18n("web.login.whosWatching", "Who's watching?")
    m.profiles = []
    m.avatarColors = {}
    screenInit(m.grid)
    m.grid.observeField("itemSelected", "onSelected")
    m.top.observeField("params", "onParams")
end sub

sub onParams()
    setLoading(true)
    ' Built-in avatars are SVG (Roku can't draw them): their colours fill the tile behind the initial instead.
    apiCall("GET", "/avatars", invalid, "onAvatars")
end sub

sub onAvatars(event as object)
    res = apiResult(event)
    if res.ok and type(res.data) = "roArray"
        for each a in res.data
            c = colorFromHex(getOr(a, "color", ""))
            if c <> "" then m.avatarColors[getOr(a, "id", "")] = c
        end for
    end if
    apiCall("GET", "/auth/account/profiles", invalid, "onProfiles")
end sub

function colorFromHex(hex as dynamic) as string
    h = normalizeHex(hex)
    if h = "" then return ""
    return "0x" + Mid(h, 2) + "FF"
end function

sub onProfiles(event as object)
    res = apiResult(event)
    setLoading(false)
    if not res.ok or res.data = invalid or type(res.data) <> "roArray" or res.data.Count() = 0
        ' Profiles turned off (or none): straight to Home.
        m.scene.resetTo = { screen: "HomeScreen", params: {} }
        return
    end if
    m.profiles = res.data
    root = CreateObject("roSGNode", "ContentNode")
    focusIndex = 0
    for i = 0 to m.profiles.Count() - 1
        p = m.profiles[i]
        node = root.createChild("ContentNode")
        node.title = getOr(p, "displayName", "")
        color = colorFromHex(getOr(p, "color", ""))
        avatarUrl = getOr(p, "avatarUrl", "")
        avatar = ""
        if isNonEmptyString(avatarUrl)
            lower = LCase(avatarUrl)
            if Instr(1, lower, ".svg") > 0
                ' /api/v1/avatars/<id>.svg → that avatar's colour.
                id = Mid(avatarUrl, lastIndexOf(avatarUrl, "/") + 1)
                id = id.Replace(".svg", "")
                if color = "" and m.avatarColors.DoesExist(id) then color = m.avatarColors[id]
            else
                avatar = imageUrl(avatarUrl, 240)
            end if
        end if
        node.HDPosterUrl = avatar
        lock = []
        if getOr(p, "isKids", false) = true then lock.Push(i18n("app.profiles.kidsBadge", "Kids"))
        if getOr(p, "hasPin", false) = true then lock.Push(i18n("web.login.pin", "PIN"))
        node.addFields({ color: color, lockText: lock.Join(" · ") })
        if getOr(p, "current", false) = true then focusIndex = i
    end for
    m.grid.content = root
    ' Center a short row.
    n = m.profiles.Count()
    if n < 5 then m.grid.translation = [(1920 - (n * 240 + (n - 1) * 60)) / 2, 360]
    m.grid.jumpToItem = focusIndex
    focusNode(m.grid)
end sub

' Last index of `needle` in `s` (1-based, 0 when absent).
function lastIndexOf(s as string, needle as string) as integer
    found = 0
    i = Instr(1, s, needle)
    while i > 0
        found = i
        i = Instr(i + 1, s, needle)
    end while
    return found
end function

sub onSelected()
    p = m.profiles[m.grid.itemSelected]
    m.selected = p
    m.error.text = ""
    if p.current = true
        m.scene.resetTo = { screen: "HomeScreen", params: {} }
    else if p.hasPin = true
        showPinPad(i18n("app.login.enterPinForName", "Enter PIN for {name}", { name: p.displayName }), toInt(getOr(p, "pinLength", 4), 4), "onPin")
    else
        switchTo("")
    end if
end sub

sub onPin(event as object)
    button = event.getData()
    pin = m.pinDialog.pin
    closeDialog()
    if button <> 0 then return
    switchTo(pin)
end sub

sub switchTo(pin as string)
    body = {}
    if pin <> "" then body["pin"] = pin
    setLoading(true)
    apiCall("POST", "/auth/profiles/" + urlEncode(m.selected.id) + "/switch", body, "onSwitched")
end sub

sub onSwitched(event as object)
    res = apiResult(event)
    setLoading(false)
    if res.ok
        m.scene.signedIn = { token: res.data.token, user: res.data.user, profileChosen: true }
    else if res.errorCode = "pin_invalid"
        m.error.text = i18n("web.login.incorrectPin", "Incorrect PIN")
    else if res.errorCode = "pin_locked" or res.errorCode = "account_locked" or res.errorCode = "too_many_attempts"
        m.error.text = lockoutText(res)
    else
        m.error.text = res.error
    end if
end sub
