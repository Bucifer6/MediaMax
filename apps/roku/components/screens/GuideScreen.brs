sub init()
    m.grid = m.top.findNode("grid")
    m.empty = m.top.findNode("empty")
    m.progTitle = m.top.findNode("progTitle")
    m.progMeta = m.top.findNode("progMeta")
    m.progDesc = m.top.findNode("progDesc")
    m.top.findNode("heading").text = i18n("nav.guide", "Guide")
    m.favoritesOnly = false
    m.pageSize = 60
    m.generation = 0
    setHint()
    reset()
    styleGrid()
    screenInit(m.grid)
    m.grid.observeField("programSelected", "onProgramSelected")
    m.grid.observeField("programFocused", "onProgramFocused")
    m.grid.observeField("channelFocused", "onChannelFocused")
    m.top.observeField("params", "onParams")
end sub

sub setHint()
    filter = i18n("web.guide.allChannels", "All channels")
    if m.favoritesOnly then filter = i18n("home.row.favorites", "Favourites")
    m.top.findNode("hint").text = filter + "   " + i18n("roku.guideHint", "(* to switch)")
end sub

' TimeGrid colours where this firmware has the fields (they differ between Roku OS versions).
sub styleGrid()
    colors = {
        programTitleColor: themeColor("text"),
        programTitleFocusedColor: themeColor("background"),
        channelInfoBackgroundColor: themeColor("surface"),
        timeLabelColor: themeColor("textMuted"),
        nowBarColor: themeColor("primary"),
        focusBitmapBlendColor: themeColor("text")
    }
    for each f in colors
        if m.grid.hasField(f) then m.grid.setField(f, colors[f])
    end for
    if m.grid.hasField("channelInfoWidth") then m.grid.channelInfoWidth = 300
    if m.grid.hasField("fillProgramGaps") then m.grid.fillProgramGaps = true
    if m.grid.hasField("channelNoDataText") then m.grid.channelNoDataText = i18n("roku.noGuideData", "No guide data")
end sub

sub reset()
    m.channels = []
    m.programs = []
    m.total = -1
    m.loading = false
    now = nowSeconds()
    ' The window starts on the half hour before now - 30 min.
    m.windowStart = Int((now - 1800) / 1800) * 1800
    m.windowEnd = m.windowStart + 7 * 3600
    m.root = CreateObject("roSGNode", "ContentNode")
    m.grid.contentStartTime = m.windowStart
    if m.grid.hasField("duration") then m.grid.duration = 7200
    m.grid.content = m.root
end sub

sub onParams()
    setLoading(true)
    loadPage()
end sub

function isoAt(seconds as integer) as string
    dt = CreateObject("roDateTime")
    dt.FromSeconds(seconds)
    ' Always UTC with a Z, so the server never reads it as its own local time.
    s = dt.ToISOString()
    if Right(s, 1) <> "Z" then s = Left(s, 19) + "Z"
    return s
end function

sub loadPage()
    if m.loading then return
    if m.total >= 0 and m.channels.Count() >= m.total then return
    m.loading = true
    pairs = [["start", isoAt(m.windowStart)], ["end", isoAt(m.windowEnd)], ["kind", "tv"], ["offset", m.channels.Count()], ["limit", m.pageSize]]
    if m.favoritesOnly then pairs.Push(["favorite", "true"])
    apiCall("GET", "/livetv/guide" + apiQuery(pairs), invalid, "onGuide", { generation: m.generation })
end sub

