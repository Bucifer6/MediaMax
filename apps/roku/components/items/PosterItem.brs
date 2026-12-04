' Card layout: artwork fills the top (height - 76 px), two text lines underneath. Colours come from the theme.
sub init()
    m.ring = m.top.findNode("ring")
    m.placeholder = m.top.findNode("placeholder")
    m.placeholderText = m.top.findNode("placeholderText")
    m.poster = m.top.findNode("poster")
    m.progressBg = m.top.findNode("progressBg")
    m.progressBar = m.top.findNode("progressBar")
    m.badge = m.top.findNode("badge")
    m.badgeBg = m.top.findNode("badgeBg")
    m.badgeText = m.top.findNode("badgeText")
    m.title = m.top.findNode("title")
    m.line2 = m.top.findNode("line2")
    m.textHeight = 76
    m.ring.blendColor = themeColor("text")
    m.placeholder.blendColor = themeColor("surfaceAlt")
    m.placeholderText.color = themeColor("textMuted")
    m.progressBg.color = "0x00000099"
    m.progressBar.color = themeColor("primary")
    m.badgeText.color = themeColor("primaryText")
    m.title.color = themeColor("text")
    m.line2.color = themeColor("textMuted")
end sub

sub onSize()
    w = m.top.width
    h = m.top.height
    if w <= 0 or h <= 0 then return
    artH = h - m.textHeight
    if artH < 40 then artH = h
    m.ring.translation = [-8, -8]
    m.ring.width = w + 16
    m.ring.height = artH + 16
    m.placeholder.width = w
    m.placeholder.height = artH
    m.placeholderText.width = w - 20
    m.placeholderText.height = artH
    m.placeholderText.translation = [10, 0]
    m.poster.width = w
    m.poster.height = artH
    m.progressBg.width = w
    m.progressBg.height = 8
    m.progressBg.translation = [0, artH - 8]
    m.progressBar.height = 8
    m.progressBar.translation = [0, artH - 8]
    m.badge.translation = [w - m.badgeBg.width - 8, 8]
    m.title.width = w
    m.title.translation = [0, artH + 12]
    m.line2.width = w
    m.line2.translation = [0, artH + 46]
    updateProgress()
end sub

sub onContent()
    c = m.top.itemContent
    if c = invalid then return
    m.title.text = c.title
    m.line2.text = c.line2
    m.placeholderText.text = c.title
    ' Channel logos and square covers in a tall (poster) cell are fitted, not cropped.
    tallCell = m.top.height - m.textHeight > m.top.width * 1.1
    if c.itemType = "channel" or (c.square = true and tallCell)
        m.poster.loadDisplayMode = "scaleToFit"
    else
        m.poster.loadDisplayMode = "scaleToZoom"
    end if
    m.poster.uri = c.HDPosterUrl
    if c.badge <> invalid and c.badge <> ""
        setBadge(c.badge, themeColor("primary"), 48)
    else if c.played = true
        setBadge(c.playedLabel, themeColor("success"), 120)
    else
        m.badge.visible = false
    end if
    updateProgress()
end sub

sub setBadge(text as dynamic, color as string, width as integer)
    if not isNonEmptyString(text) then text = ""
    m.badgeText.text = text
    m.badgeText.width = width
    m.badgeBg.width = width
    m.badgeBg.blendColor = color
    m.badge.translation = [m.top.width - width - 8, 8]
    m.badge.visible = true
end sub

sub updateProgress()
    c = m.top.itemContent
    if c = invalid or c.progress = invalid then return
    p = c.progress
    show = p > 0.01 and p < 0.98
    m.progressBg.visible = show
    m.progressBar.visible = show
    m.progressBar.width = m.top.width * p
end sub

sub onFocus()
    ' The ring fades in with the RowList / grid focus animation.
    m.ring.opacity = m.top.focusPercent
end sub
