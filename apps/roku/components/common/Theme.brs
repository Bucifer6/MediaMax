' Theme colours, in one place. The channel is drawn in the Vibe Rose palette (the server's default theme, see
' server/src/services/themes.ts); MainScene replaces it with the server's theme from GET /branding (the user's own theme
' when the server allows that) by setting m.global.theme.
'
' XML is authored with the Vibe Rose values. applyTheme(m.top) in a component's init() walks its nodes and swaps every
' Vibe colour for the same role in the current theme (keeping the alpha), so a server theme reaches every screen without
' per-screen code. Colours set from BrightScript use themeColor("role") directly.
'
' Focus follows Vibe's TV styling: a light ring (the text colour) around cards, light fills on lists and buttons, and the
' primary colour for accents (progress, badges, highlights).

function vibeTheme() as object
    return {
        id: "mediamax",
        mode: "dark",
        primary: "#D23A72",
        primaryText: "#FFFFFF",
        background: "#0C0C10",
        surface: "#15151B",
        surfaceAlt: "#1D1D25",
        text: "#F2F1F6",
        textMuted: "#B4B2C2",
        accent: "#8C6BFF",
        border: "#2A2A33",
        success: "#3DD68C",
        warning: "#F5B53D",
        danger: "#FF5D6C"
    }
end function

' Roles that XML colours are mapped from, in priority order (background before overlay, which has the same value).
function themeRoles() as object
    return ["background", "surface", "surfaceAlt", "text", "textMuted", "primary", "accent", "border", "success", "warning", "danger"]
end function

' A Server ThemeColors object (+ mode) → the theme AA used here. Invalid colours keep the Vibe value.
function themeFromApi(t as dynamic) as object
    out = vibeTheme()
    if t = invalid or GetInterface(t, "ifAssociativeArray") = invalid then return out
    colors = getOr(t, "colors", {})
    for each role in themeRoles()
        hex = normalizeHex(getOr(colors, role, ""))
        if hex <> "" then out[role] = hex
    end for
    pt = normalizeHex(getOr(colors, "primaryText", ""))
    if pt <> "" then out["primaryText"] = pt
    if getOr(t, "mode", "dark") = "light" then out["mode"] = "light"
    out["id"] = getOr(t, "id", "")
    return out
end function

' "#abc", "#aabbcc", "#aabbccdd" → "#AABBCC" (alpha dropped); anything else → "".
function normalizeHex(v as dynamic) as string
    if not isNonEmptyString(v) then return ""
    s = UCase(v.Trim())
    if Left(s, 1) <> "#" then return ""
    s = Mid(s, 2)
    if Len(s) = 3 then s = Mid(s, 1, 1) + Mid(s, 1, 1) + Mid(s, 2, 1) + Mid(s, 2, 1) + Mid(s, 3, 1) + Mid(s, 3, 1)
    if Len(s) = 8 then s = Left(s, 6)
    if Len(s) <> 6 then return ""
    for i = 1 to 6
        if Instr(1, "0123456789ABCDEF", Mid(s, i, 1)) = 0 then return ""
    end for
    return "#" + s
end function

function currentTheme() as object
    t = m.global.theme
    if t = invalid or GetInterface(t, "ifAssociativeArray") = invalid or t.Count() = 0 then return vibeTheme()
    return t
end function

' SceneGraph colour string for a theme role, e.g. themeColor("primary") → "0xD23A72FF"; alpha is two hex digits.
function themeColor(role as string, alpha = "FF" as string) as string
    t = currentTheme()
    hex = getOr(t, role, invalid)
    if not isNonEmptyString(hex) then hex = getOr(vibeTheme(), role, "#FFFFFF")
    return "0x" + Mid(hex, 2) + alpha
end function

function isLightTheme() as boolean
    return getOr(currentTheme(), "mode", "dark") = "light"
end function

' 9-patch focus fill for ButtonGroup / Button (they can't tint bitmaps): light on dark themes, dark on light ones.
function focusFillUri() as string
    if isLightTheme() then return "pkg:/images/focus_dark.9.png"
    return "pkg:/images/focus_light.9.png"