sub onGuide(event as object)
    res = apiResult(event)
    setLoading(false)
    m.loading = false
    if res.context = invalid or res.context.generation <> m.generation then return
    if not res.ok
        m.empty.text = res.error
        m.empty.visible = true
        return
    end if
    channels = getOr(res.data, "channels", [])
    programs = getOr(res.data, "programs", [])
    ' The guide has no total: a short page is the last one.
    if channels.Count() < m.pageSize then m.total = m.channels.Count() + channels.Count()
    byChannel = {}
    for each p in programs
        cid = getOr(p, "channelId", "")
        if not byChannel.DoesExist(cid) then byChannel[cid] = []
        byChannel[cid].Push(p)
    end for
    for each ch in channels
        list = byChannel.Lookup(getOr(ch, "id", ""))
        if list = invalid then list = []
        list.SortBy("start")
        m.channels.Push(ch)
        m.programs.Push(list)
        m.root.appendChild(channelNode(ch, list))
    end for
    if m.channels.Count() = 0
        if m.favoritesOnly
            m.empty.text = i18n("roku.noFavourites", "No favourite channels yet. Press * on a channel in Live TV to add it.")
        else
            m.empty.text = i18n("roku.noChannels", "No channels here.")
        end if
        m.empty.visible = true
    else
        m.empty.visible = false
        if not m.grid.hasFocus() then focusNode(m.grid)
    end if
end sub

function channelNode(ch as object, programs as object) as object
    node = CreateObject("roSGNode", "ContentNode")
    num = getOr(ch, "number", invalid)
    title = getOr(ch, "name", "")
    if num <> invalid then title = toInt(num).ToStr() + "  " + title
    node.TITLE = title
    logo = imageUrl(getOr(ch, "logoUrl", invalid), 160)
    if logo <> "" then node.HDSMALLICONURL = logo
    for each p in programs
        pn = node.createChild("ContentNode")
        st = isoToSeconds(getOr(p, "start", ""))
        en = isoToSeconds(getOr(p, "end", ""))
        t = getOr(p, "title", "")
        if isNonEmptyString(getOr(p, "recordingId", "")) then t = "● " + t
        pn.TITLE = t
        pn.PLAYSTART = st
        pn.PLAYDURATION = en - st
    end for
    return node
end function

function focusedProgram() as dynamic
    ci = m.grid.channelFocused
    pi = m.grid.programFocused
    if ci < 0 or ci >= m.programs.Count() then return invalid
    list = m.programs[ci]
    if pi < 0 or pi >= list.Count() then return invalid
    return list[pi]
end function

sub onChannelFocused()
    if m.grid.channelFocused >= m.channels.Count() - 8 then loadPage()
    onProgramFocused()
end sub

sub onProgramFocused()
    p = focusedProgram()
    if p = invalid
        m.progTitle.text = ""
        m.progMeta.text = ""
        m.progDesc.text = ""
        return
    end if
    m.progTitle.text = joinNonEmpty([getOr(p, "title", ""), getOr(p, "subtitle", "")], ": ")
    rec = ""
    if isNonEmptyString(getOr(p, "recordingId", "")) then rec = i18n("web.livePlayer.recording", "Recording")
    m.progMeta.text = joinNonEmpty([programTimeText(p), getOr(p, "category", ""), rec], "  ·  ")
    m.progDesc.text = getOr(p, "description", "")
end sub

sub onProgramSelected()
    ci = m.grid.channelFocused
    if ci < 0 or ci >= m.channels.Count() then return
    showProgramActions(m.channels[ci], focusedProgram())
end sub

sub onProgramExtraAction(action as string)
end sub

' A recording was scheduled or cancelled: mark the programme in the grid.
sub onDvrChanged(context as object)
    if context.action = "series"
        ' A rule schedules its matches on the server: reload to show them.
        m.generation = m.generation + 1
        reset()
        loadPage()
        return
    end if
    for ci = 0 to m.programs.Count() - 1
        list = m.programs[ci]
        for pi = 0 to list.Count() - 1
            if getOr(list[pi], "id", "") = context.programId
                list[pi].recordingId = getOr(context, "recordingId", "")
                m.root.replaceChild(channelNode(m.channels[ci], list), ci)
                onProgramFocused()
                return
            end if
        end for
    end for
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "options"
        m.favoritesOnly = not m.favoritesOnly
        setHint()
        m.generation = m.generation + 1
        reset()
        setLoading(true)
        loadPage()
        return true
    end if
    return false
end function
