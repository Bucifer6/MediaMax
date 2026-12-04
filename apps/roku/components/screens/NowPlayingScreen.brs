sub init()
    scene = m.top.getScene()
    if scene = invalid then scene = m.global.scene
    m.audio = scene.findNode("audioService")
    m.backdrop = m.top.findNode("backdrop")
    m.art = m.top.findNode("art")
    m.queuePos = m.top.findNode("queuePos")
    m.heading = m.top.findNode("heading")
    m.title = m.top.findNode("title")
    m.subtitle = m.top.findNode("subtitle")
    m.bar = m.top.findNode("bar")
    m.barBg = m.top.findNode("barBg")
    m.elapsed = m.top.findNode("elapsed")
    m.remaining = m.top.findNode("remaining")
    m.status = m.top.findNode("status")
    m.controls = m.top.findNode("controls")
    m.lyricsGroup = m.top.findNode("lyrics")
    m.plainLyrics = m.top.findNode("plainLyrics")
    m.noLyrics = m.top.findNode("noLyrics")
    m.panel = m.top.findNode("panel")
    m.panelTitle = m.top.findNode("panelTitle")
    m.panelList = m.top.findNode("panelList")
    m.heading.text = UCase(i18n("web.phoneRemote.nowPlaying", "Now playing"))

    ' Nine lyric lines, the current one in the middle.
    m.lyricLabels = []
    for i = 0 to 8
        l = m.lyricsGroup.createChild("Label")
        l.translation = [0, i * 46]
        l.width = 1040
        l.height = 46
        l.vertAlign = "center"
        l.font = "font:SmallSystemFont"
        l.color = themeColor("textMuted")
        m.lyricLabels.Push(l)
    end for
    m.lyrics = invalid
    m.lyricsItemId = ""
    m.showLyrics = true
    m.lastLyricIndex = -2
    m.panelKind = ""
    m.actions = []
    m.currentId = ""

    screenInit(m.controls)
    m.controls.observeField("buttonSelected", "onControl")
    m.panelList.observeField("itemSelected", "onPanelSelected")
    m.top.observeField("params", "onParams")
    m.top.observeField("closing", "onClosing")
end sub

sub onParams()
    if m.audio = invalid then return
    m.audio.observeField("current", "onCurrent")
    m.audio.observeField("state", "onState")
    m.audio.observeField("positionMs", "onPosition")
    m.audio.observeField("durationMs", "onPosition")
    m.audio.observeField("chapters", "onChapters")
    m.audio.observeField("queue", "onQueueChanged")
    onCurrent()
    onState()
end sub

sub onClosing()
    if m.audio = invalid then return
    for each f in ["current", "state", "positionMs", "durationMs", "chapters", "queue"]
        m.audio.unobserveField(f)
    end for
    apiCancelAll()
end sub

function currentType() as string
    c = m.audio.current
    if c = invalid then return ""
    return getOr(c, "type", "")
end function

' Podcasts and audiobooks skip in time; music skips tracks.
function isSpoken() as boolean
    t = currentType()
    return t = "podcastepisode" or t = "bookpart"
end function

sub onCurrent()
    c = m.audio.current
    if c = invalid or not isNonEmptyString(getOr(c, "id", "")) then return
    m.title.text = getOr(c, "title", "")
    m.subtitle.text = getOr(c, "subtitle", "")
    art = getOr(c, "art", "")
    m.art.uri = art
    m.backdrop.uri = art
    n = m.audio.queue.Count()
    if n > 1 then m.queuePos.text = i18n("roku.queuePosition", "{n} of {total}", { n: m.audio.queueIndex + 1, total: n }) else m.queuePos.text = ""
    buildControls()
    if c.id <> m.currentId
        m.currentId = c.id
        loadLyrics(c)
    end if
    if m.panel.visible and m.panelKind = "queue" then showQueue()
end sub

sub onQueueChanged()
    if m.panel.visible and m.panelKind = "queue" then showQueue()
end sub

