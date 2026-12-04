sub init()
    m.photo = m.top.findNode("photo")
    m.preload = m.top.findNode("preload")
    m.loadingText = m.top.findNode("loadingText")
    m.caption = m.top.findNode("caption")
    m.titleLabel = m.top.findNode("title")
    m.position = m.top.findNode("position")
    m.slideTimer = m.top.findNode("slideTimer")
    m.captionTimer = m.top.findNode("captionTimer")
    m.photos = []
    m.index = 0
    m.slideshow = false
    screenInit(m.top)
    m.photo.observeField("loadStatus", "onLoadStatus")
    m.slideTimer.observeField("fire", "onSlide")
    m.captionTimer.observeField("fire", "onCaptionTimer")
    m.top.observeField("params", "onParams")
    m.top.observeField("closing", "onClosing")
end sub

sub onParams()
    m.photos = getOr(m.top.params, "photos", [])
    if type(m.photos) <> "roArray" then m.photos = []
    m.index = toInt(getOr(m.top.params, "index", 0))
    if m.index < 0 or m.index >= m.photos.Count() then m.index = 0
    m.top.setFocus(true)
    show()
end sub

sub onClosing()
    m.slideTimer.control = "stop"
    m.captionTimer.control = "stop"
end sub

function photoUrl(i as integer) as string
    if i < 0 or i >= m.photos.Count() then return ""
    p = m.photos[i]
    path = getOr(p, "path", "")
    if not isNonEmptyString(path) then path = "/api/v1/images/" + getOr(p, "id", "")
    return imageUrl(path, 1920)
end function

sub show()
    if m.photos.Count() = 0 then return
    m.loadingText.text = i18n("roku.loading", "Loading...")
    m.photo.uri = photoUrl(m.index)
    m.preload.uri = photoUrl((m.index + 1) mod m.photos.Count())
    m.titleLabel.text = getOr(m.photos[m.index], "title", "")
    status = ""
    if m.slideshow then status = i18n("roku.slideshow", "Slideshow") + "   "
    m.position.text = status + (m.index + 1).ToStr() + " / " + m.photos.Count().ToStr()
    showCaption()
end sub

sub onLoadStatus()
    s = m.photo.loadStatus
    if s = "ready"
        m.loadingText.text = ""
    else if s = "failed"
        m.loadingText.text = i18n("roku.photoFailed", "Couldn't load this photo")
    end if
end sub

sub showCaption()
    m.caption.visible = true
    m.captionTimer.control = "stop"
    m.captionTimer.control = "start"
end sub

sub onCaptionTimer()
    m.caption.visible = false
end sub

sub move(delta as integer)
    n = m.photos.Count()
    if n = 0 then return
    m.index = (m.index + delta + n) mod n
    show()
end sub

sub onSlide()
    move(1)
end sub

sub toggleSlideshow()
    m.slideshow = not m.slideshow
    if m.slideshow
        m.slideTimer.control = "start"
        showToast(i18n("roku.slideshowOn", "Slideshow on"))
    else
        m.slideTimer.control = "stop"
        showToast(i18n("roku.slideshowOff", "Slideshow off"))
    end if
    show()
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "right" or key = "fastforward"
        move(1)
        if m.slideshow then m.slideTimer.control = "start"
        return true
    else if key = "left" or key = "rewind"
        move(-1)
        if m.slideshow then m.slideTimer.control = "start"
        return true
    else if key = "OK" or key = "play"
        toggleSlideshow()
        return true
    else if key = "up" or key = "down" or key = "options"
        showCaption()
        return true
    end if
    return false
end function
