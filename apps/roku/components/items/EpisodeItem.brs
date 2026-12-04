sub init()
    m.bg = m.top.findNode("bg")
    m.ring = m.top.findNode("ring")
    m.thumbBg = m.top.findNode("thumbBg")
    m.thumb = m.top.findNode("thumb")
    m.title = m.top.findNode("title")
    m.meta = m.top.findNode("meta")
    m.overview = m.top.findNode("overview")
    m.progressBg = m.top.findNode("progressBg")
    m.progressBar = m.top.findNode("progressBar")
    m.thumbW = 240
    m.bg.blendColor = themeColor("surface")
    m.ring.blendColor = themeColor("text")
    m.thumbBg.blendColor = themeColor("surfaceAlt")
    m.progressBg.color = "0x00000099"
    m.progressBar.color = themeColor("primary")
    m.title.color = themeColor("text")
    m.meta.color = themeColor("primary")
    m.overview.color = themeColor("textMuted")
end sub

sub onSize()
    w = m.top.width
    h = m.top.height
    m.bg.width = w
    m.bg.height = h
    m.ring.translation = [-6, -6]
    m.ring.width = w + 12
    m.ring.height = h + 12
    layout()
end sub

' Square art (music, podcasts, books) is as tall as the row allows; video thumbnails are 16:9.
sub layout()
    h = m.top.height
    if h <= 0 then return
    artH = h - 24
    if artH > 135 then artH = 135
    c = m.top.itemContent
    square = c <> invalid and c.square = true
    if square then m.thumbW = artH else m.thumbW = Int(artH * 16 / 9)
    m.thumbBg.width = m.thumbW
    m.thumbBg.height = artH
    m.thumb.width = m.thumbW
    m.thumb.height = artH
    m.progressBg.width = m.thumbW
    m.progressBg.translation = [12, 12 + artH - 6]
    m.progressBar.translation = [12, 12 + artH - 6]
    x = 12 + m.thumbW + 24
    textW = m.top.width - x - 20
    if textW < 100 then textW = 100
    m.title.translation = [x, 14]
    m.meta.translation = [x, 52]
    m.overview.translation = [x, 84]
    m.title.width = textW
    m.meta.width = textW
    m.overview.width = textW
    m.overview.visible = h >= 130
end sub

sub onContent()
    c = m.top.itemContent
    if c = invalid then return
    m.title.text = c.title
    m.meta.text = c.meta
    m.overview.text = c.description
    m.thumb.uri = c.HDPosterUrl
    layout()
    p = c.progress
    if p = invalid then p = 0
    show = p > 0.01 and p < 0.98
    m.progressBg.visible = show
    m.progressBar.visible = show
    m.progressBar.width = m.thumbW * p
end sub

sub onFocus()
    focused = m.top.itemHasFocus and m.top.listHasFocus
    if focused
        m.ring.opacity = 1
        m.bg.blendColor = themeColor("surfaceAlt")
    else
        m.ring.opacity = 0
        m.bg.blendColor = themeColor("surface")
    end if
end sub