sub buildControls()
    playing = m.audio.state = "playing" or m.audio.state = "buffering" or m.audio.state = "loading"
    labels = []
    m.actions = []
    if isSpoken()
        labels.Push(i18n("web.nowPlayingScreen.back15S", "Back 15 s"))
        m.actions.Push("back")
    else
        labels.Push(i18n("web.nowPlayingScreen.previous", "Previous"))
        m.actions.Push("previous")
    end if
    if playing then labels.Push(i18n("player.pause", "Pause")) else labels.Push(i18n("common.play", "Play"))
    m.actions.Push("toggle")
    if isSpoken()
        labels.Push(i18n("web.nowPlayingScreen.forward30S", "Forward 30 s"))
        m.actions.Push("forward")
    end if
    if m.audio.queue.Count() > m.audio.queueIndex + 1 or not isSpoken()
        labels.Push(i18n("player.next", "Next"))
        m.actions.Push("next")
    end if
    if m.audio.queue.Count() > 1
        labels.Push(i18n("roku.queue", "Queue"))
        m.actions.Push("queue")
    end if
    if m.audio.queue.Count() > 2
        labels.Push(i18n("item.shuffle", "Shuffle"))
        m.actions.Push("shuffle")
    end if
    chapters = m.audio.chapters
    if chapters <> invalid and chapters.Count() > 1
        labels.Push(i18n("item.chapters", "Chapters"))
        m.actions.Push("chapters")
    end if
    if not isSpoken()
        labels.Push(i18n("settings.lyrics", "Lyrics"))
        m.actions.Push("lyrics")
    end if
    focused = m.controls.buttonFocused
    m.controls.buttons = labels
    if focused >= 0 and focused < labels.Count() then m.controls.focusButton = focused
end sub

sub onState()
    s = m.audio.state
    if s = "loading" or s = "buffering"
        m.status.text = i18n("roku.loading", "Loading...")
    else if s = "error"
        m.status.text = i18n("roku.cantPlay", "Can't play this")
    else if s = "stopped"
        m.status.text = i18n("web.nowPlayingScreen.endOfQueue", "End of queue")
    else
        m.status.text = ""
    end if
    ' Only the play / pause label changes.
    for i = 0 to m.actions.Count() - 1
        if m.actions[i] = "toggle"
            playing = s = "playing" or s = "buffering" or s = "loading"
            labels = m.controls.buttons
            if playing then labels[i] = i18n("player.pause", "Pause") else labels[i] = i18n("common.play", "Play")
            focused = m.controls.buttonFocused
            m.controls.buttons = labels
            m.controls.focusButton = focused
        end if
    end for
end sub

sub onChapters()
    buildControls()
end sub

sub onPosition()
    posMs = m.audio.positionMs
    dur = m.audio.durationMs
    m.elapsed.text = msToClock(posMs)
    if dur > 0
        m.remaining.text = "-" + msToClock(dur - posMs)
        p = posMs / dur
        if p > 1 then p = 1
        if p < 0 then p = 0
        m.bar.width = m.barBg.width * p
    else
        m.remaining.text = ""
        m.bar.width = 0
    end if
    updateLyrics(posMs)
end sub

' ------------------------------------------------------------------ lyrics

sub loadLyrics(c as object)
    m.lyrics = invalid
    m.lastLyricIndex = -2
    m.lyricsGroup.visible = false
    m.plainLyrics.visible = false
    m.noLyrics.visible = false
    if getOr(c, "type", "") <> "track" then return
    m.lyricsItemId = c.id
    apiCall("GET", "/items/" + urlEncode(c.id) + "/lyrics", invalid, "onLyrics", { id: c.id })
end sub

sub onLyrics(event as object)
    res = apiResult(event)
    if res.context = invalid or res.context.id <> m.lyricsItemId then return
    if not res.ok or res.data = invalid
        m.noLyrics.text = i18n("roku.noLyrics", "No lyrics for this song")
        m.noLyrics.visible = m.showLyrics and not m.panel.visible
        return
    end if
    lines = getOr(res.data, "lines", [])
    ' + = show lyrics earlier: the track's own offset plus the user's general one.
    offset = toInt(getOr(res.data, "userOffsetMs", 0)) + toInt(getOr(getOr(m.global.user, "preferences", {}), "lyricsOffsetMs", 0))
    m.lyrics = { synced: getOr(res.data, "synced", false) = true, lines: lines, offset: offset }
    if not m.lyrics.synced
        texts = []
        for each l in lines
            texts.Push(getOr(l, "text", ""))
        end for
        m.plainLyrics.text = texts.Join(Chr(10))
    end if
    refreshLyricsVisibility()
    updateLyrics(m.audio.positionMs)
end sub

sub refreshLyricsVisibility()
    hasLyrics = m.lyrics <> invalid
    show = m.showLyrics and not m.panel.visible
    m.lyricsGroup.visible = show and hasLyrics and m.lyrics.synced
    m.plainLyrics.visible = show and hasLyrics and not m.lyrics.synced
    m.noLyrics.visible = show and not hasLyrics and m.noLyrics.text <> "" and currentType() = "track"
