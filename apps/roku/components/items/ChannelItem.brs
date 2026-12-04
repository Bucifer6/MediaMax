sub init()
    m.bg = m.top.findNode("bg")
    m.ring = m.top.findNode("ring")
    m.logo = m.top.findNode("logo")
    m.name = m.top.findNode("name")
    m.star = m.top.findNode("star")
    m.now = m.top.findNode("now")
    m.next = m.top.findNode("next")
    m.progressBg = m.top.findNode("progressBg")
    m.progressBar = m.top.findNode("progressBar")
    m.bg.blendColor = themeColor("surface")
    m.ring.blendColor = themeColor("text")
    m.top.findNode("logoBg").blendColor = themeColor("background")
    m.name.color = themeColor("text")
    m.star.color = themeColor("warning")
    m.now.color = themeColor("text")
    m.next.color = themeColor("textMuted")
    m.progressBg.color = themeColor("border")
    m.progressBar.color = themeColor("primary")
end sub

sub onSize()
    w = m.top.width
    m.bg.width = w
    m.bg.height = m.top.height
    m.ring.translation = [-6, -6]
    m.ring.width = w + 12
    m.ring.height = m.top.height + 12
    textW = w - 760 - 24
    if textW < 100 then textW = 100
    m.now.width = textW
    m.next.width = textW
    m.progressBg.width = textW
    updateProgress()
end sub

sub onContent()
    c = m.top.itemContent
    if c = invalid then return
    m.name.text = c.title
    m.logo.uri = c.HDPosterUrl
    m.now.text = c.line2
    m.next.text = ""
    if c.nextLine <> invalid and c.nextLine <> "" then m.next.text = c.nextLine
    m.star.text = c.favLabel
    m.star.visible = c.favLabel <> invalid and c.favLabel <> ""
    updateProgress()
end sub

sub updateProgress()
    c = m.top.itemContent
    if c = invalid then return
    p = c.progress
    if p = invalid then p = 0
    m.progressBg.visible = p > 0
    m.progressBar.visible = p > 0
    m.progressBar.width = m.progressBg.width * p
end sub

sub onFocus()
    if m.top.itemHasFocus and m.top.listHasFocus
        m.ring.opacity = 1
        m.bg.blendColor = themeColor("surfaceAlt")
    else
        m.ring.opacity = 0
        m.bg.blendColor = themeColor("surface")
    end if
end sub
