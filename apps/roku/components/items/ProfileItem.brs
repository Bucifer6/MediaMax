sub init()
    m.ring = m.top.findNode("ring")
    m.tile = m.top.findNode("tile")
    m.initial = m.top.findNode("initial")
    m.avatar = m.top.findNode("avatar")
    m.name = m.top.findNode("name")
    m.lock = m.top.findNode("lock")
    m.ring.blendColor = themeColor("text")
    m.tile.blendColor = themeColor("accent")
    m.initial.color = "0xFFFFFFFF"
    m.name.color = themeColor("text")
    m.lock.color = themeColor("textMuted")
end sub

sub onContent()
    c = m.top.itemContent
    if c = invalid then return
    m.name.text = c.title
    m.initial.text = UCase(Left(c.title, 1))
    ' Built-in avatars are SVG, which Roku Posters can't draw: those show the coloured initial (ProfileScreen passes the
    ' avatar's own colour), uploaded pictures show as they are.
    m.avatar.uri = c.HDPosterUrl
    if c.color <> invalid and c.color <> "" then m.tile.blendColor = c.color
    m.lock.text = c.lockText
end sub

sub onFocus()
    m.ring.opacity = m.top.focusPercent
end sub