end function

function footprintUri() as string
    if isLightTheme() then return "pkg:/images/footprint_dark.9.png"
    return "pkg:/images/footprint_light.9.png"
end function

' Style a ButtonGroup (or a single Button) the Vibe way: text colour on the screen, a light fill with dark text in focus.
sub styleButtons(node as object)
    node.focusBitmapUri = focusFillUri()
    node.focusFootprintBitmapUri = footprintUri()
    node.textColor = themeColor("text")
    node.focusedTextColor = themeColor("background")
end sub

' Lists (LabelList): the default rounded focus bitmap tinted with the text colour, text in the background colour.
sub styleList(node as object)
    node.color = themeColor("text")
    node.focusedColor = themeColor("background")
    if node.hasField("focusBitmapBlendColor") then node.focusBitmapBlendColor = themeColor("text")
    if node.hasField("focusFootprintBlendColor") then node.focusFootprintBlendColor = themeColor("text", "33")
end sub

' ------------------------------------------------------------------ applying the theme to authored XML

' Vibe colour (6 hex digits, upper case) → role, built once per component.
function themeReverseMap() as object
    if m.themeReverse <> invalid then return m.themeReverse
    vibe = vibeTheme()
    map = {}
    for each role in themeRoles()
        key = Mid(vibe[role], 2)
        if not map.DoesExist(key) then map[key] = role
    end for
    m.themeReverse = map
    return map
end function

' Walk `node` and its descendants, swapping Vibe colours for the current theme's. Nothing to do while the theme is Vibe.
sub applyTheme(node as object)
    theme = currentTheme()
    vibe = vibeTheme()
    same = true
    for each role in themeRoles()
        if getOr(theme, role, "") <> vibe[role] then same = false
    end for
    if same then return
    themeNode(node, themeReverseMap(), theme)
end sub

sub themeNode(node as object, map as object, theme as object)
    if node = invalid then return
    for each f in ["color", "blendColor", "focusedColor", "focusBitmapBlendColor", "rowLabelColor", "textColor", "focusedTextColor"]
        if node.hasField(f)
            parts = colorParts(node.getField(f))
            if parts <> invalid and map.DoesExist(parts.rgb)
                hex = theme[map[parts.rgb]]
                if isNonEmptyString(hex) then node.setField(f, "0x" + Mid(hex, 2) + parts.alpha)
            end if
        end if
    end for
    ' Item components (RowList / grid cells) theme themselves; don't descend into lists.
    t = node.subtype()
    if t = "RowList" or t = "MarkupGrid" or t = "MarkupList" or t = "LabelList" or t = "TimeGrid" then return
    for i = 0 to node.getChildCount() - 1
        themeNode(node.getChild(i), map, theme)
    end for
end sub

' A colour field's value (an Integer on device, sometimes a string) → { rgb: "RRGGBB", alpha: "AA" }.
function colorParts(v as dynamic) as dynamic
    if v = invalid then return invalid
    if GetInterface(v, "ifString") <> invalid
        s = UCase(v)
        if Left(s, 2) = "0X" then s = Mid(s, 3)
        if Left(s, 1) = "#" then s = Mid(s, 2)
        if Len(s) = 6 then s = s + "FF"
        if Len(s) <> 8 then return invalid
        return { rgb: Left(s, 6), alpha: Right(s, 2) }
    end if
    if not isNumber(v) then return invalid
    n = Int(v)
    alpha = n and &hFF
    rgb = (n >> 8) and &hFFFFFF
    return { rgb: hexPad(rgb, 6), alpha: hexPad(alpha, 2) }
end function

function hexPad(n as integer, digits as integer) as string
    digitsText = "0123456789ABCDEF"
    out = ""
    v = n
    for i = 1 to digits
        out = Mid(digitsText, (v and 15) + 1, 1) + out
        v = v >> 4
    end for
    return out
end function
