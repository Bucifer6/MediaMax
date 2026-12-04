sub init()
    m.titleLabel = m.top.findNode("title")
    m.count = m.top.findNode("count")
    m.actions = m.top.findNode("actions")
    m.empty = m.top.findNode("empty")
    m.grid = m.top.findNode("grid")
    m.pageSize = 100
    m.total = -1
    m.loaded = 0
    m.loading = false
    m.shaped = false
    m.landscape = false
    m.actionKeys = []
    m.content = CreateObject("roSGNode", "ContentNode")
    m.grid.content = m.content
    screenInit(m.grid)
    m.grid.observeField("itemSelected", "onSelected")
    m.grid.observeField("itemFocused", "onFocused")
    m.actions.observeField("buttonSelected", "onAction")
    m.top.observeField("params", "onParams")
end sub

sub onParams()
    p = m.top.params
    kind = getOr(p, "source", "children")
    m.src = { kind: kind, id: getOr(p, "itemId", "") }
    title = getOr(p, "title", "")
    if not isNonEmptyString(title)
        if kind = "watchlist" then title = i18n("nav.myList", "My List")
        if kind = "collections" then title = i18n("nav.collections", "Collections")
        if kind = "playlists" then title = i18n("nav.playlists", "Playlists")
        if kind = "extras" then title = i18n("item.extras", "Extras")
        if kind = "similar" then title = i18n("item.moreLikeThis", "More like this")
    end if
    m.titleLabel.text = title
    setLoading(true)
    loadPage()
end sub

sub loadPage()
    if m.loading then return
    if m.total >= 0 and m.loaded >= m.total then return
    m.loading = true
    apiCall("GET", sourcePath(m.src, m.loaded, m.pageSize), invalid, "onPage")
end sub

sub onPage(event as object)
    res = apiResult(event)
    m.loading = false
    setLoading(false)
    if not res.ok
        m.empty.text = res.error
        m.empty.visible = m.loaded = 0
        return
    end if
    page = sourcePage(res.data)
    m.total = page.total
    if not m.shaped and page.items.Count() > 0
        m.shaped = true
        landscapeSource = m.src.kind = "extras"
        shape = shapeFor(getOr(page.items[0], "type", ""))
        if landscapeSource then shape = "landscape"
        shapeGrid(m.grid, shape, 1728)
        m.landscape = shape = "landscape"
    end if
    landscape = m.landscape
    appendItems(m.content, page.items, landscape)
    m.loaded = m.loaded + page.items.Count()
    ' Unpaged sources return everything at once.
    if page.items.Count() = 0 then m.total = m.loaded
    if m.content.getChildCount() = 0
        m.empty.text = i18n("roku.nothingHere", "Nothing here yet.")
        m.empty.visible = true
    else
        m.count.text = i18n("roku.itemCount", "{count} items", { count: m.total })
        buildActions()
        if not m.actions.isInFocusChain() then focusNode(m.grid)
    end if
end sub

' Play all / Shuffle when the list holds things that play (songs, episodes, movies, videos).
sub buildActions()
    if m.actionKeys.Count() > 0 then return
    if m.src.kind = "collections" or m.src.kind = "playlists" then return
    playable = 0
    for i = 0 to m.content.getChildCount() - 1
        t = m.content.getChild(i).itemType
        if t = "track" or isPlayableType(t) or t = "podcastepisode" then playable = playable + 1
    end for
    if playable < 2 then return
    m.actionKeys = ["play", "shuffle"]
    m.actions.buttons = [i18n("common.play", "Play"), i18n("item.shuffle", "Shuffle")]
end sub

sub onAction()
    i = m.actions.buttonSelected
    if i < 0 or i >= m.actionKeys.Count() then return
    playAll(m.actionKeys[i] = "shuffle")
end sub

' Songs go to the audio player as one queue; videos play one after another in the video player.
sub playAll(shuffle as boolean)
    audioQueue = []
    videoIds = []
    for i = 0 to m.content.getChildCount() - 1
        c = m.content.getChild(i)
        if c.itemType = "track" or c.itemType = "podcastepisode"
            audioQueue.Push(contentToQueueEntry(c))
        else if isPlayableType(c.itemType)
            videoIds.Push(c.itemId)
        end if
    end for
    if shuffle
        shuffleArray(audioQueue)
        shuffleArray(videoIds)
    end if
    if audioQueue.Count() >= videoIds.Count() and audioQueue.Count() > 0
        playAudio(audioQueue, 0)
    else if videoIds.Count() > 0
        navigate("PlayerScreen", { itemId: videoIds[0], queue: videoIds, queueIndex: 0 })
    end if
end sub

sub shuffleArray(a as object)
    for i = a.Count() - 1 to 1 step -1
        j = Rnd(i + 1) - 1
        t = a[i]
        a[i] = a[j]
        a[j] = t
    end for
end sub

sub onFocused()
    if m.grid.itemFocused >= m.loaded - 14 then loadPage()
end sub

sub onSelected()
    openFromGrid(m.content, m.grid.itemSelected)
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "up" and m.grid.hasFocus() and m.actionKeys.Count() > 0
        focusNode(m.actions)
        return true
    else if key = "down" and m.actions.isInFocusChain() and m.content.getChildCount() > 0
        focusNode(m.grid)
        return true
    else if key = "play" and m.grid.hasFocus() and m.actionKeys.Count() > 0
        playAll(false)
        return true
    end if
    return false
end function