end sub

sub updateLyrics(posMs as integer)
    if m.lyrics = invalid or not m.lyrics.synced then return
    lines = m.lyrics.lines
    t = posMs + m.lyrics.offset
    current = -1
    for i = 0 to lines.Count() - 1
        st = getOr(lines[i], "startMs", invalid)
        if st <> invalid and st <= t then current = i
    end for
    if current = m.lastLyricIndex then return
    m.lastLyricIndex = current
    for slot = 0 to 8
        i = current + slot - 4
        label = m.lyricLabels[slot]
        if i >= 0 and i < lines.Count() then label.text = getOr(lines[i], "text", "") else label.text = ""
        if slot = 4
            label.color = themeColor("text")
            label.font = "font:MediumBoldSystemFont"
        else
            label.color = themeColor("textMuted")
            label.font = "font:SmallSystemFont"
        end if
    end for
end sub

' ------------------------------------------------------------------ controls

sub onControl()
    i = m.controls.buttonSelected
    if i < 0 or i >= m.actions.Count() then return
    act = m.actions[i]
    if act = "toggle"
        m.audio.command = { action: "toggle" }
    else if act = "previous" or act = "next" or act = "shuffle"
        m.audio.command = { action: act }
        if act = "shuffle" then showToast(i18n("roku.shuffled", "Shuffled what's next"))
    else if act = "back"
        m.audio.command = { action: "skip", ms: -15000 }
    else if act = "forward"
        m.audio.command = { action: "skip", ms: 30000 }
    else if act = "queue"
        showQueue()
    else if act = "chapters"
        showChapters()
    else if act = "lyrics"
        m.showLyrics = not m.showLyrics
        refreshLyricsVisibility()
    end if
end sub

sub showQueue()
    m.panelKind = "queue"
    m.panelTitle.text = i18n("roku.queue", "Queue")
    root = CreateObject("roSGNode", "ContentNode")
    q = m.audio.queue
    for i = 0 to q.Count() - 1
        n = root.createChild("ContentNode")
        prefix = (i + 1).ToStr() + ".  "
        if i = m.audio.queueIndex then prefix = "▶  "
        n.title = prefix + joinNonEmpty([getOr(q[i], "title", ""), getOr(q[i], "subtitle", "")], "  ·  ")
    end for
    openPanel(root, m.audio.queueIndex)
end sub

sub showChapters()
    m.panelKind = "chapters"
    m.panelTitle.text = i18n("item.chapters", "Chapters")
    root = CreateObject("roSGNode", "ContentNode")
    focus = 0
    chapters = m.audio.chapters
    for i = 0 to chapters.Count() - 1
        ch = chapters[i]
        n = root.createChild("ContentNode")
        n.title = msToClock(getOr(ch, "startMs", 0)) + "   " + getOr(ch, "title", "")
        if toInt(getOr(ch, "startMs", 0)) <= m.audio.positionMs then focus = i
    end for
    openPanel(root, focus)
end sub

sub openPanel(root as object, focus as integer)
    m.panelList.content = root
    if focus >= 0 and focus < root.getChildCount() then m.panelList.jumpToItem = focus
    m.panel.visible = true
    refreshLyricsVisibility()
    focusNode(m.panelList)
end sub

sub closePanel()
    m.panel.visible = false
    m.panelKind = ""
    refreshLyricsVisibility()
    focusNode(m.controls)
end sub

sub onPanelSelected()
    i = m.panelList.itemSelected
    if m.panelKind = "queue"
        m.audio.command = { action: "jump", index: i }
    else if m.panelKind = "chapters"
        chapters = m.audio.chapters
        if i >= 0 and i < chapters.Count() then m.audio.command = { action: "seek", ms: toInt(getOr(chapters[i], "startMs", 0)) }
    end if
    closePanel()
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "back" and m.panel.visible
        closePanel()
        return true
    else if key = "play"
        m.audio.command = { action: "toggle" }
        return true
    else if key = "fastforward"
        if isSpoken() then m.audio.command = { action: "skip", ms: 30000 } else m.audio.command = { action: "next" }
        return true
    else if key = "rewind"
        if isSpoken() then m.audio.command = { action: "skip", ms: -15000 } else m.audio.command = { action: "previous" }
        return true
    else if key = "down" and m.controls.isInFocusChain() and m.plainLyrics.visible
        focusNode(m.plainLyrics)
        return true
    else if key = "up" and m.plainLyrics.hasFocus()
        focusNode(m.controls)
        return true
    end if
    return false
end function
